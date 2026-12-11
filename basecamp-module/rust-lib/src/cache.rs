//! Verified on-disk content-addressed cache & bounded parallel prefetch for `lns_browser_core`.
//!
//! Security & integrity guarantees:
//! - Every cache root is validated (absolute, no `..`, no control chars, never a symlink) and
//!   created if missing.
//! - Every entry path is strictly a single safe relative filename (`<sha256>.<ext>`) inside the
//!   canonical cache root; `..`, absolute paths, directory separators, dotfiles, and symlinks are
//!   refused on both read and write.
//! - Unverified bytes are NEVER written: `put_verified` requires a valid 64-hex `expected_sha256`
//!   that matches `sha256(bytes)`, plus valid magic bytes for images and fonts.
//! - Every read re-hashes the bytes on disk; any mismatch deletes the corrupted file immediately
//!   and reports `CacheReadOutcome::Corrupt` so the caller refetches from Logos Storage.
//! - Total cache folder size is capped (default 200 MiB), evicting oldest files first.

use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::{OsStr, OsString};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

use crate::links::{is_links_list_text, is_valid_sha256};
use crate::static_render::sniff_font_extension;
use crate::storage::sha256_hex;

pub const DEFAULT_MAX_CACHE_BYTES: u64 = 384 * 1024 * 1024; // 384 MiB
pub const MAX_CACHED_FILE_BYTES: usize = 16 * 1024 * 1024; // 16 MiB per file
pub const MAX_CONCURRENT_PREFETCH: usize = 6;
pub const MAX_IMAGE_DIM: u32 = 4096;
pub const MAX_IMAGE_PIXELS: u64 = 16 * 1024 * 1024; // 16 MP per image
pub const MAX_SANDBOX_IMAGE_BYTES: usize = 6 * 1024 * 1024; // 6 MiB compressed (Basecamp SandboxImages limit)
pub const MAX_PAGE_IMAGE_PIXELS: u64 = 64 * 1024 * 1024; // 64 MP cumulative per page
pub const MAX_AVATAR_BYTES: usize = 12 * 1024; // 12 KiB max on-chain avatar data: URL
pub const MAX_AVATAR_DIM: u32 = 256; // 256x256 max avatar dimensions
/// Round 3 Finding 7: orphaned `.part` staging files older than this are reaped.
pub const STALE_PART_MAX_AGE: Duration = Duration::from_secs(15 * 60);
const MAX_MEM_CACHE_BYTES: usize = 16 * 1024 * 1024;
const MAX_MEM_CACHE_ENTRIES: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AssetKind {
    Image,
    Font,
    Blob,
}

impl AssetKind {
    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "image" | "img" => Self::Image,
            "font" => Self::Font,
            _ => Self::Blob,
        }
    }

    fn allowed_extensions(self) -> &'static [&'static str] {
        match self {
            Self::Image => &["png", "jpg", "gif", "webp"],
            Self::Font => &["ttf", "otf"],
            Self::Blob => &[
                "links", "html", "css", "json", "svg", "png", "jpg", "gif", "webp", "ttf", "otf",
                "woff", "woff2", "bin",
            ],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedAsset {
    pub sha256: String,
    pub ext: String,
    pub path: PathBuf,
    pub file_url: String,
    pub font_family: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CacheReadOutcome {
    Hit {
        bytes: Vec<u8>,
        sha256: String,
        ext: String,
        file_url: String,
        font_family: Option<String>,
        width: Option<u32>,
        height: Option<u32>,
    },
    Miss,
    Corrupt,
}

/// Deterministic unique private font family name for a verified site font (`lns-<sha256[..12]>`).
pub fn private_font_family_for_sha(sha256: &str) -> String {
    let prefix: String = sha256
        .trim()
        .chars()
        .take(12)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    format!("lns-{prefix}")
}

/// Returns true if `name` is a generic CSS family or a reserved Basecamp/OS chrome font family
/// that untrusted site fonts must NEVER declare or override.
pub fn is_reserved_chrome_font_family(name: &str) -> bool {
    let low = name.trim().to_ascii_lowercase();
    if low.is_empty() {
        return true;
    }
    if matches!(
        low.as_str(),
        "sans-serif"
            | "serif"
            | "monospace"
            | "system-ui"
            | "-apple-system"
            | "blinkmacsystemfont"
            | "ui-sans-serif"
            | "ui-serif"
            | "ui-monospace"
            | "ui-rounded"
            | "cursive"
            | "fantasy"
            | "emoji"
            | "math"
            | "fangsong"
            | "inherit"
            | "initial"
            | "unset"
            | "revert"
            | "menlo"
            | "avenir"
            | "avenir next"
            | "sf pro"
            | "sf pro text"
            | "sf pro display"
            | "sf mono"
            | "san francisco"
            | "helvetica"
            | "helvetica neue"
            | "arial"
            | "segoe ui"
            | "roboto"
            | "ubuntu"
            | "noto sans"
            | "noto serif"
            | "noto mono"
            | "dejavu sans"
            | "dejavu serif"
            | "dejavu sans mono"
            | "liberation sans"
            | "liberation serif"
            | "liberation mono"
            | "courier"
            | "courier new"
            | "georgia"
            | "times"
            | "times new roman"
            | "consolas"
            | "monaco"
            | "cantarell"
            | "inter"
    ) {
        return true;
    }
    low.contains("menlo")
        || low.contains("avenir")
        || low.contains("sf pro")
        || low.contains("sf mono")
        || low.contains("segoe ui")
        || low.contains("helvetica")
        || low.contains("system-ui")
        || low.contains("apple-system")
}

fn sniff_sfnt_font_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 12 {
        return None;
    }
    match &bytes[..4] {
        [0x00, 0x01, 0x00, 0x00] | b"true" => Some("ttf"),
        b"OTTO" => Some("otf"),
        _ => None,
    }
}

fn sfnt_table_checksum(data: &[u8]) -> u32 {
    let mut sum = 0u32;
    let mut i = 0usize;
    while i < data.len() {
        let b0 = data[i];
        let b1 = if i + 1 < data.len() { data[i + 1] } else { 0 };
        let b2 = if i + 2 < data.len() { data[i + 2] } else { 0 };
        let b3 = if i + 3 < data.len() { data[i + 3] } else { 0 };
        sum = sum.wrapping_add(u32::from_be_bytes([b0, b1, b2, b3]));
        i += 4;
    }
    sum
}

/// Parses an SFNT (`ttf`/`otf`) table directory and extracts `(name_id, decoded_string)` records
/// from its `name` table. Rejects truncated, malformed, or non-SFNT fonts.
pub fn extract_sfnt_name_strings(bytes: &[u8]) -> Result<Vec<(u16, String)>, String> {
    if sniff_sfnt_font_extension(bytes).is_none() {
        return Err("Only raw TrueType/OpenType (TTF/OTF) SFNT fonts are supported for name-table isolation".to_owned());
    }
    let num_tables = u16::from_be_bytes([bytes[4], bytes[5]]) as usize;
    if num_tables == 0 || num_tables > 64 {
        return Err("Invalid SFNT table count".to_owned());
    }
    let dir_end = 12usize
        .checked_add(num_tables * 16)
        .ok_or_else(|| "SFNT directory overflow".to_owned())?;
    if dir_end > bytes.len() {
        return Err("Truncated SFNT table directory".to_owned());
    }

    let mut name_slice: Option<&[u8]> = None;
    for idx in 0..num_tables {
        let rec = 12 + idx * 16;
        let tag = &bytes[rec..rec + 4];
        let offset = u32::from_be_bytes([bytes[rec + 8], bytes[rec + 9], bytes[rec + 10], bytes[rec + 11]]) as usize;
        let length = u32::from_be_bytes([bytes[rec + 12], bytes[rec + 13], bytes[rec + 14], bytes[rec + 15]]) as usize;
        let end = offset
            .checked_add(length)
            .ok_or_else(|| "SFNT table offset overflow".to_owned())?;
        if offset < dir_end || end > bytes.len() {
            return Err("SFNT table extends outside font buffer".to_owned());
        }
        if tag == b"name" {
            if name_slice.is_some() {
                return Err("Duplicate SFNT `name` table".to_owned());
            }
            name_slice = Some(&bytes[offset..end]);
        }
    }

    let Some(t) = name_slice else {
        return Err("SFNT font is missing required `name` table".to_owned());
    };
    if t.len() < 6 {
        return Err("Truncated SFNT `name` table header".to_owned());
    }
    let count = u16::from_be_bytes([t[2], t[3]]) as usize;
    let string_offset = u16::from_be_bytes([t[4], t[5]]) as usize;
    if count > 512 || string_offset > t.len() || 6 + count * 12 > string_offset {
        return Err("Invalid SFNT `name` table record layout".to_owned());
    }

    let mut out = Vec::new();
    for r in 0..count {
        let pos = 6 + r * 12;
        let platform_id = u16::from_be_bytes([t[pos], t[pos + 1]]);
        let name_id = u16::from_be_bytes([t[pos + 6], t[pos + 7]]);
        let rec_len = u16::from_be_bytes([t[pos + 8], t[pos + 9]]) as usize;
        let rec_off = u16::from_be_bytes([t[pos + 10], t[pos + 11]]) as usize;
        let Some(start) = string_offset.checked_add(rec_off) else {
            return Err("SFNT `name` string offset overflow".to_owned());
        };
        let Some(end) = start.checked_add(rec_len) else {
            return Err("SFNT `name` string length overflow".to_owned());
        };
        if end > t.len() {
            return Err("SFNT `name` string extends past table end".to_owned());
        }
        let raw = &t[start..end];
        let decoded = if platform_id == 0 || platform_id == 3 {
            let mut u16s = Vec::with_capacity(raw.len() / 2);
            let mut j = 0;
            while j + 1 < raw.len() {
                u16s.push(u16::from_be_bytes([raw[j], raw[j + 1]]));
                j += 2;
            }
            char::decode_utf16(u16s)
                .filter_map(Result::ok)
                .collect::<String>()
        } else {
            raw.iter().map(|&b| b as char).collect::<String>()
        };
        out.push((name_id, decoded));
    }
    Ok(out)
}

/// Builds a fresh format-0 OpenType `name` table registering ONLY `private_family`.
pub fn build_isolated_sfnt_name_table(private_family: &str) -> Vec<u8> {
    let entries: [(u16, &str); 7] = [
        (1, private_family),
        (2, "Regular"),
        (3, private_family),
        (4, private_family),
        (5, "Version 1.0"),
        (6, private_family),
        (16, private_family),
    ];

    let mut records: Vec<(u16, u16, u16, u16, Vec<u8>)> = Vec::with_capacity(entries.len() * 2);
    // Platform 1 (Macintosh Roman, English)
    for &(name_id, val) in &entries {
        records.push((1, 0, 0, name_id, val.as_bytes().to_vec()));
    }
    // Platform 3 (Windows Unicode BMP, en-US)
    for &(name_id, val) in &entries {
        let mut utf16 = Vec::with_capacity(val.len() * 2);
        for cu in val.encode_utf16() {
            utf16.extend_from_slice(&cu.to_be_bytes());
        }
        records.push((3, 1, 0x0409, name_id, utf16));
    }
    records.sort_by_key(|r| (r.0, r.1, r.2, r.3));

    let count = records.len() as u16;
    let string_offset = (6 + records.len() * 12) as u16;
    let mut out = Vec::new();
    out.extend_from_slice(&0u16.to_be_bytes()); // format 0
    out.extend_from_slice(&count.to_be_bytes());
    out.extend_from_slice(&string_offset.to_be_bytes());

    let mut storage = Vec::new();
    for (plat, enc, lang, nid, data) in records {
        let off = storage.len() as u16;
        let len = data.len() as u16;
        out.extend_from_slice(&plat.to_be_bytes());
        out.extend_from_slice(&enc.to_be_bytes());
        out.extend_from_slice(&lang.to_be_bytes());
        out.extend_from_slice(&nid.to_be_bytes());
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(&off.to_be_bytes());
        storage.extend_from_slice(&data);
    }
    out.extend_from_slice(&storage);
    out
}

/// Validates an untrusted SFNT (`ttf`/`otf`) font, rejects fonts declaring any reserved Basecamp
/// chrome or system family name (`Menlo`, `Avenir Next`, etc.), and rewrites its internal `name`
/// table to a unique hash-scoped private family (`lns-<sha256[..12]>`).
pub fn sanitize_and_isolate_font(
    bytes: &[u8],
    expected_sha256: &str,
) -> Result<(Vec<u8>, &'static str, String), String> {
    let Some(ext) = sniff_sfnt_font_extension(bytes) else {
        return Err(
            "Unsupported font container (only raw TTF/OTF SFNT fonts can be isolated from chrome fonts)"
                .to_owned(),
        );
    };
    let existing_names = extract_sfnt_name_strings(bytes)?;
    for (name_id, val) in &existing_names {
        if matches!(name_id, 1 | 3 | 4 | 6 | 16 | 18 | 21) && is_reserved_chrome_font_family(val) {
            return Err(format!(
                "Refused font declaring reserved system/chrome family name in `name` table (nameID {name_id})"
            ));
        }
    }

    let private_family = private_font_family_for_sha(expected_sha256);
    let new_name_bytes = build_isolated_sfnt_name_table(&private_family);

    let num_tables = u16::from_be_bytes([bytes[4], bytes[5]]) as usize;
    let dir_end = 12 + num_tables * 16;
    let mut tables: Vec<([u8; 4], Vec<u8>)> = Vec::with_capacity(num_tables);
    // Every table is copied out, so tables that share bytes would multiply the font: 63 tables
    // over one 4 MiB span made a ~252 MiB copy. Honest tables don't overlap, so the copied tables
    // never add up to more than the font itself.
    let mut seen_tags = std::collections::HashSet::with_capacity(num_tables);
    let mut copied: usize = 0;
    for idx in 0..num_tables {
        let rec = 12 + idx * 16;
        let tag = [bytes[rec], bytes[rec + 1], bytes[rec + 2], bytes[rec + 3]];
        let offset = u32::from_be_bytes([bytes[rec + 8], bytes[rec + 9], bytes[rec + 10], bytes[rec + 11]]) as usize;
        let length = u32::from_be_bytes([bytes[rec + 12], bytes[rec + 13], bytes[rec + 14], bytes[rec + 15]]) as usize;
        if offset < dir_end || offset.saturating_add(length) > bytes.len() {
            return Err("Invalid SFNT table range".to_owned());
        }
        if !seen_tags.insert(tag) {
            return Err("Duplicate SFNT table tag".to_owned());
        }
        if &tag != b"name" {
            copied = copied.saturating_add(length);
            if copied > bytes.len() {
                return Err("SFNT tables overlap: together they are larger than the font".to_owned());
            }
        }
        if &tag == b"name" {
            tables.push((tag, new_name_bytes.clone()));
        } else {
            let mut payload = bytes[offset..offset + length].to_vec();
            if &tag == b"head" && payload.len() >= 12 {
                payload[8..12].fill(0);
            }
            tables.push((tag, payload));
        }
    }
    tables.sort_by_key(|(tag, _)| *tag);

    let n = tables.len() as u16;
    let entry_selector = (n as u32).ilog2() as u16;
    let search_range = (1u16 << entry_selector) * 16;
    let range_shift = n * 16 - search_range;

    let mut out = Vec::with_capacity(bytes.len() + new_name_bytes.len() + 64);
    out.extend_from_slice(&bytes[..4]); // sfntVersion
    out.extend_from_slice(&n.to_be_bytes());
    out.extend_from_slice(&search_range.to_be_bytes());
    out.extend_from_slice(&entry_selector.to_be_bytes());
    out.extend_from_slice(&range_shift.to_be_bytes());

    let mut cur_offset = 12 + tables.len() * 16;
    let mut head_file_offset: Option<usize> = None;
    for (tag, payload) in &tables {
        let checksum = sfnt_table_checksum(payload);
        let len = payload.len() as u32;
        if tag == b"head" && payload.len() >= 12 {
            head_file_offset = Some(cur_offset);
        }
        out.extend_from_slice(tag);
        out.extend_from_slice(&checksum.to_be_bytes());
        out.extend_from_slice(&(cur_offset as u32).to_be_bytes());
        out.extend_from_slice(&len.to_be_bytes());
        let padded = (payload.len() + 3) & !3;
        cur_offset += padded;
    }
    for (_, payload) in &tables {
        out.extend_from_slice(payload);
        while out.len() % 4 != 0 {
            out.push(0);
        }
    }

    if let Some(head_off) = head_file_offset {
        let file_sum = sfnt_table_checksum(&out);
        let adj = 0xB1B0_AFBAu32.wrapping_sub(file_sum);
        out[head_off + 8..head_off + 12].copy_from_slice(&adj.to_be_bytes());
    }

    Ok((out, ext, private_family))
}

#[cfg(test)]
pub(crate) fn build_minimal_sfnt_ttf_for_test(family: &str) -> Vec<u8> {
    let name_table = build_isolated_sfnt_name_table(family);
    let mut head_table = vec![0u8; 54];
    head_table[0..4].copy_from_slice(&[0x00, 0x01, 0x00, 0x00]); // version 1.0
    head_table[12..16].copy_from_slice(&0x5F0F_3CF5u32.to_be_bytes()); // magicNumber

    let tables: [([u8; 4], &[u8]); 2] = [(*b"head", &head_table), (*b"name", &name_table)];
    let n: u16 = 2;
    let entry_selector: u16 = 1;
    let search_range: u16 = 32;
    let range_shift: u16 = 0;

    let mut out = Vec::new();
    out.extend_from_slice(&[0x00, 0x01, 0x00, 0x00]);
    out.extend_from_slice(&n.to_be_bytes());
    out.extend_from_slice(&search_range.to_be_bytes());
    out.extend_from_slice(&entry_selector.to_be_bytes());
    out.extend_from_slice(&range_shift.to_be_bytes());

    let mut cur_offset = 12 + tables.len() * 16;
    let head_offset = cur_offset;
    for (tag, data) in &tables {
        let cs = sfnt_table_checksum(data);
        out.extend_from_slice(tag);
        out.extend_from_slice(&cs.to_be_bytes());
        out.extend_from_slice(&(cur_offset as u32).to_be_bytes());
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        cur_offset += (data.len() + 3) & !3;
    }
    for (_, data) in &tables {
        out.extend_from_slice(data);
        while out.len() % 4 != 0 {
            out.push(0);
        }
    }
    let file_sum = sfnt_table_checksum(&out);
    let adj = 0xB1B0_AFBAu32.wrapping_sub(file_sum);
    out[head_offset + 8..head_offset + 12].copy_from_slice(&adj.to_be_bytes());
    out
}

/// Sniffs raster image magic bytes and returns the canonical lowercase extension.
pub fn sniff_image_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8
        && bytes[0] == 0x89
        && bytes[1] == 0x50
        && bytes[2] == 0x4e
        && bytes[3] == 0x47
    {
        return Some("png");
    }
    if bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff {
        return Some("jpg");
    }
    if bytes.len() >= 6 && &bytes[..4] == b"GIF8" {
        return Some("gif");
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("webp");
    }
    None
}

/// Parses raster image pixel dimensions `(width, height)` from PNG, GIF, JPEG, or WebP headers
/// WITHOUT decompressing pixel buffers (prevents decompression bombs).
pub fn parse_image_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    // PNG: 8-byte signature + 4-byte length + "IHDR" + 4-byte width + 4-byte height
    if bytes.len() >= 24
        && bytes[0..8] == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
        && &bytes[12..16] == b"IHDR"
    {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        return Some((w, h));
    }
    // GIF87a / GIF89a: 6-byte magic + 2-byte LE width + 2-byte LE height
    if bytes.len() >= 10 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
        let w = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
        let h = u16::from_le_bytes([bytes[8], bytes[9]]) as u32;
        return Some((w, h));
    }
    // JPEG: SOI (FF D8) followed by marker segments until SOF*
    if bytes.len() >= 4 && bytes[0] == 0xff && bytes[1] == 0xd8 {
        let mut pos = 2usize;
        while pos + 1 < bytes.len() {
            while pos < bytes.len() && bytes[pos] != 0xff {
                pos += 1;
            }
            while pos < bytes.len() && bytes[pos] == 0xff {
                pos += 1;
            }
            if pos >= bytes.len() {
                break;
            }
            let marker = bytes[pos];
            pos += 1;
            if marker == 0xd9 || marker == 0xda {
                break;
            }
            if matches!(marker, 0x00 | 0x01 | 0xd0..=0xd8) {
                continue;
            }
            if pos + 2 > bytes.len() {
                break;
            }
            let seg_len = u16::from_be_bytes([bytes[pos], bytes[pos + 1]]) as usize;
            if seg_len < 2 || pos + seg_len > bytes.len() {
                break;
            }
            let is_sof = matches!(
                marker,
                0xc0 | 0xc1
                    | 0xc2
                    | 0xc3
                    | 0xc5
                    | 0xc6
                    | 0xc7
                    | 0xc9
                    | 0xca
                    | 0xcb
                    | 0xcd
                    | 0xce
                    | 0xcf
            );
            if is_sof && seg_len >= 7 && pos + 7 <= bytes.len() {
                let h = u16::from_be_bytes([bytes[pos + 3], bytes[pos + 4]]) as u32;
                let w = u16::from_be_bytes([bytes[pos + 5], bytes[pos + 6]]) as u32;
                return Some((w, h));
            }
            pos += seg_len;
        }
        return None;
    }
    // WebP: RIFF .... WEBP (VP8 / VP8L / VP8X)
    if bytes.len() >= 16 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let chunk = &bytes[12..16];
        if chunk == b"VP8 " && bytes.len() >= 30 && bytes[23..26] == [0x9d, 0x01, 0x2a] {
            let w = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3fff) as u32;
            let h = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3fff) as u32;
            return Some((w, h));
        }
        if chunk == b"VP8L" && bytes.len() >= 25 && bytes[20] == 0x2f {
            let bits = u32::from_le_bytes([bytes[21], bytes[22], bytes[23], bytes[24]]);
            let w = (bits & 0x3fff) + 1;
            let h = ((bits >> 14) & 0x3fff) + 1;
            return Some((w, h));
        }
        if chunk == b"VP8X" && bytes.len() >= 30 {
            let w = u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]) + 1;
            let h = u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]) + 1;
            return Some((w, h));
        }
    }
    None
}

