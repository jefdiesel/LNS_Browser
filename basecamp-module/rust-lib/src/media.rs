//! Verified media files for the system player.
//!
//! The browser does not play video or audio itself. When the user presses Play, the core fetches
//! the whole file, checks its SHA-256 against the site's record, and keeps the checked copy in a
//! private folder (`media-tmp`, mode 0700, files 0600) next to the browser's config. Only a file
//! in that folder whose hash still matches is handed to the computer's default player.
//!
//! The files are deleted when the browser exits, when the next browser process starts (in case
//! the last one was killed), and after 24 hours.

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use sha2::{Digest, Sha256};

/// Verified media files older than this are deleted.
pub const MEDIA_TMP_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);

/// File name prefix of the verified copies inside `media-tmp`.
const PLAY_PREFIX: &str = "play-";

static TOKEN_SEQ: AtomicU64 = AtomicU64::new(0);

/// One verified copy, known to this process by an opaque token.
#[derive(Debug, Clone)]
pub struct VerifiedMedia {
    pub path: PathBuf,
    pub sha256: String,
    pub size: u64,
    pub ext: &'static str,
    pub mime: &'static str,
    pub duration_ms: Option<u64>,
}

/// The private folder of verified media copies plus the tokens this process handed out.
pub struct MediaTemp {
    dir: Option<PathBuf>,
    seq: AtomicU64,
    files: HashMap<String, VerifiedMedia>,
}

impl MediaTemp {
    /// No folder: every media request fails closed.
    pub fn unconfigured() -> Self {
        Self { dir: None, seq: AtomicU64::new(0), files: HashMap::new() }
    }

