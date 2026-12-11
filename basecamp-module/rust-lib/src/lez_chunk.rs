//! Verified reader for files stored permanently on LEZ v0.4.1 with `lez-chunk`.
//!
//! Format specification (`SPEC.md`, versions 1 and 2) and verification rules (`lez_chunk_core`):
//! - Each piece is a public LEZ transaction calling the `lez-chunk` program with Borsh
//!   `Instruction::Piece { root, index, total, data }`.
//! - The manifest is a public LEZ transaction calling the `lez-chunk` program with Borsh
//!   `Instruction::Manifest(Manifest)`. Its 32-byte transaction hash (64 lowercase hex chars)
//!   is the file's handle.
//! - Every leaf hash is `SHA-256("lez-chunk/leaf/v1" || u32_le(index) || data)`.
//! - Every internal Merkle node is `SHA-256("lez-chunk/node/v1" || left || right)`; an odd
//!   trailing node is promoted unchanged.
//! - Version 2 manifests add `encoding` (0 = none, 1 = zstd of the whole file) and
//!   `original_size`; pieces, leaves and the root are over the STORED bytes, `file_sha256` over
//!   the original file. Pieces may be up to 448 KiB in version 2 (64 KiB in version 1).
//! - Browser limits: stored and original size `<= 128 MiB`, `<= 128` pieces per page view, at
//!   most `4` concurrent JSON-RPC `getTransaction` calls in flight.
//! - Verified stored bytes are cached on disk by their 64-hex Merkle `root` and re-verified
//!   (root, then decode, length and SHA-256) on read.

use std::io::Read;
use std::time::Duration;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::cache::{run_bounded_parallel, VerifiedDiskCache};

/// Manifest format version 1: raw file, pieces of at most 64 KiB.
pub const VERSION_1: u8 = 1;

/// Manifest format version 2: adds `encoding` and `original_size`, pieces of at most 448 KiB.
pub const VERSION_2: u8 = 2;

/// Default piece payload size in bytes (64 KiB).
#[allow(dead_code)]
pub const DEFAULT_PIECE_SIZE: u32 = 65_536;

/// Maximum piece size in a version 1 manifest (64 KiB).
pub const MAX_PIECE_V1: usize = 65_536;

/// Maximum piece payload size accepted on-chain (448 KiB, version 2; version 1 manifests stay
/// at [`MAX_PIECE_V1`]).
pub const MAX_PIECE: usize = 458_752;

/// `encoding` value: the stored bytes are the file.
pub const ENCODING_NONE: u8 = 0;

/// `encoding` value: the stored bytes are one zstd stream of the whole file.
pub const ENCODING_ZSTD: u8 = 1;

/// Largest `original_size` a version 2 manifest may declare (2^32).
pub const MAX_ORIGINAL_SIZE: u64 = 1 << 32;

/// Maximum number of pieces a single format-v1 manifest may reference.
pub const MAX_PIECES: u32 = 4_096;

/// Maximum UTF-8 byte length of `Manifest::filename`.
pub const MAX_FILENAME: usize = 256;

/// Maximum UTF-8 byte length of `Manifest::mime`.
pub const MAX_MIME: usize = 128;

/// Domain separation prefix for Merkle leaf hashes (17 bytes, no NUL terminator).
pub const LEAF_DOMAIN: &[u8] = b"lez-chunk/leaf/v1";

/// Domain separation prefix for internal Merkle node hashes (17 bytes, no NUL terminator).
pub const NODE_DOMAIN: &[u8] = b"lez-chunk/node/v1";

/// Browser file size limit (128 MiB).
pub const MAX_BROWSER_FILE_BYTES: u64 = 128 * 1024 * 1024;

/// Maximum pieces fetched/verified across a single page view (root file + `lezchunk:` images).
pub const MAX_BROWSER_PIECES_PER_VIEW: usize = 128;

/// Maximum concurrent JSON-RPC `getTransaction` calls in flight.
pub const MAX_CONCURRENT_RPC: usize = 4;

/// Maximum JSON-RPC response size accepted for a single transaction.
const MAX_RPC_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

/// Maximum Borsh instruction payload accepted when decoding a transaction: one `Piece` at the
/// 448 KiB cap plus its header (tag, root, index, total, length), rounded up to 512 KiB.
const MAX_INSTRUCTION_BYTES: usize = 512 * 1024;
const _: () = assert!(MAX_INSTRUCTION_BYTES >= 1 + 32 + 4 + 4 + 4 + MAX_PIECE);

/// Per-call timeout for LEZ JSON-RPC requests.
const RPC_TIMEOUT_SECS: u64 = 20;

/// User-facing prefix for every failed `lez-chunk` check.
pub const LEZ_CHECK_FAIL_PREFIX: &str = "This file failed its check on LEZ";

/// CIDv1 prefix for `lez-chunk` manifest CIDs:
/// `0x01` (CIDv1) | `0x81 0x98 0xc0 0x01` (multicodec `0x300c01`, uvarint) | `0x12 0x20` (sha2-256, 32 bytes).
pub const LEZ_CHUNK_CID_PREFIX: [u8; 7] = [0x01, 0x81, 0x98, 0xc0, 0x01, 0x12, 0x20];

const BASE58_ALPHABET: &str = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

pub fn lez_check_err(reason: impl std::fmt::Display) -> String {
    let msg = reason.to_string();
    if msg.starts_with(LEZ_CHECK_FAIL_PREFIX) {
        msg
    } else {
        format!("{LEZ_CHECK_FAIL_PREFIX}: {msg}")
    }
}

/// On-chain instruction payload (Borsh-serialized as the root message of a LEZ public tx).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Instruction {
    /// One raw piece of a file. Sent for `index = 0..total`.
    Piece {
        root: [u8; 32],
        index: u32,
        total: u32,
        data: Vec<u8>,
    },
    /// Final manifest transaction anchoring the file. Its transaction hash is the file's handle.
    Manifest(Manifest),
}

/// File manifest sent as the last transaction after all pieces are included.
///
/// Borsh layout keyed on `version`: version 1 is `version, root, total_size, piece_size, total,
/// file_sha256, filename, mime, piece_txs`; version 2 appends `encoding: u8, original_size: u64`.
/// Any other version decodes with the version 1 layout and is refused by [`validate_manifest`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manifest {
    pub version: u8,
    /// Merkle root over the STORED bytes.
    pub root: [u8; 32],
    /// Length of the stored bytes (the file itself in version 1 / encoding 0).
    pub total_size: u64,
    pub piece_size: u32,
    pub total: u32,
    /// SHA-256 of the ORIGINAL file.
    pub file_sha256: [u8; 32],
    pub filename: String,
    pub mime: String,
    pub piece_txs: Vec<[u8; 32]>,
    /// Version 2: [`ENCODING_NONE`] or [`ENCODING_ZSTD`]. Version 1: always `ENCODING_NONE`
    /// (not on the wire).
    pub encoding: u8,
    /// Version 2: length of the original file. Version 1: equals `total_size` (not on the wire).
    pub original_size: u64,
}

impl Manifest {
    /// Short name of the stored encoding, for page info: `"none"` or `"zstd"`.
    pub fn encoding_name(&self) -> &'static str {
        match self.encoding {
            ENCODING_ZSTD => "zstd",
            _ => "none",
        }
    }
}

/// Decoded `Instruction::Piece` fields used during retrieval and verification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PieceData {
    pub root: [u8; 32],
    pub index: u32,
    pub total: u32,
    pub data: Vec<u8>,
}

impl PieceData {
    pub fn from_instruction(instruction: Instruction) -> Result<Self, String> {
        match instruction {
            Instruction::Piece {
                root,
                index,
                total,
                data,
            } => Ok(Self {
                root,
                index,
                total,
                data,
            }),
            Instruction::Manifest(_) => Err("expected a Piece instruction, got a Manifest".into()),
        }
    }
}

/// Deterministic chunking and Merkle computation output for a file.
#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChunkBundle {
    pub root: [u8; 32],
    pub file_sha256: [u8; 32],
    pub total_size: u64,
    pub piece_size: u32,
    pub total: u32,
    pub leaves: Vec<[u8; 32]>,
}

/// Fully verified `lez-chunk` file ready for rendering or download.
#[derive(Debug, Clone)]
pub struct VerifiedLezChunk {
    pub handle: String,
    pub program_id: String,
    pub manifest: Manifest,
    pub root_hex: String,
    pub file_sha256_hex: String,
    pub bytes: Vec<u8>,
    pub from_cache: bool,
}