/// Validates that a raster image's header parses cleanly and stays within `MAX_IMAGE_DIM` and
/// `MAX_IMAGE_PIXELS` before caching or decoding.
pub fn validate_image_dimensions(bytes: &[u8]) -> Result<(u32, u32), String> {
    let Some((w, h)) = parse_image_dimensions(bytes) else {
        return Err("Unable to parse raster image dimensions from header".to_owned());
    };
    if w == 0 || h == 0 {
        return Err("Image has zero width or height".to_owned());
    }
    if w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM {
        return Err(format!(
            "Image dimensions {w}x{h} exceed maximum allowed {MAX_IMAGE_DIM}x{MAX_IMAGE_DIM}"
        ));
    }
    let pixels = (w as u64).saturating_mul(h as u64);
    if pixels > MAX_IMAGE_PIXELS {
        return Err(format!(
            "Image pixel count {pixels} exceeds maximum allowed {MAX_IMAGE_PIXELS}"
        ));
    }
    Ok((w, h))
}

/// Result of preparing a verified cached raster image for Basecamp 0.4.1's `SandboxImages` API.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SandboxImageOutcome {
    Ok {
        data_url: String,
        mime: &'static str,
        width: u32,
        height: u32,
        bytes: usize,
        converted: bool,
    },
    Unsupported(&'static str),
    TooLarge(&'static str),
    NotFound,
    Corrupt,
}

/// Extracts a strict 64-hex SHA-256 cache key from either a bare 64-hex hash or a cached
/// `file://.../<64-hex>.<ext>` URL. Never reads any filesystem path from `cache_key`.
pub fn extract_cache_sha256_key(cache_key: &str) -> Option<String> {
    let trimmed = cache_key.trim();
    if is_valid_sha256(trimmed) {
        return Some(trimmed.to_ascii_lowercase());
    }
    if trimmed.starts_with("file://")
        && !trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
        && !trimmed.contains("..")
    {
        let last = trimmed.rsplit('/').next()?;
        let (stem, ext) = last.split_once('.')?;
        if (1..=8).contains(&ext.len())
            && ext.bytes().all(|b| b.is_ascii_alphanumeric())
            && is_valid_sha256(stem)
        {
            return Some(stem.to_ascii_lowercase());
        }
    }
    None
}

/// Converts verified raster image bytes into a `data:image/png;base64,...` or
/// `data:image/jpeg;base64,...` URL suitable for Basecamp's `SandboxImages.sourceFor()`.
///
/// - PNG and JPEG pass through unchanged.
/// - WebP and GIF (first frame) are decoded and re-encoded to PNG.
/// - Anything else returns `SandboxImageOutcome::Unsupported("unsupported")`.
/// - Anything exceeding `MAX_IMAGE_DIM` (4096 px), `MAX_IMAGE_PIXELS` (16 Mpx), or
///   `max_compressed_bytes` (6 MiB) before or after conversion returns
///   `SandboxImageOutcome::TooLarge("too large")`.
pub fn convert_image_bytes_for_sandbox(bytes: &[u8]) -> SandboxImageOutcome {
    convert_image_bytes_for_sandbox_with_limit(bytes, MAX_SANDBOX_IMAGE_BYTES)
}

pub(crate) fn convert_image_bytes_for_sandbox_with_limit(
    bytes: &[u8],
    max_compressed_bytes: usize,
) -> SandboxImageOutcome {
    let Some(ext) = sniff_image_extension(bytes) else {
        return SandboxImageOutcome::Unsupported("unsupported");
    };
    let Some((w, h)) = parse_image_dimensions(bytes) else {
        return SandboxImageOutcome::Unsupported("unsupported");
    };
    if w == 0 || h == 0 {
        return SandboxImageOutcome::Unsupported("unsupported");
    }
    if w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM {
        return SandboxImageOutcome::TooLarge("too large");
    }
    let pixels = (w as u64).saturating_mul(h as u64);
    if pixels > MAX_IMAGE_PIXELS {
        return SandboxImageOutcome::TooLarge("too large");
    }

    match ext {
        "png" => {
            if bytes.len() > max_compressed_bytes {
                return SandboxImageOutcome::TooLarge("too large");
            }
            let data_url = format!(
                "data:image/png;base64,{}",
                crate::sanitize::base64_encode(bytes)
            );
            SandboxImageOutcome::Ok {
                data_url,
                mime: "image/png",
                width: w,
                height: h,
                bytes: bytes.len(),
                converted: false,
            }
        }
        "jpg" => {
            if bytes.len() > max_compressed_bytes {
                return SandboxImageOutcome::TooLarge("too large");
            }
            let data_url = format!(
                "data:image/jpeg;base64,{}",
                crate::sanitize::base64_encode(bytes)
            );
            SandboxImageOutcome::Ok {
                data_url,
                mime: "image/jpeg",
                width: w,
                height: h,
                bytes: bytes.len(),
                converted: false,
            }
        }
        "gif" | "webp" => {
            if bytes.len() > MAX_CACHED_FILE_BYTES {
                return SandboxImageOutcome::TooLarge("too large");
            }
            let fmt = if ext == "gif" {
                image::ImageFormat::Gif
            } else {
                image::ImageFormat::WebP
            };
            let Ok(img) = image::load_from_memory_with_format(bytes, fmt) else {
                return SandboxImageOutcome::Unsupported("unsupported");
            };
            let dw = img.width();
            let dh = img.height();
            if dw == 0 || dh == 0 {
                return SandboxImageOutcome::Unsupported("unsupported");
            }
            if dw > MAX_IMAGE_DIM || dh > MAX_IMAGE_DIM {
                return SandboxImageOutcome::TooLarge("too large");
            }
            if (dw as u64).saturating_mul(dh as u64) > MAX_IMAGE_PIXELS {
                return SandboxImageOutcome::TooLarge("too large");
            }
            let mut cursor = std::io::Cursor::new(Vec::new());
            if img.write_to(&mut cursor, image::ImageFormat::Png).is_err() {
                return SandboxImageOutcome::Unsupported("unsupported");
            }
            let png_bytes = cursor.into_inner();
            if png_bytes.len() > max_compressed_bytes {
                return SandboxImageOutcome::TooLarge("too large");
            }
            let data_url = format!(
                "data:image/png;base64,{}",
                crate::sanitize::base64_encode(&png_bytes)
            );
            SandboxImageOutcome::Ok {
                data_url,
                mime: "image/png",
                width: dw,
                height: dh,
                bytes: png_bytes.len(),
                converted: true,
            }
        }
        _ => SandboxImageOutcome::Unsupported("unsupported"),
    }
}

/// Strictly validates and decodes an on-chain LNS `avatar` `data:image/png|jpeg|gif|webp;base64,...`
/// URL before any pixel decoding:
/// - Rejects anything over 12 KiB (`MAX_AVATAR_BYTES`), control characters, or non-data URLs.
/// - Rejects any media type other than `image/png`, `image/jpeg`, `image/gif`, `image/webp`.
/// - Strictly validates standard base64 alphabet and padding before decoding.
/// - Verifies sniffed magic bytes match the declared media type.
/// - Parses header dimensions and rejects anything over 256x256 (`MAX_AVATAR_DIM`).
pub fn decode_and_validate_avatar_data_url(
    raw: &str,
) -> Result<(Vec<u8>, &'static str, u32, u32), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Avatar data URL is empty".to_owned());
    }
    if trimmed.len() > MAX_AVATAR_BYTES {
        return Err(format!(
            "Avatar data URL exceeds maximum allowed {MAX_AVATAR_BYTES} bytes"
        ));
    }
    if !trimmed.is_ascii() || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err("Avatar data URL contains invalid or control characters".to_owned());
    }
    let head_len = trimmed.len().min(48);
    let lower_head = trimmed[..head_len].to_ascii_lowercase();
    let Some(sep_pos) = lower_head.find(";base64,") else {
        return Err(
            "Avatar must be a base64 data:image/png|jpeg|gif|webp URL".to_owned(),
        );
    };
    let expected_ext = match &lower_head[..sep_pos] {
        "data:image/png" => "png",
        "data:image/jpeg" => "jpg",
        "data:image/gif" => "gif",
        "data:image/webp" => "webp",
        _ => {
            return Err(
                "Unsupported avatar media type (only image/png, image/jpeg, image/gif, image/webp allowed)"
                    .to_owned(),
            );
        }
    };
    let b64 = &trimmed[sep_pos + 8..];
    if b64.is_empty() || b64.len() % 4 != 0 {
        return Err("Invalid avatar base64 payload length".to_owned());
    }
    let b64_bytes = b64.as_bytes();
    let mut seen_pad = false;
    let mut pad_count = 0usize;
    for (idx, &b) in b64_bytes.iter().enumerate() {
        if b == b'=' {
            if idx < b64_bytes.len().saturating_sub(2) {
                return Err("Invalid avatar base64 padding position".to_owned());
            }
            seen_pad = true;
            pad_count += 1;
            continue;
        }
        if seen_pad {
            return Err("Invalid avatar base64 trailing data after padding".to_owned());
        }
        let valid_char = b.is_ascii_alphanumeric() || b == b'+' || b == b'/';
        if !valid_char {
            return Err("Invalid character in avatar base64 payload".to_owned());
        }
    }
    if pad_count > 2 {
        return Err("Invalid avatar base64 padding".to_owned());
    }
    let bytes = crate::static_render::base64_decode(b64)
        .map_err(|e| format!("Invalid avatar base64: {e}"))?;
    if bytes.is_empty() || bytes.len() > MAX_AVATAR_BYTES {
        return Err(format!(
            "Decoded avatar payload is empty or exceeds {MAX_AVATAR_BYTES} bytes"
        ));
    }
    let Some(actual_ext) = sniff_image_extension(&bytes) else {
        return Err(
            "Avatar payload is not a valid PNG, JPEG, GIF, or WebP image".to_owned(),
        );
    };
    if actual_ext != expected_ext {
        return Err(format!(
            "Avatar media type mismatch: declared {expected_ext}, sniffed {actual_ext}"
        ));
    }
    let (w, h) = validate_image_dimensions(&bytes)?;
    if w > MAX_AVATAR_DIM || h > MAX_AVATAR_DIM {
        return Err(format!(
            "Avatar dimensions {w}x{h} exceed maximum allowed {MAX_AVATAR_DIM}x{MAX_AVATAR_DIM}"
        ));
    }
    Ok((bytes, actual_ext, w, h))
}

/// Returns true if `bytes` look like a standalone UTF-8 SVG document.
pub fn is_svg_bytes(bytes: &[u8]) -> bool {
    if bytes.is_empty() || bytes.len() > 256 * 1024 {
        return false;
    }
    let head_len = bytes.len().min(1024);
    let head = String::from_utf8_lossy(&bytes[..head_len]);
    let trimmed = head.trim_start_matches('\u{feff}').trim_start();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("<svg") {
        return true;
    }
    if (lower.starts_with("<?xml") || lower.starts_with("<!--")) && lower.contains("<svg") {
        return true;
    }
    false
}

/// Maximum WebVTT caption file size (512 KiB).
pub const MAX_VTT_BYTES: usize = 512 * 1024;

/// Sniffs supported audio/video container magic bytes from the leading header bytes and returns
/// `(canonical_ext, mime_type)`. Rejects HTML, scripts, executables, and unknown formats.
pub fn sniff_media_extension(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() < 4 {
        return None;
    }
    // ISO BMFF (MP4 / M4V / M4A / QuickTime MOV): 4-byte size + "ftyp" + 4-byte major brand
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"M4A " || brand == b"M4B " {
            return Some(("m4a", "audio/mp4"));
        }
        if brand == b"qt  " {
            return Some(("mov", "video/quicktime"));
        }
        // Require ASCII printable major brand
        if brand.iter().all(|b| (0x20..=0x7e).contains(b)) {
            return Some(("mp4", "video/mp4"));
        }
        return None;
    }
    // EBML header (WebM / Matroska)
    if bytes[0..4] == [0x1a, 0x45, 0xdf, 0xa3] {
        return Some(("webm", "video/webm"));
    }
    // Ogg container (Opus / Vorbis / Theora)
    if &bytes[0..4] == b"OggS" {
        let head = &bytes[..bytes.len().min(64)];
        if head.windows(6).any(|w| w == b"theora") || head.windows(4).any(|w| w == b"VP80") {
            return Some(("ogv", "video/ogg"));
        }
        return Some(("ogg", "audio/ogg"));
    }
    // FLAC
    if &bytes[0..4] == b"fLaC" {
        return Some(("flac", "audio/flac"));
    }
    // WAV (RIFF .... WAVE)
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        return Some(("wav", "audio/wav"));
    }
    // MP3: ID3v2 header or MPEG audio frame sync
    if &bytes[0..3] == b"ID3" {
        return Some(("mp3", "audio/mpeg"));
    }
    if bytes[0] == 0xff && (bytes[1] & 0xe0) == 0xe0 && (bytes[1] & 0x06) != 0x00 {
        return Some(("mp3", "audio/mpeg"));
    }
    None
}