    /// Creates (or re-uses) `dir` with mode 0700 and deletes every file left in it by an earlier
    /// browser process. A symlinked folder is refused.
    pub fn new(dir: &Path) -> Result<Self, String> {
        if let Ok(meta) = fs::symlink_metadata(dir) {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err("media temp folder is not a plain folder".to_owned());
            }
        } else {
            fs::create_dir_all(dir).map_err(|e| format!("cannot create media temp folder: {e}"))?;
        }
        set_mode(dir, 0o700)?;
        let me = Self { dir: Some(dir.to_path_buf()), seq: AtomicU64::new(0), files: HashMap::new() };
        me.remove_all_files();
        Ok(me)
    }

    pub fn dir(&self) -> Option<&Path> {
        self.dir.as_deref()
    }

    fn require_dir(&self) -> Result<&Path, String> {
        self.dir
            .as_deref()
            .ok_or_else(|| "No private media folder is available (browser config folder missing)".to_owned())
    }

    fn new_path(&self, ext: &str) -> Result<PathBuf, String> {
        let dir = self.require_dir()?;
        if ext.is_empty() || ext.len() > 8 || !ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("invalid media file extension".to_owned());
        }
        let n = self.seq.fetch_add(1, Ordering::Relaxed);
        let nanos = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(0);
        Ok(dir.join(format!("{PLAY_PREFIX}{}-{n}-{nanos:08x}.{ext}", std::process::id())))
    }

    /// Writes already verified bytes into a new 0600 file and returns its token.
    pub fn store_bytes(
        &mut self,
        bytes: &[u8],
        sha256: &str,
        ext: &'static str,
        mime: &'static str,
    ) -> Result<(String, VerifiedMedia), String> {
        let path = self.new_path(ext)?;
        let mut f = create_private_file(&path)?;
        if let Err(e) = f.write_all(bytes).and_then(|_| f.flush()) {
            drop(f);
            let _ = fs::remove_file(&path);
            return Err(format!("cannot write the media file: {e}"));
        }
        drop(f);
        let duration_ms = if ext == "mp4" || ext == "m4a" || ext == "mov" { mp4_duration_ms(&path) } else { None };
        Ok(self.register(VerifiedMedia {
            path,
            sha256: sha256.to_owned(),
            size: bytes.len() as u64,
            ext,
            mime,
            duration_ms,
        }))
    }

    /// Moves a staged file that was already verified (`sha256`, `size`) into the folder, makes it
    /// 0600 (another process, Basecamp's Storage module, created it) and returns its token.
    pub fn adopt_file(
        &mut self,
        staged: &Path,
        sha256: &str,
        size: u64,
        ext: &'static str,
        mime: &'static str,
    ) -> Result<(String, VerifiedMedia), String> {
        let path = self.new_path(ext)?;
        if let Err(e) = fs::rename(staged, &path) {
            let _ = fs::remove_file(staged);
            return Err(format!("cannot move the verified media file: {e}"));
        }
        if let Err(e) = set_mode(&path, 0o600) {
            let _ = fs::remove_file(&path);
            return Err(e);
        }
        let duration_ms = if ext == "mp4" || ext == "m4a" || ext == "mov" { mp4_duration_ms(&path) } else { None };
        Ok(self.register(VerifiedMedia {
            path,
            sha256: sha256.to_owned(),
            size,
            ext,
            mime,
            duration_ms,
        }))
    }

    fn register(&mut self, vm: VerifiedMedia) -> (String, VerifiedMedia) {
        let n = TOKEN_SEQ.fetch_add(1, Ordering::Relaxed);
        let mut h = Sha256::new();
        h.update(vm.path.to_string_lossy().as_bytes());
        h.update(n.to_le_bytes());
        h.update(std::process::id().to_le_bytes());
        let token = format!("m{}", &hex(&h.finalize())[..32]);
        self.files.insert(token.clone(), vm.clone());
        (token, vm)
    }

    /// A token handed out earlier for this hash whose file still exists, so pressing Play again
    /// does not fetch the file again.
    pub fn token_for_sha(&self, sha256: &str) -> Option<(String, VerifiedMedia)> {
        self.files
            .iter()
            .find(|(_, vm)| vm.sha256 == sha256 && vm.path.is_file())
            .map(|(t, vm)| (t.clone(), vm.clone()))
    }

    /// Looks up a token and checks the file again (still a plain file inside the folder, hash
    /// unchanged). A file that fails the check is deleted and the token forgotten.
    pub fn checked_path(&mut self, token: &str) -> Result<VerifiedMedia, String> {
        let dir = self.require_dir()?.to_path_buf();
        let Some(vm) = self.files.get(token).cloned() else {
            return Err("This video or audio file was not checked in this session. Press Play again.".to_owned());
        };
        let ok_place = vm.path.parent() == Some(dir.as_path())
            && vm
                .path
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with(PLAY_PREFIX))
                .unwrap_or(false);
        let meta = fs::symlink_metadata(&vm.path);
        let plain = matches!(&meta, Ok(m) if m.file_type().is_file());
        if !ok_place || !plain {
            self.files.remove(token);
            return Err("The checked copy is gone. Press Play again.".to_owned());
        }
        match hash_file(&vm.path, vm.size.saturating_add(1)) {
            Ok((sha, size)) if sha == vm.sha256 && size == vm.size => Ok(vm),
            _ => {
                let _ = fs::remove_file(&vm.path);
                self.files.remove(token);
                Err("The checked copy changed on disk, so it was deleted and not opened. Press Play again.".to_owned())
            }
        }
    }

    /// Deletes files in the folder older than `max_age` (by modification time) and forgets their
    /// tokens. Returns how many were deleted.
    pub fn reap_older_than(&mut self, now: SystemTime, max_age: Duration) -> usize {
        let Some(dir) = self.dir.clone() else { return 0 };
        let Ok(rd) = fs::read_dir(&dir) else { return 0 };
        let mut removed = 0usize;
        for entry in rd.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else { continue };
            if meta.is_dir() {
                continue;
            }
            let old = meta
                .modified()
                .ok()
                .and_then(|m| now.duration_since(m).ok())
                .map(|age| age >= max_age)
                .unwrap_or(false);
            if old && fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
        self.files.retain(|_, vm| vm.path.exists());
        removed
    }

    /// Deletes every file in the folder (exit and start-up) and forgets all tokens.
    pub fn remove_all_files(&self) -> usize {
        let Some(dir) = self.dir.as_deref() else { return 0 };
        let Ok(rd) = fs::read_dir(dir) else { return 0 };
        let mut removed = 0usize;
        for entry in rd.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else { continue };
            if !meta.is_dir() && fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
        removed
    }

    pub fn clear(&mut self) -> usize {
        let n = self.remove_all_files();
        self.files.clear();
        n
    }

    #[cfg(test)]
    pub fn token_count(&self) -> usize {
        self.files.len()
    }
}

fn create_private_file(path: &Path) -> Result<fs::File, String> {
    let mut oo = OpenOptions::new();
    oo.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        oo.mode(0o600);
    }
    oo.open(path).map_err(|e| format!("cannot create the media file: {e}"))
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
        .map_err(|e| format!("cannot make the media file private: {e}"))
}