/// Computes SHA-256 over `data` (FIPS 180-4, identical to `risc0_zkvm::sha::Impl::hash_bytes`).
pub fn sha256(data: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest(data);
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// Computes the domain-separated Merkle leaf hash:
/// `SHA-256("lez-chunk/leaf/v1" || u32_le(index) || data)`.
pub fn leaf_hash(index: u32, data: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(LEAF_DOMAIN);
    hasher.update(index.to_le_bytes());
    hasher.update(data);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// Computes the domain-separated Merkle internal node hash:
/// `SHA-256("lez-chunk/node/v1" || left || right)`.
pub fn node_hash(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(NODE_DOMAIN);
    hasher.update(left);
    hasher.update(right);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// Computes the binary Merkle root over `leaves`.
///
/// - `leaves` must be non-empty.
/// - Single leaf: returns `leaves[0]` unchanged.
/// - Odd layer length: the trailing odd node is promoted unchanged to the next layer.
pub fn merkle_root_from_leaves(leaves: &[[u8; 32]]) -> Result<[u8; 32], String> {
    if leaves.is_empty() {
        return Err("cannot compute Merkle root of zero leaves".into());
    }
    let mut layer: Vec<[u8; 32]> = leaves.to_vec();
    while layer.len() > 1 {
        let mut next = Vec::with_capacity(layer.len().div_ceil(2));
        let mut i = 0;
        while i + 1 < layer.len() {
            next.push(node_hash(&layer[i], &layer[i + 1]));
            i += 2;
        }
        if i < layer.len() {
            next.push(layer[i]);
        }
        layer = next;
    }
    Ok(layer[0])
}

/// Splits non-empty `data` into consecutive pieces of at most `piece_size` bytes.
pub fn chunk_bytes(data: &[u8], piece_size: u32) -> Result<Vec<&[u8]>, String> {
    if data.is_empty() {
        return Err("empty file is refused (total_size must be > 0)".into());
    }
    if piece_size == 0 || (piece_size as usize) > MAX_PIECE {
        return Err(format!(
            "piece_size must be in 1..={MAX_PIECE}, got {piece_size}"
        ));
    }
    let p = piece_size as usize;
    let pieces: Vec<&[u8]> = data.chunks(p).collect();
    if pieces.len() > MAX_PIECES as usize {
        return Err(format!(
            "file requires {} pieces, exceeding MAX_PIECES ({MAX_PIECES})",
            pieces.len()
        ));
    }
    Ok(pieces)
}

/// Computes all leaf hashes, the Merkle root, and the whole-file SHA-256 for `data`.
#[allow(dead_code)]
pub fn build_bundle(data: &[u8], piece_size: u32) -> Result<ChunkBundle, String> {
    let pieces = chunk_bytes(data, piece_size)?;
    let total = u32::try_from(pieces.len()).map_err(|_| "piece count overflow".to_string())?;
    let mut leaves = Vec::with_capacity(pieces.len());
    for (i, piece) in pieces.iter().enumerate() {
        let idx = u32::try_from(i).expect("total <= MAX_PIECES fits in u32");
        leaves.push(leaf_hash(idx, piece));
    }
    let root = merkle_root_from_leaves(&leaves)?;
    let file_sha256 = sha256(data);
    Ok(ChunkBundle {
        root,
        file_sha256,
        total_size: data.len() as u64,
        piece_size,
        total,
        leaves,
    })
}

/// Validates a `Piece` instruction's structural invariants.
pub fn validate_piece(index: u32, total: u32, data: &[u8]) -> Result<(), String> {
    if total == 0 || total > MAX_PIECES {
        return Err(format!("total must be in 1..={MAX_PIECES}, got {total}"));
    }
    if index >= total {
        return Err(format!(
            "piece index ({index}) must be < total ({total})"
        ));
    }
    if data.is_empty() {
        return Err("piece data must not be empty".into());
    }
    if data.len() > MAX_PIECE {
        return Err(format!(
            "piece data length {} exceeds MAX_PIECE ({MAX_PIECE})",
            data.len()
        ));
    }
    Ok(())
}

/// Validates a `Manifest`'s structural invariants (versions 1 and 2; any other version, and
/// any encoding other than 0 or 1, is refused).
pub fn validate_manifest(m: &Manifest) -> Result<(), String> {
    let max_piece = match m.version {
        VERSION_1 => {
            // Not on the wire in version 1; the decoder sets them, a builder must too.
            if m.encoding != ENCODING_NONE || m.original_size != m.total_size {
                return Err(
                    "a version 1 manifest has no encoding: encoding must be 0 and original_size == total_size"
                        .into(),
                );
            }
            MAX_PIECE_V1
        }
        VERSION_2 => {
            match m.encoding {
                ENCODING_NONE if m.original_size != m.total_size => {
                    return Err(format!(
                        "encoding 0 stores the file as is: original_size ({}) must equal total_size ({})",
                        m.original_size, m.total_size
                    ));
                }
                ENCODING_NONE | ENCODING_ZSTD => {}
                other => return Err(format!("unknown encoding {other} (0 = none, 1 = zstd)")),
            }
            if m.original_size == 0 || m.original_size > MAX_ORIGINAL_SIZE {
                return Err(format!(
                    "original_size must be in 1..={MAX_ORIGINAL_SIZE}, got {}",
                    m.original_size
                ));
            }
            MAX_PIECE
        }
        other => {
            return Err(format!(
                "unsupported manifest version {other}, expected {VERSION_1} or {VERSION_2}"
            ));
        }
    };
    if m.total_size == 0 {
        return Err("empty file is refused (total_size must be > 0)".into());
    }
    if m.piece_size == 0 || (m.piece_size as usize) > max_piece {
        return Err(format!(
            "piece_size must be in 1..={max_piece} for version {}, got {}",
            m.version, m.piece_size
        ));
    }
    if m.total == 0 || m.total > MAX_PIECES {
        return Err(format!(
            "total must be in 1..={MAX_PIECES}, got {}",
            m.total
        ));
    }
    let expected_total = m.total_size.div_ceil(u64::from(m.piece_size));
    if expected_total != u64::from(m.total) {
        return Err(format!(
            "total ({}) does not match ceil(total_size {} / piece_size {}) = {expected_total}",
            m.total, m.total_size, m.piece_size
        ));
    }
    if m.piece_txs.len() != m.total as usize {
        return Err(format!(
            "piece_txs length ({}) must equal total ({})",
            m.piece_txs.len(),
            m.total
        ));
    }
    if m.filename.len() > MAX_FILENAME {
        return Err(format!(
            "filename length {} exceeds MAX_FILENAME ({MAX_FILENAME})",
            m.filename.len()
        ));
    }
    if m.filename.chars().any(char::is_control) {
        return Err("filename must not contain control characters".into());
    }
    if m.mime.len() > MAX_MIME {
        return Err(format!(
            "mime length {} exceeds MAX_MIME ({MAX_MIME})",
            m.mime.len()
        ));
    }
    if m.mime.chars().any(char::is_control) {
        return Err("mime must not contain control characters".into());
    }
    Ok(())
}

/// Verifies raw piece payloads in order `0..manifest.total` against `manifest`:
/// checks manifest invariants, exact piece count, exact piece sizes, every leaf hash,
/// the Merkle root and stored length, then decodes (version 2) and checks the original file's
/// length and SHA-256. Returns the original file.
#[allow(dead_code)] // the fetch path uses the `_stored` variant, then `decode_stored`
pub fn verify_raw_pieces(manifest: &Manifest, pieces: &[&[u8]]) -> Result<Vec<u8>, String> {
    let stored = verify_stored_pieces(manifest, pieces)?;
    decode_stored(manifest, stored)
}

/// Verifies raw piece payloads against `manifest` (count, sizes, every leaf, the Merkle root,
/// stored length) and returns the joined STORED bytes, not yet decoded.
pub fn verify_stored_pieces(manifest: &Manifest, pieces: &[&[u8]]) -> Result<Vec<u8>, String> {
    validate_manifest(manifest)?;
    if pieces.len() != manifest.total as usize {
        return Err(format!(
            "expected {} pieces, got {}",
            manifest.total,
            pieces.len()
        ));
    }
    let p = manifest.piece_size as usize;
    let last_idx = (manifest.total - 1) as usize;
    let expected_last_len = usize::try_from(
        manifest.total_size - u64::from(manifest.total - 1) * u64::from(manifest.piece_size),
    )
    .map_err(|_| "last piece length overflow".to_string())?;

    let mut leaves = Vec::with_capacity(pieces.len());
    let mut assembled = Vec::with_capacity(
        usize::try_from(manifest.total_size).map_err(|_| "total_size overflow".to_string())?,
    );

    for (i, piece) in pieces.iter().enumerate() {
        let expected_len = if i == last_idx { expected_last_len } else { p };
        if piece.len() != expected_len {
            return Err(format!(
                "piece {i} length is {}, expected {expected_len}",
                piece.len()
            ));
        }
        let idx = u32::try_from(i).expect("total <= MAX_PIECES fits in u32");
        leaves.push(leaf_hash(idx, piece));
        assembled.extend_from_slice(piece);
    }

    let computed_root = merkle_root_from_leaves(&leaves)?;
    if computed_root != manifest.root {
        return Err(format!(
            "Merkle root mismatch: computed {}, manifest has {}",
            hex_encode(&computed_root),
            hex_encode(&manifest.root)
        ));
    }

    if assembled.len() as u64 != manifest.total_size {
        return Err(format!(
            "reassembled size {} does not match manifest total_size {}",
            assembled.len(),
            manifest.total_size
        ));
    }

    Ok(assembled)
}

/// Decompresses a zstd stream, refusing to produce more than `cap` bytes (zip-bomb guard).
/// Nothing is allocated up front from `cap`: output grows as it is decoded and decoding stops
/// one byte past the cap.
pub fn zstd_decompress_capped(stored: &[u8], cap: u64) -> Result<Vec<u8>, String> {
    let decoder = zstd::stream::read::Decoder::new(stored).map_err(|e| format!("zstd: {e}"))?;
    let mut out = Vec::new();
    decoder
        .take(cap.saturating_add(1))
        .read_to_end(&mut out)
        .map_err(|e| format!("zstd decompression failed: {e}"))?;
    if out.len() as u64 > cap {
        return Err(format!(
            "zstd stream decompresses to more than original_size ({cap} bytes): refused"
        ));
    }
    Ok(out)
}

/// Turns verified STORED bytes back into the original file: decodes `encoding` (zstd output is
/// capped at `original_size`), then checks the length against `original_size` and the SHA-256
/// against `file_sha256`.
pub fn decode_stored(manifest: &Manifest, stored: Vec<u8>) -> Result<Vec<u8>, String> {
    let original = match manifest.encoding {
        ENCODING_NONE => stored,
        ENCODING_ZSTD => zstd_decompress_capped(&stored, manifest.original_size)?,
        other => return Err(format!("unknown encoding {other}")),
    };
    if original.len() as u64 != manifest.original_size {
        return Err(format!(
            "decoded size {} does not match manifest original_size {}",
            original.len(),
            manifest.original_size
        ));
    }

    let computed_sha = sha256(&original);
    if computed_sha != manifest.file_sha256 {
        return Err(format!(
            "file SHA-256 mismatch: computed {}, manifest has {}",
            hex_encode(&computed_sha),
            hex_encode(&manifest.file_sha256)
        ));
    }

    Ok(original)
}

/// Verifies decoded `Piece` instructions in order `0..manifest.total` against `manifest` and
/// returns the verified original file bytes (decoded for version 2 zstd files).
#[allow(dead_code)] // the fetch path uses the `_stored` variant, then `decode_stored`
pub fn verify_and_reassemble(manifest: &Manifest, pieces: &[PieceData]) -> Result<Vec<u8>, String> {
    let stored = verify_and_reassemble_stored(manifest, pieces)?;
    decode_stored(manifest, stored)
}

/// Like [`verify_and_reassemble`], but returns the verified STORED bytes (not yet decoded).
pub fn verify_and_reassemble_stored(manifest: &Manifest, pieces: &[PieceData]) -> Result<Vec<u8>, String> {
    validate_manifest(manifest)?;
    if pieces.len() != manifest.total as usize {
        return Err(format!(
            "expected {} pieces, got {}",
            manifest.total,
            pieces.len()
        ));
    }
    let mut raw_slices = Vec::with_capacity(pieces.len());
    for (i, piece) in pieces.iter().enumerate() {
        let expected_idx = u32::try_from(i).expect("total <= MAX_PIECES fits in u32");
        if piece.root != manifest.root {
            return Err(format!(
                "piece {i} root mismatch: piece has {}, manifest has {}",
                hex_encode(&piece.root),
                hex_encode(&manifest.root)
            ));
        }
        if piece.index != expected_idx {
            return Err(format!(
                "piece {i} index mismatch: piece has {}, expected {expected_idx}",
                piece.index
            ));
        }
        if piece.total != manifest.total {
            return Err(format!(
                "piece {i} total mismatch: piece has {}, manifest has {}",
                piece.total, manifest.total
            ));
        }
        validate_piece(piece.index, piece.total, &piece.data)?;
        raw_slices.push(piece.data.as_slice());
    }
    verify_stored_pieces(manifest, &raw_slices)
}

/// Re-verifies cached STORED bytes against `expected_root`, `expected_total_size` (stored
/// length) and `piece_size`: the length and the full Merkle root. The caller then runs
/// [`decode_stored`], which checks the original length and SHA-256.
pub fn verify_cached_bytes(
    bytes: &[u8],
    expected_root: &[u8; 32],
    expected_total_size: u64,
    piece_size: u32,
) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() as u64 != expected_total_size {
        return Err("cached byte length mismatch".into());
    }
    let pieces = chunk_bytes(bytes, piece_size)?;
    let mut leaves = Vec::with_capacity(pieces.len());
    for (i, piece) in pieces.iter().enumerate() {
        let idx = u32::try_from(i).map_err(|_| "piece index overflow".to_string())?;
        leaves.push(leaf_hash(idx, piece));
    }
    let root = merkle_root_from_leaves(&leaves)?;
    if root != *expected_root {
        return Err("cached Merkle root mismatch".into());
    }
    Ok(())
}

/// Encodes `bytes` as lowercase hexadecimal.
pub fn hex_encode(bytes: &[u8]) -> String {
    const LUT: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(LUT[(b >> 4) as usize] as char);
        out.push(LUT[(b & 0x0f) as usize] as char);
    }
    out
}

/// Decodes a hexadecimal string (even length, ASCII hex digits) into bytes.
pub fn hex_decode(s: &str) -> Result<Vec<u8>, String> {
    let trimmed = s.trim();
    if trimmed.len() % 2 != 0 {
        return Err(format!(
            "hex string has odd length ({})",
            trimmed.len()
        ));
    }
    let mut out = Vec::with_capacity(trimmed.len() / 2);
    let raw = trimmed.as_bytes();
    for pair in raw.chunks_exact(2) {
        let hi = hex_nibble(pair[0])?;
        let lo = hex_nibble(pair[1])?;
        out.push((hi << 4) | lo);
    }
    Ok(out)
}

/// Decodes a 64-character hexadecimal string into a 32-byte array.
pub fn hex_decode_32(s: &str) -> Result<[u8; 32], String> {
    let bytes = hex_decode(s)?;
    if bytes.len() != 32 {
        return Err(format!("expected 32 bytes (64 hex chars), got {} bytes", bytes.len()));
    }
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&bytes);
    Ok(arr)
}

fn hex_nibble(b: u8) -> Result<u8, String> {
    match b {
        b'0'..=b'9' => Ok(b - b'0'),
        b'a'..=b'f' => Ok(b - b'a' + 10),
        b'A'..=b'F' => Ok(b - b'A' + 10),
        _ => Err(format!("invalid hex character: 0x{b:02x}")),
    }
}

/// Deterministic test pattern generator (`byte[i] = (i % 251) as u8`), matching `vectors.json`.
#[cfg(test)]
pub fn pattern_mod251(len: usize) -> Vec<u8> {
    (0..len).map(|i| (i % 251) as u8).collect()
}

/// Decodes a Base58btc string into raw bytes (bounded to <= 128 chars).
pub fn base58_decode_bytes(text: &str) -> Result<Vec<u8>, String> {
    let s = text.trim();
    if s.is_empty() || s.len() > 128 {
        return Err(format!("invalid base58 length: {}", s.len()));
    }
    let leading_ones = s.chars().take_while(|&c| c == '1').count();
    let mut buf: Vec<u8> = vec![0u8];
    for ch in s.chars() {
        let val = BASE58_ALPHABET
            .find(ch)
            .ok_or_else(|| format!("invalid base58 character `{ch}`"))? as u32;
        let mut carry = val;
        for b in buf.iter_mut().rev() {
            carry += (*b as u32) * 58;
            *b = (carry & 0xff) as u8;
            carry >>= 8;
        }
        while carry > 0 {
            buf.insert(0, (carry & 0xff) as u8);
            carry >>= 8;
        }
    }
    let first_nz = buf.iter().position(|&b| b != 0).unwrap_or(buf.len());
    let mut out = Vec::with_capacity(leading_ones + (buf.len() - first_nz));
    out.resize(leading_ones, 0u8);
    out.extend_from_slice(&buf[first_nz..]);
    Ok(out)
}

/// Encodes arbitrary bytes as Base58btc.
pub fn base58_encode_bytes(bytes: &[u8]) -> String {
    let leading_zeros = bytes.iter().take_while(|&&b| b == 0).count();
    let mut num = bytes[leading_zeros..].to_vec();
    let mut chars: Vec<u8> = Vec::with_capacity(bytes.len() * 2);
    let alphabet = BASE58_ALPHABET.as_bytes();
    while !num.is_empty() {
        let mut rem: u32 = 0;
        let mut next = Vec::with_capacity(num.len());
        for &b in &num {
            let acc = (rem << 8) | (b as u32);
            let q = (acc / 58) as u8;
            rem = acc % 58;
            if !next.is_empty() || q != 0 {
                next.push(q);
            }
        }
        chars.push(alphabet[rem as usize]);
        num = next;
    }
    let mut out = String::with_capacity(leading_zeros + chars.len());
    for _ in 0..leading_zeros {
        out.push('1');
    }
    for &c in chars.iter().rev() {
        out.push(c as char);
    }
    out
}

/// Decodes a Base58-encoded 32-byte LEZ `AccountId`.
pub fn base58_decode_32(text: &str) -> Result<[u8; 32], String> {
    let s = text.trim();
    if s.is_empty() || s.len() > 44 {
        return Err(format!("invalid base58 account id length: {}", s.len()));
    }
    let out = base58_decode_bytes(s)?;
    if out.len() != 32 {
        return Err(format!(
            "base58 account id decoded to {} bytes, expected 32",
            out.len()
        ));
    }
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&out);
    Ok(arr)
}

/// Encodes a 32-byte LEZ `AccountId` as Base58.
pub fn base58_encode_32(bytes: &[u8; 32]) -> String {
    base58_encode_bytes(bytes)
}

/// Extracts the 64-hex manifest transaction hash from a `lez-chunk` CID (`z` + base58btc of
/// `LEZ_CHUNK_CID_PREFIX || tx_hash`), or returns `None` for any other CID kind.
pub fn hash_from_cid(cid: &str) -> Option<String> {
    let s = cid.trim();
    if s.len() < 2 || s.len() > 80 || !s.starts_with('z') {
        return None;
    }
    let raw = base58_decode_bytes(&s[1..]).ok()?;
    if raw.len() != LEZ_CHUNK_CID_PREFIX.len() + 32 {
        return None;
    }
    if raw[..LEZ_CHUNK_CID_PREFIX.len()] != LEZ_CHUNK_CID_PREFIX {
        return None;
    }
    Some(hex_encode(&raw[LEZ_CHUNK_CID_PREFIX.len()..]))
}

/// Returns true iff `cid` is a valid `lez-chunk` CID (`multicodec 0x300c01`).
pub fn is_lez_chunk_cid(cid: &str) -> bool {
    hash_from_cid(cid).is_some()
}