/// Validates a WebVTT captions payload (non-empty, <= MAX_VTT_BYTES, valid UTF-8, WEBVTT signature).
pub fn is_valid_webvtt(bytes: &[u8]) -> bool {
    if bytes.is_empty() || bytes.len() > MAX_VTT_BYTES {
        return false;
    }
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let trimmed = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(rest) = trimmed.strip_prefix("WEBVTT") else {
        return false;
    };
    match rest.as_bytes().first().copied() {
        None | Some(b' ') | Some(b'\t') | Some(b'\r') | Some(b'\n') => true,
        _ => false,
    }
}

/// Sniffs a general verified blob's extension from its bytes.
pub fn sniff_blob_extension(bytes: &[u8]) -> &'static str {
    if let Some(ext) = sniff_image_extension(bytes) {
        return ext;
    }
    if let Some(ext) = sniff_font_extension(bytes) {
        return ext;
    }
    if is_svg_bytes(bytes) {
        return "svg";
    }
    let head_len = bytes.len().min(512);
    if let Ok(head) = std::str::from_utf8(&bytes[..head_len]) {
        if is_links_list_text(head) {
            return "links";
        }
        let low = head.trim_start_matches('\u{feff}').trim_start().to_ascii_lowercase();
        if low.starts_with("<!doctype html")
            || low.starts_with("<html")
            || low.starts_with("<head")
            || low.starts_with("<body")
        {
            return "html";
        }
        if low.starts_with('{') {
            return "json";
        }
    }
    "bin"
}

/// Converts a canonical local file path into an RFC 8089 `file://` URL with percent-encoded
/// spaces and reserved characters so Qt Quick `QUrl` loads paths like `Application Support`.
pub fn path_to_file_url(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let normalized = raw.replace('\\', "/");
    let mut encoded = String::with_capacity(normalized.len() + 16);
    for b in normalized.as_bytes() {
        let ch = *b;
        let safe = ch.is_ascii_alphanumeric()
            || matches!(
                ch,
                b'/' | b'-' | b'.' | b'_' | b'~' | b':' | b'+' | b'@' | b'!' | b'$' | b'&'
                    | b'\'' | b'(' | b')' | b'*' | b',' | b';' | b'='
            );
        if safe {
            encoded.push(ch as char);
        } else {
            encoded.push_str(&format!("%{ch:02X}"));
        }
    }
    if encoded.starts_with('/') {
        format!("file://{encoded}")
    } else {
        format!("file:///{encoded}")
    }
}

/// App identifier under `~/Library/Caches/<app id>/lns_browser` on macOS when
/// `--instance-persistence-path` is unavailable.
pub const MACOS_CACHE_APP_ID: &str = "LogosBasecamp";

/// Target OS family for OS-level fallback cache directory selection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CachePlatform {
    MacOs,
    Linux,
    Windows,
}

impl CachePlatform {
    pub const fn current() -> Self {
        #[cfg(target_os = "macos")]
        {
            Self::MacOs
        }
        #[cfg(target_os = "windows")]
        {
            Self::Windows
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            Self::Linux
        }
    }
}

/// Environment and host-argument inputs used to choose the default verified disk cache directory.
#[derive(Debug, Clone, Default)]
pub struct CacheLocationEnv {
    /// Basecamp per-instance module data folder from `--instance-persistence-path`.
    pub instance_persistence_path: Option<PathBuf>,
    pub home: Option<PathBuf>,
    pub xdg_cache_home: Option<PathBuf>,
    pub local_app_data: Option<PathBuf>,
}

impl CacheLocationEnv {
    pub fn from_process() -> Self {
        Self {
            instance_persistence_path: parse_instance_persistence_path(std::env::args_os()),
            home: std::env::var_os("HOME").and_then(|v| parse_safe_base_dir(&v)),
            xdg_cache_home: std::env::var_os("XDG_CACHE_HOME")
                .and_then(|v| parse_safe_base_dir(&v)),
            local_app_data: std::env::var_os("LOCALAPPDATA")
                .and_then(|v| parse_safe_base_dir(&v)),
        }
    }
}

/// Returns true when `path` lies inside a plugin/module install directory
/// (e.g. `<user dir>/plugins/...`, `<user dir>/modules/...`, or a macOS `*.app/Contents/...` bundle).
/// Basecamp 0.4.1 verifies installed app file hashes against their manifests on startup, so the
/// cache must never be placed inside an install tree.
pub fn is_inside_install_dir(path: &Path) -> bool {
    let mut prev_is_app_bundle = false;
    for comp in path.components() {
        if let Component::Normal(os) = comp {
            let Some(s) = os.to_str() else {
                prev_is_app_bundle = false;
                continue;
            };
            let lower = s.to_ascii_lowercase();
            if matches!(lower.as_str(), "plugins" | "modules") {
                return true;
            }
            if prev_is_app_bundle && lower == "contents" {
                return true;
            }
            prev_is_app_bundle = lower.ends_with(".app");
        } else {
            prev_is_app_bundle = false;
        }
    }
    false
}

fn is_safe_segment_name(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('.')
        && !s.chars().any(|c| c.is_control())
        && !matches!(s, "." | "..")
}

fn is_safe_base_dir(path: &Path) -> bool {
    let Some(raw) = path.to_str() else {
        return false;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return false;
    }
    let p = Path::new(trimmed);
    p.is_absolute()
        && !p.components().any(|c| matches!(c, Component::ParentDir))
        && !is_inside_install_dir(p)
}

fn parse_safe_base_dir(raw: &OsStr) -> Option<PathBuf> {
    let s = raw.to_str()?.trim();
    if s.is_empty() {
        return None;
    }
    let p = PathBuf::from(s);
    if is_safe_base_dir(&p) {
        Some(p)
    } else {
        None
    }
}

/// Parses `--instance-persistence-path <dir>` (or `--instance-persistence-path=<dir>`) from
/// `logos_host`'s command-line arguments.
///
/// Basecamp launches each core module via `logos_host --instance-persistence-path
/// <user dir>/module_data/<module>/<id>`. Returns `None` if absent or invalid (empty, relative,
/// contains `..` or control chars, or sits inside a plugin/module install directory).
pub fn parse_instance_persistence_path<I, S>(args: I) -> Option<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut iter = args.into_iter();
    let mut found = None;
    while let Some(arg) = iter.next() {
        let os = arg.as_ref();
        if os == OsStr::new("--instance-persistence-path") {
            if let Some(val) = iter.next() {
                found = parse_safe_base_dir(val.as_ref());
            }
        } else if let Some(s) = os.to_str() {
            if let Some(rest) = s.strip_prefix("--instance-persistence-path=") {
                found = parse_safe_base_dir(OsStr::new(rest));
            }
        }
    }
    found
}

/// Chooses the default writable cache directory outside any install tree:
/// 1. Basecamp's per-instance module data folder (`<instance_persistence_path>/cache`).
/// 2. OS cache fallback:
///    - macOS: `~/Library/Caches/LogosBasecamp/lns_browser`
///    - Linux: `$XDG_CACHE_HOME/lns_browser/cache` or `~/.cache/lns_browser/cache`
///    - Windows: `%LOCALAPPDATA%\lns_browser\cache`
///
/// Never falls back to `/tmp` or any install/plugin directory. Returns `None` if no safe
/// writable location is available (fail closed).
pub fn resolve_default_cache_dir_for_platform(
    env: &CacheLocationEnv,
    platform: CachePlatform,
) -> Option<PathBuf> {
    if let Some(inst) = env.instance_persistence_path.as_deref() {
        if is_safe_base_dir(inst) {
            let candidate = inst.join("cache");
            if !is_inside_install_dir(&candidate) {
                return Some(candidate);
            }
        }
    }
    let candidate = match platform {
        CachePlatform::MacOs => env
            .home
            .as_deref()
            .filter(|p| is_safe_base_dir(p))
            .map(|h| {
                h.join("Library")
                    .join("Caches")
                    .join(MACOS_CACHE_APP_ID)
                    .join("lns_browser")
            }),
        CachePlatform::Linux => env
            .xdg_cache_home
            .as_deref()
            .filter(|p| is_safe_base_dir(p))
            .map(|xdg| xdg.join("lns_browser").join("cache"))
            .or_else(|| {
                env.home
                    .as_deref()
                    .filter(|p| is_safe_base_dir(p))
                    .map(|h| h.join(".cache").join("lns_browser").join("cache"))
            }),
        CachePlatform::Windows => env
            .local_app_data
            .as_deref()
            .filter(|p| is_safe_base_dir(p))
            .map(|local| local.join("lns_browser").join("cache")),
    }?;
    if is_inside_install_dir(&candidate) {
        return None;
    }
    Some(candidate)
}

pub fn resolve_default_cache_dir(env: &CacheLocationEnv) -> Option<PathBuf> {
    resolve_default_cache_dir_for_platform(env, CachePlatform::current())
}

/// Returns the allowed base prefixes for `cache_set_dir`.
/// Includes only this module's per-instance persistence path (if given by `logos_host`) and
/// OS cache roots — never `plugins/`, `modules/`, `Application Support`, `.local/share`,
/// `.config`, or the executable's install directory.
pub fn allowed_cache_roots_for_env(env: &CacheLocationEnv) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(inst) = env.instance_persistence_path.as_deref() {
        if is_safe_base_dir(inst) {
            roots.push(inst.to_path_buf());
        }
    }
    if let Some(home) = env.home.as_deref().filter(|p| is_safe_base_dir(p)) {
        roots.push(home.join("Library").join("Caches"));
        roots.push(home.join(".cache"));
    }
    if let Some(xdg) = env.xdg_cache_home.as_deref().filter(|p| is_safe_base_dir(p)) {
        roots.push(xdg.to_path_buf());
    }
    if let Some(local) = env.local_app_data.as_deref().filter(|p| is_safe_base_dir(p)) {
        roots.push(local.to_path_buf());
    }
    roots
}

/// Validates and creates (if missing) a cache root directory.
/// Rejects relative paths, `..`, control characters, symlinked targets/ancestors, and any path
/// inside a plugin/module install directory.
pub fn validate_and_create_cache_dir(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("Cache directory path is empty or contains control characters".to_owned());
    }
    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err("Cache directory must be an absolute path".to_owned());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Cache directory must not contain '..' traversal".to_owned());
    }
    if is_inside_install_dir(path) {
        return Err(
            "Cache directory must not be inside a plugin or module install directory".to_owned(),
        );
    }
    let projected = normalize_under_existing_ancestor(path)?;
    if is_inside_install_dir(&projected) {
        return Err(
            "Cache directory must not resolve inside a plugin or module install directory"
                .to_owned(),
        );
    }
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err("Cache directory must not be a symlink".to_owned());
        }
        if !meta.file_type().is_dir() {
            return Err("Cache directory path exists and is not a directory".to_owned());
        }
    }
    fs::create_dir_all(path).map_err(|e| format!("Cannot create cache directory: {e}"))?;
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Cannot inspect cache directory: {e}"))?;
    if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
        return Err("Cache directory is a symlink or not a directory".to_owned());
    }
    let canon = fs::canonicalize(path)
        .map_err(|e| format!("Cannot canonicalize cache directory: {e}"))?;
    if is_inside_install_dir(&canon) {
        return Err(
            "Resolved cache directory must not be inside a plugin or module install directory"
                .to_owned(),
        );
    }
    Ok(canon)
}

/// Returns true only when `path` is outside any plugin/module install directory and matches one
/// of the browser's dedicated cache directory shapes:
/// - Basecamp per-instance module data: `.../module_data/<lns_browser_core|lns_browser|lns-browser>/<id>/<cache|asset-cache>`
/// - Dedicated cache subfolder: `.../<lns_browser|lns-browser|lns_browser_core>/<cache|asset-cache>`
/// - OS cache leaf: `.../Caches/<app id>/lns_browser`, `.../Caches/lns_browser`, or `.../.cache/lns_browser`
pub fn is_valid_cache_dir_shape(path: &Path) -> bool {
    if is_inside_install_dir(path) {
        return false;
    }
    let leaf = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
    let parent = path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let grandparent = path
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let great_grandparent = path
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.parent())
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str())
        .unwrap_or("");

    // 1. Basecamp per-instance module data folder: .../module_data/<module>/<instance>/cache
    if matches!(leaf, "cache" | "asset-cache")
        && is_safe_segment_name(parent)
        && matches!(grandparent, "lns_browser_core" | "lns_browser" | "lns-browser")
        && great_grandparent == "module_data"
    {
        return true;
    }

    // 2. Dedicated cache subfolder under an LNS Browser directory (outside install dirs):
    //    e.g. $XDG_CACHE_HOME/lns_browser/cache, ~/.cache/lns_browser/cache, %LOCALAPPDATA%\lns_browser\cache
    if matches!(leaf, "cache" | "asset-cache")
        && matches!(parent, "lns_browser" | "lns-browser" | "lns_browser_core")
    {
        return true;
    }

    // 3. OS cache folder leaf directly under Caches / .cache:
    //    e.g. ~/Library/Caches/<app id>/lns_browser, ~/Library/Caches/lns_browser, ~/.cache/lns_browser
    if leaf == "lns_browser" {
        let parent_lower = parent.to_ascii_lowercase();
        let gp_lower = grandparent.to_ascii_lowercase();
        if matches!(parent_lower.as_str(), ".cache" | "caches") {
            return true;
        }
        if is_safe_segment_name(parent) && matches!(gp_lower.as_str(), ".cache" | "caches") {
            return true;
        }
    }

    false
}

fn normalize_under_existing_ancestor(path: &Path) -> Result<PathBuf, String> {
    let mut tail: Vec<OsString> = Vec::new();
    let mut cur = path;
    loop {
        match fs::symlink_metadata(cur) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err("Cache directory path must not be a symlink".to_owned());
                }
                let mut canon = fs::canonicalize(cur)
                    .map_err(|e| format!("Cannot canonicalize path ancestor: {e}"))?;
                for comp in tail.into_iter().rev() {
                    canon.push(comp);
                }
                return Ok(canon);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let Some(name) = cur.file_name() else {
                    return Err("Cache directory ancestor does not exist".to_owned());
                };
                tail.push(name.to_os_string());
                let Some(parent) = cur.parent() else {
                    return Err("Cache directory ancestor does not exist".to_owned());
                };
                cur = parent;
            }
            Err(e) => return Err(format!("Cannot inspect cache directory path: {e}")),
        }
    }
}

/// Confines `cache_set_dir` strictly to an allowed LNS Browser cache directory outside any
/// plugin/module install tree, under one of `allowed_roots`.
pub fn validate_and_create_confined_cache_dir(
    raw: &str,
    allowed_roots: &[PathBuf],
) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("Cache directory path is empty or contains control characters".to_owned());
    }
    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err("Cache directory must be an absolute path".to_owned());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Cache directory must not contain '..' traversal".to_owned());
    }
    if is_inside_install_dir(path) {
        return Err(
            "Cache directory must not be inside a plugin or module install directory".to_owned(),
        );
    }
    if !is_valid_cache_dir_shape(path) {
        return Err(
            "Cache directory must match an allowed LNS Browser cache location (module_data or OS cache folder)"
                .to_owned(),
        );
    }
    if allowed_roots.is_empty() {
        return Err("No allowed cache root prefixes are available".to_owned());
    }
    let projected = normalize_under_existing_ancestor(path)?;
    if is_inside_install_dir(&projected) {
        return Err(
            "Cache directory must not resolve inside a plugin or module install directory"
                .to_owned(),
        );
    }
    let mut allowed = false;
    for root in allowed_roots {
        if let Ok(norm_root) = normalize_under_existing_ancestor(root) {
            if projected.starts_with(&norm_root) {
                allowed = true;
                break;
            }
        }
    }
    if !allowed {
        return Err("Cache directory is outside the allowed cache folder".to_owned());
    }
    let canon = validate_and_create_cache_dir(trimmed)?;
    if !is_valid_cache_dir_shape(&canon) {
        return Err("Resolved cache directory does not match an allowed cache folder".to_owned());
    }
    let mut still_allowed = false;
    for root in allowed_roots {
        if let Ok(norm_root) = normalize_under_existing_ancestor(root) {
            if canon.starts_with(&norm_root) {
                still_allowed = true;
                break;
            }
        }
    }
    if !still_allowed {
        return Err("Resolved cache directory escapes allowed cache folder".to_owned());
    }
    Ok(canon)
}

/// Resolves a single relative cache entry filename strictly inside `root`.
/// Rejects `..`, `.`, absolute paths, path separators, dotfiles, control chars, and symlinks.
pub fn resolve_cache_entry_path(root: &Path, relative_name: &str) -> Result<PathBuf, String> {
    let trimmed = relative_name.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Cache entry name is empty or contains invalid characters".to_owned());
    }
    if trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || trimmed.contains('/')
        || trimmed.contains('\\')
    {
        return Err("Cache entry name must be a single filename without path separators".to_owned());
    }
    if trimmed.starts_with('.') {
        return Err("Cache entry name must not start with '.'".to_owned());
    }
    let rel = Path::new(trimmed);
    if rel.is_absolute() {
        return Err("Cache entry path must not be absolute".to_owned());
    }
    let comps: Vec<Component<'_>> = rel.components().collect();
    if comps.len() != 1 || !matches!(comps[0], Component::Normal(_)) {
        return Err("Cache entry path must be a single normal component".to_owned());
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err("Cache entry name contains forbidden characters".to_owned());
    }

    let root_meta = fs::symlink_metadata(root)
        .map_err(|e| format!("Cache root directory unavailable: {e}"))?;
    if root_meta.file_type().is_symlink() || !root_meta.file_type().is_dir() {
        return Err("Cache root directory is a symlink or not a directory".to_owned());
    }
    let canon_root = fs::canonicalize(root)
        .map_err(|e| format!("Cannot canonicalize cache root directory: {e}"))?;
    let candidate = canon_root.join(trimmed);

    match fs::symlink_metadata(&candidate) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("Refused to follow symlink inside cache directory".to_owned());
            }
            if !meta.file_type().is_file() {
                return Err("Cache entry target is not a regular file".to_owned());
            }
            let canon_target = fs::canonicalize(&candidate)
                .map_err(|e| format!("Cannot canonicalize cache entry: {e}"))?;
            if canon_target.parent() != Some(canon_root.as_path()) {
                return Err("Cache entry escapes cache directory".to_owned());
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Cannot inspect cache entry: {e}")),
    }

    Ok(candidate)
}

