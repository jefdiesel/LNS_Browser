//! Verified reader for files stored permanently on LEZ v0.4.1 with `lez-chunk`.
//!
//! Format specification (`ref/SPEC.md`) and verification rules (`ref/lez_chunk_core.rs`):
//! - Each piece is a public LEZ transaction calling the `lez-chunk` program with Borsh
//!   `Instruction::Piece { root, index, total, data }`.
//! - The manifest is a public LEZ transaction calling the `lez-chunk` program with Borsh
//!   `Instruction::Manifest(Manifest)`. Its 32-byte transaction hash (64 lowercase hex chars)
//!   is the file's handle.
//! - Every leaf hash is `SHA-256("lez-chunk/leaf/v1" || u32_le(index) || data)`.
//! - Every internal Merkle node is `SHA-256("lez-chunk/node/v1" || left || right)`; an odd
//!   trailing node is promoted unchanged.
//! - Browser limits: `total_size <= 8 MiB`, `<= 128` pieces per page view, at most `4`
//!   concurrent JSON-RPC `getTransaction` calls in flight.
//! - Verified files are cached on disk by their 64-hex Merkle `root` and re-verified on read.

use std::io::Read;
use std::time::Duration;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::cache::{run_bounded_parallel, VerifiedDiskCache};

/// Current manifest and hashing format version.
pub const FORMAT_VERSION: u8 = 1;

/// Default piece payload size in bytes (64 KiB).
#[allow(dead_code)]
pub const DEFAULT_PIECE_SIZE: u32 = 65_536;

/// Maximum piece payload size accepted on-chain (64 KiB).
pub const MAX_PIECE: usize = 65_536;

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

/// Browser file size limit (8 MiB).
pub const MAX_BROWSER_FILE_BYTES: u64 = 8 * 1024 * 1024;

/// Maximum pieces fetched/verified across a single page view (root file + `lezchunk:` images).
pub const MAX_BROWSER_PIECES_PER_VIEW: usize = 128;

/// Maximum concurrent JSON-RPC `getTransaction` calls in flight.
pub const MAX_CONCURRENT_RPC: usize = 4;

/// Maximum JSON-RPC response size accepted for a single transaction.
const MAX_RPC_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