/// Builds the canonical `lez-chunk` CID (`z…`) for a 32-byte manifest transaction hash.
pub fn cid_from_hash(hash: &[u8; 32]) -> String {
    let mut raw = [0u8; 39];
    raw[..LEZ_CHUNK_CID_PREFIX.len()].copy_from_slice(&LEZ_CHUNK_CID_PREFIX);
    raw[LEZ_CHUNK_CID_PREFIX.len()..].copy_from_slice(hash);
    format!("z{}", base58_encode_bytes(&raw))
}

/// Builds the canonical `lez-chunk` CID (`z…`) from a 64-hex manifest transaction hash.
pub fn cid_from_hash_hex(hex: &str) -> Result<String, String> {
    let arr = hex_decode_32(hex)?;
    Ok(cid_from_hash(&arr))
}

// ── Self-Contained Borsh Codec for `Instruction` / `Manifest` ───────────────

struct BorshReader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> BorshReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn remaining(&self) -> usize {
        self.data.len().saturating_sub(self.pos)
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self
            .pos
            .checked_add(n)
            .ok_or_else(|| "Borsh offset overflow".to_string())?;
        if end > self.data.len() {
            return Err(format!(
                "unexpected EOF reading {n} bytes ({} remaining)",
                self.remaining()
            ));
        }
        let slice = &self.data[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn read_u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }

    fn read_u32(&mut self) -> Result<u32, String> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn read_u64(&mut self) -> Result<u64, String> {
        let b = self.take(8)?;
        Ok(u64::from_le_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    fn read_fixed_32(&mut self) -> Result<[u8; 32], String> {
        let b = self.take(32)?;
        let mut arr = [0u8; 32];
        arr.copy_from_slice(b);
        Ok(arr)
    }

    fn read_bytes_capped(&mut self, max_len: usize, field: &str) -> Result<Vec<u8>, String> {
        let len = self.read_u32()? as usize;
        if len > max_len {
            return Err(format!("{field} length {len} exceeds maximum {max_len}"));
        }
        Ok(self.take(len)?.to_vec())
    }

    fn read_string_capped(&mut self, max_len: usize, field: &str) -> Result<String, String> {
        let bytes = self.read_bytes_capped(max_len, field)?;
        String::from_utf8(bytes).map_err(|_| format!("{field} is not valid UTF-8"))
    }
}

/// Strictly decodes a Borsh-encoded `lez_chunk::Instruction` (zero trailing bytes allowed).
pub fn decode_instruction_borsh(bytes: &[u8]) -> Result<Instruction, String> {
    if bytes.is_empty() || bytes.len() > MAX_INSTRUCTION_BYTES {
        return Err(format!(
            "instruction length {} out of bounds",
            bytes.len()
        ));
    }
    let mut r = BorshReader::new(bytes);
    let tag = r.read_u8()?;
    let ix = match tag {
        0 => {
            let root = r.read_fixed_32()?;
            let index = r.read_u32()?;
            let total = r.read_u32()?;
            let data = r.read_bytes_capped(MAX_PIECE, "piece.data")?;
            Instruction::Piece {
                root,
                index,
                total,
                data,
            }
        }
        1 => {
            let version = r.read_u8()?;
            let root = r.read_fixed_32()?;
            let total_size = r.read_u64()?;
            let piece_size = r.read_u32()?;
            let total = r.read_u32()?;
            let file_sha256 = r.read_fixed_32()?;
            let filename = r.read_string_capped(MAX_FILENAME, "manifest.filename")?;
            let mime = r.read_string_capped(MAX_MIME, "manifest.mime")?;
            let tx_count = r.read_u32()? as usize;
            if tx_count > MAX_PIECES as usize {
                return Err(format!(
                    "manifest.piece_txs length {tx_count} exceeds MAX_PIECES ({MAX_PIECES})"
                ));
            }
            let mut piece_txs = Vec::with_capacity(tx_count);
            for _ in 0..tx_count {
                piece_txs.push(r.read_fixed_32()?);
            }
            // The version byte picks the layout: version 2 appends `encoding, original_size`;
            // any other version is read as version 1 and refused by `validate_manifest`.
            let (encoding, original_size) = if version == VERSION_2 {
                (r.read_u8()?, r.read_u64()?)
            } else {
                (ENCODING_NONE, total_size)
            };
            Instruction::Manifest(Manifest {
                version,
                root,
                total_size,
                piece_size,
                total,
                file_sha256,
                filename,
                mime,
                piece_txs,
                encoding,
                original_size,
            })
        }
        other => {
            return Err(format!("unknown Instruction variant discriminant {other}"));
        }
    };
    if r.remaining() != 0 {
        return Err(format!(
            "trailing {} bytes in Borsh Instruction payload",
            r.remaining()
        ));
    }
    Ok(ix)
}

/// Encodes an `Instruction` in exact Borsh wire format.
#[cfg(test)]
pub fn encode_instruction_borsh(ix: &Instruction) -> Vec<u8> {
    let mut out = Vec::new();
    match ix {
        Instruction::Piece {
            root,
            index,
            total,
            data,
        } => {
            out.push(0u8);
            out.extend_from_slice(root);
            out.extend_from_slice(&index.to_le_bytes());
            out.extend_from_slice(&total.to_le_bytes());
            out.extend_from_slice(&(data.len() as u32).to_le_bytes());
            out.extend_from_slice(data);
        }
        Instruction::Manifest(m) => {
            out.push(1u8);
            out.push(m.version);
            out.extend_from_slice(&m.root);
            out.extend_from_slice(&m.total_size.to_le_bytes());
            out.extend_from_slice(&m.piece_size.to_le_bytes());
            out.extend_from_slice(&m.total.to_le_bytes());
            out.extend_from_slice(&m.file_sha256);
            out.extend_from_slice(&(m.filename.len() as u32).to_le_bytes());
            out.extend_from_slice(m.filename.as_bytes());
            out.extend_from_slice(&(m.mime.len() as u32).to_le_bytes());
            out.extend_from_slice(m.mime.as_bytes());
            out.extend_from_slice(&(m.piece_txs.len() as u32).to_le_bytes());
            for tx in &m.piece_txs {
                out.extend_from_slice(tx);
            }
            if m.version == VERSION_2 {
                out.push(m.encoding);
                out.extend_from_slice(&m.original_size.to_le_bytes());
            }
        }
    }
    out
}

// ── LEZ v0.4.1 `LeeTransaction` Decoder ─────────────────────────────────────
//
// Borsh layout (LEZ v0.4.1 sources: lez/common/src/transaction.rs, lee/state_machine/src/
// public_transaction/{transaction,message}.rs, transaction_message.rs, core execution_state.rs,
// circuit_io.rs, account.rs):
//
//   LeeTransaction            u8 tag: 0 = Public(PublicTransaction), 1 = PrivacyPreserving
//   PublicTransaction         { message: TransactionMessage<PublicExecution>, witness_set }
//   TransactionMessage        { public_context, execution, nonces, fee, admission_evidence }
//   PublicExecutionContext    { actors: BTreeMap<Actor, Authority>, authorized_accounts:
//                               BTreeSet<AccountId>, promotions: BTreeSet<u64>,
//                               private_signers: BTreeSet<Actor> }
//   PublicExecution           { root: RootCall { to: Actor, message: Vec<u8> } }
//   Actor = { account_id: [u8;32], program_account_id: [u8;32] }, Authority = u8 enum,
//   maps/sets/vecs = u32 count + items.
//
// Only the fields up to the root call are read: the root call's program and message are all
// lez-chunk needs, and every piece is checked against the Merkle root afterwards anyway.

/// Reads the root call of a Borsh `LeeTransaction::Public`: (program account id, message bytes).
pub fn decode_public_root_call(raw_tx: &[u8]) -> Result<([u8; 32], Vec<u8>), String> {
    struct R<'a> {
        b: &'a [u8],
        p: usize,
    }
    impl R<'_> {
        fn take(&mut self, n: usize, what: &str) -> Result<&[u8], String> {
            let end = self.p.checked_add(n).filter(|&e| e <= self.b.len()).ok_or_else(|| format!("transaction is truncated in {what}"))?;
            let out = &self.b[self.p..end];
            self.p = end;
            Ok(out)
        }
        fn count(&mut self, what: &str, item: usize) -> Result<usize, String> {
            let raw = self.take(4, what)?;
            let n = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
            // Each item needs at least `item` bytes: a count beyond what is left is malformed.
            if n.checked_mul(item).is_none_or(|need| need > self.b.len() - self.p) {
                return Err(format!("transaction has an impossible {what} count {n}"));
            }
            Ok(n)
        }
    }
    let mut r = R { b: raw_tx, p: 0 };
    match r.take(1, "the variant")?[0] {
        0 => {}
        1 => return Err("transaction is not a public LEZ transaction (it is private)".into()),
        v => return Err(format!("transaction has unknown variant {v}")),
    }
    let n = r.count("actors", 65)?;
    r.take(n * 65, "actors")?;
    let n = r.count("authorized accounts", 32)?;
    r.take(n * 32, "authorized accounts")?;
    let n = r.count("promotions", 8)?;
    r.take(n * 8, "promotions")?;
    let n = r.count("private signers", 64)?;
    r.take(n * 64, "private signers")?;
    r.take(32, "the root call's account")?;
    let mut program = [0u8; 32];
    program.copy_from_slice(r.take(32, "the root call's program")?);
    let len = r.count("root message", 1)?;
    if len > MAX_INSTRUCTION_BYTES {
        return Err(format!("root message of {len} bytes is over the limit"));
    }
    let message = r.take(len, "the root message")?.to_vec();
    Ok((program, message))
}

/// Decodes a Borsh `LeeTransaction` and returns its lez-chunk `Instruction` and the program it
/// calls, after checking it is public and its root call goes to one of `accepted_programs`.
pub fn decode_public_tx_instruction(
    raw_tx: &[u8],
    accepted_programs: &[[u8; 32]],
) -> Result<(Instruction, [u8; 32]), String> {
    let (program, message) = decode_public_root_call(raw_tx)?;
    if !accepted_programs.contains(&program) {
        let expected: Vec<String> = accepted_programs.iter().map(base58_encode_32).collect();
        return Err(format!(
            "transaction calls program {}, expected {}",
            base58_encode_32(&program),
            if expected.is_empty() { "a configured lez-chunk program".to_owned() } else { expected.join(" or ") }
        ));
    }
    Ok((decode_instruction_borsh(&message)?, program))
}

/// Parses the accepted lez-chunk program ids (base58) into bytes, refusing an empty list or any
/// id that is not a 32-byte base58 account id. Duplicates are dropped.
pub fn parse_program_ids<S: AsRef<str>>(program_ids: &[S]) -> Result<Vec<[u8; 32]>, String> {
    let mut out: Vec<[u8; 32]> = Vec::with_capacity(program_ids.len());
    for id in program_ids {
        let clean = id.as_ref().trim();
        if clean.is_empty() {
            continue;
        }
        let bytes = base58_decode_32(clean)
            .map_err(|e| lez_check_err(format!("invalid lez-chunk program id: {e}")))?;
        if !out.contains(&bytes) {
            out.push(bytes);
        }
    }
    if out.is_empty() {
        return Err(lez_check_err(
            "no lez-chunk program id is configured on this network profile or LNS record",
        ));
    }
    Ok(out)
}