pub struct VerifiedDiskCache {
    root: Option<PathBuf>,
    max_bytes: u64,
    seq: AtomicU64,
    mem_cache: HashMap<String, (Vec<u8>, String, PathBuf)>, // sha256 -> (bytes, ext, path)
    mem_bytes: usize,
    verified_pdf_cids: HashMap<String, String>, // cid -> verified pdf sha256
    pdf_page_counts: HashMap<String, u32>,      // pdf sha256 -> total pages
}

impl VerifiedDiskCache {
    pub fn new(root_dir: &Path) -> Result<Self, String> {
        Self::with_max_bytes(root_dir, DEFAULT_MAX_CACHE_BYTES)
    }

    pub fn with_max_bytes(root_dir: &Path, max_bytes: u64) -> Result<Self, String> {
        let canon = validate_and_create_cache_dir(&root_dir.to_string_lossy())?;
        Ok(Self {
            root: Some(canon),
            max_bytes: max_bytes.max(1),
            seq: AtomicU64::new(1),
            mem_cache: HashMap::new(),
            mem_bytes: 0,
            verified_pdf_cids: HashMap::new(),
            pdf_page_counts: HashMap::new(),
        })
    }

    pub fn unconfigured() -> Self {
        Self {
            root: None,
            max_bytes: DEFAULT_MAX_CACHE_BYTES,
            seq: AtomicU64::new(1),
            mem_cache: HashMap::new(),
            mem_bytes: 0,
            verified_pdf_cids: HashMap::new(),
            pdf_page_counts: HashMap::new(),
        }
    }

    pub fn set_dir_confined(
        &mut self,
        raw_dir: &str,
        allowed_roots: &[PathBuf],
    ) -> Result<PathBuf, String> {
        let canon = validate_and_create_confined_cache_dir(raw_dir, allowed_roots)?;
        self.root = Some(canon.clone());
        self.mem_cache.clear();
        self.mem_bytes = 0;
        self.verified_pdf_cids.clear();
        self.pdf_page_counts.clear();
        Ok(canon)
    }

    pub fn remember_verified_pdf_cid(&mut self, cid: &str, sha256: &str) {
        if self.verified_pdf_cids.len() >= 128 {
            self.verified_pdf_cids.clear();
        }
        self.verified_pdf_cids
            .insert(cid.trim().to_owned(), sha256.trim().to_ascii_lowercase());
    }

    pub fn verified_pdf_cid_sha256(&self, cid: &str) -> Option<&str> {
        self.verified_pdf_cids.get(cid.trim()).map(String::as_str)
    }

    pub fn remember_pdf_page_count(&mut self, sha256: &str, pages: u32) {
        if self.pdf_page_counts.len() >= 128 {
            self.pdf_page_counts.clear();
        }
        self.pdf_page_counts
            .insert(sha256.trim().to_ascii_lowercase(), pages);
    }

    pub fn pdf_page_count(&self, sha256: &str) -> Option<u32> {
        self.pdf_page_counts
            .get(&sha256.trim().to_ascii_lowercase())
            .copied()
    }

    pub fn root_dir(&self) -> Option<&Path> {
        self.root.as_deref()
    }

    pub fn max_bytes(&self) -> u64 {
        self.max_bytes
    }

    fn require_root(&self) -> Result<&Path, String> {
        self.root
            .as_deref()
            .ok_or_else(|| "Cache directory is not configured".to_owned())
    }

    /// Allocates a private non-existing staging file path inside the plugin cache directory
    /// for hashing downloads BEFORE anything is written to `~/Downloads`.
    pub fn allocate_download_staging_path(&self) -> Result<PathBuf, String> {
        let root = self.require_root()?;
        let n = self.seq.fetch_add(1, Ordering::Relaxed);
        let name = format!("dl-stage-{}-{n}.part", std::process::id());
        resolve_cache_entry_path(root, &name)
    }