#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: u32) -> Result<(), String> {
    Ok(())
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// SHA-256 and size of a file, read in 64 KiB chunks; fails above `max_bytes`.
pub fn hash_file(path: &Path, max_bytes: u64) -> Result<(String, u64), String> {
    let mut f = fs::File::open(path).map_err(|e| format!("cannot open the media file: {e}"))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 65536];
    let mut total = 0u64;
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("cannot read the media file: {e}"))?;
        if n == 0 {
            break;
        }
        total = total.saturating_add(n as u64);
        if total > max_bytes {
            return Err("media file is larger than expected".to_owned());
        }
        h.update(&buf[..n]);
    }
    Ok((hex(&h.finalize()), total))
}

/// Duration of an MP4/M4A/MOV file from its `moov/mvhd` box, if it can be read cheaply.
pub fn mp4_duration_ms(path: &Path) -> Option<u64> {
    let mut f = fs::File::open(path).ok()?;
    let file_len = f.metadata().ok()?.len();
    let mut pos = 0u64;
    for _ in 0..64 {
        if pos + 8 > file_len {
            return None;
        }
        f.seek(SeekFrom::Start(pos)).ok()?;
        let mut hdr = [0u8; 16];
        f.read_exact(&mut hdr[..8]).ok()?;
        let mut size = u32::from_be_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]) as u64;
        let typ = [hdr[4], hdr[5], hdr[6], hdr[7]];
        let mut header_len = 8u64;
        if size == 1 {
            f.read_exact(&mut hdr[8..16]).ok()?;
            size = u64::from_be_bytes([hdr[8], hdr[9], hdr[10], hdr[11], hdr[12], hdr[13], hdr[14], hdr[15]]);
            header_len = 16;
        } else if size == 0 {
            size = file_len - pos;
        }
        if size < header_len || pos.checked_add(size)? > file_len {
            return None;
        }
        if &typ == b"moov" {
            let body_len = (size - header_len).min(16 * 1024 * 1024) as usize;
            let mut body = vec![0u8; body_len];
            f.read_exact(&mut body).ok()?;
            return mvhd_duration_ms(&body);
        }
        pos += size;
    }
    None
}

fn mvhd_duration_ms(moov: &[u8]) -> Option<u64> {
    let mut i = 0usize;
    while i + 8 <= moov.len() {
        let size = u32::from_be_bytes([moov[i], moov[i + 1], moov[i + 2], moov[i + 3]]) as usize;
        if size < 8 || i + size > moov.len() {
            return None;
        }
        if &moov[i + 4..i + 8] == b"mvhd" {
            let b = &moov[i + 8..i + size];
            let version = *b.first()?;
            let (timescale, duration) = if version == 1 {
                if b.len() < 32 {
                    return None;
                }
                let ts = u32::from_be_bytes([b[20], b[21], b[22], b[23]]) as u64;
                let d = u64::from_be_bytes([b[24], b[25], b[26], b[27], b[28], b[29], b[30], b[31]]);
                (ts, d)
            } else {
                if b.len() < 20 {
                    return None;
                }
                let ts = u32::from_be_bytes([b[12], b[13], b[14], b[15]]) as u64;
                let d = u32::from_be_bytes([b[16], b[17], b[18], b[19]]) as u64;
                (ts, d)
            };
            if timescale == 0 || duration == u32::MAX as u64 || duration == u64::MAX {
                return None;
            }
            return duration.checked_mul(1000).map(|v| v / timescale);
        }
        i += size;
    }
    None
}

/// Opens a verified file with the computer's default app for its type and waits for the
/// launcher's answer. Tests record the path instead of opening anything.
#[cfg(not(test))]
pub fn open_with_system_player(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("/usr/bin/open")
            .arg(path)
            .output()
            .map_err(|e| format!("Could not start the system player: {e}"))?;
        if out.status.success() {
            return Ok(());
        }
        let msg = String::from_utf8_lossy(&out.stderr);
        return Err(format!(
            "Your computer has no app that opens this file type ({}).",
            msg.trim().chars().take(200).collect::<String>()
        ));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let st = std::process::Command::new("xdg-open")
            .arg(path)
            .status()
            .map_err(|e| format!("Could not start the system player: {e}"))?;
        if st.success() {
            return Ok(());
        }
        return Err("Your computer has no app that opens this file type.".to_owned());
    }
    #[cfg(target_os = "windows")]
    {
        return crate::open_url_windows(&path.to_string_lossy());
    }
    #[allow(unreachable_code)]
    Err("Opening files is not supported on this system.".to_owned())
}