/// Standard base64 (RFC 4648, `=` padding), as LEZ's RPC sends a transaction.
pub fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
    fn val(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some(u32::from(c - b'A')),
            b'a'..=b'z' => Some(u32::from(c - b'a') + 26),
            b'0'..=b'9' => Some(u32::from(c - b'0') + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let t = text.trim().as_bytes();
    if t.is_empty() || t.len() % 4 != 0 {
        return Err("transaction is not valid base64 (length)".into());
    }
    let mut out = Vec::with_capacity(t.len() / 4 * 3);
    for (i, quad) in t.chunks(4).enumerate() {
        let last = i == t.len() / 4 - 1;
        let pad = quad.iter().rev().take_while(|&&c| c == b'=').count();
        if pad > 2 || (pad > 0 && !last) {
            return Err("transaction is not valid base64 (padding)".into());
        }
        let mut acc = 0u32;
        for &c in &quad[..4 - pad] {
            acc = (acc << 6) | val(c).ok_or("transaction is not valid base64 (character)")?;
        }
        acc <<= 6 * pad as u32;
        let bytes = [(acc >> 16) as u8, (acc >> 8) as u8, acc as u8];
        out.extend_from_slice(&bytes[..3 - pad]);
    }
    Ok(out)
}

#[cfg(test)]
pub fn base64_encode(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        for k in 0..4 {
            if k <= c.len() {
                out.push(A[(n >> (18 - 6 * k)) as usize & 63] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Builds a minimal Borsh `LeeTransaction::Public` in the real v0.4.1 layout, for tests and
/// the mock RPC: one signing actor, no other sets, the root call, then empty tail fields.
#[cfg(test)]
pub fn encode_public_tx_borsh(sender: [u8; 32], program: [u8; 32], _nonce: u128, ix: &Instruction) -> Vec<u8> {
    let msg = encode_instruction_borsh(ix);
    let mut out = vec![0u8]; // Public
    out.extend_from_slice(&1u32.to_le_bytes()); // actors: one
    out.extend_from_slice(&sender);
    out.extend_from_slice(&program);
    out.push(1); // Authority::Signer
    out.extend_from_slice(&1u32.to_le_bytes()); // authorized_accounts: the sender
    out.extend_from_slice(&sender);
    out.extend_from_slice(&0u32.to_le_bytes()); // promotions
    out.extend_from_slice(&0u32.to_le_bytes()); // private_signers
    out.extend_from_slice(&sender); // root call to.account_id
    out.extend_from_slice(&program); // root call to.program_account_id
    out.extend_from_slice(&(msg.len() as u32).to_le_bytes());
    out.extend_from_slice(&msg);
    out.extend_from_slice(&0u32.to_le_bytes()); // nonces (not read)
    out.push(0); // fee: None (not read)
    out.extend_from_slice(&0u32.to_le_bytes()); // admission_evidence (not read)
    out
}

// ── JSON-RPC `getTransaction` Response Parsing ──────────────────────────────

/// Extracts the lez-chunk `Instruction` (and the program it calls) from a `getTransaction`
/// result: LEZ v0.4.1 answers `[<base64 Borsh LeeTransaction>, <block id>]`, or `null` for an
/// unknown transaction. The answer must be transaction `expected_hash` (a public transaction's
/// hash is the SHA-256 of its bytes after the leading variant byte 0): the manifest's hash is
/// the file's address and binds every piece, so a sequencer must not answer with another one.
pub fn extract_instruction_from_rpc_result(
    result: &Value,
    expected_hash: &[u8; 32],
    accepted_programs: &[[u8; 32]],
) -> Result<(Instruction, [u8; 32]), String> {
    let raw = rpc_result_bytes(result)?;
    if raw.first() != Some(&0) || sha256(&raw[1..]) != *expected_hash {
        return Err("the sequencer answered with another transaction than the one asked for".into());
    }
    decode_public_tx_instruction(&raw, accepted_programs)
}

/// The transaction bytes in a `getTransaction` result, after its shape and size checks.
fn rpc_result_bytes(result: &Value) -> Result<Vec<u8>, String> {
    if result.is_null() {
        return Err("transaction not found on LEZ".into());
    }
    let arr = result.as_array().filter(|a| a.len() == 2).ok_or("getTransaction answered in an unexpected shape")?;
    let text = arr[0].as_str().ok_or("getTransaction's transaction is not a string")?;
    if text.len() > MAX_RPC_RESPONSE_BYTES {
        return Err("transaction exceeds size limit".into());
    }
    arr[1].as_u64().ok_or("getTransaction's block id is not a number")?;
    base64_decode(text)
}

// ── LEZ JSON-RPC Client & Full Fetch-and-Verify Pipeline ────────────────────

/// Transport abstraction for fetching a decoded `lez-chunk` transaction instruction by its
/// 64-hex LEZ transaction hash. Implemented by `LezChunkClient` over JSON-RPC and by in-memory
/// fakes in unit tests (no network required). The transaction must call one of
/// `accepted_programs`; the program it calls is returned with the instruction.
pub trait LezTxFetcher: Sync {
    fn fetch_tx_instruction(
        &self,
        tx_hash_hex: &str,
        accepted_programs: &[[u8; 32]],
    ) -> Result<(Instruction, [u8; 32]), String>;
}

#[derive(Clone)]
pub struct LezChunkClient {
    rpc_url: String,
    agent: ureq::Agent,
    /// Always true outside tests: each answer must hash to the transaction asked for.
    check_tx_hash: bool,
}

impl LezTxFetcher for LezChunkClient {
    fn fetch_tx_instruction(
        &self,
        tx_hash_hex: &str,
        accepted_programs: &[[u8; 32]],
    ) -> Result<(Instruction, [u8; 32]), String> {
        LezChunkClient::fetch_tx_instruction(self, tx_hash_hex, accepted_programs)
    }
}

/// Fetches and validates the manifest transaction `handle` (any program in `accepted`); returns
/// the manifest and the program it was sent to.
fn fetch_manifest<F: LezTxFetcher>(
    fetcher: &F,
    handle: &str,
    accepted: &[[u8; 32]],
) -> Result<(Manifest, [u8; 32]), String> {
    let (manifest_ix, program) = fetcher
        .fetch_tx_instruction(handle, accepted)
        .map_err(lez_check_err)?;
    let manifest = match manifest_ix {
        Instruction::Manifest(m) => m,
        Instruction::Piece { .. } => {
            return Err(lez_check_err(
                "handle points to a Piece transaction, expected a Manifest",
            ));
        }
    };
    validate_manifest(&manifest).map_err(lez_check_err)?;
    Ok((manifest, program))
}

/// Fetches ONLY the manifest transaction for `handle_hex` and returns the validated size of the
/// file (`original_size`: the decoded size for a version 2 zstd file) without downloading any
/// piece transactions (used for media size probes).
pub fn probe_manifest_size_with_fetcher<F: LezTxFetcher, S: AsRef<str>>(
    fetcher: &F,
    handle_hex: &str,
    program_ids: &[S],
) -> Result<u64, String> {
    let handle = handle_hex.trim().to_ascii_lowercase();
    hex_decode_32(&handle)
        .map_err(|e| lez_check_err(format!("invalid manifest handle: {e}")))?;
    let accepted = parse_program_ids(program_ids)?;
    let (manifest, _) = fetch_manifest(fetcher, &handle, &accepted)?;
    Ok(manifest.original_size)
}

/// Fetches and verifies a `lez-chunk` file (manifest version 1 or 2) through any
/// `LezTxFetcher` (`LezChunkClient` or in-memory test fake), enforcing browser limits (stored and
/// original size `<= min(max_bytes, 128 MiB)`, `<= piece_budget_remaining` pieces, `<= 4`
/// concurrent fetches) and Merkle-root disk caching.
///
/// The manifest may be sent to any program in `program_ids`; every piece must be sent to the
/// same program as the manifest. That program is reported as `program_id`.
pub fn fetch_and_verify_with_fetcher<F: LezTxFetcher, S: AsRef<str>>(
    fetcher: &F,
    handle_hex: &str,
    program_ids: &[S],
    piece_budget_remaining: usize,
    max_bytes: u64,
    cache: &mut VerifiedDiskCache,
) -> Result<VerifiedLezChunk, String> {
    let handle = handle_hex.trim().to_ascii_lowercase();
    hex_decode_32(&handle)
        .map_err(|e| lez_check_err(format!("invalid manifest handle: {e}")))?;

    let accepted = parse_program_ids(program_ids)?;

    // 1. Fetch & verify manifest transaction (any accepted program)
    let (manifest, manifest_program) = fetch_manifest(fetcher, &handle, &accepted)?;
    let program_id = base58_encode_32(&manifest_program);

    // 2. Enforce browser limits BEFORE fetching any pieces: on the stored size and on the
    //    original (decoded) size.
    let effective_max = max_bytes.min(MAX_BROWSER_FILE_BYTES);
    let largest = manifest.total_size.max(manifest.original_size);
    if largest > MAX_BROWSER_FILE_BYTES {
        return Err(lez_check_err(format!(
            "file size ({largest} bytes) exceeds the 128 MiB browser limit"
        )));
    }
    if largest > effective_max {
        return Err(lez_check_err(format!(
            "file size ({largest} bytes) exceeds the {effective_max}-byte limit"
        )));
    }
    let effective_budget = piece_budget_remaining.min(MAX_BROWSER_PIECES_PER_VIEW);
    if (manifest.total as usize) > effective_budget {
        return Err(lez_check_err(format!(
            "file requires {} pieces, exceeding the {MAX_BROWSER_PIECES_PER_VIEW}-piece per-page limit ({effective_budget} remaining)",
            manifest.total
        )));
    }

    let root_hex = hex_encode(&manifest.root);
    let file_sha256_hex = hex_encode(&manifest.file_sha256);

    // 3. Check verified disk cache by Merkle root: the cache holds the STORED bytes and
    //    re-verifies length and Merkle root on read; decoding then checks original length and
    //    SHA-256 exactly as for a fresh fetch.
    if let Some(cached_stored) = cache.get_verified_lez_chunk(
        &root_hex,
        manifest.total_size,
        manifest.piece_size,
    ) {
        let bytes = decode_stored(&manifest, cached_stored).map_err(lez_check_err)?;
        return Ok(VerifiedLezChunk {
            handle,
            program_id,
            manifest,
            root_hex,
            file_sha256_hex,
            bytes,
            from_cache: true,
        });
    }

    // 4. Fetch all piece transactions with at most 4 RPC calls in flight; each must be sent to
    //    the manifest's program.
    let piece_programs = [manifest_program];
    let expected_root = manifest.root;
    let expected_total = manifest.total;
    let piece_jobs: Vec<(u32, String)> = manifest
        .piece_txs
        .iter()
        .enumerate()
        .map(|(i, tx)| (i as u32, hex_encode(tx)))
        .collect();

    let fetched: Vec<Result<PieceData, String>> =
        run_bounded_parallel(piece_jobs, MAX_CONCURRENT_RPC, |(idx, tx_hex)| {
            let (ix, _) = fetcher.fetch_tx_instruction(&tx_hex, &piece_programs)?;
            let piece = PieceData::from_instruction(ix)?;
            if piece.root != expected_root {
                return Err(format!(
                    "piece {idx} root mismatch: got {}, expected {}",
                    hex_encode(&piece.root),
                    hex_encode(&expected_root)
                ));
            }
            if piece.index != idx {
                return Err(format!(
                    "piece {idx} index mismatch: got {}, expected {idx}",
                    piece.index
                ));
            }
            if piece.total != expected_total {
                return Err(format!(
                    "piece {idx} total mismatch: got {}, expected {expected_total}",
                    piece.total
                ));
            }
            validate_piece(piece.index, piece.total, &piece.data)?;
            Ok(piece)
        });

    let mut pieces = Vec::with_capacity(fetched.len());
    for item in fetched {
        pieces.push(item.map_err(lez_check_err)?);
    }

    // 5. Verify every leaf, Merkle root and stored size, then decode (zstd capped at
    //    original_size) and check the original size and whole-file SHA-256.
    let stored = verify_and_reassemble_stored(&manifest, &pieces).map_err(lez_check_err)?;
    drop(pieces);
    let bytes = decode_stored(&manifest, stored.clone()).map_err(lez_check_err)?;

    // 6. Cache the verified stored bytes by root (best-effort when disk cache is configured)
    let _ = cache.put_verified_lez_chunk(&stored, &root_hex, manifest.piece_size);

    Ok(VerifiedLezChunk {
        handle,
        program_id,
        manifest,
        root_hex,
        file_sha256_hex,
        bytes,
        from_cache: false,
    })
}

impl LezChunkClient {
    pub fn new(rpc_url: &str) -> Result<Self, String> {
        let trimmed = rpc_url.trim();
        if trimmed.is_empty() {
            return Err(lez_check_err("no LEZ RPC URL is configured in the active network profile"));
        }
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(RPC_TIMEOUT_SECS))
            .redirects(0)
            .build();
        Ok(Self {
            rpc_url: trimmed.to_owned(),
            agent,
            check_tx_hash: true,
        })
    }

    /// For tests that serve made-up transactions under made-up hashes.
    #[cfg(test)]
    fn without_tx_hash_check(mut self) -> Self {
        self.check_tx_hash = false;
        self
    }

    /// Fetches one transaction by 64-hex hash via `getTransaction` `[hash]` and verifies it is
    /// a public LEZ transaction calling one of `accepted_programs` with a valid Borsh
    /// `Instruction`; returns the instruction and the program it calls.
    pub fn fetch_tx_instruction(
        &self,
        tx_hash_hex: &str,
        accepted_programs: &[[u8; 32]],
    ) -> Result<(Instruction, [u8; 32]), String> {
        let clean = tx_hash_hex.trim().to_ascii_lowercase();
        if clean.len() != 64 || !clean.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(format!("invalid 64-hex transaction handle `{tx_hash_hex}`"));
        }
        let body = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "getTransaction",
            "params": [clean],
        });
        let resp = self
            .agent
            .post(&self.rpc_url)
            .set("Content-Type", "application/json")
            .send_json(body)
            .map_err(|e| format!("LEZ RPC getTransaction({clean}) failed: {e}"))?;

        let mut buf = Vec::new();
        resp.into_reader()
            .take((MAX_RPC_RESPONSE_BYTES + 1) as u64)
            .read_to_end(&mut buf)
            .map_err(|e| format!("failed reading LEZ RPC response: {e}"))?;
        if buf.len() > MAX_RPC_RESPONSE_BYTES {
            return Err("LEZ RPC response exceeded maximum allowed size".into());
        }
        let parsed: Value = serde_json::from_slice(&buf)
            .map_err(|e| format!("LEZ RPC returned invalid JSON: {e}"))?;
        if let Some(err_obj) = parsed.get("error").filter(|v| !v.is_null()) {
            let msg = err_obj["message"]
                .as_str()
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| err_obj.to_string());
            return Err(format!("LEZ RPC error: {msg}"));
        }
        let result = parsed
            .get("result")
            .ok_or_else(|| "LEZ RPC response missing `result` field".to_string())?;
        if !self.check_tx_hash {
            return decode_public_tx_instruction(&rpc_result_bytes(result)?, accepted_programs);
        }
        let expected = hex_decode_32(&clean).map_err(|e| format!("transaction hash {clean}: {e}"))?;
        extract_instruction_from_rpc_result(result, &expected, accepted_programs)
    }

    /// Probes a `lez-chunk` manifest's declared byte size without downloading any pieces.
    #[allow(dead_code)]
    pub fn probe_manifest_size<S: AsRef<str>>(
        &self,
        handle_hex: &str,
        program_ids: &[S],
    ) -> Result<u64, String> {
        probe_manifest_size_with_fetcher(self, handle_hex, program_ids)
    }

    /// Fetches a `lez-chunk` file by its 64-hex manifest handle, verifies every manifest and piece
    /// invariant (public tx, `to.program_account_id`, Merkle leaves & root, `total_size`, whole-file
    /// SHA-256), enforces browser limits (`<= 128 MiB`, `<= piece_budget_remaining` pieces, `<= 4`
    /// concurrent RPC calls), and caches verified bytes by `root`.
    pub fn fetch_and_verify<S: AsRef<str>>(
        &self,
        handle_hex: &str,
        program_ids: &[S],
        piece_budget_remaining: usize,
        cache: &mut VerifiedDiskCache,
    ) -> Result<VerifiedLezChunk, String> {
        fetch_and_verify_with_fetcher(
            self,
            handle_hex,
            program_ids,
            piece_budget_remaining,
            MAX_BROWSER_FILE_BYTES,
            cache,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::UNIX_EPOCH;

    const VECTORS_JSON: &str = include_str!("../testdata/lez-chunk-vectors.json");
    const TESTNET_LEZ_CHUNK_PROGRAM: &str = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";

    fn make_manifest_and_pieces(data: &[u8], piece_size: u32, filename: &str, mime: &str) -> (Manifest, Vec<PieceData>) {
        let bundle = build_bundle(data, piece_size).unwrap();
        let raw_pieces = chunk_bytes(data, piece_size).unwrap();
        let pieces: Vec<PieceData> = raw_pieces
            .iter()
            .enumerate()
            .map(|(i, p)| PieceData {
                root: bundle.root,
                index: i as u32,
                total: bundle.total,
                data: p.to_vec(),
            })
            .collect();
        let piece_txs: Vec<[u8; 32]> = (0..bundle.total)
            .map(|i| sha256(format!("piece-tx-{i}-{}", hex_encode(&bundle.root)).as_bytes()))
            .collect();
        let manifest = Manifest {
            version: VERSION_1,
            root: bundle.root,
            total_size: bundle.total_size,
            piece_size: bundle.piece_size,
            total: bundle.total,
            file_sha256: bundle.file_sha256,
            filename: filename.to_owned(),
            mime: mime.to_owned(),
            piece_txs,
            encoding: ENCODING_NONE,
            original_size: bundle.total_size,
        };
        (manifest, pieces)
    }

    #[test]
    fn vectors_json_all_vectors_and_tamper_cases() {
        let root_val: Value = serde_json::from_str(VECTORS_JSON).expect("parse vectors.json");
        let vectors = root_val["vectors"].as_array().expect("vectors array");
        let mut by_name: HashMap<String, (Vec<u8>, u32, Manifest, Vec<PieceData>)> = HashMap::new();

        for vec_obj in vectors {
            let name = vec_obj["name"].as_str().unwrap();
            let piece_size = vec_obj["piece_size"].as_u64().unwrap() as u32;
            let data: Vec<u8> = if let Some(hex) = vec_obj["data_hex"].as_str() {
                hex_decode(hex).unwrap()
            } else if vec_obj["pattern"].as_str() == Some("mod251") {
                pattern_mod251(vec_obj["size"].as_u64().unwrap() as usize)
            } else {
                panic!("unknown vector input in {name}");
            };

            if let Some(expected_err) = vec_obj["expect_error"].as_str() {
                let err = build_bundle(&data, piece_size).unwrap_err();
                assert!(
                    err.to_ascii_lowercase().contains(expected_err),
                    "vector {name}: expected error containing `{expected_err}`, got `{err}`"
                );
                continue;
            }

            let bundle = build_bundle(&data, piece_size).unwrap();
            assert_eq!(bundle.total, vec_obj["expected_total"].as_u64().unwrap() as u32, "{name}");
            assert_eq!(hex_encode(&bundle.file_sha256), vec_obj["file_sha256"].as_str().unwrap(), "{name}");
            assert_eq!(hex_encode(&bundle.root), vec_obj["root"].as_str().unwrap(), "{name}");

            let expected_leaves: Vec<String> = vec_obj["leaves"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_owned())
                .collect();
            let actual_leaves: Vec<String> = bundle.leaves.iter().map(|h| hex_encode(h)).collect();
            assert_eq!(actual_leaves, expected_leaves, "{name} leaves");

            if let Some(exp_pieces) = vec_obj["expected_pieces_hex"].as_array() {
                let chunks = chunk_bytes(&data, piece_size).unwrap();
                let got_hex: Vec<String> = chunks.iter().map(|c| hex_encode(c)).collect();
                let want_hex: Vec<String> = exp_pieces
                    .iter()
                    .map(|v| v.as_str().unwrap().to_owned())
                    .collect();
                assert_eq!(got_hex, want_hex, "{name} pieces");
            }

            let (manifest, pieces) = make_manifest_and_pieces(&data, piece_size, "v.bin", "application/octet-stream");
            let reassembled = verify_and_reassemble(&manifest, &pieces).unwrap();
            assert_eq!(reassembled, data, "{name} reassembled");
            by_name.insert(name.to_owned(), (data, piece_size, manifest, pieces));
        }

        // Tamper cases from vectors.json: reorder, missing (drop), flip_byte
        for tc in root_val["tamper_cases"].as_array().unwrap() {
            let tc_name = tc["name"].as_str().unwrap();
            let vec_name = tc["vector"].as_str().unwrap();
            let kind = tc["kind"].as_str().unwrap();
            let (_, _, manifest, pieces) = by_name.get(vec_name).unwrap();

            match kind {
                "reorder" => {
                    let order: Vec<usize> = tc["order"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|v| v.as_u64().unwrap() as usize)
                        .collect();
                    let reordered: Vec<PieceData> =
                        order.iter().map(|&idx| pieces[idx].clone()).collect();
                    assert!(
                        verify_and_reassemble(manifest, &reordered).is_err(),
                        "{tc_name}: reordered PieceData must fail"
                    );
                    let raw_reordered: Vec<&[u8]> =
                        order.iter().map(|&idx| pieces[idx].data.as_slice()).collect();
                    assert!(
                        verify_raw_pieces(manifest, &raw_reordered).is_err(),
                        "{tc_name}: reordered raw pieces must fail"
                    );
                }
                "drop" => {
                    let drop_idx = tc["drop_index"].as_u64().unwrap() as usize;
                    let mut dropped = pieces.clone();
                    dropped.remove(drop_idx);
                    assert!(
                        verify_and_reassemble(manifest, &dropped).is_err(),
                        "{tc_name}: missing piece must fail"
                    );
                }
                "flip_byte" => {
                    let p_idx = tc["piece"].as_u64().unwrap() as usize;
                    let offset = tc["offset"].as_u64().unwrap() as usize;
                    let mut flipped = pieces.clone();
                    flipped[p_idx].data[offset] ^= 0xff;
                    assert!(
                        verify_and_reassemble(manifest, &flipped).is_err(),
                        "{tc_name}: flipped byte must fail"
                    );
                }
                other => panic!("unknown tamper kind `{other}`"),
            }
        }
    }

    #[test]
    fn borsh_instruction_roundtrip_and_base58_program_ids() {
        let prog_bytes = base58_decode_32(TESTNET_LEZ_CHUNK_PROGRAM).unwrap();
        assert_eq!(base58_encode_32(&prog_bytes), TESTNET_LEZ_CHUNK_PROGRAM);
        let reg = "7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U";
        assert_eq!(base58_encode_32(&base58_decode_32(reg).unwrap()), reg);
        assert!(base58_decode_32("0OIl-invalid").is_err());
        assert!(base58_decode_32("").is_err());

        let (manifest, pieces) = make_manifest_and_pieces(b"hello lez-chunk!", 5, "hi.txt", "text/plain");
        let p_ix = Instruction::Piece {
            root: pieces[0].root,
            index: pieces[0].index,
            total: pieces[0].total,
            data: pieces[0].data.clone(),
        };
        let p_enc = encode_instruction_borsh(&p_ix);
        assert_eq!(decode_instruction_borsh(&p_enc).unwrap(), p_ix);

        // Trailing garbage must be rejected
        let mut p_extra = p_enc.clone();
        p_extra.push(0x00);
        assert!(decode_instruction_borsh(&p_extra).is_err());

        let m_ix = Instruction::Manifest(manifest);
        let m_enc = encode_instruction_borsh(&m_ix);
        assert_eq!(decode_instruction_borsh(&m_enc).unwrap(), m_ix);
    }

    #[test]
    fn decode_public_tx_rejects_non_public_and_wrong_program() {
        let good_prog = base58_decode_32(TESTNET_LEZ_CHUNK_PROGRAM).unwrap();
        let other_prog = [0x42u8; 32];
        let sender = [0x11u8; 32];
        let (manifest, _) = make_manifest_and_pieces(b"test", 4, "t.txt", "text/plain");
        let ix = Instruction::Manifest(manifest);

        let good_tx = encode_public_tx_borsh(sender, good_prog, 7, &ix);
        assert_eq!(decode_public_tx_instruction(&good_tx, &[good_prog]).unwrap(), (ix.clone(), good_prog));
        // Any program in the accepted list is fine; the one called is reported.
        assert_eq!(
            decode_public_tx_instruction(&good_tx, &[other_prog, good_prog]).unwrap(),
            (ix, good_prog)
        );

        // Wrong program rejected
        let err_prog = decode_public_tx_instruction(&good_tx, &[other_prog]).unwrap_err();
        assert!(err_prog.contains("calls program"), "{err_prog}");
        assert!(decode_public_tx_instruction(&good_tx, &[]).is_err());

        // Non-public transaction variant rejected
        let mut priv_tx = good_tx.clone();
        priv_tx[0] = 1;
        let err_priv = decode_public_tx_instruction(&priv_tx, &[good_prog]).unwrap_err();
        assert!(err_priv.contains("not a public LEZ transaction"), "{err_priv}");
    }

    fn spawn_mock_rpc(
        txs: HashMap<String, Value>,
        delay_ms: u64,
    ) -> (String, Arc<AtomicUsize>, Arc<AtomicUsize>, Arc<AtomicUsize>, Arc<AtomicBool>, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_bg = Arc::clone(&calls);
        let in_flight = Arc::new(AtomicUsize::new(0));
        let in_flight_bg = Arc::clone(&in_flight);
        let peak = Arc::new(AtomicUsize::new(0));
        let peak_bg = Arc::clone(&peak);
        let map = Arc::new(txs);

        let handle = std::thread::spawn(move || {
            let mut workers = Vec::new();
            while !stop_bg.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let map_c = Arc::clone(&map);
                        let calls_c = Arc::clone(&calls_bg);
                        let in_flight_c = Arc::clone(&in_flight_bg);
                        let peak_c = Arc::clone(&peak_bg);
                        workers.push(std::thread::spawn(move || {
                            let cur = in_flight_c.fetch_add(1, Ordering::SeqCst) + 1;
                            let mut prev = peak_c.load(Ordering::SeqCst);
                            while cur > prev {
                                match peak_c.compare_exchange(prev, cur, Ordering::SeqCst, Ordering::SeqCst) {
                                    Ok(_) => break,
                                    Err(actual) => prev = actual,
                                }
                            }
                            calls_c.fetch_add(1, Ordering::SeqCst);
                            if delay_ms > 0 {
                                std::thread::sleep(Duration::from_millis(delay_ms));
                            }
                            let _ = stream.set_nonblocking(false);
                            let mut reader = BufReader::new(stream.try_clone().unwrap());
                            let mut content_len = 0usize;
                            let mut line = String::new();
                            while reader.read_line(&mut line).unwrap_or(0) > 0 {
                                if line == "\r\n" || line == "\n" {
                                    break;
                                }
                                if let Some((k, v)) = line.split_once(':') {
                                    if k.eq_ignore_ascii_case("content-length") {
                                        content_len = v.trim().parse().unwrap_or(0);
                                    }
                                }
                                line.clear();
                            }
                            let mut req_body = vec![0u8; content_len];
                            let _ = reader.read_exact(&mut req_body);
                            let req_json: Value = serde_json::from_slice(&req_body).unwrap_or(Value::Null);
                            let h = req_json["params"][0].as_str().unwrap_or("").to_ascii_lowercase();
                            let resp_json = match map_c.get(&h) {
                                Some(result_val) => json!({ "jsonrpc": "2.0", "id": 1, "result": result_val }),
                                None => json!({ "jsonrpc": "2.0", "id": 1, "result": Value::Null }),
                            };
                            let resp_bytes = resp_json.to_string().into_bytes();
                            let mut w = stream;
                            let hdr = format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                resp_bytes.len()
                            );
                            let _ = w.write_all(hdr.as_bytes());
                            let _ = w.write_all(&resp_bytes);
                            let _ = w.flush();
                            in_flight_c.fetch_sub(1, Ordering::SeqCst);
                        }));
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(2));
                    }
                    Err(_) => break,
                }
            }
            for w in workers {
                let _ = w.join();
            }
        });
        (format!("http://127.0.0.1:{}", addr.port()), calls, in_flight, peak, stop, handle)
    }

    #[test]
    fn rpc_client_fetches_verifies_caches_by_root_and_enforces_limits() {
        let prog_bytes = base58_decode_32(TESTNET_LEZ_CHUNK_PROGRAM).unwrap();
        let sender = [0x22u8; 32];

        // Build a 10-piece valid file so we also exercise bounded concurrency (<= 4 in flight)
        let payload: Vec<u8> = pattern_mod251(100);
        let (mut manifest, pieces) = make_manifest_and_pieces(&payload, 10, "demo.txt", "text/plain");
        // The client checks that each answer hashes to the transaction asked for, so every
        // transaction here is served under its real hash, and the manifest lists the pieces' real
        // hashes.
        let tx_id = |tx: &[u8]| sha256(&tx[1..]);

        let mut txs: HashMap<String, Value> = HashMap::new();
        for (i, p) in pieces.iter().enumerate() {
            let p_tx = encode_public_tx_borsh(
                sender,
                prog_bytes,
                (i + 2) as u128,
                &Instruction::Piece {
                    root: p.root,
                    index: p.index,
                    total: p.total,
                    data: p.data.clone(),
                },
            );
            manifest.piece_txs[i] = tx_id(&p_tx);
            txs.insert(hex_encode(&manifest.piece_txs[i]), json!([base64_encode(&p_tx), 90 + i]));
        }
        let m_tx = encode_public_tx_borsh(sender, prog_bytes, 1, &Instruction::Manifest(manifest.clone()));
        let manifest_handle = hex_encode(&tx_id(&m_tx));
        txs.insert(manifest_handle.clone(), json!([base64_encode(&m_tx), 100]));

        // Oversize (> 128 MiB) manifest
        let mut big_manifest = manifest.clone();
        big_manifest.piece_size = 65_536;
        big_manifest.total_size = MAX_BROWSER_FILE_BYTES + 1;
        big_manifest.original_size = MAX_BROWSER_FILE_BYTES + 1;
        let big_total = big_manifest.total_size.div_ceil(u64::from(big_manifest.piece_size)) as u32;
        big_manifest.total = big_total;
        big_manifest.piece_txs = vec![[1u8; 32]; big_total as usize];
        let big_tx = encode_public_tx_borsh(sender, prog_bytes, 50, &Instruction::Manifest(big_manifest));
        let big_handle = hex_encode(&tx_id(&big_tx));
        txs.insert(big_handle.clone(), json!([base64_encode(&big_tx), 101]));

        // Tampered piece manifest (piece 0 has flipped byte)
        let mut bad_p0_data = pieces[0].data.clone();
        bad_p0_data[0] ^= 0xff;
        let bad_p0_tx = encode_public_tx_borsh(
            sender,
            prog_bytes,
            61,
            &Instruction::Piece {
                root: pieces[0].root,
                index: 0,
                total: pieces[0].total,
                data: bad_p0_data,
            },
        );
        let bad_p0_hash = tx_id(&bad_p0_tx);
        txs.insert(hex_encode(&bad_p0_hash), json!([base64_encode(&bad_p0_tx), 102]));
        let mut bad_manifest = manifest.clone();
        bad_manifest.piece_txs[0] = bad_p0_hash;
        let bad_m_tx = encode_public_tx_borsh(sender, prog_bytes, 60, &Instruction::Manifest(bad_manifest));
        let bad_handle = hex_encode(&tx_id(&bad_m_tx));
        txs.insert(bad_handle.clone(), json!([base64_encode(&bad_m_tx), 102]));

        let (rpc_url, calls, _in_flight, peak, stop, bg) = spawn_mock_rpc(txs, 12);
        let client = LezChunkClient::new(&rpc_url).unwrap();

        let dir = std::env::temp_dir().join(format!(
            "lns-lezchunk-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let mut cache = VerifiedDiskCache::new(&dir).unwrap();

        // 1. First fetch verifies all 10 pieces & caches by root; peak RPC <= 4
        let v1 = client
            .fetch_and_verify(&manifest_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        assert_eq!(v1.bytes, payload);
        assert!(!v1.from_cache);
        assert_eq!(calls.load(Ordering::SeqCst), 11); // 1 manifest + 10 pieces
        assert!(peak.load(Ordering::SeqCst) <= MAX_CONCURRENT_RPC);

        // 2. Second fetch hits root cache (only 1 RPC for manifest, 0 for pieces!)
        let v2 = client
            .fetch_and_verify(&manifest_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        assert_eq!(v2.bytes, payload);
        assert!(v2.from_cache);
        assert_eq!(calls.load(Ordering::SeqCst), 12); // +1 manifest only

        // 3. Tamper with cached file on disk -> detected, deleted, refetched cleanly
        let cached_path = dir.join(format!("lezchunk-{}.bin", v1.root_hex));
        std::fs::write(&cached_path, vec![0x99u8; payload.len()]).unwrap();
        let v3 = client
            .fetch_and_verify(&manifest_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        assert_eq!(v3.bytes, payload);
        assert!(!v3.from_cache);

        // 4. Oversize (> 128 MiB) rejected before fetching pieces
        let calls_before_big = calls.load(Ordering::SeqCst);
        let big_err = client
            .fetch_and_verify(&big_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap_err();
        assert!(big_err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{big_err}");
        assert!(big_err.contains("128 MiB"), "{big_err}");
        assert_eq!(calls.load(Ordering::SeqCst), calls_before_big + 1);

        // 5. Piece budget exhausted rejected before fetching pieces
        let budget_err = client
            .fetch_and_verify(&manifest_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], 5, &mut cache)
            .unwrap_err();
        assert!(budget_err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{budget_err}");
        assert!(budget_err.contains("128-piece"), "{budget_err}");

        // 6. Tampered piece rejected (use fresh uncached dir so root cache doesn't mask it)
        let dir2 = dir.join("fresh");
        let mut cache2 = VerifiedDiskCache::new(&dir2).unwrap();
        let bad_err = client
            .fetch_and_verify(&bad_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache2)
            .unwrap_err();
        assert!(bad_err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{bad_err}");
        assert!(bad_err.contains("Merkle root mismatch"), "{bad_err}");
        assert!(!dir2.join(format!("lezchunk-{}.bin", v1.root_hex)).exists());

        stop.store(true, Ordering::SeqCst);
        let _ = bg.join();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Real LEZ v0.4.1 testnet answers (block 3643/3645): the chunktech page, stored with lezchunk.
    #[test]
    fn live_testnet_transactions_decode_and_verify() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata/lez-live");
        let read = |h: &str| -> Value {
            let text = std::fs::read_to_string(dir.join(format!("getTransaction-{h}.json"))).unwrap();
            serde_json::from_str::<Value>(&text).unwrap()["result"].clone()
        };
        let html = std::fs::read(dir.join("chunktech-index.html")).unwrap();
        let program = base58_decode_32("G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE").unwrap();
        let root = hex_decode_32("1bb75c3fd7dd29c2338ffb3ff425a97cc22aad9e980c3c81ef31d7fca62a6927").unwrap();
        let piece_hash = "28522367745d78f45103af429a8f00aec0bc2bf9bfec7429f6ecd6b7bf1ca168";
        let manifest_hash = "582c077edf5fa6cef0ae8fcb53d6784d45f26560fff9a1d2003dfb6b802509e5";
        let piece_id = hex_decode_32(piece_hash).unwrap();

        let (Instruction::Manifest(m), called) = extract_instruction_from_rpc_result(&read(manifest_hash), &hex_decode_32(manifest_hash).unwrap(), &[program]).unwrap() else {
            panic!("expected the manifest")
        };
        assert_eq!(called, program);
        assert_eq!((m.version, m.root, m.total_size, m.piece_size, m.total), (1, root, 1297, 65536, 1));
        assert_eq!((m.encoding, m.original_size), (ENCODING_NONE, 1297));
        assert_eq!(m.file_sha256, sha256(&html));
        assert_eq!((m.filename.as_str(), m.mime.as_str()), ("chunktech-index.html", "text/html"));
        assert_eq!(m.piece_txs, vec![hex_decode_32(piece_hash).unwrap()]);

        let piece_result = read(piece_hash);
        let (ix, _) = extract_instruction_from_rpc_result(&piece_result, &piece_id, &[program]).unwrap();
        let piece = PieceData::from_instruction(ix).unwrap();
        assert_eq!((piece.root, piece.index, piece.total), (root, 0, 1));
        assert_eq!(piece.data, html);
        assert_eq!(verify_and_reassemble(&m, &[piece]).unwrap(), html);

        // Another program id: refused.
        let mut other = program;
        other[0] ^= 1;
        assert!(extract_instruction_from_rpc_result(&piece_result, &piece_id, &[other]).unwrap_err().contains("expected"));
        // The live format 1 file still reads with a second (future format 2) program listed.
        assert!(extract_instruction_from_rpc_result(&piece_result, &piece_id, &[other, program]).is_ok());
        // A sequencer answering the manifest's hash with the piece (or anything else): refused.
        let swapped = extract_instruction_from_rpc_result(&piece_result, &hex_decode_32(manifest_hash).unwrap(), &[program]);
        assert!(swapped.unwrap_err().contains("another transaction"));
        // Truncated payload: refused.
        let text = piece_result[0].as_str().unwrap();
        let raw = base64_decode(text).unwrap();
        let cut = json!([base64_encode(&raw[..raw.len() / 2]), 3643]);
        assert!(extract_instruction_from_rpc_result(&cut, &piece_id, &[program]).is_err());
        // Not the real shape: refused.
        assert!(extract_instruction_from_rpc_result(&json!({"transaction": text}), &piece_id, &[program]).is_err());
        assert!(extract_instruction_from_rpc_result(&json!([text]), &piece_id, &[program]).is_err());
        assert!(extract_instruction_from_rpc_result(&Value::Null, &piece_id, &[program]).unwrap_err().contains("not found"));
        // base64 round trip.
        assert_eq!(base64_encode(&raw), text);
    }

    #[test]
    fn lez_chunk_cid_encode_decode_roundtrip_and_non_chunk_rejection() {
        let hash_hex = "582c077edf5fa6cef0ae8fcb53d6784d45f26560fff9a1d2003dfb6b802509e5";
        let expected_cid = "zz3MgqSM51NLftJAXR78DJxXHjVKvugoDyb1fcqPqWemgNZVEAxNp";

        assert_eq!(hash_from_cid(expected_cid).as_deref(), Some(hash_hex));
        assert!(is_lez_chunk_cid(expected_cid));
        assert_eq!(cid_from_hash_hex(hash_hex).unwrap(), expected_cid);
        assert_eq!(
            cid_from_hash(&hex_decode_32(hash_hex).unwrap()),
            expected_cid
        );

        // Zero hash & all-FF hash roundtrip cleanly
        let zero = [0u8; 32];
        let zero_hex = "0".repeat(64);
        let zero_cid = cid_from_hash(&zero);
        assert!(zero_cid.starts_with('z'));
        assert_eq!(hash_from_cid(&zero_cid).as_deref(), Some(zero_hex.as_str()));

        let ones = [0xffu8; 32];
        let ones_hex = "f".repeat(64);
        let ones_cid = cid_from_hash(&ones);
        assert_eq!(hash_from_cid(&ones_cid).as_deref(), Some(ones_hex.as_str()));

        // Storage CIDs and malformed strings are never recognized as lez-chunk CIDs
        assert!(!is_lez_chunk_cid("zDvZRwzm4VddExampleNotLezChunkAAAAAAAAAAAAAAAAAAAAAAAAAA"));
        assert!(!is_lez_chunk_cid("bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi"));
        assert!(!is_lez_chunk_cid("z111"));
        assert!(!is_lez_chunk_cid(""));
        assert_eq!(hash_from_cid("zDvZRwzm4VddExampleNotLezChunkAAAAAAAAAAAAAAAAAAAAAAAAAA"), None);
    }

    #[test]
    fn probe_manifest_size_reads_only_manifest_without_fetching_pieces() {
        struct ManifestOnlyFetcher {
            manifest_handle: String,
            manifest: Manifest,
        }
        impl LezTxFetcher for ManifestOnlyFetcher {
            fn fetch_tx_instruction(
                &self,
                tx_hash_hex: &str,
                accepted_programs: &[[u8; 32]],
            ) -> Result<(Instruction, [u8; 32]), String> {
                if tx_hash_hex == self.manifest_handle {
                    Ok((Instruction::Manifest(self.manifest.clone()), accepted_programs[0]))
                } else {
                    panic!("probe_manifest_size must not fetch piece tx {tx_hash_hex}");
                }
            }
        }

        let payload = b"hello world media probe";
        let bundle = build_bundle(payload, 65_536).unwrap();
        let manifest_handle = hex_encode(&sha256(b"probe-manifest"));
        let manifest = Manifest {
            version: VERSION_1,
            root: bundle.root,
            total_size: bundle.total_size,
            piece_size: bundle.piece_size,
            total: bundle.total,
            file_sha256: bundle.file_sha256,
            filename: "clip.mp4".to_owned(),
            mime: "video/mp4".to_owned(),
            piece_txs: vec![sha256(b"piece-0-should-not-be-fetched")],
            encoding: ENCODING_NONE,
            original_size: bundle.total_size,
        };
        let fetcher = ManifestOnlyFetcher {
            manifest_handle: manifest_handle.clone(),
            manifest,
        };
        let prog = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let sz = probe_manifest_size_with_fetcher(&fetcher, &manifest_handle, &[prog]).unwrap();
        assert_eq!(sz, payload.len() as u64);

        // A format 2 zstd file reports its original (decoded) size, not the stored size.
        let mut v2 = fetcher.manifest.clone();
        v2.version = VERSION_2;
        v2.encoding = ENCODING_ZSTD;
        v2.original_size = 5_000;
        let fetcher_v2 = ManifestOnlyFetcher { manifest_handle: manifest_handle.clone(), manifest: v2 };
        assert_eq!(probe_manifest_size_with_fetcher(&fetcher_v2, &manifest_handle, &[prog]).unwrap(), 5_000);
        let none: [&str; 0] = [];
        assert!(probe_manifest_size_with_fetcher(&fetcher_v2, &manifest_handle, &none).is_err());
    }

    // ── Format version 2 (zstd + bigger pieces) ─────────────────────────────────

    /// The mock transaction hashes `vectors.json` puts in its manifests.
    fn mock_txs(n: u32) -> Vec<[u8; 32]> {
        (0..n).map(|i| sha256(format!("mock-tx-{i}").as_bytes())).collect()
    }

    /// Deterministic incompressible bytes (xorshift64).
    fn noise(len: usize, seed: u64) -> Vec<u8> {
        let mut x = seed | 1;
        (0..len)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                (x >> 24) as u8
            })
            .collect()
    }

    /// A format 2 file: `original` stored as is (encoding 0) or as one zstd stream (encoding 1).
    fn make_v2(original: &[u8], encoding: u8, piece_size: u32, filename: &str, mime: &str) -> (Manifest, Vec<PieceData>) {
        let stored = match encoding {
            ENCODING_ZSTD => zstd::bulk::compress(original, 19).unwrap(),
            _ => original.to_vec(),
        };
        let (mut m, pieces) = make_manifest_and_pieces(&stored, piece_size, filename, mime);
        m.version = VERSION_2;
        m.encoding = encoding;
        m.original_size = original.len() as u64;
        m.file_sha256 = sha256(original);
        (m, pieces)
    }

    fn vector_bytes(v: &Value) -> Vec<u8> {
        if let Some(hex) = v["data_hex"].as_str() {
            hex_decode(hex).unwrap()
        } else {
            pattern_mod251(v["size"].as_u64().unwrap() as usize)
        }
    }

    #[test]
    fn v1_manifest_vectors_decode_byte_for_byte() {
        let root_val: Value = serde_json::from_str(VECTORS_JSON).unwrap();
        let list = root_val["v1_manifests"].as_array().expect("v1_manifests");
        assert!(!list.is_empty());
        for mv in list {
            let name = mv["vector"].as_str().unwrap();
            let v = root_val["vectors"].as_array().unwrap().iter().find(|v| v["name"] == name).unwrap();
            let data = vector_bytes(v);
            let bundle = build_bundle(&data, v["piece_size"].as_u64().unwrap() as u32).unwrap();
            let expected = Manifest {
                version: VERSION_1,
                root: bundle.root,
                total_size: bundle.total_size,
                piece_size: bundle.piece_size,
                total: bundle.total,
                file_sha256: bundle.file_sha256,
                filename: "sample.bin".into(),
                mime: "application/octet-stream".into(),
                piece_txs: mock_txs(bundle.total),
                encoding: ENCODING_NONE,
                original_size: bundle.total_size,
            };
            let bytes = hex_decode(mv["manifest_hex"].as_str().unwrap()).unwrap();
            let Instruction::Manifest(m) = decode_instruction_borsh(&bytes).unwrap() else { panic!("{name}") };
            assert_eq!(m, expected, "{name}");
            validate_manifest(&m).unwrap();
            assert_eq!(encode_instruction_borsh(&Instruction::Manifest(m)), bytes, "{name}");
            // A version 1 manifest followed by version 2 fields is refused (trailing bytes).
            let mut extra = bytes.clone();
            extra.extend_from_slice(&[1, 0, 0, 0, 0, 0, 0, 0, 0]);
            assert!(decode_instruction_borsh(&extra).is_err(), "{name}");
        }
    }

    #[test]
    fn v2_vectors_decode_verify_and_decompress() {
        let root_val: Value = serde_json::from_str(VECTORS_JSON).unwrap();
        let list = root_val["v2_vectors"].as_array().expect("v2_vectors");
        assert!(list.iter().any(|v| v["encoding"] == 1), "a zstd vector");
        assert!(list.iter().any(|v| v["encoding"] == 0), "a raw vector");
        for v in list {
            let name = v["name"].as_str().unwrap();
            let original = hex_decode(v["original_hex"].as_str().unwrap()).unwrap();
            let stored = hex_decode(v["stored_hex"].as_str().unwrap()).unwrap();
            let piece_size = v["piece_size"].as_u64().unwrap() as u32;
            let bundle = build_bundle(&stored, piece_size).unwrap();
            assert_eq!(u64::from(bundle.total), v["expected_total"].as_u64().unwrap(), "{name}");
            assert_eq!(hex_encode(&bundle.root), v["root"].as_str().unwrap(), "{name}");
            let want_leaves: Vec<String> =
                v["leaves"].as_array().unwrap().iter().map(|l| l.as_str().unwrap().to_owned()).collect();
            assert_eq!(bundle.leaves.iter().map(|l| hex_encode(l)).collect::<Vec<_>>(), want_leaves, "{name}");

            // The manifest bytes decode to the fields of SPEC.md version 2 and re-encode identically.
            let bytes = hex_decode(v["manifest_hex"].as_str().unwrap()).unwrap();
            let Instruction::Manifest(m) = decode_instruction_borsh(&bytes).unwrap() else { panic!("{name}") };
            let expected = Manifest {
                version: VERSION_2,
                root: bundle.root,
                total_size: v["total_size"].as_u64().unwrap(),
                piece_size,
                total: bundle.total,
                file_sha256: hex_decode_32(v["file_sha256"].as_str().unwrap()).unwrap(),
                filename: v["filename"].as_str().unwrap().to_owned(),
                mime: v["mime"].as_str().unwrap().to_owned(),
                piece_txs: mock_txs(bundle.total),
                encoding: v["encoding"].as_u64().unwrap() as u8,
                original_size: v["original_size"].as_u64().unwrap(),
            };
            assert_eq!(m, expected, "{name}");
            assert_eq!(encode_instruction_borsh(&Instruction::Manifest(m.clone())), bytes, "{name}");
            validate_manifest(&m).unwrap();

            // Readers get the original file back.
            let pieces: Vec<PieceData> = chunk_bytes(&stored, piece_size)
                .unwrap()
                .iter()
                .enumerate()
                .map(|(i, d)| PieceData { root: bundle.root, index: i as u32, total: bundle.total, data: d.to_vec() })
                .collect();
            assert_eq!(verify_and_reassemble(&m, &pieces).unwrap(), original, "{name}");

            // Wrong file SHA-256: refused.
            let mut wrong_sha = m.clone();
            wrong_sha.file_sha256[0] ^= 1;
            assert!(verify_and_reassemble(&wrong_sha, &pieces).unwrap_err().contains("SHA-256"), "{name}");
            // Corrupted piece: refused at the Merkle root, before any decompression.
            let mut flipped = pieces.clone();
            flipped[0].data[0] ^= 1;
            assert!(verify_and_reassemble(&m, &flipped).unwrap_err().contains("Merkle root mismatch"), "{name}");
            if m.encoding == ENCODING_ZSTD {
                // Wrong original_size, too small: the decoder stops at the cap and refuses.
                let mut small = m.clone();
                small.original_size -= 1;
                let err = verify_and_reassemble(&small, &pieces).unwrap_err();
                assert!(err.contains("more than original_size"), "{name}: {err}");
                // Wrong original_size, too big: the length check refuses.
                let mut big = m.clone();
                big.original_size += 1;
                assert!(verify_and_reassemble(&big, &pieces).unwrap_err().contains("decoded size"), "{name}");
            } else {
                // Encoding 0 must declare original_size == total_size.
                let mut odd = m.clone();
                odd.original_size += 1;
                assert!(validate_manifest(&odd).is_err(), "{name}");
            }
        }
    }

    #[test]
    fn zip_bomb_is_refused_without_allocating_original_size() {
        // 8 MiB of zeros compresses to a few hundred bytes.
        let bomb = zstd::bulk::compress(&vec![0u8; 8 << 20], 19).unwrap();
        assert!(bomb.len() < 4096, "8 MiB of zeros compresses to {} bytes", bomb.len());
        let err = zstd_decompress_capped(&bomb, 1000).unwrap_err();
        assert!(err.contains("more than original_size"), "{err}");
        assert_eq!(zstd_decompress_capped(&bomb, 8 << 20).unwrap().len(), 8 << 20);
        assert!(zstd_decompress_capped(b"not zstd", 100).is_err());
        // A cap of 2^32 is never preallocated: a tiny stream with a huge cap is fine.
        let tiny = zstd::bulk::compress(b"hello", 19).unwrap();
        assert_eq!(zstd_decompress_capped(&tiny, MAX_ORIGINAL_SIZE).unwrap(), b"hello");

        // Through the reader: a manifest claiming 1,000 bytes for the bomb is refused, with every
        // piece and the root over the stored bytes checked first (they are valid here).
        let (mut m, pieces) = make_manifest_and_pieces(&bomb, 64, "bomb.bin", "application/octet-stream");
        m.version = VERSION_2;
        m.encoding = ENCODING_ZSTD;
        m.original_size = 1000;
        m.file_sha256 = [0u8; 32];
        validate_manifest(&m).unwrap();
        assert!(verify_and_reassemble_stored(&m, &pieces).is_ok());
        let err = verify_and_reassemble(&m, &pieces).unwrap_err();
        assert!(err.contains("more than original_size"), "{err}");
    }

    #[test]
    fn unknown_version_and_encoding_are_refused() {
        let (m, pieces) = make_v2(&pattern_mod251(1000), ENCODING_NONE, 100, "f", "m");
        validate_manifest(&m).unwrap();
        assert_eq!(verify_and_reassemble(&m, &pieces).unwrap(), pattern_mod251(1000));

        for version in [0u8, 3, 255] {
            let mut x = m.clone();
            x.version = version;
            x.encoding = ENCODING_NONE;
            x.original_size = x.total_size;
            let err = validate_manifest(&x).unwrap_err();
            assert!(err.contains("unsupported manifest version"), "{version}: {err}");
            assert!(verify_and_reassemble(&x, &pieces).is_err());
            // On the wire: decodes with the version 1 layout, then is refused.
            let wire = encode_instruction_borsh(&Instruction::Manifest(x.clone()));
            let Instruction::Manifest(back) = decode_instruction_borsh(&wire).unwrap() else { panic!() };
            assert!(validate_manifest(&back).is_err());
        }
        for encoding in [2u8, 3, 255] {
            let mut x = m.clone();
            x.encoding = encoding;
            let err = validate_manifest(&x).unwrap_err();
            assert!(err.contains("unknown encoding"), "{encoding}: {err}");
            let wire = encode_instruction_borsh(&Instruction::Manifest(x.clone()));
            let Instruction::Manifest(back) = decode_instruction_borsh(&wire).unwrap() else { panic!() };
            assert_eq!(back.encoding, encoding);
            assert!(validate_manifest(&back).is_err());
            assert!(verify_and_reassemble(&x, &pieces).is_err());
        }
        // A version 1 manifest cannot carry an encoding.
        let mut x = m.clone();
        x.version = VERSION_1;
        validate_manifest(&x).unwrap();
        x.encoding = ENCODING_ZSTD;
        assert!(validate_manifest(&x).is_err());
        // original_size bounds in version 2.
        let mut z = m.clone();
        z.encoding = ENCODING_ZSTD;
        z.original_size = 0;
        assert!(validate_manifest(&z).is_err());
        z.original_size = MAX_ORIGINAL_SIZE + 1;
        assert!(validate_manifest(&z).is_err());
        z.original_size = MAX_ORIGINAL_SIZE;
        validate_manifest(&z).unwrap();
    }

    #[test]
    fn piece_size_caps_are_64_kib_in_v1_and_448_kib_in_v2() {
        assert_eq!(MAX_PIECE, 448 * 1024);
        assert_eq!(MAX_PIECE_V1, 64 * 1024);
        let data = noise(MAX_PIECE + 10, 7);
        let (v2, pieces) = make_v2(&data, ENCODING_NONE, MAX_PIECE as u32, "big.bin", "application/octet-stream");
        assert_eq!(v2.total, 2);
        assert_eq!(verify_and_reassemble(&v2, &pieces).unwrap(), data);
        // The same pieces under a version 1 manifest: refused (piece_size over 64 KiB).
        let mut v1 = v2.clone();
        v1.version = VERSION_1;
        assert!(validate_manifest(&v1).unwrap_err().contains("piece_size"));
        assert!(verify_and_reassemble(&v1, &pieces).is_err());
        // Over 448 KiB: refused in a manifest and in a piece.
        let mut over = v2.clone();
        over.piece_size = MAX_PIECE as u32 + 1;
        assert!(validate_manifest(&over).is_err());
        assert!(validate_piece(0, 1, &vec![1u8; MAX_PIECE + 1]).is_err());
        validate_piece(0, 1, &vec![1u8; MAX_PIECE]).unwrap();
        // A piece at the cap survives the Borsh and transaction decoders.
        let ix = Instruction::Piece { root: [9; 32], index: 0, total: 1, data: vec![7; MAX_PIECE] };
        let prog = base58_decode_32(TESTNET_LEZ_CHUNK_PROGRAM).unwrap();
        let tx = encode_public_tx_borsh([1; 32], prog, 0, &ix);
        let rpc = json!([base64_encode(&tx), 1]);
        assert!(rpc[0].as_str().unwrap().len() < MAX_RPC_RESPONSE_BYTES);
        assert_eq!(extract_instruction_from_rpc_result(&rpc, &sha256(&tx[1..]), &[prog]).unwrap(), (ix, prog));
        let over_ix = Instruction::Piece { root: [9; 32], index: 0, total: 1, data: vec![7; MAX_PIECE + 1] };
        assert!(decode_instruction_borsh(&encode_instruction_borsh(&over_ix)).is_err());
    }

    /// Mock RPC entries for one file: the manifest under `manifest_program`, its pieces under
    /// `piece_program`.
    fn file_txs(
        txs: &mut HashMap<String, Value>,
        handle: &str,
        manifest: &Manifest,
        pieces: &[PieceData],
        manifest_program: [u8; 32],
        piece_program: [u8; 32],
    ) {
        let sender = [0x33u8; 32];
        let m_tx = encode_public_tx_borsh(sender, manifest_program, 1, &Instruction::Manifest(manifest.clone()));
        txs.insert(handle.to_owned(), json!([base64_encode(&m_tx), 200]));
        for (i, p) in pieces.iter().enumerate() {
            let ix = Instruction::Piece { root: p.root, index: p.index, total: p.total, data: p.data.clone() };
            let p_tx = encode_public_tx_borsh(sender, piece_program, 2, &ix);
            txs.insert(hex_encode(&manifest.piece_txs[i]), json!([base64_encode(&p_tx), 199]));
        }
    }

    fn fresh_cache(tag: &str) -> (std::path::PathBuf, VerifiedDiskCache) {
        let dir = std::env::temp_dir().join(format!(
            "lns-lezchunk-v2-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let cache = VerifiedDiskCache::new(&dir).unwrap();
        (dir, cache)
    }

    #[test]
    fn rpc_reads_v2_zstd_and_big_pieces_and_caches_stored_bytes() {
        let prog = base58_decode_32(TESTNET_LEZ_CHUNK_PROGRAM).unwrap();
        let mut txs: HashMap<String, Value> = HashMap::new();

        // 1. zstd HTML (compresses well), two pieces.
        let html: Vec<u8> = "<p>lez-chunk version 2 stores this paragraph compressed.</p>\n".repeat(200).into_bytes();
        let (zm, zp) = make_v2(&html, ENCODING_ZSTD, 512, "index.html", "text/html");
        assert!(zm.total_size < zm.original_size);
        let z_handle = hex_encode(&sha256(b"v2-zstd-manifest"));
        file_txs(&mut txs, &z_handle, &zm, &zp, prog, prog);

        // 2. 300 KB of noise as one 448 KiB-cap piece (over the old 64 KiB limit), zstd.
        let big = noise(300_000, 11);
        let (bm, bp) = make_v2(&big, ENCODING_ZSTD, MAX_PIECE as u32, "noise.bin", "application/octet-stream");
        assert_eq!(bm.total, 1);
        assert!(bp[0].data.len() > MAX_PIECE_V1);
        let b_handle = hex_encode(&sha256(b"v2-big-manifest"));
        file_txs(&mut txs, &b_handle, &bm, &bp, prog, prog);

        // 3. A zstd file whose manifest claims too small an original_size (a zip bomb).
        let (mut bomb_m, bomb_p) = make_v2(&vec![0u8; 1 << 20], ENCODING_ZSTD, 4096, "bomb.bin", "application/octet-stream");
        bomb_m.original_size = 10_000;
        let bomb_handle = hex_encode(&sha256(b"v2-bomb-manifest"));
        file_txs(&mut txs, &bomb_handle, &bomb_m, &bomb_p, prog, prog);

        // 4. A zstd file with a corrupted piece (other content: a root of its own, not cached).
        let html_c = [html.as_slice(), &b"<p>corrupted copy</p>"[..]].concat();
        let (cm, mut cp) = make_v2(&html_c, ENCODING_ZSTD, 512, "c.html", "text/html");
        let mut cm = cm;
        cm.piece_txs = cm.piece_txs.iter().map(|t| sha256(&[t.as_slice(), &b"-corrupt"[..]].concat())).collect();
        cp[0].data[3] ^= 0x40;
        let c_handle = hex_encode(&sha256(b"v2-corrupt-manifest"));
        file_txs(&mut txs, &c_handle, &cm, &cp, prog, prog);

        // 5. Over the 128 MiB browser limit once decoded (stored size is small).
        let (mut huge_m, huge_p) = make_v2(&html, ENCODING_ZSTD, 512, "huge.html", "text/html");
        huge_m.original_size = MAX_BROWSER_FILE_BYTES + 1;
        huge_m.piece_txs = huge_m.piece_txs.iter().map(|t| sha256(&[t.as_slice(), &b"-huge"[..]].concat())).collect();
        let huge_handle = hex_encode(&sha256(b"v2-huge-manifest"));
        file_txs(&mut txs, &huge_handle, &huge_m, &huge_p, prog, prog);

        let (rpc_url, calls, _in_flight, _peak, stop, bg) = spawn_mock_rpc(txs, 0);
        let client = LezChunkClient::new(&rpc_url).unwrap().without_tx_hash_check();
        let (dir, mut cache) = fresh_cache("rpc");

        let z1 = client.fetch_and_verify(&z_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache).unwrap();
        assert_eq!(z1.bytes, html);
        assert!(!z1.from_cache);
        assert_eq!((z1.manifest.version, z1.manifest.encoding_name()), (VERSION_2, "zstd"));
        assert_eq!(z1.program_id, TESTNET_LEZ_CHUNK_PROGRAM);
        // The cache holds the stored (compressed) bytes under the root.
        let cached = std::fs::read(dir.join(format!("lezchunk-{}.bin", z1.root_hex))).unwrap();
        assert_eq!(cached.len() as u64, zm.total_size);
        let z2 = client.fetch_and_verify(&z_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache).unwrap();
        assert!(z2.from_cache, "second read comes from the cache");
        assert_eq!(z2.bytes, html);

        let b1 = client.fetch_and_verify(&b_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache).unwrap();
        assert_eq!(b1.bytes, big);
        assert!(!b1.from_cache);
        let b2 = client.fetch_and_verify(&b_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache).unwrap();
        assert!(b2.from_cache);
        assert_eq!(b2.bytes, big);

        let bomb_err = client
            .fetch_and_verify(&bomb_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap_err();
        assert!(bomb_err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{bomb_err}");
        assert!(bomb_err.contains("more than original_size"), "{bomb_err}");

        let c_err = client
            .fetch_and_verify(&c_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap_err();
        assert!(c_err.contains("Merkle root mismatch"), "{c_err}");

        let before = calls.load(Ordering::SeqCst);
        let huge_err = client
            .fetch_and_verify(&huge_handle, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap_err();
        assert!(huge_err.contains("128 MiB"), "{huge_err}");
        assert_eq!(calls.load(Ordering::SeqCst), before + 1, "refused before fetching pieces");

        stop.store(true, Ordering::SeqCst);
        let _ = bg.join();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn any_listed_program_is_accepted_and_pieces_must_match_the_manifest_program() {
        let old_prog = base58_decode_32(TESTNET_LEZ_CHUNK_PROGRAM).unwrap();
        let new_prog = [0x5au8; 32];
        let new_id = base58_encode_32(&new_prog);
        let stranger = [0x77u8; 32];
        let mut txs: HashMap<String, Value> = HashMap::new();

        let text = b"a file stored with the next lez-chunk program".to_vec();
        let (m, p) = make_v2(&text, ENCODING_NONE, 16, "n.txt", "text/plain");
        let on_new = hex_encode(&sha256(b"on-new"));
        file_txs(&mut txs, &on_new, &m, &p, new_prog, new_prog);

        let (m2, p2) = make_v2(b"mixed programs file", ENCODING_NONE, 8, "m.txt", "text/plain");
        let mixed = hex_encode(&sha256(b"mixed"));
        file_txs(&mut txs, &mixed, &m2, &p2, new_prog, old_prog);

        let (m3, p3) = make_v2(b"a stranger's program", ENCODING_NONE, 8, "s.txt", "text/plain");
        let foreign = hex_encode(&sha256(b"foreign"));
        file_txs(&mut txs, &foreign, &m3, &p3, stranger, stranger);

        let (rpc_url, _calls, _in_flight, _peak, stop, bg) = spawn_mock_rpc(txs, 0);
        let client = LezChunkClient::new(&rpc_url).unwrap().without_tx_hash_check();
        let (dir, mut cache) = fresh_cache("progs");
        let both = [TESTNET_LEZ_CHUNK_PROGRAM.to_owned(), new_id.clone()];

        // Second listed id: accepted, and reported as the file's program.
        let ok = client.fetch_and_verify(&on_new, &both, MAX_BROWSER_PIECES_PER_VIEW, &mut cache).unwrap();
        assert_eq!(ok.bytes, text);
        assert_eq!(ok.program_id, new_id);
        // Only the old id listed: refused.
        let (dir2, mut cache2) = fresh_cache("progs-old-only");
        let err = client
            .fetch_and_verify(&on_new, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache2)
            .unwrap_err();
        assert!(err.contains("calls program"), "{err}");
        // Pieces sent to a different (even listed) program than the manifest: refused.
        let err = client.fetch_and_verify(&mixed, &both, MAX_BROWSER_PIECES_PER_VIEW, &mut cache).unwrap_err();
        assert!(err.contains("calls program"), "{err}");
        // A program not in the list: refused.
        let err = client.fetch_and_verify(&foreign, &both, MAX_BROWSER_PIECES_PER_VIEW, &mut cache).unwrap_err();
        assert!(err.contains("calls program"), "{err}");
        // An empty list or a bad id: refused before any RPC.
        let none: [&str; 0] = [];
        assert!(client.fetch_and_verify(&on_new, &none, 1, &mut cache).unwrap_err().contains("no lez-chunk program id"));
        assert!(client.fetch_and_verify(&on_new, &["not-base58-0OIl"], 1, &mut cache).unwrap_err().contains("invalid lez-chunk program id"));

        stop.store(true, Ordering::SeqCst);
        let _ = bg.join();
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&dir2);
    }

    // ── A real format 2 file on the LEZ testnet (program Gh1qTEP…, blocks 8780-8785) ──────────

    const LIVE_V2_CID: &str = "zz3MgqSM5AzPQMtbnmETiw71PuVnGmx9U83j8AyonzxCZD1dAipc7";
    const LIVE_V2_HANDLE: &str = "e72135d061802710cd21ab384a8d075f39a687460249edb9af91137fbcc7b208";
    const LIVE_V2_PROGRAM: &str = "Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb";
    const LIVE_V2_SIZE: usize = 748_544;
    const LIVE_V2_SHA256: &str = "6ef034f7a7ac2823cae7dcd51521237508048df3a7ecee44d720d5e18307d9da";

    /// The recorded `getTransaction` results for the live format 2 file, by transaction hash.
    fn live_v2_results() -> HashMap<String, Value> {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata/lez-live");
        [
            LIVE_V2_HANDLE,
            "a2a9475e872c9dafdd476d32ca149004bb519465b6c074c65680444b951bc0a4",
            "369a4f9c498fb6a2204206691c6cf11a4303a6c9fe73ab47ac52496a2be4d1bb",
        ]
        .iter()
        .map(|h| {
            let text = std::fs::read_to_string(dir.join(format!("getTransaction-{h}.json"))).unwrap();
            (h.to_string(), serde_json::from_str::<Value>(&text).unwrap()["result"].clone())
        })
        .collect()
    }

    fn check_live_v2(v: &VerifiedLezChunk) {
        assert_eq!(v.bytes.len(), LIVE_V2_SIZE);
        assert_eq!(hex_encode(&sha256(&v.bytes)), LIVE_V2_SHA256);
        assert_eq!(v.file_sha256_hex, LIVE_V2_SHA256);
        assert_eq!(v.program_id, LIVE_V2_PROGRAM);
        let m = &v.manifest;
        assert_eq!((m.version, m.encoding, m.original_size), (VERSION_2, ENCODING_ZSTD, LIVE_V2_SIZE as u64));
        assert_eq!((m.total_size, m.piece_size, m.total), (86_832, 65_536, 2));
        assert_eq!(v.root_hex, "8b676427814e93b335666bf9e6b21fb4251441a28414293b044e0d74940cd23b");
        assert_eq!((m.filename.as_str(), m.mime.as_str()), ("site-text.tar", "application/octet-stream"));
    }

    /// The real testnet answers, served over HTTP to the browser's real client (`LezChunkClient`)
    /// with the built-in network profile's program list.
    #[test]
    fn live_testnet_v2_zstd_file_reads_through_the_real_client() {
        assert_eq!(hash_from_cid(LIVE_V2_CID).as_deref(), Some(LIVE_V2_HANDLE));
        let (profile, _, _) = crate::network::select("lez-testnet", None);
        assert!(profile.lez_chunk.iter().any(|p| p == LIVE_V2_PROGRAM));

        let (rpc_url, calls, _in_flight, _peak, stop, bg) = spawn_mock_rpc(live_v2_results(), 0);
        let client = LezChunkClient::new(&rpc_url).unwrap();
        let (dir, mut cache) = fresh_cache("live-v2");
        let first = client
            .fetch_and_verify(LIVE_V2_HANDLE, &profile.lez_chunk, MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        check_live_v2(&first);
        assert!(!first.from_cache);
        assert_eq!(calls.load(Ordering::SeqCst), 3);
        let again = client
            .fetch_and_verify(LIVE_V2_HANDLE, &profile.lez_chunk, MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        check_live_v2(&again);
        assert!(again.from_cache);
        // Only the format 1 program listed: refused.
        let (dir2, mut cache2) = fresh_cache("live-v2-old");
        let err = client
            .fetch_and_verify(LIVE_V2_HANDLE, &[TESTNET_LEZ_CHUNK_PROGRAM], MAX_BROWSER_PIECES_PER_VIEW, &mut cache2)
            .unwrap_err();
        assert!(err.contains("calls program"), "{err}");
        // A flipped bit in a real piece: refused at the Merkle root.
        let mut bad = live_v2_results();
        let key = "369a4f9c498fb6a2204206691c6cf11a4303a6c9fe73ab47ac52496a2be4d1bb";
        let mut raw = base64_decode(bad[key][0].as_str().unwrap()).unwrap();
        let (_, msg) = decode_public_root_call(&raw).unwrap();
        let at = raw.windows(msg.len()).position(|w| w == msg.as_slice()).unwrap();
        raw[at + msg.len() - 1] ^= 1; // the piece's last data byte
        let block = bad[key][1].clone();
        bad.insert(key.to_owned(), json!([base64_encode(&raw), block]));
        let fake = VecFetcher(bad);
        let (dir3, mut cache3) = fresh_cache("live-v2-bad");
        let err = fetch_and_verify_with_fetcher(&fake, LIVE_V2_HANDLE, &profile.lez_chunk, 128, MAX_BROWSER_FILE_BYTES, &mut cache3)
            .unwrap_err();
        assert!(err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{err}");
        assert!(err.contains("Merkle root mismatch"), "{err}");
        // The untouched recording through the same fetcher reads fine.
        let (dir4, mut cache4) = fresh_cache("live-v2-ok");
        let ok = fetch_and_verify_with_fetcher(&VecFetcher(live_v2_results()), LIVE_V2_HANDLE, &profile.lez_chunk, 128, MAX_BROWSER_FILE_BYTES, &mut cache4)
            .unwrap();
        check_live_v2(&ok);

        stop.store(true, Ordering::SeqCst);
        let _ = bg.join();
        for d in [dir, dir2, dir3, dir4] {
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    /// Serves recorded `getTransaction` results without HTTP. Several tests serve made-up
    /// transactions under made-up hashes, so this skips the hash check that the real client
    /// always makes (`live_testnet_transactions_decode_and_verify` covers that check).
    struct VecFetcher(HashMap<String, Value>);

    impl LezTxFetcher for VecFetcher {
        fn fetch_tx_instruction(&self, tx_hash_hex: &str, accepted: &[[u8; 32]]) -> Result<(Instruction, [u8; 32]), String> {
            let result = self.0.get(tx_hash_hex).cloned().unwrap_or(Value::Null);
            decode_public_tx_instruction(&rpc_result_bytes(&result)?, accepted)
        }
    }

    /// Verifies the raised 128 MiB browser file limit: a 26.6 MB magazine manifest passes the
    /// size gate while 128 MiB + 1 is refused before fetching any piece transactions.
    #[test]
    fn browser_file_limit_is_128_mib() {
        assert_eq!(MAX_BROWSER_FILE_BYTES, 128 * 1024 * 1024);
        let prog = base58_decode_32(TESTNET_LEZ_CHUNK_PROGRAM).unwrap();
        let sample = b"%PDF-1.7\nhello magazine\n".to_vec();
        let (mut over_m, over_p) = make_v2(&sample, ENCODING_ZSTD, 4096, "oversize.pdf", "application/pdf");
        over_m.original_size = MAX_BROWSER_FILE_BYTES + 1;
        let over_handle = hex_encode(&sha256(b"manifest-over-128-mib"));

        let (mut under_m, _under_p) = make_v2(&sample, ENCODING_ZSTD, 4096, "lan-03.pdf", "application/pdf");
        under_m.original_size = 26_600_000;
        let under_handle = hex_encode(&sha256(b"manifest-26mb-magazine"));

        let mut txs: HashMap<String, Value> = HashMap::new();
        file_txs(&mut txs, &over_handle, &over_m, &over_p, prog, prog);
        // Only publish the manifest for under_m (missing piece tx proves it passed the 128 MiB gate).
        let under_tx = encode_public_tx_borsh([0x22u8; 32], prog, 1, &Instruction::Manifest(under_m));
        txs.insert(under_handle.clone(), json!([base64_encode(&under_tx), 10]));

        let fake = VecFetcher(txs);
        let (dir, mut cache) = fresh_cache("limit-128-mib");
        let over_err = fetch_and_verify_with_fetcher(
            &fake,
            &over_handle,
            &[TESTNET_LEZ_CHUNK_PROGRAM],
            MAX_BROWSER_PIECES_PER_VIEW,
            MAX_BROWSER_FILE_BYTES,
            &mut cache,
        )
        .unwrap_err();
        assert!(over_err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{over_err}");
        assert!(over_err.contains("128 MiB"), "{over_err}");

        let under_err = fetch_and_verify_with_fetcher(
            &fake,
            &under_handle,
            &[TESTNET_LEZ_CHUNK_PROGRAM],
            MAX_BROWSER_PIECES_PER_VIEW,
            MAX_BROWSER_FILE_BYTES,
            &mut cache,
        )
        .unwrap_err();
        assert!(
            !under_err.contains("128 MiB") && !under_err.contains("8 MiB"),
            "26.6 MB manifest must pass the 128 MiB size gate, got: {under_err}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Reads the same file from the real LEZ testnet RPC (network; run with `--ignored`).
    #[test]
    #[ignore]
    fn live_testnet_v2_zstd_file_over_the_network() {
        let (profile, _, _) = crate::network::select("lez-testnet", None);
        let client = LezChunkClient::new(&profile.rpc).unwrap();
        let (dir, mut cache) = fresh_cache("live-v2-net");
        let v = client
            .fetch_and_verify(LIVE_V2_HANDLE, &profile.lez_chunk, MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        check_live_v2(&v);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