    /// Verifies that `staging_path` is a regular non-symlink `.part` file strictly inside the
    /// plugin cache root directory.
    pub fn validate_staging_path(&self, staging_path: &Path) -> Result<PathBuf, String> {
        let root = self.require_root()?;
        let fname = staging_path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| "Invalid download staging filename".to_owned())?;
        if !fname.starts_with("dl-stage-") || !fname.ends_with(".part") {
            return Err("Download staging path is not a private staging file".to_owned());
        }
        let resolved = resolve_cache_entry_path(root, fname)?;
        let meta = fs::symlink_metadata(&resolved)
            .map_err(|e| format!("Staged download file does not exist: {e}"))?;
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return Err("Staged download target is not a regular file".to_owned());
        }
        Ok(resolved)
    }

    /// Allocates a private non-existing staging file path inside the plugin cache directory
    /// for verifying tapped video/audio/caption files BEFORE playback.
    pub fn allocate_media_staging_path(&self) -> Result<PathBuf, String> {
        let root = self.require_root()?;
        let n = self.seq.fetch_add(1, Ordering::Relaxed);
        let name = format!("media-stage-{}-{n}.part", std::process::id());
        resolve_cache_entry_path(root, &name)
    }

    /// Verifies that `staging_path` is a regular non-symlink `media-stage-*.part` file strictly
    /// inside the plugin cache root directory.
    pub fn validate_media_staging_path(&self, staging_path: &Path) -> Result<PathBuf, String> {
        let root = self.require_root()?;
        let fname = staging_path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| "Invalid media staging filename".to_owned())?;
        if !fname.starts_with("media-stage-") || !fname.ends_with(".part") {
            return Err("Media staging path is not a private staging file".to_owned());
        }
        let resolved = resolve_cache_entry_path(root, fname)?;
        let meta = fs::symlink_metadata(&resolved)
            .map_err(|e| format!("Staged media file does not exist: {e}"))?;
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return Err("Staged media target is not a regular file".to_owned());
        }
        Ok(resolved)
    }

    fn atomic_write_inside_root(
        &self,
        root: &Path,
        target: &Path,
        bytes: &[u8],
    ) -> Result<(), String> {
        let n = self.seq.fetch_add(1, Ordering::Relaxed);
        let tmp_name = format!("tmp-{}-{n}.part", std::process::id());
        let tmp_path = resolve_cache_entry_path(root, &tmp_name)?;
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("Cannot create cache temp file: {e}"))?;
        if let Err(e) = file.write_all(bytes).and_then(|_| file.flush()) {
            drop(file);
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Cannot write cache temp file: {e}"));
        }
        drop(file);
        // Re-check target is not a symlink right before rename
        if let Ok(meta) = fs::symlink_metadata(target) {
            if meta.file_type().is_symlink() {
                let _ = fs::remove_file(&tmp_path);
                return Err("Refused to overwrite symlink inside cache directory".to_owned());
            }
        }
        if let Err(e) = fs::rename(&tmp_path, target) {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Cannot finalize cache file: {e}"));
        }
        Ok(())
    }

    fn read_regular_capped(path: &Path) -> Result<Vec<u8>, String> {
        Self::read_regular_capped_limit(path, MAX_CACHED_FILE_BYTES)
    }

    fn read_regular_capped_limit(path: &Path, max_bytes: usize) -> Result<Vec<u8>, String> {
        let meta = fs::symlink_metadata(path)
            .map_err(|e| format!("Cannot inspect cached file: {e}"))?;
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return Err("Cached file is a symlink or not a regular file".to_owned());
        }
        if meta.len() > max_bytes as u64 {
            return Err("Cached file exceeds size cap".to_owned());
        }
        let mut file =
            fs::File::open(path).map_err(|e| format!("Cannot open cached file: {e}"))?;
        let mut out = Vec::with_capacity(meta.len() as usize);
        file.take((max_bytes + 1) as u64)
            .read_to_end(&mut out)
            .map_err(|e| format!("Cannot read cached file: {e}"))?;
        if out.len() > max_bytes {
            return Err("Cached file exceeds size cap".to_owned());
        }
        Ok(out)
    }

    fn insert_mem(&mut self, sha: &str, ext: &str, path: PathBuf, bytes: Vec<u8>) {
        if bytes.len() > MAX_MEM_CACHE_BYTES / 4 {
            return;
        }
        if let Some((old, _, _)) = self.mem_cache.remove(sha) {
            self.mem_bytes = self.mem_bytes.saturating_sub(old.len());
        }
        while self.mem_cache.len() >= MAX_MEM_CACHE_ENTRIES
            || self.mem_bytes + bytes.len() > MAX_MEM_CACHE_BYTES
        {
            let Some(k) = self.mem_cache.keys().next().cloned() else {
                break;
            };
            if let Some((evicted, _, _)) = self.mem_cache.remove(&k) {
                self.mem_bytes = self.mem_bytes.saturating_sub(evicted.len());
            }
        }
        self.mem_bytes += bytes.len();
        self.mem_cache
            .insert(sha.to_owned(), (bytes, ext.to_owned(), path));
    }

    fn remove_from_mem(&mut self, sha: &str) {
        if let Some((old, _, _)) = self.mem_cache.remove(sha) {
            self.mem_bytes = self.mem_bytes.saturating_sub(old.len());
        }
    }

    /// Writes verified bytes to `<cache_dir>/<sha256>.<ext>` ONLY after checking that
    /// `expected_sha256` is a valid 64-hex hash matching `sha256(bytes)`, that the sniffed
    /// file type matches `kind`, and (for images) that header pixel dimensions are safe.
    /// Cache entries are keyed strictly by content hash (never by CID).
    pub fn put_verified(
        &mut self,
        bytes: &[u8],
        expected_sha256: &str,
        kind: AssetKind,
        _cid: Option<&str>,
    ) -> Result<CachedAsset, String> {
        let root = self.require_root()?.to_path_buf();
        if bytes.is_empty() || bytes.len() > MAX_CACHED_FILE_BYTES {
            return Err("Payload is empty or exceeds maximum cached file size".to_owned());
        }
        let exp = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp) {
            return Err("Unverified bytes refused: valid 64-hex expected_sha256 is required".to_owned());
        }
        let actual = sha256_hex(bytes);
        if actual != exp {
            return Err(format!(
                "SHA-256 mismatch: expected {exp}, got {actual} (refused to write unverified bytes)"
            ));
        }

        let mut font_isolated: Option<(Vec<u8>, String)> = None;
        let mut img_dims: Option<(u32, u32)> = None;

        let ext = match kind {
            AssetKind::Image => {
                let ext = sniff_image_extension(bytes)
                    .ok_or_else(|| "Unrecognized raster image format (expected PNG, JPEG, GIF, or WebP)".to_owned())?;
                let dims = validate_image_dimensions(bytes)?;
                img_dims = Some(dims);
                ext
            }
            AssetKind::Font => {
                let (isolated_bytes, ext, private_family) =
                    sanitize_and_isolate_font(bytes, &actual)?;
                font_isolated = Some((isolated_bytes, private_family));
                ext
            }
            AssetKind::Blob => sniff_blob_extension(bytes),
        };

        let filename = format!("{actual}.{ext}");
        let target = resolve_cache_entry_path(&root, &filename)?;

        let mut already_valid = false;
        if target.exists() {
            match Self::read_regular_capped(&target) {
                Ok(existing) if sha256_hex(&existing) == actual => {
                    already_valid = true;
                }
                _ => {
                    let _ = fs::remove_file(&target);
                }
            }
        }
        if !already_valid {
            self.atomic_write_inside_root(&root, &target, bytes)?;
        }

        let (served_path, font_family) = if let Some((isolated_bytes, private_family)) = font_isolated
        {
            let iso_name = format!("isolated-{actual}.{ext}");
            let iso_target = resolve_cache_entry_path(&root, &iso_name)?;
            let iso_ok = iso_target.exists()
                && Self::read_regular_capped(&iso_target)
                    .map(|existing| existing == isolated_bytes)
                    .unwrap_or(false);
            if !iso_ok {
                let _ = fs::remove_file(&iso_target);
                self.atomic_write_inside_root(&root, &iso_target, &isolated_bytes)?;
            }
            (iso_target, Some(private_family))
        } else {
            (target.clone(), None)
        };

        let keep_secondary = if served_path != target {
            Some(served_path.as_path())
        } else {
            None
        };
        self.enforce_size_cap(&root, &target, keep_secondary);
        self.insert_mem(&actual, ext, target.clone(), bytes.to_vec());

        let file_url = path_to_file_url(&served_path);
        Ok(CachedAsset {
            sha256: actual,
            ext: ext.to_owned(),
            path: target,
            file_url,
            font_family,
            width: img_dims.map(|d| d.0),
            height: img_dims.map(|d| d.1),
        })
    }

    /// Decodes, validates (<= 12 KiB, png/jpeg/gif/webp, header dims <= 256x256), and caches
    /// an on-chain LNS `avatar` data URL into the verified SHA-256 disk cache.
    pub fn put_verified_avatar_data_url(&mut self, data_url: &str) -> Result<CachedAsset, String> {
        let (bytes, _ext, w, h) = decode_and_validate_avatar_data_url(data_url)?;
        let sha = sha256_hex(&bytes);
        let mut cached = self.put_verified(&bytes, &sha, AssetKind::Image, None)?;
        cached.width = Some(w);
        cached.height = Some(h);
        Ok(cached)
    }

    /// Looks up a cached file strictly by 64-hex `expected_sha256` (NEVER by CID alone),
    /// re-verifies the SHA-256 of the bytes on every read, and deletes & reports `Corrupt` on mismatch.
    pub fn get_verified(
        &mut self,
        expected_sha256: &str,
        _cid: Option<&str>,
        kind: AssetKind,
    ) -> CacheReadOutcome {
        let Some(root) = self.root.clone() else {
            return CacheReadOutcome::Miss;
        };

        let target_sha = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&target_sha) {
            return CacheReadOutcome::Miss;
        }

        // 1. Check in-memory cache first, verifying disk file still exists & hash matches
        if let Some((mem_bytes, mem_ext, mem_path)) = self.mem_cache.get(&target_sha).cloned() {
            if kind.allowed_extensions().contains(&mem_ext.as_str()) {
                let fname = format!("{target_sha}.{mem_ext}");
                if let Ok(resolved) = resolve_cache_entry_path(&root, &fname) {
                    if resolved == mem_path && resolved.exists() {
                        // Re-check disk file bytes so external tampering is always caught
                        match Self::read_regular_capped(&resolved) {
                            Ok(disk_bytes) => {
                                let actual = sha256_hex(&disk_bytes);
                                if actual != target_sha || disk_bytes != mem_bytes {
                                    let _ = fs::remove_file(&resolved);
                                    self.remove_from_mem(&target_sha);
                                    return CacheReadOutcome::Corrupt;
                                }
                                if kind == AssetKind::Image {
                                    let Ok((w, h)) = validate_image_dimensions(&disk_bytes) else {
                                        let _ = fs::remove_file(&resolved);
                                        self.remove_from_mem(&target_sha);
                                        return CacheReadOutcome::Corrupt;
                                    };
                                    return CacheReadOutcome::Hit {
                                        bytes: disk_bytes,
                                        sha256: actual,
                                        ext: mem_ext,
                                        file_url: path_to_file_url(&resolved),
                                        font_family: None,
                                        width: Some(w),
                                        height: Some(h),
                                    };
                                }
                                if kind == AssetKind::Font {
                                    let Ok((iso_bytes, iso_ext, priv_fam)) =
                                        sanitize_and_isolate_font(&disk_bytes, &actual)
                                    else {
                                        let _ = fs::remove_file(&resolved);
                                        self.remove_from_mem(&target_sha);
                                        return CacheReadOutcome::Corrupt;
                                    };
                                    let iso_name = format!("isolated-{actual}.{iso_ext}");
                                    let Ok(iso_path) = resolve_cache_entry_path(&root, &iso_name) else {
                                        return CacheReadOutcome::Corrupt;
                                    };
                                    let iso_ok = iso_path.exists()
                                        && Self::read_regular_capped(&iso_path)
                                            .map(|b| b == iso_bytes)
                                            .unwrap_or(false);
                                    if !iso_ok {
                                        let _ = fs::remove_file(&iso_path);
                                        if self
                                            .atomic_write_inside_root(&root, &iso_path, &iso_bytes)
                                            .is_err()
                                        {
                                            return CacheReadOutcome::Corrupt;
                                        }
                                    }
                                    return CacheReadOutcome::Hit {
                                        bytes: disk_bytes,
                                        sha256: actual,
                                        ext: mem_ext,
                                        file_url: path_to_file_url(&iso_path),
                                        font_family: Some(priv_fam),
                                        width: None,
                                        height: None,
                                    };
                                }
                                return CacheReadOutcome::Hit {
                                    bytes: disk_bytes,
                                    sha256: actual,
                                    ext: mem_ext,
                                    file_url: path_to_file_url(&resolved),
                                    font_family: None,
                                    width: None,
                                    height: None,
                                };
                            }
                            Err(_) => {
                                self.remove_from_mem(&target_sha);
                                return CacheReadOutcome::Corrupt;
                            }
                        }
                    }
                }
            }
        }

        // 2. Scan disk cache for `<target_sha>.<ext>` across allowed extensions for `kind`
        for &ext in kind.allowed_extensions() {
            let fname = format!("{target_sha}.{ext}");
            let candidate = root.join(&fname);
            match fs::symlink_metadata(&candidate) {
                Ok(meta) => {
                    if meta.file_type().is_symlink() {
                        // Never follow symlinks inside the cache folder
                        return CacheReadOutcome::Corrupt;
                    }
                    let Ok(resolved) = resolve_cache_entry_path(&root, &fname) else {
                        return CacheReadOutcome::Corrupt;
                    };
                    let Ok(bytes) = Self::read_regular_capped(&resolved) else {
                        let _ = fs::remove_file(&resolved);
                        self.remove_from_mem(&target_sha);
                        return CacheReadOutcome::Corrupt;
                    };
                    let actual = sha256_hex(&bytes);
                    if actual != target_sha {
                        let _ = fs::remove_file(&resolved);
                        self.remove_from_mem(&target_sha);
                        return CacheReadOutcome::Corrupt;
                    }
                    match kind {
                        AssetKind::Image => {
                            if sniff_image_extension(&bytes) != Some(ext) {
                                let _ = fs::remove_file(&resolved);
                                self.remove_from_mem(&target_sha);
                                return CacheReadOutcome::Corrupt;
                            }
                            let Ok((w, h)) = validate_image_dimensions(&bytes) else {
                                let _ = fs::remove_file(&resolved);
                                self.remove_from_mem(&target_sha);
                                return CacheReadOutcome::Corrupt;
                            };
                            let file_url = path_to_file_url(&resolved);
                            self.insert_mem(&actual, ext, resolved, bytes.clone());
                            return CacheReadOutcome::Hit {
                                bytes,
                                sha256: actual,
                                ext: ext.to_owned(),
                                file_url,
                                font_family: None,
                                width: Some(w),
                                height: Some(h),
                            };
                        }
                        AssetKind::Font => {
                            let Ok((iso_bytes, iso_ext, priv_fam)) =
                                sanitize_and_isolate_font(&bytes, &actual)
                            else {
                                let _ = fs::remove_file(&resolved);
                                self.remove_from_mem(&target_sha);
                                return CacheReadOutcome::Corrupt;
                            };
                            if iso_ext != ext {
                                let _ = fs::remove_file(&resolved);
                                self.remove_from_mem(&target_sha);
                                return CacheReadOutcome::Corrupt;
                            }
                            let iso_name = format!("isolated-{actual}.{ext}");
                            let Ok(iso_path) = resolve_cache_entry_path(&root, &iso_name) else {
                                return CacheReadOutcome::Corrupt;
                            };
                            let iso_ok = iso_path.exists()
                                && Self::read_regular_capped(&iso_path)
                                    .map(|b| b == iso_bytes)
                                    .unwrap_or(false);
                            if !iso_ok {
                                let _ = fs::remove_file(&iso_path);
                                if self
                                    .atomic_write_inside_root(&root, &iso_path, &iso_bytes)
                                    .is_err()
                                {
                                    return CacheReadOutcome::Corrupt;
                                }
                            }
                            let file_url = path_to_file_url(&iso_path);
                            self.insert_mem(&actual, ext, resolved, bytes.clone());
                            return CacheReadOutcome::Hit {
                                bytes,
                                sha256: actual,
                                ext: ext.to_owned(),
                                file_url,
                                font_family: Some(priv_fam),
                                width: None,
                                height: None,
                            };
                        }
                        AssetKind::Blob => {
                            let file_url = path_to_file_url(&resolved);
                            self.insert_mem(&actual, ext, resolved, bytes.clone());
                            return CacheReadOutcome::Hit {
                                bytes,
                                sha256: actual,
                                ext: ext.to_owned(),
                                file_url,
                                font_family: None,
                                width: None,
                                height: None,
                            };
                        }
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => continue,
            }
        }

        CacheReadOutcome::Miss
    }

    /// Reads a cached image strictly by its 64-hex SHA-256 cache key (or extracts the 64-hex key
    /// from a cached `file://.../<sha256>.<ext>` URL), re-verifies the SHA-256 on disk, and
    /// prepares a `data:image/png;base64,...` or `data:image/jpeg;base64,...` URL for Basecamp
    /// 0.4.1's `SandboxImages` API. Corrupted files are deleted and refused (`Corrupt`).
    pub fn get_verified_image_data_url(&mut self, cache_key: &str) -> SandboxImageOutcome {
        let Some(sha) = extract_cache_sha256_key(cache_key) else {
            return SandboxImageOutcome::NotFound;
        };
        match self.get_verified(&sha, None, AssetKind::Image) {
            CacheReadOutcome::Hit { bytes, .. } => convert_image_bytes_for_sandbox(&bytes),
            CacheReadOutcome::Corrupt => SandboxImageOutcome::Corrupt,
            CacheReadOutcome::Miss => match self.get_verified(&sha, None, AssetKind::Blob) {
                CacheReadOutcome::Hit { bytes, .. } => convert_image_bytes_for_sandbox(&bytes),
                CacheReadOutcome::Corrupt => SandboxImageOutcome::Corrupt,
                CacheReadOutcome::Miss => SandboxImageOutcome::NotFound,
            },
        }
    }

    /// Serves a verified hit from cache, or discards a corrupted entry and refetches via `fetch_fn`.
    /// Returns `(bytes, asset, was_cache_hit)`.
    pub fn get_or_fetch_verified<F>(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        kind: AssetKind,
        mut fetch_fn: F,
    ) -> Result<(Vec<u8>, CachedAsset, bool), String>
    where
        F: FnMut(&str) -> Result<Vec<u8>, String>,
    {
        match self.get_verified(expected_sha256, Some(cid), kind) {
            CacheReadOutcome::Hit {
                bytes,
                sha256,
                ext,
                file_url,
                font_family,
                width,
                height,
            } => {
                let root = self.require_root()?;
                let path = resolve_cache_entry_path(root, &format!("{sha256}.{ext}"))?;
                Ok((
                    bytes,
                    CachedAsset {
                        sha256,
                        ext,
                        path,
                        file_url,
                        font_family,
                        width,
                        height,
                    },
                    true,
                ))
            }
            CacheReadOutcome::Miss | CacheReadOutcome::Corrupt => {
                let bytes = fetch_fn(cid)?;
                let asset = self.put_verified(&bytes, expected_sha256, kind, Some(cid))?;
                Ok((bytes, asset, false))
            }
        }
    }

    /// Stores verified `lez-chunk` STORED bytes (the file in version 1 / encoding 0, the zstd
    /// stream in version 2 encoding 1) keyed strictly by their 64-hex Merkle `root`
    /// (`lezchunk-<root>.bin`), re-verifying size and Merkle root before writing.
    pub fn put_verified_lez_chunk(
        &mut self,
        bytes: &[u8],
        expected_root: &str,
        piece_size: u32,
    ) -> Result<PathBuf, String> {
        let root_dir = self.require_root()?.to_path_buf();
        if bytes.is_empty() || (bytes.len() as u64) > crate::lez_chunk::MAX_BROWSER_FILE_BYTES {
            return Err("lez-chunk payload is empty or exceeds the 128 MiB cache limit".to_owned());
        }
        let root_hex = expected_root.trim().to_ascii_lowercase();
        let root_arr = crate::lez_chunk::hex_decode_32(&root_hex)?;
        crate::lez_chunk::verify_cached_bytes(bytes, &root_arr, bytes.len() as u64, piece_size)?;
        let fname = format!("lezchunk-{root_hex}.bin");
        let target = resolve_cache_entry_path(&root_dir, &fname)?;
        let mut already_valid = false;
        if target.exists() {
            match Self::read_regular_capped_limit(
                &target,
                crate::lez_chunk::MAX_BROWSER_FILE_BYTES as usize,
            ) {
                Ok(existing)
                    if crate::lez_chunk::verify_cached_bytes(
                        &existing,
                        &root_arr,
                        bytes.len() as u64,
                        piece_size,
                    )
                    .is_ok() =>
                {
                    already_valid = true;
                }
                _ => {
                    let _ = fs::remove_file(&target);
                }
            }
        }
        if !already_valid {
            self.atomic_write_inside_root(&root_dir, &target, bytes)?;
        }
        self.enforce_size_cap(&root_dir, &target, None);
        Ok(target)
    }

    /// Reads cached `lez-chunk` STORED bytes by their 64-hex Merkle `root`, re-checking the
    /// stored size and the full Merkle root on disk. Any corruption deletes the file and returns
    /// `None`. The caller decodes them and checks the original size and SHA-256.
    pub fn get_verified_lez_chunk(
        &mut self,
        expected_root: &str,
        expected_total_size: u64,
        piece_size: u32,
    ) -> Option<Vec<u8>> {
        let root_dir = self.root.clone()?;
        if expected_total_size == 0 || expected_total_size > crate::lez_chunk::MAX_BROWSER_FILE_BYTES
        {
            return None;
        }
        let root_hex = expected_root.trim().to_ascii_lowercase();
        let root_arr = crate::lez_chunk::hex_decode_32(&root_hex).ok()?;
        let fname = format!("lezchunk-{root_hex}.bin");
        let candidate = root_dir.join(&fname);
        let meta = match fs::symlink_metadata(&candidate) {
            Ok(m) => m,
            Err(_) => return None,
        };
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return None;
        }
        let Ok(resolved) = resolve_cache_entry_path(&root_dir, &fname) else {
            return None;
        };
        let Ok(bytes) = Self::read_regular_capped_limit(
            &resolved,
            crate::lez_chunk::MAX_BROWSER_FILE_BYTES as usize,
        ) else {
            let _ = fs::remove_file(&resolved);
            return None;
        };
        if crate::lez_chunk::verify_cached_bytes(
            &bytes,
            &root_arr,
            expected_total_size,
            piece_size,
        )
        .is_err()
        {
            let _ = fs::remove_file(&resolved);
            return None;
        }
        Some(bytes)
    }

    /// Returns the validated writable cache root directory (guaranteed outside any install dir).
    pub fn cache_root_dir(&self) -> Result<PathBuf, String> {
        let root = self.require_root()?.to_path_buf();
        if is_inside_install_dir(&root) {
            return Err("Cache directory must not be inside an install directory".to_owned());
        }
        Ok(root)
    }

    /// Stores verified PDF bytes (up to `MAX_BROWSER_FILE_BYTES`, starting with `%PDF-`) keyed by
    /// their 64-hex SHA-256 (`pdf-src-<sha256>.pdf`) inside the validated cache root (never inside
    /// an install folder). Re-verifies SHA-256 before writing.
    pub fn put_verified_pdf(
        &mut self,
        bytes: &[u8],
        expected_sha256: &str,
    ) -> Result<PathBuf, String> {
        let root_dir = self.cache_root_dir()?;
        if bytes.is_empty() || (bytes.len() as u64) > crate::lez_chunk::MAX_BROWSER_FILE_BYTES {
            return Err("PDF payload is empty or exceeds the 128 MiB limit".to_owned());
        }
        if !bytes.starts_with(b"%PDF-") {
            return Err("Payload is not a valid PDF document (missing %PDF- header)".to_owned());
        }
        let exp = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp) {
            return Err("Refused to cache PDF without a valid 64-hex SHA-256".to_owned());
        }
        let actual = sha256_hex(bytes);
        if actual != exp {
            return Err(format!(
                "PDF SHA-256 mismatch: expected {exp}, got {actual}"
            ));
        }
        let fname = format!("pdf-src-{exp}.pdf");
        let target = resolve_cache_entry_path(&root_dir, &fname)?;
        if target.exists() {
            if self.get_verified_pdf_path(&exp).is_some() {
                return Ok(target);
            }
            let _ = fs::remove_file(&target);
        }
        self.atomic_write_inside_root(&root_dir, &target, bytes)?;
        self.enforce_size_cap(&root_dir, &target, None);
        Ok(target)
    }

    /// Looks up a previously verified PDF file (`pdf-src-<sha256>.pdf`) in the cache root,
    /// streaming its bytes to confirm `%PDF-` header, size `<= 128 MiB`, and exact SHA-256.
    /// Deletes corrupted files and returns `None`.
    pub fn get_verified_pdf_path(&mut self, expected_sha256: &str) -> Option<PathBuf> {
        let root_dir = self.cache_root_dir().ok()?;
        let exp = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp) {
            return None;
        }
        let fname = format!("pdf-src-{exp}.pdf");
        let resolved = resolve_cache_entry_path(&root_dir, &fname).ok()?;
        let meta = fs::symlink_metadata(&resolved).ok()?;
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return None;
        }
        if meta.len() < 5 || meta.len() > crate::lez_chunk::MAX_BROWSER_FILE_BYTES {
            let _ = fs::remove_file(&resolved);
            return None;
        }
        let mut f = fs::File::open(&resolved).ok()?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        let mut head = [0u8; 5];
        let mut head_filled = 0usize;
        let mut total: u64 = 0;
        loop {
            let n = match f.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(_) => return None,
            };
            if head_filled < 5 {
                let take = (5 - head_filled).min(n);
                head[head_filled..head_filled + take].copy_from_slice(&buf[..take]);
                head_filled += take;
            }
            total = total.saturating_add(n as u64);
            if total > crate::lez_chunk::MAX_BROWSER_FILE_BYTES {
                let _ = fs::remove_file(&resolved);
                return None;
            }
            hasher.update(&buf[..n]);
        }
        if head_filled < 5 || &head != b"%PDF-" {
            let _ = fs::remove_file(&resolved);
            return None;
        }
        let digest = hasher.finalize();
        let mut hex = String::with_capacity(64);
        for b in digest {
            use std::fmt::Write as _;
            let _ = write!(&mut hex, "{b:02x}");
        }
        if hex != exp {
            let _ = fs::remove_file(&resolved);
            return None;
        }
        Some(resolved)
    }

    /// Reads a cached rendered PDF page PNG strictly by single filename inside the cache root,
    /// validating regular file, size `32..=MAX_SANDBOX_IMAGE_BYTES`, PNG magic, and dimensions.
    /// Deletes invalid/corrupted files and returns `None`.
    pub fn get_verified_pdf_page_png(&mut self, filename: &str) -> Option<(PathBuf, Vec<u8>, u32, u32)> {
        let root_dir = self.cache_root_dir().ok()?;
        let resolved = resolve_cache_entry_path(&root_dir, filename).ok()?;
        let meta = fs::symlink_metadata(&resolved).ok()?;
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return None;
        }
        let Ok(bytes) = Self::read_regular_capped_limit(&resolved, MAX_SANDBOX_IMAGE_BYTES) else {
            let _ = fs::remove_file(&resolved);
            return None;
        };
        if bytes.len() < 32 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            let _ = fs::remove_file(&resolved);
            return None;
        }
        let Ok((w, h)) = validate_image_dimensions(&bytes) else {
            let _ = fs::remove_file(&resolved);
            return None;
        };
        Some((resolved, bytes, w, h))
    }

    /// Validates a rendered PDF page PNG (PNG magic, `<= MAX_SANDBOX_IMAGE_BYTES`, safe pixel
    /// dimensions), writes it atomically to `<cache_dir>/<filename>`, and also registers it in
    /// the verified image cache so `SandboxImages` (`cache_get_image_data_url`) can serve it.
    pub fn put_pdf_page_png(
        &mut self,
        filename: &str,
        png_bytes: &[u8],
    ) -> Result<(PathBuf, CachedAsset, u32, u32), String> {
        let root_dir = self.cache_root_dir()?;
        if png_bytes.len() < 32 || !png_bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("Rendered PDF output is not a valid PNG image".to_owned());
        }
        if png_bytes.len() > MAX_SANDBOX_IMAGE_BYTES {
            return Err("Rendered PDF page exceeds the 6 MiB display limit".to_owned());
        }
        let (w, h) = validate_image_dimensions(png_bytes)?;
        let target = resolve_cache_entry_path(&root_dir, filename)?;
        self.atomic_write_inside_root(&root_dir, &target, png_bytes)?;
        let png_sha = sha256_hex(png_bytes);
        let asset = self.put_verified(png_bytes, &png_sha, AssetKind::Image, None)?;
        self.enforce_size_cap(&root_dir, &target, Some(&asset.path));
        Ok((target, asset, w, h))
    }

    /// Security (Round 3 Finding 7): deletes orphaned `dl-stage-*.part` / `tmp-*.part` staging files
    /// whose last write is older than `max_age` (QML gives up on a staged save after 70 s, so a
    /// `.part` untouched for many minutes has no owner). Regular files only; symlinks are ignored.
    pub fn reap_stale_partials(&self, now: SystemTime, max_age: Duration) -> usize {
        let Some(root) = self.root.as_deref() else {
            return 0;
        };
        let Ok(rd) = fs::read_dir(root) else {
            return 0;
        };
        let mut removed = 0usize;
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let is_stale_part = name.ends_with(".part")
                && (name.starts_with("dl-stage-")
                    || name.starts_with("tmp-")
                    || name.starts_with("media-stage-"));
            if !is_stale_part {
                continue;
            }
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() || !meta.file_type().is_file() {
                continue;
            }
            let Ok(mtime) = meta.modified() else {
                continue;
            };
            let age = now.duration_since(mtime).unwrap_or(Duration::ZERO);
            if age >= max_age && fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
        removed
    }

    /// Security (Round 3 Finding 3): "Clear history" deletes every cached verified blob (pages,
    /// folder lists, stylesheets, images, fonts) except the files whose SHA-256 is in `keep`
    /// (the Favorites' avatars). Only cache-owned `<sha256>.<ext>` / `isolated-<sha256>.<ext>`
    /// files are touched, and the verified PDFs (`pdf-src-<sha256>.pdf`) and their rendered pages
    /// (`pdf-<sha256>-p<n>-w<w>.png`); in-flight `.part` staging files are left to
    /// `reap_stale_partials`.
    pub fn purge_all_except(&mut self, keep: &HashSet<String>) -> usize {
        let Some(root) = self.root.clone() else {
            return 0;
        };
        let mut removed = 0usize;
        if let Ok(rd) = fs::read_dir(&root) {
            for entry in rd.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.ends_with(".part") {
                    continue;
                }
                let bare = name
                    .strip_prefix("isolated-")
                    .or_else(|| name.strip_prefix("lezchunk-"))
                    .or_else(|| name.strip_prefix("pdf-src-"))
                    .or_else(|| name.strip_prefix("pdf-"))
                    .unwrap_or(&name);
                let stem = bare.split(['.', '-']).next().unwrap_or("");
                if stem.len() != 64 || !stem.bytes().all(|b| b.is_ascii_hexdigit()) {
                    continue;
                }
                if keep.contains(&stem.to_ascii_lowercase()) {
                    continue;
                }
                let path = entry.path();
                let Ok(meta) = fs::symlink_metadata(&path) else {
                    continue;
                };
                if meta.file_type().is_symlink() || !meta.file_type().is_file() {
                    continue;
                }
                if fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }
        self.mem_cache.retain(|sha, _| keep.contains(sha));
        self.mem_bytes = self.mem_cache.values().map(|(b, _, _)| b.len()).sum();
        self.verified_pdf_cids.clear();
        self.pdf_page_counts.clear();
        removed
    }

    fn enforce_size_cap(&mut self, root: &Path, keep_path: &Path, keep_secondary: Option<&Path>) {
        let _ = self.reap_stale_partials(SystemTime::now(), STALE_PART_MAX_AGE);
        let Ok(rd) = fs::read_dir(root) else {
            return;
        };
        let mut files: Vec<(PathBuf, u64, u128)> = Vec::new();
        let mut total: u64 = 0;

        for entry in rd.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".part") {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() || !meta.file_type().is_file() {
                continue;
            }
            let sz = meta.len();
            let mtime_ns = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            total = total.saturating_add(sz);
            files.push((path, sz, mtime_ns));
        }

        if total <= self.max_bytes {
            return;
        }

        // Oldest modified time first; tie-break by filename for deterministic eviction
        files.sort_by(|a, b| a.2.cmp(&b.2).then_with(|| a.0.cmp(&b.0)));

        for (path, sz, _) in files {
            if total <= self.max_bytes {
                break;
            }
            if path == keep_path || keep_secondary.is_some_and(|s| s == path.as_path()) {
                continue;
            }
            if fs::remove_file(&path).is_ok() {
                total = total.saturating_sub(sz);
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    if let Some((old, _, _)) = self.mem_cache.remove(stem) {
                        self.mem_bytes = self.mem_bytes.saturating_sub(old.len());
                    }
                }
            }
        }
    }
}