#[cfg(test)]
thread_local! {
    pub static TEST_OPENED: std::cell::RefCell<Vec<PathBuf>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(test)]
pub fn open_with_system_player(path: &Path) -> Result<(), String> {
    TEST_OPENED.with(|o| o.borrow_mut().push(path.to_path_buf()));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "lns-media-{name}-{}-{}",
            std::process::id(),
            TOKEN_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    /// A minimal MP4: ftyp + moov/mvhd (version 0, timescale 1000, duration 44000).
    pub fn tiny_mp4() -> Vec<u8> {
        let mut v = Vec::new();
        v.extend_from_slice(&[0, 0, 0, 16]);
        v.extend_from_slice(b"ftypisom");
        v.extend_from_slice(&[0, 0, 2, 0]);
        let mut mvhd = Vec::new();
        mvhd.extend_from_slice(&[0, 0, 0, 0]); // version + flags
        mvhd.extend_from_slice(&[0, 0, 0, 0]); // creation
        mvhd.extend_from_slice(&[0, 0, 0, 0]); // modification
        mvhd.extend_from_slice(&1000u32.to_be_bytes());
        mvhd.extend_from_slice(&44000u32.to_be_bytes());
        mvhd.extend_from_slice(&[0u8; 80]);
        let mvhd_len = (8 + mvhd.len()) as u32;
        let moov_len = 8 + mvhd_len;
        v.extend_from_slice(&moov_len.to_be_bytes());
        v.extend_from_slice(b"moov");
        v.extend_from_slice(&mvhd_len.to_be_bytes());
        v.extend_from_slice(b"mvhd");
        v.extend_from_slice(&mvhd);
        v
    }

    #[test]
    fn media_tmp_is_private_cleans_up_on_start_and_after_24h() {
        let base = tmp("priv");
        let dir = base.join("media-tmp");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("play-1-0-0.mp4"), b"left by a killed process").unwrap();
        let mut mt = MediaTemp::new(&dir).unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0, "start-up deletes leftovers");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        }
        let bytes = tiny_mp4();
        let sha = hex(&Sha256::digest(&bytes));
        let (token, vm) = mt.store_bytes(&bytes, &sha, "mp4", "video/mp4").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&vm.path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert_eq!(vm.duration_ms, Some(44000));
        assert!(mt.checked_path(&token).is_ok());
        assert_eq!(mt.reap_older_than(SystemTime::now(), MEDIA_TMP_MAX_AGE), 0);
        let later = SystemTime::now() + MEDIA_TMP_MAX_AGE + Duration::from_secs(60);
        assert_eq!(mt.reap_older_than(later, MEDIA_TMP_MAX_AGE), 1);
        assert!(!vm.path.exists());
        assert!(mt.checked_path(&token).is_err());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn media_tmp_refuses_unknown_tokens_changed_files_and_symlinked_folder() {
        let base = tmp("refuse");
        let dir = base.join("media-tmp");
        let mut mt = MediaTemp::new(&dir).unwrap();
        assert!(mt.checked_path("m0000").is_err());
        let bytes = tiny_mp4();
        let sha = hex(&Sha256::digest(&bytes));
        let (token, vm) = mt.store_bytes(&bytes, &sha, "mp4", "video/mp4").unwrap();
        fs::write(&vm.path, b"swapped after the check").unwrap();
        let e = mt.checked_path(&token).unwrap_err();
        assert!(e.contains("changed"), "{e}");
        assert!(!vm.path.exists(), "a changed copy is deleted");
        assert!(mt.store_bytes(&bytes, &sha, "../x", "video/mp4").is_err());
        #[cfg(unix)]
        {
            let link = base.join("linked");
            std::os::unix::fs::symlink(&dir, &link).unwrap();
            assert!(MediaTemp::new(&link).is_err());
        }
        assert!(MediaTemp::unconfigured().store_bytes(&bytes, &sha, "mp4", "video/mp4").is_err());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn mp4_duration_reads_mvhd_and_ignores_other_files() {
        let base = tmp("dur");
        let p = base.join("a.mp4");
        fs::write(&p, tiny_mp4()).unwrap();
        assert_eq!(mp4_duration_ms(&p), Some(44000));
        fs::write(&p, b"\x00\x00\x00\x10ftypisom\x00\x00\x02\x00").unwrap();
        assert_eq!(mp4_duration_ms(&p), None);
        fs::write(&p, b"\xff\xff\xff\xffmoov").unwrap();
        assert_eq!(mp4_duration_ms(&p), None);
        let _ = fs::remove_dir_all(&base);
    }
}