/// Maximum Borsh instruction payload accepted when decoding a transaction (256 KiB).
const MAX_INSTRUCTION_BYTES: usize = 256 * 1024;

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
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manifest {
    pub version: u8,
    pub root: [u8; 32],
    pub total_size: u64,
    pub piece_size: u32,
    pub total: u32,
    pub file_sha256: [u8; 32],
    pub filename: String,
    pub mime: String,
    pub piece_txs: Vec<[u8; 32]>,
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

/// Validates a `Manifest`'s structural invariants.
pub fn validate_manifest(m: &Manifest) -> Result<(), String> {
    if m.version != FORMAT_VERSION {
        return Err(format!(
            "unsupported format version {}, expected {FORMAT_VERSION}",
            m.version
        ));
    }
    if m.total_size == 0 {
        return Err("empty file is refused (total_size must be > 0)".into());
    }
    if m.piece_size == 0 || (m.piece_size as usize) > MAX_PIECE {
        return Err(format!(
            "piece_size must be in 1..={MAX_PIECE}, got {}",
            m.piece_size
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
/// the Merkle root, total length, and whole-file SHA-256.
pub fn verify_raw_pieces(manifest: &Manifest, pieces: &[&[u8]]) -> Result<Vec<u8>, String> {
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

    let computed_sha = sha256(&assembled);
    if computed_sha != manifest.file_sha256 {
        return Err(format!(
            "file SHA-256 mismatch: computed {}, manifest has {}",
            hex_encode(&computed_sha),
            hex_encode(&manifest.file_sha256)
        ));
    }

    Ok(assembled)
}

/// Verifies decoded `Piece` instructions in order `0..manifest.total` against `manifest` and
/// returns the verified raw file bytes.
pub fn verify_and_reassemble(manifest: &Manifest, pieces: &[PieceData]) -> Result<Vec<u8>, String> {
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
    verify_raw_pieces(manifest, &raw_slices)
}

/// Re-verifies cached assembled bytes against `expected_root`, `expected_file_sha256`,
/// `expected_total_size`, and `piece_size`.
pub fn verify_cached_bytes(
    bytes: &[u8],
    expected_root: &[u8; 32],
    expected_file_sha256: &[u8; 32],
    expected_total_size: u64,
    piece_size: u32,
) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() as u64 != expected_total_size {
        return Err("cached byte length mismatch".into());
    }
    if sha256(bytes) != *expected_file_sha256 {
        return Err("cached file SHA-256 mismatch".into());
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

/// Decodes a Borsh `LeeTransaction` and returns its lez-chunk `Instruction`, after checking it is
/// public and its root call goes to `expected_program`.
pub fn decode_public_tx_instruction(raw_tx: &[u8], expected_program: &[u8; 32]) -> Result<Instruction, String> {
    let (program, message) = decode_public_root_call(raw_tx)?;
    if program != *expected_program {
        return Err(format!(
            "transaction calls program {}, expected {}",
            base58_encode_32(&program),
            base58_encode_32(expected_program)
        ));
    }
    decode_instruction_borsh(&message)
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

/// Extracts the lez-chunk `Instruction` from a `getTransaction` result: LEZ v0.4.1 answers
/// `[<base64 Borsh LeeTransaction>, <block id>]`, or `null` for an unknown transaction.
pub fn extract_instruction_from_rpc_result(result: &Value, expected_program: &[u8; 32]) -> Result<Instruction, String> {
    if result.is_null() {
        return Err("transaction not found on LEZ".into());
    }
    let arr = result.as_array().filter(|a| a.len() == 2).ok_or("getTransaction answered in an unexpected shape")?;
    let text = arr[0].as_str().ok_or("getTransaction's transaction is not a string")?;
    if text.len() > MAX_RPC_RESPONSE_BYTES {
        return Err("transaction exceeds size limit".into());
    }
    arr[1].as_u64().ok_or("getTransaction's block id is not a number")?;
    let raw = base64_decode(text)?;
    decode_public_tx_instruction(&raw, expected_program)
}

// ── LEZ JSON-RPC Client & Full Fetch-and-Verify Pipeline ────────────────────

/// Transport abstraction for fetching a decoded `lez-chunk` transaction instruction by its
/// 64-hex LEZ transaction hash. Implemented by `LezChunkClient` over JSON-RPC and by in-memory
/// fakes in unit tests (no network required).
pub trait LezTxFetcher: Sync {
    fn fetch_tx_instruction(
        &self,
        tx_hash_hex: &str,
        expected_program: &[u8; 32],
    ) -> Result<Instruction, String>;
}

#[derive(Clone)]
pub struct LezChunkClient {
    rpc_url: String,
    agent: ureq::Agent,
}

impl LezTxFetcher for LezChunkClient {
    fn fetch_tx_instruction(
        &self,
        tx_hash_hex: &str,
        expected_program: &[u8; 32],
    ) -> Result<Instruction, String> {
        LezChunkClient::fetch_tx_instruction(self, tx_hash_hex, expected_program)
    }
}

/// Fetches ONLY the manifest transaction for `handle_hex` and returns its validated `total_size`
/// without downloading any piece transactions (used for media size probes).
pub fn probe_manifest_size_with_fetcher<F: LezTxFetcher>(
    fetcher: &F,
    handle_hex: &str,
    program_id: &str,
) -> Result<u64, String> {
    let handle = handle_hex.trim().to_ascii_lowercase();
    hex_decode_32(&handle)
        .map_err(|e| lez_check_err(format!("invalid manifest handle: {e}")))?;
    let clean_program = program_id.trim();
    if clean_program.is_empty() {
        return Err(lez_check_err(
            "no lez-chunk program id is configured on this network profile or LNS record",
        ));
    }
    let expected_program = base58_decode_32(clean_program)
        .map_err(|e| lez_check_err(format!("invalid lez-chunk program id: {e}")))?;
    let manifest_ix = fetcher
        .fetch_tx_instruction(&handle, &expected_program)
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
    Ok(manifest.total_size)
}

/// Fetches and verifies a `lez-chunk` file through any `LezTxFetcher` (`LezChunkClient` or
/// in-memory test fake), enforcing browser limits (`<= min(max_bytes, 8 MiB)`,
/// `<= piece_budget_remaining` pieces, `<= 4` concurrent fetches) and Merkle-root disk caching.
pub fn fetch_and_verify_with_fetcher<F: LezTxFetcher>(
    fetcher: &F,
    handle_hex: &str,
    program_id: &str,
    piece_budget_remaining: usize,
    max_bytes: u64,
    cache: &mut VerifiedDiskCache,
) -> Result<VerifiedLezChunk, String> {
    let handle = handle_hex.trim().to_ascii_lowercase();
    hex_decode_32(&handle)
        .map_err(|e| lez_check_err(format!("invalid manifest handle: {e}")))?;

    let clean_program = program_id.trim();
    if clean_program.is_empty() {
        return Err(lez_check_err(
            "no lez-chunk program id is configured on this network profile or LNS record",
        ));
    }
    let expected_program = base58_decode_32(clean_program)
        .map_err(|e| lez_check_err(format!("invalid lez-chunk program id: {e}")))?;

    // 1. Fetch & verify manifest transaction
    let manifest_ix = fetcher
        .fetch_tx_instruction(&handle, &expected_program)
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

    // 2. Enforce browser limits BEFORE fetching any pieces
    let effective_max = max_bytes.min(MAX_BROWSER_FILE_BYTES);
    if manifest.total_size > MAX_BROWSER_FILE_BYTES {
        return Err(lez_check_err(format!(
            "file size ({} bytes) exceeds the 8 MiB browser limit",
            manifest.total_size
        )));
    }
    if manifest.total_size > effective_max {
        return Err(lez_check_err(format!(
            "file size ({} bytes) exceeds the {effective_max}-byte limit",
            manifest.total_size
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

    // 3. Check verified disk cache by Merkle root (re-verifies SHA-256 & Merkle root on read)
    if let Some(cached_bytes) = cache.get_verified_lez_chunk(
        &root_hex,
        &file_sha256_hex,
        manifest.total_size,
        manifest.piece_size,
    ) {
        return Ok(VerifiedLezChunk {
            handle,
            program_id: clean_program.to_owned(),
            manifest,
            root_hex,
            file_sha256_hex,
            bytes: cached_bytes,
            from_cache: true,
        });
    }

    // 4. Fetch all piece transactions with at most 4 RPC calls in flight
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
            let ix = fetcher.fetch_tx_instruction(&tx_hex, &expected_program)?;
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

    // 5. Verify every leaf, Merkle root, total_size, and whole-file SHA-256
    let bytes = verify_and_reassemble(&manifest, &pieces).map_err(lez_check_err)?;

    // 6. Cache verified bytes by root (best-effort when disk cache is configured)
    let _ = cache.put_verified_lez_chunk(
        &bytes,
        &root_hex,
        &file_sha256_hex,
        manifest.piece_size,
    );

    Ok(VerifiedLezChunk {
        handle,
        program_id: clean_program.to_owned(),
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
        })
    }

    /// Fetches one transaction by 64-hex hash via `getTransaction` `[hash]` and verifies it is
    /// a public LEZ transaction calling `expected_program` with a valid Borsh `Instruction`.
    pub fn fetch_tx_instruction(
        &self,
        tx_hash_hex: &str,
        expected_program: &[u8; 32],
    ) -> Result<Instruction, String> {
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
        extract_instruction_from_rpc_result(result, expected_program)
    }

    /// Probes a `lez-chunk` manifest's declared byte size without downloading any pieces.
    #[allow(dead_code)]
    pub fn probe_manifest_size(
        &self,
        handle_hex: &str,
        program_id: &str,
    ) -> Result<u64, String> {
        probe_manifest_size_with_fetcher(self, handle_hex, program_id)
    }

    /// Fetches a `lez-chunk` file by its 64-hex manifest handle, verifies every manifest and piece
    /// invariant (public tx, `to.program_account_id`, Merkle leaves & root, `total_size`, whole-file
    /// SHA-256), enforces browser limits (`<= 8 MiB`, `<= piece_budget_remaining` pieces, `<= 4`
    /// concurrent RPC calls), and caches verified bytes by `root`.
    pub fn fetch_and_verify(
        &self,
        handle_hex: &str,
        program_id: &str,
        piece_budget_remaining: usize,
        cache: &mut VerifiedDiskCache,
    ) -> Result<VerifiedLezChunk, String> {
        fetch_and_verify_with_fetcher(
            self,
            handle_hex,
            program_id,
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
            version: FORMAT_VERSION,
            root: bundle.root,
            total_size: bundle.total_size,
            piece_size: bundle.piece_size,
            total: bundle.total,
            file_sha256: bundle.file_sha256,
            filename: filename.to_owned(),
            mime: mime.to_owned(),
            piece_txs,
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
        assert_eq!(decode_public_tx_instruction(&good_tx, &good_prog).unwrap(), ix);

        // Wrong program rejected
        let err_prog = decode_public_tx_instruction(&good_tx, &other_prog).unwrap_err();
        assert!(err_prog.contains("calls program"), "{err_prog}");

        // Non-public transaction variant rejected
        let mut priv_tx = good_tx.clone();
        priv_tx[0] = 1;
        let err_priv = decode_public_tx_instruction(&priv_tx, &good_prog).unwrap_err();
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
        let (manifest, pieces) = make_manifest_and_pieces(&payload, 10, "demo.txt", "text/plain");
        let manifest_handle = hex_encode(&sha256(b"manifest-ok"));

        let mut txs: HashMap<String, Value> = HashMap::new();
        let m_tx = encode_public_tx_borsh(sender, prog_bytes, 1, &Instruction::Manifest(manifest.clone()));
        txs.insert(manifest_handle.clone(), json!([base64_encode(&m_tx), 100]));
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
            txs.insert(hex_encode(&manifest.piece_txs[i]), json!([base64_encode(&p_tx), 90 + i]));
        }

        // Oversize (> 8 MiB) manifest
        let big_handle = hex_encode(&sha256(b"manifest-big"));
        let mut big_manifest = manifest.clone();
        big_manifest.piece_size = 65_536;
        big_manifest.total = 129;
        big_manifest.total_size = MAX_BROWSER_FILE_BYTES + 1;
        big_manifest.piece_txs = vec![[1u8; 32]; 129];
        let big_tx = encode_public_tx_borsh(sender, prog_bytes, 50, &Instruction::Manifest(big_manifest));
        txs.insert(big_handle.clone(), json!([base64_encode(&big_tx), 101]));

        // Tampered piece manifest (piece 0 has flipped byte)
        let bad_handle = hex_encode(&sha256(b"manifest-tampered"));
        let mut bad_manifest = manifest.clone();
        let bad_p0_hash = sha256(b"tampered-piece-0");
        bad_manifest.piece_txs[0] = bad_p0_hash;
        let bad_m_tx = encode_public_tx_borsh(sender, prog_bytes, 60, &Instruction::Manifest(bad_manifest));
        txs.insert(bad_handle.clone(), json!([base64_encode(&bad_m_tx), 102]));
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
        txs.insert(hex_encode(&bad_p0_hash), json!([base64_encode(&bad_p0_tx), 102]));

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
            .fetch_and_verify(&manifest_handle, TESTNET_LEZ_CHUNK_PROGRAM, MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        assert_eq!(v1.bytes, payload);
        assert!(!v1.from_cache);
        assert_eq!(calls.load(Ordering::SeqCst), 11); // 1 manifest + 10 pieces
        assert!(peak.load(Ordering::SeqCst) <= MAX_CONCURRENT_RPC);

        // 2. Second fetch hits root cache (only 1 RPC for manifest, 0 for pieces!)
        let v2 = client
            .fetch_and_verify(&manifest_handle, TESTNET_LEZ_CHUNK_PROGRAM, MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        assert_eq!(v2.bytes, payload);
        assert!(v2.from_cache);
        assert_eq!(calls.load(Ordering::SeqCst), 12); // +1 manifest only

        // 3. Tamper with cached file on disk -> detected, deleted, refetched cleanly
        let cached_path = dir.join(format!("lezchunk-{}.bin", v1.root_hex));
        std::fs::write(&cached_path, vec![0x99u8; payload.len()]).unwrap();
        let v3 = client
            .fetch_and_verify(&manifest_handle, TESTNET_LEZ_CHUNK_PROGRAM, MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap();
        assert_eq!(v3.bytes, payload);
        assert!(!v3.from_cache);

        // 4. Oversize (> 8 MiB) rejected before fetching pieces
        let calls_before_big = calls.load(Ordering::SeqCst);
        let big_err = client
            .fetch_and_verify(&big_handle, TESTNET_LEZ_CHUNK_PROGRAM, MAX_BROWSER_PIECES_PER_VIEW, &mut cache)
            .unwrap_err();
        assert!(big_err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{big_err}");
        assert!(big_err.contains("8 MiB"), "{big_err}");
        assert_eq!(calls.load(Ordering::SeqCst), calls_before_big + 1);

        // 5. Piece budget exhausted rejected before fetching pieces
        let budget_err = client
            .fetch_and_verify(&manifest_handle, TESTNET_LEZ_CHUNK_PROGRAM, 5, &mut cache)
            .unwrap_err();
        assert!(budget_err.starts_with(LEZ_CHECK_FAIL_PREFIX), "{budget_err}");
        assert!(budget_err.contains("128-piece"), "{budget_err}");

        // 6. Tampered piece rejected (use fresh uncached dir so root cache doesn't mask it)
        let dir2 = dir.join("fresh");
        let mut cache2 = VerifiedDiskCache::new(&dir2).unwrap();
        let bad_err = client
            .fetch_and_verify(&bad_handle, TESTNET_LEZ_CHUNK_PROGRAM, MAX_BROWSER_PIECES_PER_VIEW, &mut cache2)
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

        let Instruction::Manifest(m) = extract_instruction_from_rpc_result(&read("582c077edf5fa6cef0ae8fcb53d6784d45f26560fff9a1d2003dfb6b802509e5"), &program).unwrap() else {
            panic!("expected the manifest")
        };
        assert_eq!((m.version, m.root, m.total_size, m.piece_size, m.total), (1, root, 1297, 65536, 1));
        assert_eq!(m.file_sha256, sha256(&html));
        assert_eq!((m.filename.as_str(), m.mime.as_str()), ("chunktech-index.html", "text/html"));
        assert_eq!(m.piece_txs, vec![hex_decode_32(piece_hash).unwrap()]);

        let piece_result = read(piece_hash);
        let ix = extract_instruction_from_rpc_result(&piece_result, &program).unwrap();
        let piece = PieceData::from_instruction(ix).unwrap();
        assert_eq!((piece.root, piece.index, piece.total), (root, 0, 1));
        assert_eq!(piece.data, html);
        assert_eq!(verify_and_reassemble(&m, &[piece]).unwrap(), html);

        // Another program id: refused.
        let mut other = program;
        other[0] ^= 1;
        assert!(extract_instruction_from_rpc_result(&piece_result, &other).unwrap_err().contains("expected"));
        // Truncated payload: refused.
        let text = piece_result[0].as_str().unwrap();
        let raw = base64_decode(text).unwrap();
        let cut = json!([base64_encode(&raw[..raw.len() / 2]), 3643]);
        assert!(extract_instruction_from_rpc_result(&cut, &program).is_err());
        // Not the real shape: refused.
        assert!(extract_instruction_from_rpc_result(&json!({"transaction": text}), &program).is_err());
        assert!(extract_instruction_from_rpc_result(&json!([text]), &program).is_err());
        assert!(extract_instruction_from_rpc_result(&Value::Null, &program).unwrap_err().contains("not found"));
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
                _expected_program: &[u8; 32],
            ) -> Result<Instruction, String> {
                if tx_hash_hex == self.manifest_handle {
                    Ok(Instruction::Manifest(self.manifest.clone()))
                } else {
                    panic!("probe_manifest_size must not fetch piece tx {tx_hash_hex}");
                }
            }
        }

        let payload = b"hello world media probe";
        let bundle = build_bundle(payload, 65_536).unwrap();
        let manifest_handle = hex_encode(&sha256(b"probe-manifest"));
        let manifest = Manifest {
            version: FORMAT_VERSION,
            root: bundle.root,
            total_size: bundle.total_size,
            piece_size: bundle.piece_size,
            total: bundle.total,
            file_sha256: bundle.file_sha256,
            filename: "clip.mp4".to_owned(),
            mime: "video/mp4".to_owned(),
            piece_txs: vec![sha256(b"piece-0-should-not-be-fetched")],
        };
        let fetcher = ManifestOnlyFetcher {
            manifest_handle: manifest_handle.clone(),
            manifest,
        };
        let prog = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let sz = probe_manifest_size_with_fetcher(&fetcher, &manifest_handle, prog).unwrap();
        assert_eq!(sz, payload.len() as u64);
    }

}