/// Runs `worker` across `items` using at most `max_concurrent` parallel threads, preserving input order.
pub fn run_bounded_parallel<T, R, F>(items: Vec<T>, max_concurrent: usize, worker: F) -> Vec<R>
where
    T: Send,
    R: Send,
    F: Fn(T) -> R + Sync,
{
    let total = items.len();
    if total == 0 {
        return Vec::new();
    }
    let bound = max_concurrent.clamp(1, 16).min(total);
    if bound == 1 {
        return items.into_iter().map(worker).collect();
    }

    let queue: Mutex<VecDeque<(usize, T)>> = Mutex::new(items.into_iter().enumerate().collect());
    let results: Mutex<Vec<Option<R>>> = Mutex::new((0..total).map(|_| None).collect());
    let queue_ref = &queue;
    let results_ref = &results;
    let worker_ref = &worker;

    std::thread::scope(|scope| {
        for _ in 0..bound {
            scope.spawn(move || loop {
                let next = {
                    let mut q = queue_ref.lock().unwrap();
                    q.pop_front()
                };
                let Some((idx, item)) = next else {
                    break;
                };
                let out = worker_ref(item);
                let mut res = results_ref.lock().unwrap();
                res[idx] = Some(out);
            });
        }
    });

    results
        .into_inner()
        .unwrap()
        .into_iter()
        .map(|opt| opt.expect("every parallel task completed"))
        .collect()
}

#[cfg(test)]
mod tests {

    /// "Clear history" also removes verified PDFs and their rendered pages.
    #[test]
    fn clear_history_removes_pdfs_and_their_pages() {
        let dir = std::env::temp_dir().join(format!("lns-purge-pdf-{}-{}", std::process::id(), line!()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let mut cache = VerifiedDiskCache::new(&dir).unwrap();
        let sha = "cd".repeat(32);
        let avatar = "ef".repeat(32);
        for name in [format!("pdf-src-{sha}.pdf"), format!("pdf-{sha}-p1-w900.png"), format!("{sha}.html"), format!("{avatar}.png"), "notes.txt".to_owned()] {
            fs::write(dir.join(name), b"x").unwrap();
        }
        let keep: HashSet<String> = [avatar.clone()].into_iter().collect();
        assert_eq!(cache.purge_all_except(&keep), 3);
        let mut left: Vec<String> = fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, vec![format!("{avatar}.png"), "notes.txt".to_owned()]);
        let _ = fs::remove_dir_all(&dir);
    }


    /// The minimal test font with extra directory records copying record `from` under new tags.
    fn font_with_extra_records(tags: &[[u8; 4]], from: usize) -> Vec<u8> {
        let font = build_minimal_sfnt_ttf_for_test("Plain Test");
        let n = u16::from_be_bytes([font[4], font[5]]) as usize;
        let shift = (tags.len() * 16) as u32;
        let mut recs: Vec<[u8; 16]> = (0..n).map(|i| font[12 + i * 16..28 + i * 16].try_into().unwrap()).collect();
        for tag in tags {
            let mut extra = recs[from];
            extra[0..4].copy_from_slice(tag);
            recs.push(extra);
        }
        let mut out = font[..4].to_vec();
        out.extend_from_slice(&((n + tags.len()) as u16).to_be_bytes());
        out.extend_from_slice(&font[6..12]);
        for r in &mut recs {
            let off = u32::from_be_bytes(r[8..12].try_into().unwrap()) + shift;
            r[8..12].copy_from_slice(&off.to_be_bytes());
            out.extend_from_slice(r);
        }
        out.extend_from_slice(&font[12 + n * 16..]);
        out
    }

    #[test]
    fn isolating_a_font_refuses_overlapping_or_repeated_tables() {
        let sha = "ab".repeat(32);
        let plain = build_minimal_sfnt_ttf_for_test("Plain Test");
        let (isolated, _, _) = sanitize_and_isolate_font(&plain, &sha).expect("a plain font isolates");
        assert!(isolated.len() < plain.len() + 512);

        // 40 more tables over the `head` bytes: the copy would be far larger than the font.
        let tags: Vec<[u8; 4]> = (0..40u8).map(|i| [b'x', b'0' + i / 10, b'0' + i % 10, b' ']).collect();
        let err = sanitize_and_isolate_font(&font_with_extra_records(&tags, 0), &sha).unwrap_err();
        assert!(err.contains("overlap"), "{err}");

        // a second `head`
        let err = sanitize_and_isolate_font(&font_with_extra_records(&[*b"head"], 0), &sha).unwrap_err();
        assert!(err.contains("Duplicate"), "{err}");
    }

    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::time::Duration;

    fn make_temp_dir(prefix: &str) -> PathBuf {
        let unique = format!(
            "{prefix}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    const SAMPLE_GIF: &[u8] = &[
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0xff, 0xff,
        0xff, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02,
        0x02, 0x44, 0x01, 0x00, 0x3b,
    ];

    const SAMPLE_PNG: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG signature
        0x00, 0x00, 0x00, 0x0d, // IHDR length
        0x49, 0x48, 0x44, 0x52, // "IHDR"
        0x00, 0x00, 0x00, 0x01, // width = 1
        0x00, 0x00, 0x00, 0x01, // height = 1
    ];

    #[test]
    fn cache_path_stays_inside_folder_rejects_traversal_absolute_and_symlinks() {
        let base = make_temp_dir("lns-cache-sec");
        let cache_dir = base.join("cache");
        let outside = base.join("outside.txt");
        fs::write(&outside, b"secret outside data").unwrap();
        let canon_cache = validate_and_create_cache_dir(&cache_dir.to_string_lossy()).unwrap();

        // Reject traversal, absolute paths, separators, dotfiles, control chars
        assert!(validate_and_create_cache_dir(&format!("{}/../escape", cache_dir.display())).is_err());
        assert!(validate_and_create_cache_dir("relative/cache").is_err());
        assert!(resolve_cache_entry_path(&canon_cache, "../outside.txt").is_err());
        assert!(resolve_cache_entry_path(&canon_cache, "..").is_err());
        assert!(resolve_cache_entry_path(&canon_cache, ".").is_err());
        assert!(resolve_cache_entry_path(&canon_cache, "/etc/passwd").is_err());
        assert!(resolve_cache_entry_path(&canon_cache, "sub/file.png").is_err());
        assert!(resolve_cache_entry_path(&canon_cache, ".hidden").is_err());
        assert!(resolve_cache_entry_path(&canon_cache, "bad\x00name.png").is_err());

        // Accept normal filename inside cache dir
        let ok_path = resolve_cache_entry_path(&canon_cache, "abc123.png").unwrap();
        assert_eq!(ok_path.parent(), Some(canon_cache.as_path()));

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            // Symlink inside cache pointing outside is rejected on resolve & get_verified
            let link_in_cache = canon_cache.join(format!("{}.gif", sha256_hex(SAMPLE_GIF)));
            symlink(&outside, &link_in_cache).unwrap();
            assert!(resolve_cache_entry_path(&canon_cache, &format!("{}.gif", sha256_hex(SAMPLE_GIF))).is_err());

            let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();
            assert_eq!(
                cache.get_verified(&sha256_hex(SAMPLE_GIF), None, AssetKind::Image),
                CacheReadOutcome::Corrupt
            );

            // Symlink as cache root itself is rejected
            let sym_root = base.join("symlink-cache");
            symlink(&cache_dir, &sym_root).unwrap();
            assert!(validate_and_create_cache_dir(&sym_root.to_string_lossy()).is_err());
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn unverified_bytes_are_never_written_to_disk() {
        let base = make_temp_dir("lns-cache-unverified");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        // Empty hash, malformed hash, wrong hash, and wrong magic must all fail without writing
        assert!(cache.put_verified(SAMPLE_GIF, "", AssetKind::Image, None).is_err());
        assert!(cache.put_verified(SAMPLE_GIF, "not-a-sha256", AssetKind::Image, None).is_err());
        assert!(cache.put_verified(SAMPLE_GIF, &"0".repeat(64), AssetKind::Image, None).is_err());
        let html_bytes = b"<script>alert(1)</script>";
        assert!(cache
            .put_verified(html_bytes, &sha256_hex(html_bytes), AssetKind::Image, None)
            .is_err());
        assert!(cache
            .put_verified(html_bytes, &sha256_hex(html_bytes), AssetKind::Font, None)
            .is_err());

        // Confirm ZERO files exist in cache_dir
        let count = fs::read_dir(&cache_dir).unwrap().count();
        assert_eq!(count, 0, "unverified bytes must never write any file to cache dir");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn corrupt_cache_hit_with_wrong_hash_is_discarded_and_refetched() {
        let base = make_temp_dir("lns-cache-corrupt");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        let cid = "z4W2jGifLogo000000000000000000000000000000000000";
        let good_sha = sha256_hex(SAMPLE_GIF);
        let stored = cache
            .put_verified(SAMPLE_GIF, &good_sha, AssetKind::Image, Some(cid))
            .unwrap();
        assert!(stored.file_url.starts_with("file://"));
        assert!(stored.file_url.ends_with(".gif"));
        assert!(stored.path.exists());

        // First read hits cache without fetching
        let mut fetches = 0usize;
        let (bytes1, _, hit1) = cache
            .get_or_fetch_verified(cid, &good_sha, AssetKind::Image, |_| {
                fetches += 1;
                Ok(SAMPLE_GIF.to_vec())
            })
            .unwrap();
        assert!(hit1);
        assert_eq!(fetches, 0);
        assert_eq!(bytes1, SAMPLE_GIF);

        // Tamper with the cached file on disk!
        fs::write(&stored.path, b"GIF89a-TAMPERED-BYTES").unwrap();

        // Direct get_verified detects mismatch and deletes the corrupted file
        let outcome = cache.get_verified(&good_sha, Some(cid), AssetKind::Image);
        assert_eq!(outcome, CacheReadOutcome::Corrupt);
        assert!(!stored.path.exists(), "corrupted cache file must be deleted");

        // Re-corrupt and verify get_or_fetch_verified discards & refetches cleanly
        fs::write(&stored.path, b"GIF89a-TAMPERED-AGAIN").unwrap();
        let (bytes2, repaired, hit2) = cache
            .get_or_fetch_verified(cid, &good_sha, AssetKind::Image, |_| {
                fetches += 1;
                Ok(SAMPLE_GIF.to_vec())
            })
            .unwrap();
        assert!(!hit2);
        assert_eq!(fetches, 1);
        assert_eq!(bytes2, SAMPLE_GIF);
        assert_eq!(fs::read(&repaired.path).unwrap(), SAMPLE_GIF);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn cache_evicts_oldest_files_first_when_over_size_cap_and_encodes_spaces() {
        let base = make_temp_dir("lns cache spaces");
        let cache_dir = base.join("plugin cache");
        // Cap small enough to hold 2 entries of 24-35 bytes (total 59), but not 3
        let mut cache = VerifiedDiskCache::with_max_bytes(&cache_dir, 70).unwrap();

        let sha1 = sha256_hex(SAMPLE_GIF); // 35 bytes
        let a1 = cache
            .put_verified(SAMPLE_GIF, &sha1, AssetKind::Image, None)
            .unwrap();
        assert!(a1.file_url.contains("plugin%20cache"));
        assert!(!a1.file_url.contains(' '));

        std::thread::sleep(Duration::from_millis(20));
        let sha2 = sha256_hex(SAMPLE_PNG); // 24 bytes -> total 59 <= 70
        let a2 = cache
            .put_verified(SAMPLE_PNG, &sha2, AssetKind::Image, None)
            .unwrap();
        assert!(a1.path.exists());
        assert!(a2.path.exists());

        std::thread::sleep(Duration::from_millis(20));
        let mut png2 = SAMPLE_PNG.to_vec();
        png2.extend_from_slice(&[1u8; 10]); // 34 bytes -> total 93 > 70 -> evicts oldest (a1) -> 58 <= 70
        let sha3 = sha256_hex(&png2);
        let a3 = cache
            .put_verified(&png2, &sha3, AssetKind::Image, None)
            .unwrap();
        assert!(!a1.path.exists(), "oldest cached file must be evicted first");
        assert!(a2.path.exists());
        assert!(a3.path.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn parallel_prefetch_bound_holds_and_preserves_order() {
        let items: Vec<usize> = (0..18).collect();
        let active = AtomicUsize::new(0);
        let peak = AtomicUsize::new(0);
        let active_ref = &active;
        let peak_ref = &peak;

        let results = run_bounded_parallel(items, 4, |n| {
            let cur = active_ref.fetch_add(1, Ordering::SeqCst) + 1;
            let mut prev = peak_ref.load(Ordering::SeqCst);
            while cur > prev {
                match peak_ref.compare_exchange(prev, cur, Ordering::SeqCst, Ordering::SeqCst) {
                    Ok(_) => break,
                    Err(actual) => prev = actual,
                }
            }
            std::thread::sleep(Duration::from_millis(10));
            active_ref.fetch_sub(1, Ordering::SeqCst);
            n * 3
        });

        assert_eq!(results.len(), 18);
        for (i, val) in results.iter().enumerate() {
            assert_eq!(*val, i * 3);
        }
        assert!(
            peak.load(Ordering::SeqCst) <= 4,
            "parallel prefetch exceeded concurrency bound: peak={}",
            peak.load(Ordering::SeqCst)
        );
        assert!(
            peak.load(Ordering::SeqCst) >= 2,
            "expected actual concurrent execution"
        );
    }

    #[test]
    fn security_finding9_rejects_raster_image_decompression_bombs_before_cache_or_decode() {
        let base = make_temp_dir("lns-cache-imgbomb");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        // 32768x32768 PNG bomb (4 GiB uncompressed RGBA)
        let mut bomb_png = vec![
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
        ];
        bomb_png.extend_from_slice(&32768u32.to_be_bytes());
        bomb_png.extend_from_slice(&32768u32.to_be_bytes());
        assert_eq!(parse_image_dimensions(&bomb_png), Some((32768, 32768)));
        assert!(validate_image_dimensions(&bomb_png).is_err());
        assert!(cache
            .put_verified(&bomb_png, &sha256_hex(&bomb_png), AssetKind::Image, None)
            .is_err());

        // 5000x5000 GIF bomb
        let bomb_gif = [
            b'G', b'I', b'F', b'8', b'9', b'a',
            0x88, 0x13, // 5000 LE
            0x88, 0x13, // 5000 LE
        ];
        assert_eq!(parse_image_dimensions(&bomb_gif), Some((5000, 5000)));
        assert!(validate_image_dimensions(&bomb_gif).is_err());

        // 8192x8192 JPEG SOF0 bomb
        let bomb_jpg = [
            0xff, 0xd8, // SOI
            0xff, 0xc0, // SOF0
            0x00, 0x0b, // length = 11
            0x08,       // precision
            0x20, 0x00, // height = 8192
            0x20, 0x00, // width = 8192
            0x03, 0x01, 0x11, 0x00,
        ];
        assert_eq!(parse_image_dimensions(&bomb_jpg), Some((8192, 8192)));
        assert!(validate_image_dimensions(&bomb_jpg).is_err());

        // 5000x5000 WebP VP8X bomb
        let mut bomb_webp = Vec::new();
        bomb_webp.extend_from_slice(b"RIFF");
        bomb_webp.extend_from_slice(&22u32.to_le_bytes());
        bomb_webp.extend_from_slice(b"WEBP");
        bomb_webp.extend_from_slice(b"VP8X");
        bomb_webp.extend_from_slice(&10u32.to_le_bytes());
        bomb_webp.extend_from_slice(&[0, 0, 0, 0]);
        let w_m1: u32 = 4999;
        let h_m1: u32 = 4999;
        bomb_webp.extend_from_slice(&w_m1.to_le_bytes()[..3]);
        bomb_webp.extend_from_slice(&h_m1.to_le_bytes()[..3]);
        assert_eq!(parse_image_dimensions(&bomb_webp), Some((5000, 5000)));
        assert!(validate_image_dimensions(&bomb_webp).is_err());

        // Valid 1x1 PNG and GIF pass
        assert_eq!(validate_image_dimensions(SAMPLE_PNG).unwrap(), (1, 1));
        assert_eq!(validate_image_dimensions(SAMPLE_GIF).unwrap(), (1, 1));

        // Zero bomb files written to disk
        assert_eq!(fs::read_dir(&cache_dir).unwrap().count(), 0);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn security_finding10_cache_is_keyed_strictly_by_sha256_never_by_cid_alone() {
        let base = make_temp_dir("lns-cache-hashonly");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        let cid = "z4W2jSharedCid0000000000000000000000000000000000";
        let sha_gif = sha256_hex(SAMPLE_GIF);
        let sha_png = sha256_hex(SAMPLE_PNG);

        cache
            .put_verified(SAMPLE_GIF, &sha_gif, AssetKind::Image, Some(cid))
            .unwrap();
        // Lookup by CID without sha256 MUST MISS (no cid-index.json!)
        assert_eq!(
            cache.get_verified("", Some(cid), AssetKind::Image),
            CacheReadOutcome::Miss
        );
        assert!(!cache_dir.join("cid-index.json").exists());

        // Another site pinning the SAME CID to a different hash does not collide or get poisoned
        cache
            .put_verified(SAMPLE_PNG, &sha_png, AssetKind::Image, Some(cid))
            .unwrap();
        assert!(matches!(
            cache.get_verified(&sha_gif, Some(cid), AssetKind::Image),
            CacheReadOutcome::Hit { ref bytes, .. } if bytes == SAMPLE_GIF
        ));
        assert!(matches!(
            cache.get_verified(&sha_png, Some(cid), AssetKind::Image),
            CacheReadOutcome::Hit { ref bytes, .. } if bytes == SAMPLE_PNG
        ));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn security_finding15_cache_set_dir_confines_to_writable_cache_folder_never_install_dir() {
        let base = make_temp_dir("lns-cache-confine");
        let module_data_inst = base
            .join("module_data")
            .join("lns_browser_core")
            .join("inst-1");
        let os_caches = base.join("Library").join("Caches");
        let plugin_root = base.join("plugins");
        let modules_root = base.join("modules");
        fs::create_dir_all(&module_data_inst).unwrap();
        fs::create_dir_all(&os_caches).unwrap();
        fs::create_dir_all(&plugin_root).unwrap();
        fs::create_dir_all(&modules_root).unwrap();
        let outside_dir = base.join("Documents");
        fs::create_dir_all(&outside_dir).unwrap();

        let mut cache = VerifiedDiskCache::unconfigured();
        let allowed = vec![module_data_inst.clone(), os_caches.clone()];

        // Reject arbitrary dirs, outside allowed roots, wrong module/plugin names, config dirs, traversal
        assert!(cache
            .set_dir_confined(&outside_dir.to_string_lossy(), &allowed)
            .is_err());
        assert!(cache
            .set_dir_confined(&base.join("lns_browser").join("cache").to_string_lossy(), &allowed)
            .is_err());
        assert!(cache
            .set_dir_confined(&os_caches.join("other_plugin").join("cache").to_string_lossy(), &allowed)
            .is_err());
        assert!(cache
            .set_dir_confined(&os_caches.join("lns_browser").join("data").to_string_lossy(), &allowed)
            .is_err());
        assert!(cache
            .set_dir_confined(&module_data_inst.join("secrets").to_string_lossy(), &allowed)
            .is_err());
        assert!(cache
            .set_dir_confined(
                &base
                    .join("module_data")
                    .join("other_module")
                    .join("inst-1")
                    .join("cache")
                    .to_string_lossy(),
                &allowed
            )
            .is_err());
        assert!(cache
            .set_dir_confined(&base.join(".config").join("lns-browser").to_string_lossy(), &allowed)
            .is_err());
        assert!(cache
            .set_dir_confined(
                &format!("{}/../inst-1/cache", module_data_inst.display()),
                &allowed
            )
            .is_err());

        // Reject plugin/module install directories even if they were mistakenly included in allowed_roots
        let overly_broad_allowed = vec![base.clone(), plugin_root.clone(), modules_root.clone()];
        assert!(cache
            .set_dir_confined(
                &plugin_root.join("lns_browser").join("cache").to_string_lossy(),
                &overly_broad_allowed
            )
            .is_err());
        assert!(cache
            .set_dir_confined(
                &modules_root.join("lns_browser_core").join("cache").to_string_lossy(),
                &overly_broad_allowed
            )
            .is_err());
        assert!(cache
            .set_dir_confined(
                &base
                    .join("LogosBasecamp.app")
                    .join("Contents")
                    .join("Resources")
                    .join("lns_browser")
                    .join("cache")
                    .to_string_lossy(),
                &overly_broad_allowed
            )
            .is_err());

        // Accept Basecamp per-instance module_data cache dir
        let good_module_data = module_data_inst.join("cache");
        let canon = cache
            .set_dir_confined(&good_module_data.to_string_lossy(), &allowed)
            .expect("valid module_data cache folder");
        assert!(canon.is_dir());
        assert!(!is_inside_install_dir(&canon));

        // Accept macOS OS cache location ~/Library/Caches/<app id>/lns_browser
        let good_os_cache = os_caches.join(MACOS_CACHE_APP_ID).join("lns_browser");
        let canon_os = cache
            .set_dir_confined(&good_os_cache.to_string_lossy(), &allowed)
            .expect("valid OS cache folder");
        assert!(canon_os.is_dir());
        assert!(!is_inside_install_dir(&canon_os));

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            // Symlink inside OS caches pointing into plugins/lns_browser/cache must be rejected
            let legacy_plugin_cache = plugin_root.join("lns_browser").join("cache");
            fs::create_dir_all(&legacy_plugin_cache).unwrap();
            let sym_cache = os_caches.join("lns_browser");
            symlink(&legacy_plugin_cache, &sym_cache).unwrap();
            assert!(cache
                .set_dir_confined(&sym_cache.to_string_lossy(), &allowed)
                .is_err());
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn default_cache_root_prefers_instance_persistence_path_and_falls_back_to_os_cache() {
        let base = make_temp_dir("lns-cache-resolve");
        let inst_path = base
            .join("user_dir")
            .join("module_data")
            .join("lns_browser_core")
            .join("instance-42");
        let home_dir = base.join("home");
        let xdg_dir = base.join("xdg-cache");
        let local_app_data = base.join("LocalAppData");

        // 1. Parse --instance-persistence-path in both space-separated and `=` forms
        let inst_str = inst_path.to_string_lossy().into_owned();
        let parsed_space = parse_instance_persistence_path([
            "logos_host",
            "--module",
            "lns_browser_core",
            "--instance-persistence-path",
            inst_str.as_str(),
        ]);
        assert_eq!(parsed_space, Some(inst_path.clone()));

        let eq_flag = format!("--instance-persistence-path={}", inst_path.display());
        let parsed_eq = parse_instance_persistence_path(["logos_host", eq_flag.as_str()]);
        assert_eq!(parsed_eq, Some(inst_path.clone()));

        // Reject relative, traversal, control chars, and install-dir --instance-persistence-path
        assert_eq!(
            parse_instance_persistence_path([
                "logos_host",
                "--instance-persistence-path",
                "relative/dir",
            ]),
            None
        );
        let bad_traversal = format!("{}/../escape", inst_path.display());
        assert_eq!(
            parse_instance_persistence_path([
                "logos_host",
                "--instance-persistence-path",
                bad_traversal.as_str(),
            ]),
            None
        );
        let bad_plugin = base.join("plugins").join("lns_browser").to_string_lossy().into_owned();
        assert_eq!(
            parse_instance_persistence_path([
                "logos_host",
                "--instance-persistence-path",
                bad_plugin.as_str(),
            ]),
            None
        );

        // 2. When --instance-persistence-path is present, it takes priority over every OS fallback
        let with_inst = CacheLocationEnv {
            instance_persistence_path: Some(inst_path.clone()),
            home: Some(home_dir.clone()),
            xdg_cache_home: Some(xdg_dir.clone()),
            local_app_data: Some(local_app_data.clone()),
        };
        for platform in [CachePlatform::MacOs, CachePlatform::Linux, CachePlatform::Windows] {
            let chosen = resolve_default_cache_dir_for_platform(&with_inst, platform).unwrap();
            assert_eq!(chosen, inst_path.join("cache"));
            assert!(is_valid_cache_dir_shape(&chosen));
            assert!(!is_inside_install_dir(&chosen));
        }

        // 3. Fallback when --instance-persistence-path is absent: OS cache locations
        let os_only = CacheLocationEnv {
            instance_persistence_path: None,
            home: Some(home_dir.clone()),
            xdg_cache_home: Some(xdg_dir.clone()),
            local_app_data: Some(local_app_data.clone()),
        };
        let mac_chosen =
            resolve_default_cache_dir_for_platform(&os_only, CachePlatform::MacOs).unwrap();
        assert_eq!(
            mac_chosen,
            home_dir
                .join("Library")
                .join("Caches")
                .join(MACOS_CACHE_APP_ID)
                .join("lns_browser")
        );
        assert!(is_valid_cache_dir_shape(&mac_chosen));

        let linux_xdg =
            resolve_default_cache_dir_for_platform(&os_only, CachePlatform::Linux).unwrap();
        assert_eq!(linux_xdg, xdg_dir.join("lns_browser").join("cache"));
        assert!(is_valid_cache_dir_shape(&linux_xdg));

        let linux_home_only = CacheLocationEnv {
            instance_persistence_path: None,
            home: Some(home_dir.clone()),
            xdg_cache_home: None,
            local_app_data: None,
        };
        let linux_home =
            resolve_default_cache_dir_for_platform(&linux_home_only, CachePlatform::Linux).unwrap();
        assert_eq!(
            linux_home,
            home_dir.join(".cache").join("lns_browser").join("cache")
        );
        assert!(is_valid_cache_dir_shape(&linux_home));

        let win_chosen =
            resolve_default_cache_dir_for_platform(&os_only, CachePlatform::Windows).unwrap();
        assert_eq!(win_chosen, local_app_data.join("lns_browser").join("cache"));
        assert!(is_valid_cache_dir_shape(&win_chosen));

        // 4. Empty environment fails closed (never falls back to /tmp)
        let empty = CacheLocationEnv::default();
        for platform in [CachePlatform::MacOs, CachePlatform::Linux, CachePlatform::Windows] {
            assert_eq!(resolve_default_cache_dir_for_platform(&empty, platform), None);
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn chosen_cache_root_is_never_inside_plugin_or_install_dir() {
        let base = make_temp_dir("lns-cache-no-install");
        let user_dir = base.join("LogosBasecamp");
        let plugin_install = user_dir.join("plugins").join("lns_browser");
        let legacy_cache = plugin_install.join("cache");
        let module_install = user_dir.join("modules").join("lns_browser_core");
        let module_data_inst = user_dir
            .join("module_data")
            .join("lns_browser_core")
            .join("inst-99");
        let home_dir = base.join("home");
        fs::create_dir_all(&legacy_cache).unwrap();
        fs::create_dir_all(&module_install).unwrap();
        fs::create_dir_all(&module_data_inst).unwrap();
        fs::create_dir_all(&home_dir).unwrap();

        // Pre-populate legacy plugins/lns_browser/cache; migration must NOT read or delete it
        let legacy_sha = sha256_hex(SAMPLE_PNG);
        let legacy_file = legacy_cache.join(format!("{legacy_sha}.png"));
        fs::write(&legacy_file, SAMPLE_PNG).unwrap();

        // Even if someone poisons instance_persistence_path with the plugin/module install dir,
        // resolution ignores it and picks an outside OS cache root (or fails closed).
        let poisoned_env = CacheLocationEnv {
            instance_persistence_path: Some(plugin_install.clone()),
            home: Some(home_dir.clone()),
            xdg_cache_home: None,
            local_app_data: Some(base.join("LocalAppData")),
        };
        for platform in [CachePlatform::MacOs, CachePlatform::Linux, CachePlatform::Windows] {
            let chosen = resolve_default_cache_dir_for_platform(&poisoned_env, platform).unwrap();
            assert!(!chosen.starts_with(&plugin_install));
            assert!(!chosen.starts_with(&module_install));
            assert!(!is_inside_install_dir(&chosen));
        }

        // With valid Basecamp per-instance module_data path:
        let normal_env = CacheLocationEnv {
            instance_persistence_path: Some(module_data_inst.clone()),
            home: Some(home_dir.clone()),
            xdg_cache_home: None,
            local_app_data: None,
        };
        let chosen = resolve_default_cache_dir(&normal_env).unwrap();
        assert!(!chosen.starts_with(&plugin_install));
        assert!(!chosen.starts_with(&module_install));
        assert!(!is_inside_install_dir(&chosen));

        // Direct validate_and_create_cache_dir also refuses plugin/module install dirs
        assert!(validate_and_create_cache_dir(&legacy_cache.to_string_lossy()).is_err());
        assert!(
            validate_and_create_cache_dir(&module_install.join("cache").to_string_lossy()).is_err()
        );

        // Allowed cache roots never include plugins/, modules/, or the install dir
        let roots = allowed_cache_roots_for_env(&normal_env);
        for r in &roots {
            assert!(!r.starts_with(&plugin_install));
            assert!(!r.starts_with(&module_install));
            assert!(!is_inside_install_dir(r));
        }

        // Creating the disk cache at the chosen root does not read or delete legacy plugins/lns_browser/cache
        let mut disk_cache = VerifiedDiskCache::new(&chosen).unwrap();
        assert_eq!(
            disk_cache.get_verified(&legacy_sha, None, AssetKind::Image),
            CacheReadOutcome::Miss,
            "legacy plugins/lns_browser/cache must never be read"
        );
        assert!(
            legacy_file.exists(),
            "legacy plugins/lns_browser/cache must be left untouched for the user to remove"
        );

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn security_round2_font_name_table_isolation_blocks_chrome_hijack_and_rewrites_private_family() {
        let base = make_temp_dir("lns-cache-fontiso");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        // 1. Hostile TTF declaring "Menlo" or "Avenir Next" in its internal `name` table is REJECTED
        for hostile_name in ["Menlo", "Avenir Next", "Avenir Next Demi Bold", "SF Pro", "sans-serif"] {
            let hostile_ttf = build_minimal_sfnt_ttf_for_test(hostile_name);
            let sha = sha256_hex(&hostile_ttf);
            let res = cache.put_verified(&hostile_ttf, &sha, AssetKind::Font, None);
            assert!(
                res.is_err(),
                "font declaring chrome family `{hostile_name}` must be rejected"
            );
        }
        // Compressed WOFF/WOFF2 fonts that cannot be safely rewritten are also rejected
        let fake_woff = b"wOFF\x00\x01\x00\x00\x00\x00\x00\x20";
        assert!(cache
            .put_verified(fake_woff, &sha256_hex(fake_woff), AssetKind::Font, None)
            .is_err());
        assert_eq!(fs::read_dir(&cache_dir).unwrap().count(), 0);

        // 2. Legitimate custom site font is accepted and rewritten to `lns-<sha256[..12]>`
        let good_ttf = build_minimal_sfnt_ttf_for_test("MySiteDisplay");
        let good_sha = sha256_hex(&good_ttf);
        let expected_priv = format!("lns-{}", &good_sha[..12]);
        let cached = cache
            .put_verified(&good_ttf, &good_sha, AssetKind::Font, None)
            .expect("legit custom font cached");
        assert_eq!(cached.font_family.as_deref(), Some(expected_priv.as_str()));
        assert!(cached.file_url.contains(&format!("isolated-{good_sha}.ttf")));

        // Verify the isolated file served to Qt FontLoader contains ONLY `lns-<sha[..12]>` in its `name` table
        let iso_path = cache_dir.join(format!("isolated-{good_sha}.ttf"));
        let iso_bytes = fs::read(&iso_path).unwrap();
        let iso_names = extract_sfnt_name_strings(&iso_bytes).unwrap();
        assert!(!iso_names.is_empty());
        for (nid, val) in &iso_names {
            if matches!(nid, 1 | 3 | 4 | 6 | 16) {
                assert_eq!(val, &expected_priv, "isolated nameID {nid} must equal private family");
            }
            assert!(!val.to_ascii_lowercase().contains("menlo"));
            assert!(!val.to_ascii_lowercase().contains("avenir"));
            assert!(!val.contains("MySiteDisplay"));
        }

        // 3. Re-reading from cache via get_verified preserves private_family & isolated file_url
        match cache.get_verified(&good_sha, None, AssetKind::Font) {
            CacheReadOutcome::Hit {
                file_url,
                font_family,
                ..
            } => {
                assert_eq!(font_family.as_deref(), Some(expected_priv.as_str()));
                assert!(file_url.contains(&format!("isolated-{good_sha}.ttf")));
            }
            other => panic!("expected verified font cache hit, got {other:?}"),
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn avatar_data_url_caches_valid_small_png_and_rejects_oversize_wrong_type_bad_base64_and_huge_dims() {
        let base = make_temp_dir("lns-cache-avatar");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        // 1. Valid small PNG becomes a verified cache file:// URL
        let png_url = format!("data:image/png;base64,{}", crate::sanitize::base64_encode(SAMPLE_PNG));
        let cached_png = cache
            .put_verified_avatar_data_url(&png_url)
            .expect("valid 1x1 PNG avatar should cache");
        assert!(cached_png.file_url.starts_with("file://"));
        assert!(cached_png.file_url.ends_with(&format!("{}.png", sha256_hex(SAMPLE_PNG))));
        assert_eq!(cached_png.width, Some(1));
        assert_eq!(cached_png.height, Some(1));
        assert!(cached_png.path.exists());

        // Valid 256x256 PNG (exact boundary) succeeds
        let mut max_png = vec![
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
        ];
        max_png.extend_from_slice(&256u32.to_be_bytes());
        max_png.extend_from_slice(&256u32.to_be_bytes());
        let max_png_url = format!("data:image/png;base64,{}", crate::sanitize::base64_encode(&max_png));
        let cached_256 = cache
            .put_verified_avatar_data_url(&max_png_url)
            .expect("256x256 PNG boundary should succeed");
        assert_eq!(cached_256.width, Some(256));
        assert_eq!(cached_256.height, Some(256));

        // Valid small GIF and JPEG succeed
        let gif_url = format!("data:image/gif;base64,{}", crate::sanitize::base64_encode(SAMPLE_GIF));
        assert!(cache.put_verified_avatar_data_url(&gif_url).unwrap().file_url.ends_with(".gif"));
        let ok_jpg = [
            0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08,
            0x00, 0x40, // height = 64
            0x00, 0x40, // width = 64
            0x03, 0x01, 0x11, 0x00,
        ];
        let jpg_url = format!("data:image/jpeg;base64,{}", crate::sanitize::base64_encode(&ok_jpg));
        let cached_jpg = cache.put_verified_avatar_data_url(&jpg_url).unwrap();
        assert!(cached_jpg.file_url.ends_with(".jpg"));
        assert_eq!(cached_jpg.width, Some(64));

        let files_before_rejections = fs::read_dir(&cache_dir).unwrap().count();

        // 2. Oversize (> 12 KiB) is refused
        let mut big_png = SAMPLE_PNG.to_vec();
        big_png.resize(10 * 1024, 0); // > 13.6 KiB base64 data URL
        let big_url = format!("data:image/png;base64,{}", crate::sanitize::base64_encode(&big_png));
        assert!(big_url.len() > MAX_AVATAR_BYTES);
        assert!(cache.put_verified_avatar_data_url(&big_url).is_err());

        // 3. Wrong types (SVG, HTML, BMP, network URLs, CID, mismatched MIME vs magic) are refused
        let svg_url = format!(
            "data:image/svg+xml;base64,{}",
            crate::sanitize::base64_encode(b"<svg xmlns='http://www.w3.org/2000/svg'/>")
        );
        assert!(cache.put_verified_avatar_data_url(&svg_url).is_err());
        assert!(cache.put_verified_avatar_data_url("data:text/html;base64,PGI+aGk8L2I+").is_err());
        assert!(cache.put_verified_avatar_data_url("https://example.com/avatar.png").is_err());
        assert!(cache.put_verified_avatar_data_url("cid://z4W2jAvatar0000000000000000000000").is_err());
        let mismatched_url = format!("data:image/jpeg;base64,{}", crate::sanitize::base64_encode(SAMPLE_PNG));
        assert!(cache.put_verified_avatar_data_url(&mismatched_url).is_err());

        // 4. Bad base64 is refused
        for bad in [
            "data:image/png;base64,",
            "data:image/png;base64,!!!not-base64!!!",
            "data:image/png;base64,SGVsbG",
            "data:image/png;base64,AA==AA==",
            "data:image/png;base64,A=AA",
            "data:image/png;base64,SGVs bG8=",
            "data:image/png;base64,éééé",
        ] {
            assert!(
                cache.put_verified_avatar_data_url(bad).is_err(),
                "expected bad base64 rejection for {bad}"
            );
        }

        // 5. Huge dimensions (> 256x256) are refused before decoding
        for &(w, h) in &[(257u32, 64u32), (64, 257), (512, 512), (32768, 32768)] {
            let mut huge_png = vec![
                0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
                0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            ];
            huge_png.extend_from_slice(&w.to_be_bytes());
            huge_png.extend_from_slice(&h.to_be_bytes());
            let huge_url = format!("data:image/png;base64,{}", crate::sanitize::base64_encode(&huge_png));
            assert!(
                cache.put_verified_avatar_data_url(&huge_url).is_err(),
                "expected dimension rejection for {w}x{h}"
            );
        }

        // None of the rejected inputs wrote anything to disk
        assert_eq!(fs::read_dir(&cache_dir).unwrap().count(), files_before_rejections);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn media_sniffer_webvtt_validator_and_temp_staging_reaping() {
        // Container magic sniffing
        assert_eq!(
            sniff_media_extension(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00"),
            Some(("mp4", "video/mp4"))
        );
        assert_eq!(
            sniff_media_extension(b"\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00"),
            Some(("m4a", "audio/mp4"))
        );
        assert_eq!(
            sniff_media_extension(b"\x00\x00\x00\x18ftypqt  \x00\x00\x00\x00"),
            Some(("mov", "video/quicktime"))
        );
        assert_eq!(
            sniff_media_extension(&[0x1a, 0x45, 0xdf, 0xa3, 0x9f]),
            Some(("webm", "video/webm"))
        );
        assert_eq!(
            sniff_media_extension(b"OggS\x00\x02\x00\x00OpusHead"),
            Some(("ogg", "audio/ogg"))
        );
        assert_eq!(
            sniff_media_extension(b"OggS\x00\x02\x00\x00\x80theora"),
            Some(("ogv", "video/ogg"))
        );
        assert_eq!(
            sniff_media_extension(b"ID3\x03\x00\x00\x00\x00"),
            Some(("mp3", "audio/mpeg"))
        );
        assert_eq!(
            sniff_media_extension(&[0xff, 0xfb, 0x90, 0x00]),
            Some(("mp3", "audio/mpeg"))
        );
        assert_eq!(
            sniff_media_extension(b"RIFF\x24\x00\x00\x00WAVEfmt "),
            Some(("wav", "audio/wav"))
        );
        assert_eq!(
            sniff_media_extension(b"fLaC\x00\x00\x00\x22"),
            Some(("flac", "audio/flac"))
        );
        // Reject HTML, scripts, ELF, PE, truncated
        assert_eq!(sniff_media_extension(b"<!doctype html><html>"), None);
        assert_eq!(sniff_media_extension(b"<script>alert(1)</script>"), None);
        assert_eq!(sniff_media_extension(b"\x7fELF\x02\x01\x01\x00"), None);
        assert_eq!(sniff_media_extension(b"MZ\x90\x00\x03\x00"), None);
        assert_eq!(sniff_media_extension(b"ft"), None);

        // WebVTT validation
        assert!(is_valid_webvtt(b"WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n"));
        assert!(is_valid_webvtt(b"\xef\xbb\xbfWEBVTT - Captions\r\n\r\n00:01.000 --> 00:03.000\r\nHi"));
        assert!(!is_valid_webvtt(b""));
        assert!(!is_valid_webvtt(b"WEBVTTX\n00:00.000 --> 00:01.000\nBad"));
        assert!(!is_valid_webvtt(b"<html><body>not vtt</body></html>"));
        assert!(!is_valid_webvtt(&[0xff, 0xfe, 0x00]));

        // Media staging and playback temp path allocation + reaping
        let base = make_temp_dir("lns-cache-media-stage");
        let cache_dir = base.join("cache");
        let cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        let stage = cache.allocate_media_staging_path().unwrap();
        assert!(stage.file_name().unwrap().to_string_lossy().starts_with("media-stage-"));
        assert!(stage.file_name().unwrap().to_string_lossy().ends_with(".part"));
        fs::write(&stage, b"partial-media").unwrap();
        assert!(cache.validate_media_staging_path(&stage).is_ok());

        // Reaping removes a stale media-stage file after max_age
        let later = SystemTime::now() + Duration::from_secs(16 * 60);
        let reaped = cache.reap_stale_partials(later, STALE_PART_MAX_AGE);
        assert_eq!(reaped, 1);
        assert!(!stage.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn sandbox_image_png_and_jpeg_pass_through_unchanged() {
        let base = make_temp_dir("lns-sandbox-img-passthrough");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        // Real 4x3 PNG
        let rgba = image::RgbaImage::from_pixel(4, 3, image::Rgba([12, 34, 56, 255]));
        let mut png_cur = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(rgba)
            .write_to(&mut png_cur, image::ImageFormat::Png)
            .unwrap();
        let png_bytes = png_cur.into_inner();
        let png_sha = sha256_hex(&png_bytes);
        let cached_png = cache
            .put_verified(&png_bytes, &png_sha, AssetKind::Image, None)
            .unwrap();

        // Lookup by bare SHA-256
        match cache.get_verified_image_data_url(&png_sha) {
            SandboxImageOutcome::Ok {
                data_url,
                mime,
                width,
                height,
                bytes,
                converted,
            } => {
                assert_eq!(mime, "image/png");
                assert_eq!((width, height), (4, 3));
                assert_eq!(bytes, png_bytes.len());
                assert!(!converted);
                let b64 = data_url
                    .strip_prefix("data:image/png;base64,")
                    .expect("PNG data URL prefix");
                assert_eq!(
                    crate::static_render::base64_decode(b64).unwrap(),
                    png_bytes
                );
            }
            other => panic!("expected PNG pass-through Ok, got {other:?}"),
        }

        // Lookup by cached file:// URL extracts SHA-256 and returns identical data URL
        assert_eq!(
            cache.get_verified_image_data_url(&cached_png.file_url),
            cache.get_verified_image_data_url(&png_sha)
        );

        // Minimal valid JPEG header + EOI
        let jpg_bytes: Vec<u8> = vec![
            0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x20, // height = 32
            0x00, 0x30, // width = 48
            0x03, 0x01, 0x11, 0x00, 0xff, 0xd9,
        ];
        let jpg_sha = sha256_hex(&jpg_bytes);
        let _ = cache
            .put_verified(&jpg_bytes, &jpg_sha, AssetKind::Image, None)
            .unwrap();
        match cache.get_verified_image_data_url(&jpg_sha) {
            SandboxImageOutcome::Ok {
                data_url,
                mime,
                width,
                height,
                bytes,
                converted,
            } => {
                assert_eq!(mime, "image/jpeg");
                assert_eq!((width, height), (48, 32));
                assert_eq!(bytes, jpg_bytes.len());
                assert!(!converted);
                let b64 = data_url
                    .strip_prefix("data:image/jpeg;base64,")
                    .expect("JPEG data URL prefix");
                assert_eq!(
                    crate::static_render::base64_decode(b64).unwrap(),
                    jpg_bytes
                );
            }
            other => panic!("expected JPEG pass-through Ok, got {other:?}"),
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn sandbox_image_webp_and_gif_first_frame_convert_to_png() {
        let base = make_temp_dir("lns-sandbox-img-convert");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        // 1. Real lossless WebP (3x2 solid RGBA) -> PNG
        let webp_src = image::RgbaImage::from_pixel(3, 2, image::Rgba([200, 50, 25, 255]));
        let mut webp_cur = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(webp_src)
            .write_to(&mut webp_cur, image::ImageFormat::WebP)
            .unwrap();
        let webp_bytes = webp_cur.into_inner();
        assert_eq!(sniff_image_extension(&webp_bytes), Some("webp"));
        let webp_sha = sha256_hex(&webp_bytes);
        cache
            .put_verified(&webp_bytes, &webp_sha, AssetKind::Image, None)
            .unwrap();

        match cache.get_verified_image_data_url(&webp_sha) {
            SandboxImageOutcome::Ok {
                data_url,
                mime,
                width,
                height,
                converted,
                ..
            } => {
                assert_eq!(mime, "image/png");
                assert_eq!((width, height), (3, 2));
                assert!(converted);
                let b64 = data_url
                    .strip_prefix("data:image/png;base64,")
                    .expect("WebP should convert to PNG data URL");
                let decoded_png = crate::static_render::base64_decode(b64).unwrap();
                assert_eq!(sniff_image_extension(&decoded_png), Some("png"));
                let img = image::load_from_memory_with_format(&decoded_png, image::ImageFormat::Png)
                    .unwrap()
                    .to_rgba8();
                assert_eq!(img.dimensions(), (3, 2));
                assert_eq!(img.get_pixel(0, 0).0, [200, 50, 25, 255]);
            }
            other => panic!("expected WebP -> PNG Ok, got {other:?}"),
        }

        // 2. Animated 2-frame GIF89a (frame 1 = red, frame 2 = blue) -> first-frame PNG (red)
        const TWO_FRAME_GIF: &[u8] = &[
            0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
            0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, // 1x1, 2-color GCT
            0xff, 0x00, 0x00, // color 0: red
            0x00, 0x00, 0xff, // color 1: blue
            // Frame 1 (pixel = color 0 = red)
            0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
            0x02, 0x02, 0x44, 0x01, 0x00,
            // Frame 2 (pixel = color 1 = blue)
            0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
            0x02, 0x02, 0x4c, 0x01, 0x00,
            0x3b, // trailer
        ];
        assert_eq!(sniff_image_extension(TWO_FRAME_GIF), Some("gif"));
        let gif_sha = sha256_hex(TWO_FRAME_GIF);
        cache
            .put_verified(TWO_FRAME_GIF, &gif_sha, AssetKind::Image, None)
            .unwrap();

        match cache.get_verified_image_data_url(&gif_sha) {
            SandboxImageOutcome::Ok {
                data_url,
                mime,
                width,
                height,
                converted,
                ..
            } => {
                assert_eq!(mime, "image/png");
                assert_eq!((width, height), (1, 1));
                assert!(converted);
                let b64 = data_url
                    .strip_prefix("data:image/png;base64,")
                    .expect("GIF should convert to PNG data URL");
                let decoded_png = crate::static_render::base64_decode(b64).unwrap();
                assert_eq!(sniff_image_extension(&decoded_png), Some("png"));
                let img = image::load_from_memory_with_format(&decoded_png, image::ImageFormat::Png)
                    .unwrap()
                    .to_rgba8();
                assert_eq!(img.dimensions(), (1, 1));
                assert_eq!(img.get_pixel(0, 0).0, [255, 0, 0, 255]);
            }
            other => panic!("expected GIF -> PNG Ok, got {other:?}"),
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn sandbox_image_refuses_limits_and_unsupported_formats() {
        // 1. Compressed size > 6 MiB is refused as TooLarge
        let mut huge_png = SAMPLE_PNG.to_vec();
        huge_png.resize(MAX_SANDBOX_IMAGE_BYTES + 1, 0);
        assert_eq!(
            convert_image_bytes_for_sandbox(&huge_png),
            SandboxImageOutcome::TooLarge("too large")
        );

        // 2. Dimensions > 4096 px are refused as TooLarge
        for &(w, h) in &[(4097u32, 10u32), (10, 4097), (8192, 8192)] {
            let mut wide_png = vec![
                0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I',
                b'H', b'D', b'R',
            ];
            wide_png.extend_from_slice(&w.to_be_bytes());
            wide_png.extend_from_slice(&h.to_be_bytes());
            assert_eq!(
                convert_image_bytes_for_sandbox(&wide_png),
                SandboxImageOutcome::TooLarge("too large"),
                "expected TooLarge for {w}x{h}"
            );
        }

        // 3. Post-conversion PNG exceeding the compressed byte limit is refused as TooLarge
        assert_eq!(
            convert_image_bytes_for_sandbox_with_limit(SAMPLE_GIF, 16),
            SandboxImageOutcome::TooLarge("too large")
        );

        // 4. Unsupported formats (BMP, SVG, HTML, random bytes) return Unsupported
        for bad in [
            b"BM\x36\x00\x00\x00\x00\x00\x00\x00\x36\x00\x00\x00".as_slice(),
            b"<svg xmlns='http://www.w3.org/2000/svg'></svg>".as_slice(),
            b"<html><body>not an image</body></html>".as_slice(),
            b"just plain text".as_slice(),
        ] {
            assert_eq!(
                convert_image_bytes_for_sandbox(bad),
                SandboxImageOutcome::Unsupported("unsupported")
            );
        }
    }

    #[test]
    fn sandbox_image_refuses_hash_mismatch_and_deletes_corrupt_file() {
        let base = make_temp_dir("lns-sandbox-img-hash-mismatch");
        let cache_dir = base.join("cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        let png_sha = sha256_hex(SAMPLE_PNG);
        let cached = cache
            .put_verified(SAMPLE_PNG, &png_sha, AssetKind::Image, None)
            .unwrap();
        assert!(cached.path.exists());

        // Tamper with the cached file on disk so its SHA-256 no longer matches
        let mut tampered = SAMPLE_PNG.to_vec();
        tampered[23] ^= 0x02;
        fs::write(&cached.path, &tampered).unwrap();

        assert_eq!(
            cache.get_verified_image_data_url(&png_sha),
            SandboxImageOutcome::Corrupt
        );
        assert!(
            !cached.path.exists(),
            "corrupted image file must be deleted on hash mismatch"
        );

        // Arbitrary non-SHA paths and traversal keys are refused
        assert_eq!(
            cache.get_verified_image_data_url("file:///etc/passwd"),
            SandboxImageOutcome::NotFound
        );
        assert_eq!(
            cache.get_verified_image_data_url(&format!("file:///tmp/../{png_sha}.png")),
            SandboxImageOutcome::NotFound
        );

        let _ = fs::remove_dir_all(&base);
    }
}
