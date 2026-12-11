//! Verified PDF page rendering for `lns_browser_core` using bundled poppler tools
//! (`pdfinfo` and `pdftoppm`).
//!
//! Security & Basecamp 0.4.1 invariants:
//! - Only renders PDF bytes that have ALREADY been cryptographically verified (lez-chunk
//!   Merkle/SHA-256 or a pinned 64-hex SHA-256) and confirmed to start with `%PDF-`.
//! - Locates `pdfinfo` and `pdftoppm` strictly by absolute path inside the core module's own
//!   `bin/` directory (never `PATH`, never a sibling directly beside the plugin binary, never
//!   another app's install directory, never `/usr/bin` or Homebrew).
//! - Runs tools directly via `std::process::Command` with a cleared environment (only library
//!   search path set to the tool's `bin/` directory + `LC_ALL=C`), no shell, and a hard 20 s
//!   timeout per page.
//! - Never writes or chmods inside any install directory; all cached PDFs, rendered page PNGs,
//!   and (when macOS extraction drops `+x`) executable copies live strictly inside the verified
//!   disk cache outside the install tree.

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use crate::cache::{
    is_inside_install_dir, validate_image_dimensions, AssetKind, VerifiedDiskCache,
    MAX_SANDBOX_IMAGE_BYTES,
};
use crate::links::is_valid_sha256;
use crate::storage::sha256_hex;

/// Hard per-invocation timeout for `pdfinfo` and `pdftoppm`.
pub const PDF_TOOL_TIMEOUT: Duration = Duration::from_secs(20);

/// Maximum supported page count / 1-based page number.
pub const MAX_PDF_PAGES: u32 = 10_000;

/// Target render width bounds (pixels).
pub const MIN_PDF_WIDTH_PX: u32 = 200;
pub const MAX_PDF_WIDTH_PX: u32 = 2400;
pub const DEFAULT_PDF_WIDTH_PX: u32 = 900;

/// Cap stdout captured from `pdfinfo`.
const MAX_PDFINFO_STDOUT_BYTES: usize = 256 * 1024;
const POLL_INTERVAL: Duration = Duration::from_millis(20);
const ALLOWED_TOOLS: [&str; 2] = ["pdftoppm", "pdfinfo"];

static RENDER_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// Result of rendering (or hitting cache for) a single PDF page.
#[derive(Debug, Clone)]
pub struct PdfPageRenderResult {
    pub pages: u32,
    pub page: u32,
    pub width: u32,
    pub height: u32,
    pub png_path: PathBuf,
    pub file_url: String,
    pub png_sha256: String,
    pub pdf_sha256: String,
    pub cached: bool,
}

/// Returns true only when `bytes` begins with the standard `%PDF-` header.
pub fn is_pdf_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= 5 && bytes.starts_with(b"%PDF-")
}

/// Parses and validates a 1-based page number (`1..=MAX_PDF_PAGES`).
pub fn parse_page_arg(raw: &str) -> Result<u32, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("PDF page number is required (1-based integer)".to_owned());
    }
    let page = trimmed
        .parse::<u32>()
        .map_err(|_| format!("invalid PDF page number `{trimmed}`"))?;
    if page == 0 || page > MAX_PDF_PAGES {
        return Err(format!(
            "PDF page number {page} is out of bounds (must be 1..={MAX_PDF_PAGES})"
        ));
    }
    Ok(page)
}

/// Parses a target pixel width, clamping valid positive integers to `MIN_PDF_WIDTH_PX..=MAX_PDF_WIDTH_PX`.
pub fn parse_width_px_arg(raw: &str) -> Result<u32, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_PDF_WIDTH_PX);
    }
    let w = trimmed
        .parse::<u32>()
        .map_err(|_| format!("invalid PDF width_px `{trimmed}`"))?;
    if w == 0 {
        return Err("PDF width_px must be greater than 0".to_owned());
    }
    Ok(w.clamp(MIN_PDF_WIDTH_PX, MAX_PDF_WIDTH_PX))
}

/// Builds the deterministic cache filename keyed by verified PDF SHA-256, 1-based page number,
/// and target pixel width: `pdf-<sha256>-p<page>-w<width>.png`.
pub fn pdf_page_cache_filename(
    pdf_sha256: &str,
    page: u32,
    width_px: u32,
) -> Result<String, String> {
    let sha = pdf_sha256.trim().to_ascii_lowercase();
    if !is_valid_sha256(&sha) {
        return Err("PDF cache key requires a valid 64-hex SHA-256".to_owned());
    }
    if page == 0 || page > MAX_PDF_PAGES {
        return Err(format!(
            "PDF page number {page} is out of bounds (must be 1..={MAX_PDF_PAGES})"
        ));
    }
    if width_px < MIN_PDF_WIDTH_PX || width_px > MAX_PDF_WIDTH_PX {
        return Err(format!(
            "PDF width_px {width_px} is out of bounds (must be {MIN_PDF_WIDTH_PX}..={MAX_PDF_WIDTH_PX})"
        ));
    }
    Ok(format!("pdf-{sha}-p{page}-w{width_px}.png"))
}

/// Validates a candidate poppler tool path:
/// - `tool_name` must be `"pdftoppm"` or `"pdfinfo"`.
/// - `path` must be absolute (never a bare name / `PATH` lookup), with no `..` or control chars.
/// - Filename must equal `tool_name`.
/// - Parent directory name must be `"bin"` and must NOT be `plugin_dir` itself (never a sibling
///   directly beside the plugin binary in the install root).
/// - Must exist as a regular file and must not be a `#!` wrapper script.
pub fn validate_candidate_tool_path(
    path: &Path,
    tool_name: &str,
    plugin_dir: Option<&Path>,
) -> Result<PathBuf, String> {
    if !ALLOWED_TOOLS.contains(&tool_name) {
        return Err(format!("Unsupported PDF tool `{tool_name}`"));
    }
    if !path.is_absolute() {
        return Err(format!(
            "Refused relative or PATH-resolved tool `{}`",
            path.display()
        ));
    }
    let raw_str = path.to_string_lossy();
    if raw_str.chars().any(|c| c.is_control()) {
        return Err("Refused tool path containing control characters".to_owned());
    }
    for comp in path.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("Refused tool path containing `..`".to_owned());
        }
    }
    if path.file_name().and_then(|s| s.to_str()) != Some(tool_name) {
        return Err(format!("Tool path does not end with `{tool_name}`"));
    }
    let Some(parent) = path.parent() else {
        return Err("Tool path has no parent directory".to_owned());
    };
    if parent.file_name().and_then(|s| s.to_str()) != Some("bin") {
        return Err(format!(
            "Refused {tool_name} outside a dedicated `bin/` directory"
        ));
    }
    if let Some(pd) = plugin_dir {
        if parent == pd {
            return Err(format!(
                "Refused {tool_name} sitting directly in the plugin directory"
            ));
        }
    }

    let meta = fs::metadata(path)
        .map_err(|_| format!("Tool `{tool_name}` not found at {}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("Tool `{tool_name}` is not a regular file"));
    }
    // Reject wrapProgram `#!` shell scripts (stage-pdftoppm.sh unwraps them at build time).
    let mut f = fs::File::open(path)
        .map_err(|e| format!("Cannot inspect tool `{tool_name}`: {e}"))?;
    let mut magic = [0u8; 2];
    let n = f
        .read(&mut magic)
        .map_err(|e| format!("Cannot read tool `{tool_name}`: {e}"))?;
    if n >= 2 && &magic == b"#!" {
        return Err(format!("Refused wrapper script for `{tool_name}`"));
    }

    let canon = fs::canonicalize(path)
        .map_err(|e| format!("Cannot canonicalize tool `{tool_name}`: {e}"))?;
    let canon_parent = canon
        .parent()
        .ok_or_else(|| "Canonical tool path has no parent".to_owned())?;
    if canon_parent.file_name().and_then(|s| s.to_str()) != Some("bin") {
        return Err(format!(
            "Refused {tool_name} whose canonical path is outside `bin/`"
        ));
    }
    if let Some(pd) = plugin_dir {
        if let Ok(canon_pd) = fs::canonicalize(pd) {
            if canon_parent == canon_pd {
                return Err(format!(
                    "Refused {tool_name} sitting directly beside the plugin"
                ));
            }
        }
    }
    Ok(canon)
}

fn poppler_relatives(tool_name: &str) -> Vec<PathBuf> {
    let prefixes = [
        "bin",
        "lib/bin",
        "variants/darwin-arm64/bin",
        "variants/darwin-arm64-dev/bin",
        "variants/linux-amd64/bin",
        "variants/linux-amd64-dev/bin",
        "lns_browser_core/variants/darwin-arm64/bin",
        "lns_browser_core/variants/darwin-arm64-dev/bin",
        "lns_browser_core/variants/linux-amd64/bin",
        "lns_browser_core/variants/linux-amd64-dev/bin",
    ];
    prefixes
        .iter()
        .map(|p| PathBuf::from(p).join(tool_name))
        .collect()
}

/// Finds a bundled poppler tool strictly next to `plugin_dir` (inside its `bin/` directory or
/// within the module's own unpacked tree). Never consults `PATH`, system directories, or other
/// plugins' install folders, and refuses tools placed directly in `plugin_dir` beside the plugin.
pub fn find_poppler_tool_from_plugin_dir(
    plugin_dir: &Path,
    tool_name: &str,
) -> Result<PathBuf, String> {
    if !ALLOWED_TOOLS.contains(&tool_name) {
        return Err(format!("Unsupported PDF tool `{tool_name}`"));
    }
    if !plugin_dir.is_absolute() {
        return Err("Plugin directory must be an absolute path".to_owned());
    }
    // Reject if the anchor itself sits inside a UI plugin folder rather than the core module.
    if plugin_dir.components().any(|c| {
        matches!(c, Component::Normal(os) if os.to_string_lossy().eq_ignore_ascii_case("plugins"))
    }) {
        return Err(format!(
            "Refused looking up `{tool_name}` inside a UI plugin install directory"
        ));
    }

    let rels = poppler_relatives(tool_name);
    let mut cur = plugin_dir.to_path_buf();
    for depth in 0..4usize {
        for rel in &rels {
            let cand = cur.join(rel);
            if let Ok(valid) = validate_candidate_tool_path(&cand, tool_name, Some(plugin_dir)) {
                return Ok(valid);
            }
        }
        // Stop before walking above the module's own directory boundary.
        let stop_here = cur
            .file_name()
            .and_then(|s| s.to_str())
            .map(|name| {
                let low = name.to_ascii_lowercase();
                low == "lns_browser_core"
                    || low == "modules"
                    || low == "plugins"
                    || low == "contents"
                    || low.ends_with(".app")
            })
            .unwrap_or(true);
        if stop_here && depth > 0 {
            break;
        }
        let Some(next) = cur.parent() else {
            break;
        };
        if next == cur || next.parent().is_none() {
            break;
        }
        cur = next.to_path_buf();
    }

    Err(format!(
        "Bundled `{tool_name}` not found in lns_browser_core's bin/ directory"
    ))
}

#[cfg(unix)]
fn plugin_anchor_fn() {}

/// Resolves the directory containing the loaded `lns_browser_core` shared library via `dladdr`.
/// Never consults `PATH`.
#[cfg(unix)]
pub fn plugin_binary_dir() -> Option<PathBuf> {
    use std::ffi::{c_char, c_int, c_void, CStr, OsStr};
    use std::os::unix::ffi::OsStrExt;

    #[repr(C)]
    struct DlInfo {
        dli_fname: *const c_char,
        dli_fbase: *mut c_void,
        dli_sname: *const c_char,
        dli_saddr: *mut c_void,
    }

    extern "C" {
        fn dladdr(addr: *const c_void, info: *mut DlInfo) -> c_int;
    }

    let mut info = DlInfo {
        dli_fname: std::ptr::null(),
        dli_fbase: std::ptr::null_mut(),
        dli_sname: std::ptr::null(),
        dli_saddr: std::ptr::null_mut(),
    };
    let anchor: fn() = plugin_anchor_fn;
    let ok = unsafe { dladdr(anchor as *const c_void, &mut info) };
    if ok == 0 || info.dli_fname.is_null() {
        return None;
    }
    let bytes = unsafe { CStr::from_ptr(info.dli_fname) }.to_bytes();
    if bytes.is_empty() {
        return None;
    }
    let path = PathBuf::from(OsStr::from_bytes(bytes));
    let abs = if path.is_absolute() {
        path
    } else {
        std::env::current_dir().ok()?.join(path)
    };
    abs.parent().map(|p| p.to_path_buf())
}

#[cfg(not(unix))]
pub fn plugin_binary_dir() -> Option<PathBuf> {
    None
}

/// Locates `tool_name` (`"pdftoppm"` or `"pdfinfo"`) next to the loaded `lns_browser_core` module.
pub fn find_poppler_tool(tool_name: &str) -> Result<PathBuf, String> {
    let Some(plugin_dir) = plugin_binary_dir() else {
        return Err(format!(
            "Cannot locate lns_browser_core module directory for `{tool_name}`"
        ));
    };
    find_poppler_tool_from_plugin_dir(&plugin_dir, tool_name)
}

/// Ensures `tool_path` is executable without ever writing or chmodding inside an install folder.
/// On macOS, `.lgx` extraction may drop `+x`, and chmodding inside the install directory breaks
/// codesigning and Basecamp 0.4.1 manifest checks; in that case we copy the binary and its sibling
/// libraries into `<cache_dir>/poppler-bin/` (strictly outside any install dir) and chmod the copy.
pub fn prepare_executable_tool(
    tool_path: &Path,
    tool_name: &str,
    cache_dir: &Path,
) -> Result<PathBuf, String> {
    if !ALLOWED_TOOLS.contains(&tool_name) {
        return Err(format!("Unsupported PDF tool `{tool_name}`"));
    }
    if !tool_path.is_absolute() || !cache_dir.is_absolute() {
        return Err("Tool and cache paths must be absolute".to_owned());
    }
    if is_inside_install_dir(cache_dir) {
        return Err("Refused to stage executable copy inside an install directory".to_owned());
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let meta = fs::metadata(tool_path)
            .map_err(|e| format!("Cannot inspect `{tool_name}`: {e}"))?;
        if (meta.permissions().mode() & 0o111) != 0 {
            return Ok(tool_path.to_path_buf());
        }
        let stage_dir = cache_dir.join("poppler-bin");
        if is_inside_install_dir(&stage_dir) {
            return Err("Refused to create poppler-bin inside an install directory".to_owned());
        }
        fs::create_dir_all(&stage_dir)
            .map_err(|e| format!("Cannot create cache poppler-bin directory: {e}"))?;
        let dest = stage_dir.join(tool_name);
        let _ = fs::remove_file(&dest);
        fs::copy(tool_path, &dest)
            .map_err(|e| format!("Cannot copy `{tool_name}` into cache: {e}"))?;
        if let Some(src_dir) = tool_path.parent() {
            if let Ok(entries) = fs::read_dir(src_dir) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if name == tool_name {
                        continue;
                    }
                    if !name.contains("poppler")
                        && !name.ends_with(".dylib")
                        && !name.contains(".so")
                    {
                        continue;
                    }
                    let src_lib = entry.path();
                    if fs::metadata(&src_lib).map(|m| m.is_file()).unwrap_or(false) {
                        let dst_lib = stage_dir.join(&name);
                        let _ = fs::remove_file(&dst_lib);
                        let _ = fs::copy(&src_lib, &dst_lib);
                    }
                }
            }
        }
        let mut perms = fs::metadata(&dest)
            .map_err(|e| format!("Cannot inspect staged `{tool_name}`: {e}"))?
            .permissions();
        perms.set_mode(0o700);
        fs::set_permissions(&dest, perms)
            .map_err(|e| format!("Cannot mark staged `{tool_name}` executable: {e}"))?;
        Ok(dest)
    }

    #[cfg(not(unix))]
    {
        Ok(tool_path.to_path_buf())
    }
}

fn configure_poppler_command(bin: &Path) -> Result<Command, String> {
    if !bin.is_absolute() {
        return Err("Refused non-absolute poppler binary path".to_owned());
    }
    let bin_dir = bin
        .parent()
        .ok_or_else(|| "Poppler binary path has no parent directory".to_owned())?;
    let mut cmd = Command::new(bin);
    cmd.env_clear();
    cmd.env("LD_LIBRARY_PATH", bin_dir);
    cmd.env("DYLD_LIBRARY_PATH", bin_dir);
    cmd.env("DYLD_FALLBACK_LIBRARY_PATH", bin_dir);
    cmd.env("LC_ALL", "C");
    Ok(cmd)
}

fn wait_with_timeout(child: &mut Child, timeout: Duration) -> Result<ExitStatus, String> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "PDF tool timed out after {} seconds",
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(POLL_INTERVAL);
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Failed while waiting for PDF tool: {e}"));
            }
        }
    }
}

/// Extracts the page count from `pdfinfo` stdout (`Pages:          24`).
pub fn parse_pdfinfo_page_count(stdout: &str) -> Result<u32, String> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        let bytes = trimmed.as_bytes();
        if bytes.len() >= 6 && bytes[..6].eq_ignore_ascii_case(b"pages:") {
            let val = trimmed[6..].trim();
            let pages = val
                .parse::<u32>()
                .map_err(|_| format!("Invalid page count in pdfinfo output: `{val}`"))?;
            if pages == 0 || pages > MAX_PDF_PAGES {
                return Err(format!(
                    "PDF page count {pages} is out of bounds (must be 1..={MAX_PDF_PAGES})"
                ));
            }
            return Ok(pages);
        }
    }
    Err("Could not read page count from pdfinfo output".to_owned())
}

/// Runs `pdfinfo` on a verified PDF file with no shell and a 20 s timeout.
pub fn run_pdfinfo_pages(pdfinfo_bin: &Path, pdf_path: &Path) -> Result<u32, String> {
    if !pdf_path.is_absolute() || pdf_path.to_string_lossy().starts_with('-') {
        return Err("PDF input path must be an absolute non-option path".to_owned());
    }
    let mut cmd = configure_poppler_command(pdfinfo_bin)?;
    cmd.arg(pdf_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start pdfinfo: {e}"))?;

    let stdout_pipe = child.stdout.take();
    let reader = std::thread::spawn(move || -> Vec<u8> {
        let mut out = Vec::new();
        if let Some(mut pipe) = stdout_pipe {
            let mut buf = [0u8; 4096];
            loop {
                match pipe.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if out.len() < MAX_PDFINFO_STDOUT_BYTES {
                            let take = (MAX_PDFINFO_STDOUT_BYTES - out.len()).min(n);
                            out.extend_from_slice(&buf[..take]);
                        }
                    }
                    Err(_) => break,
                }
            }
        }
        out
    });

    let status = wait_with_timeout(&mut child, PDF_TOOL_TIMEOUT)?;
    let stdout_bytes = reader.join().unwrap_or_default();
    if !status.success() {
        return Err(format!("pdfinfo failed with status {status}"));
    }
    let stdout_text = String::from_utf8_lossy(&stdout_bytes);
    parse_pdfinfo_page_count(&stdout_text)
}

struct TempPrefixGuard {
    dir: PathBuf,
    stem: String,
}

impl TempPrefixGuard {
    fn cleanup(&self) {
        let Ok(rd) = fs::read_dir(&self.dir) else {
            return;
        };
        let exact = format!("{}.png", self.stem);
        let dash_prefix = format!("{}-", self.stem);
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == exact || (name.starts_with(&dash_prefix) && name.ends_with(".png")) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

impl Drop for TempPrefixGuard {
    fn drop(&mut self) {
        self.cleanup();
    }
}

fn find_pdftoppm_output(work_dir: &Path, stem: &str, page: u32) -> Option<PathBuf> {
    let direct = work_dir.join(format!("{stem}.png"));
    if fs::symlink_metadata(&direct)
        .map(|m| m.file_type().is_file() && !m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Some(direct);
    }
    let numbered = work_dir.join(format!("{stem}-{page}.png"));
    if fs::symlink_metadata(&numbered)
        .map(|m| m.file_type().is_file() && !m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Some(numbered);
    }
    let dash_prefix = format!("{stem}-");
    let rd = fs::read_dir(work_dir).ok()?;
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(&dash_prefix) && name.ends_with(".png") {
            let p = entry.path();
            if fs::symlink_metadata(&p)
                .map(|m| m.file_type().is_file() && !m.file_type().is_symlink())
                .unwrap_or(false)
            {
                return Some(p);
            }
        }
    }
    None
}

fn read_validated_png(path: &Path) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Cannot inspect rendered PNG: {e}"))?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err("Rendered PNG is not a regular file".to_owned());
    }
    if meta.len() < 32 {
        return Err("Rendered PNG is empty or truncated".to_owned());
    }
    if meta.len() > MAX_SANDBOX_IMAGE_BYTES as u64 {
        return Err("Rendered PDF page exceeds the 6 MiB display limit".to_owned());
    }
    let mut f = fs::File::open(path)
        .map_err(|e| format!("Cannot open rendered PNG: {e}"))?;
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    f.take((MAX_SANDBOX_IMAGE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Cannot read rendered PNG: {e}"))?;
    if bytes.len() > MAX_SANDBOX_IMAGE_BYTES {
        return Err("Rendered PDF page exceeds the 6 MiB display limit".to_owned());
    }
    if bytes.len() < 32 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("pdftoppm output is not a valid PNG image".to_owned());
    }
    validate_image_dimensions(&bytes)?;
    Ok(bytes)
}

fn run_pdftoppm_once(
    pdftoppm_bin: &Path,
    pdf_path: &Path,
    work_dir: &Path,
    page: u32,
    width_px: u32,
    singlefile: bool,
    fit_box: bool,
) -> Result<Vec<u8>, String> {
    let seq = RENDER_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let stem = format!("ppm-tmp-{}-{page}-{seq}", std::process::id());
    let prefix = work_dir.join(&stem);
    let guard = TempPrefixGuard {
        dir: work_dir.to_path_buf(),
        stem: stem.clone(),
    };

    let mut cmd = configure_poppler_command(pdftoppm_bin)?;
    cmd.arg("-png");
    if singlefile {
        cmd.arg("-singlefile");
    }
    cmd.arg("-f")
        .arg(page.to_string())
        .arg("-l")
        .arg(page.to_string());
    if fit_box {
        cmd.arg("-scale-to").arg(width_px.to_string());
    } else {
        cmd.arg("-scale-to-x")
            .arg(width_px.to_string())
            .arg("-scale-to-y")
            .arg("-1");
    }
    cmd.arg(pdf_path)
        .arg(&prefix)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start pdftoppm: {e}"))?;
    let status = wait_with_timeout(&mut child, PDF_TOOL_TIMEOUT)?;
    if !status.success() {
        return Err(format!("pdftoppm failed with status {status}"));
    }

    let out_path = find_pdftoppm_output(work_dir, &stem, page)
        .ok_or_else(|| "pdftoppm did not produce a PNG output file".to_owned())?;
    let bytes = read_validated_png(&out_path)?;
    drop(guard);
    Ok(bytes)
}

/// Renders one 1-based page of a verified PDF to PNG bytes using `pdftoppm`, enforcing a 20 s
/// timeout, no shell, and output size/dimension checks (<= 6 MiB, <= 4096 px, <= 16 MP).
pub fn run_pdftoppm_page(
    pdftoppm_bin: &Path,
    pdf_path: &Path,
    work_dir: &Path,
    page: u32,
    width_px: u32,
) -> Result<Vec<u8>, String> {
    if page == 0 || page > MAX_PDF_PAGES {
        return Err(format!(
            "PDF page number {page} is out of bounds (must be 1..={MAX_PDF_PAGES})"
        ));
    }
    if width_px < MIN_PDF_WIDTH_PX || width_px > MAX_PDF_WIDTH_PX {
        return Err(format!(
            "PDF width_px {width_px} is out of bounds (must be {MIN_PDF_WIDTH_PX}..={MAX_PDF_WIDTH_PX})"
        ));
    }
    if !pdf_path.is_absolute() || pdf_path.to_string_lossy().starts_with('-') {
        return Err("PDF input path must be an absolute non-option path".to_owned());
    }
    if !work_dir.is_absolute() || is_inside_install_dir(work_dir) {
        return Err("PDF render work directory must be absolute and outside any install directory".to_owned());
    }

    // Try exact width scaling first (-scale-to-x <w> -scale-to-y -1). If a page with extreme
    // aspect ratio exceeds display limits (6 MiB / 4096 px), retry bounded by -scale-to.
    match run_pdftoppm_once(pdftoppm_bin, pdf_path, work_dir, page, width_px, true, false) {
        Ok(bytes) => Ok(bytes),
        Err(first_err) => {
            if first_err.contains("timed out") {
                return Err(first_err);
            }
            if first_err.contains("limit") || first_err.contains("dimension") || first_err.contains("pixel") {
                let capped = width_px.min(1200);
                return run_pdftoppm_once(
                    pdftoppm_bin,
                    pdf_path,
                    work_dir,
                    page,
                    capped,
                    true,
                    true,
                );
            }
            run_pdftoppm_once(pdftoppm_bin, pdf_path, work_dir, page, width_px, false, false)
        }
    }
}

/// Renders (or serves from verified cache) one page of an already-verified PDF file.
pub fn render_verified_pdf_page(
    disk_cache: &mut VerifiedDiskCache,
    pdf_path: &Path,
    pdf_sha256: &str,
    cached_pages: Option<u32>,
    page: u32,
    width_px: u32,
    plugin_dir_override: Option<&Path>,
) -> Result<PdfPageRenderResult, String> {
    let sha = pdf_sha256.trim().to_ascii_lowercase();
    let cache_fname = pdf_page_cache_filename(&sha, page, width_px)?;
    let cache_root = disk_cache.cache_root_dir()?;

    let lookup_tool = |tool: &str| -> Result<PathBuf, String> {
        let raw = match plugin_dir_override {
            Some(dir) => find_poppler_tool_from_plugin_dir(dir, tool)?,
            None => find_poppler_tool(tool)?,
        };
        prepare_executable_tool(&raw, tool, &cache_root)
    };

    let pages = match cached_pages {
        Some(n) if n >= 1 && n <= MAX_PDF_PAGES => n,
        _ => {
            let pdfinfo_bin = lookup_tool("pdfinfo")?;
            run_pdfinfo_pages(&pdfinfo_bin, pdf_path)?
        }
    };

    if page > pages {
        return Err(format!(
            "PDF page {page} is out of bounds (document has {pages} pages)"
        ));
    }

    if let Some((png_path, png_bytes, w, h)) = disk_cache.get_verified_pdf_page_png(&cache_fname) {
        let png_sha = sha256_hex(&png_bytes);
        let asset = disk_cache.put_verified(&png_bytes, &png_sha, AssetKind::Image, None)?;
        return Ok(PdfPageRenderResult {
            pages,
            page,
            width: w,
            height: h,
            png_path,
            file_url: asset.file_url,
            png_sha256: asset.sha256,
            pdf_sha256: sha,
            cached: true,
        });
    }

    let pdftoppm_bin = lookup_tool("pdftoppm")?;
    let png_bytes = run_pdftoppm_page(&pdftoppm_bin, pdf_path, &cache_root, page, width_px)?;
    let (png_path, asset, w, h) = disk_cache.put_pdf_page_png(&cache_fname, &png_bytes)?;

    Ok(PdfPageRenderResult {
        pages,
        page,
        width: w,
        height: h,
        png_path,
        file_url: asset.file_url,
        png_sha256: asset.sha256,
        pdf_sha256: sha,
        cached: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::UNIX_EPOCH;

    fn make_temp_dir(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "{prefix}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn tool_lookup_refuses_path_and_install_folder() {
        let base = make_temp_dir("lns-pdf-tool-lookup");
        // Fake binary bytes (ELF header, not a #! script).
        let fake_elf = b"\x7fELF\x02\x01\x01\x00dummy-poppler-binary";

        // 1. Bare tool name / relative path (PATH lookup) is always refused.
        assert!(validate_candidate_tool_path(Path::new("pdftoppm"), "pdftoppm", None).is_err());
        assert!(validate_candidate_tool_path(Path::new("bin/pdftoppm"), "pdftoppm", None).is_err());
        assert!(validate_candidate_tool_path(Path::new("../bin/pdftoppm"), "pdftoppm", None).is_err());

        // 2. A tool present on PATH (outside the module's bin/) is never picked up.
        let path_dir = base.join("on-path").join("bin");
        fs::create_dir_all(&path_dir).unwrap();
        fs::write(path_dir.join("pdftoppm"), fake_elf).unwrap();
        fs::write(path_dir.join("pdfinfo"), fake_elf).unwrap();

        let mod_dir = base.join("lns_browser_core").join("variants").join("darwin-arm64");
        fs::create_dir_all(&mod_dir).unwrap();
        assert!(
            find_poppler_tool_from_plugin_dir(&mod_dir, "pdftoppm").is_err(),
            "tool lookup must never fall back to PATH or unrelated bin dirs"
        );

        // 3. A tool sitting directly beside the plugin (in the install root, not bin/) is refused.
        let sibling_ppm = mod_dir.join("pdftoppm");
        fs::write(&sibling_ppm, fake_elf).unwrap();
        assert!(
            validate_candidate_tool_path(&sibling_ppm, "pdftoppm", Some(&mod_dir)).is_err(),
            "poppler binary directly beside the plugin must be refused"
        );
        assert!(
            find_poppler_tool_from_plugin_dir(&mod_dir, "pdftoppm").is_err(),
            "lookup must refuse sibling pdftoppm beside plugin"
        );
        let _ = fs::remove_file(&sibling_ppm);

        // 4. A UI plugin install directory (`plugins/...`) is refused.
        let ui_plugin_dir = base.join("plugins").join("lns_browser");
        fs::create_dir_all(ui_plugin_dir.join("bin")).unwrap();
        fs::write(ui_plugin_dir.join("bin").join("pdftoppm"), fake_elf).unwrap();
        assert!(
            find_poppler_tool_from_plugin_dir(&ui_plugin_dir, "pdftoppm").is_err(),
            "lookup must refuse UI plugin install directories"
        );

        // 5. A wrapProgram `#!` script inside bin/ is refused.
        let mod_bin = mod_dir.join("bin");
        fs::create_dir_all(&mod_bin).unwrap();
        fs::write(mod_bin.join("pdftoppm"), b"#!/bin/sh\nexec /usr/bin/pdftoppm \"$@\"\n").unwrap();
        assert!(
            find_poppler_tool_from_plugin_dir(&mod_dir, "pdftoppm").is_err(),
            "wrapper scripts must be refused"
        );

        // 6. Real regular binaries inside `<module_dir>/bin/` are accepted.
        fs::write(mod_bin.join("pdftoppm"), fake_elf).unwrap();
        fs::write(mod_bin.join("pdfinfo"), fake_elf).unwrap();
        let found_ppm = find_poppler_tool_from_plugin_dir(&mod_dir, "pdftoppm").unwrap();
        let found_info = find_poppler_tool_from_plugin_dir(&mod_dir, "pdfinfo").unwrap();
        assert_eq!(found_ppm.file_name().and_then(|s| s.to_str()), Some("pdftoppm"));
        assert_eq!(found_info.file_name().and_then(|s| s.to_str()), Some("pdfinfo"));
        assert_eq!(found_ppm.parent().and_then(|p| p.file_name()).and_then(|s| s.to_str()), Some("bin"));

        // 7. Staging an executable copy into an install directory is refused.
        let bad_cache = base.join("plugins").join("lns_browser").join("cache");
        assert!(
            prepare_executable_tool(&found_ppm, "pdftoppm", &bad_cache).is_err(),
            "prepare_executable_tool must never write into an install folder"
        );

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn page_and_width_argument_bounds() {
        assert!(parse_page_arg("").is_err());
        assert!(parse_page_arg("0").is_err());
        assert!(parse_page_arg("-1").is_err());
        assert!(parse_page_arg("abc").is_err());
        assert!(parse_page_arg("10001").is_err());
        assert!(parse_page_arg("999999999999").is_err());
        assert_eq!(parse_page_arg("1").unwrap(), 1);
        assert_eq!(parse_page_arg(" 24 ").unwrap(), 24);
        assert_eq!(parse_page_arg("10000").unwrap(), 10_000);

        assert!(parse_width_px_arg("0").is_err());
        assert!(parse_width_px_arg("-400").is_err());
        assert!(parse_width_px_arg("wide").is_err());
        assert_eq!(parse_width_px_arg("").unwrap(), DEFAULT_PDF_WIDTH_PX);
        assert_eq!(parse_width_px_arg("50").unwrap(), MIN_PDF_WIDTH_PX);
        assert_eq!(parse_width_px_arg("900").unwrap(), 900);
        assert_eq!(parse_width_px_arg("9999").unwrap(), MAX_PDF_WIDTH_PX);
    }

    #[test]
    fn cache_key_is_keyed_by_sha256_page_and_width() {
        let sha_a = "a".repeat(64);
        let sha_b = "b".repeat(64);
        let k1 = pdf_page_cache_filename(&sha_a, 1, 900).unwrap();
        let k2 = pdf_page_cache_filename(&sha_a, 2, 900).unwrap();
        let k3 = pdf_page_cache_filename(&sha_a, 1, 1200).unwrap();
        let k4 = pdf_page_cache_filename(&sha_b, 1, 900).unwrap();

        assert_eq!(k1, format!("pdf-{sha_a}-p1-w900.png"));
        assert_ne!(k1, k2);
        assert_ne!(k1, k3);
        assert_ne!(k1, k4);

        // Uppercase SHA-256 normalizes to lowercase.
        assert_eq!(pdf_page_cache_filename(&sha_a.to_uppercase(), 1, 900).unwrap(), k1);

        // Invalid inputs rejected.
        assert!(pdf_page_cache_filename("not-a-sha", 1, 900).is_err());
        assert!(pdf_page_cache_filename(&sha_a, 0, 900).is_err());
        assert!(pdf_page_cache_filename(&sha_a, MAX_PDF_PAGES + 1, 900).is_err());
        assert!(pdf_page_cache_filename(&sha_a, 1, MIN_PDF_WIDTH_PX - 1).is_err());
        assert!(pdf_page_cache_filename(&sha_a, 1, MAX_PDF_WIDTH_PX + 1).is_err());
    }

    #[test]
    fn non_pdf_bytes_produce_error() {
        assert!(!is_pdf_bytes(b""));
        assert!(!is_pdf_bytes(b"<!doctype html><html><body>hi</body></html>"));
        assert!(!is_pdf_bytes(b"\x89PNG\r\n\x1a\n0000"));
        assert!(is_pdf_bytes(b"%PDF-1.7\n%binary"));

        let cache_dir = make_temp_dir("lns-pdf-nonpdf-cache");
        let mut cache = VerifiedDiskCache::new(&cache_dir).unwrap();
        let html = b"<html><body>not a pdf</body></html>";
        let html_sha = sha256_hex(html);
        let err = cache.put_verified_pdf(html, &html_sha).unwrap_err();
        assert!(err.contains("not a valid PDF"), "{err}");

        // Valid PDF bytes with wrong SHA-256 are also refused.
        let pdf = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n";
        let wrong_sha = "0".repeat(64);
        assert!(cache.put_verified_pdf(pdf, &wrong_sha).is_err());

        // Valid PDF bytes with matching SHA-256 succeed and re-verify on read.
        let pdf_sha = sha256_hex(pdf);
        let saved = cache.put_verified_pdf(pdf, &pdf_sha).unwrap();
        assert_eq!(cache.get_verified_pdf_path(&pdf_sha), Some(saved.clone()));

        // Tampering with cached PDF on disk is caught and deleted.
        fs::write(&saved, b"%PDF-1.4\ntampered").unwrap();
        assert!(cache.get_verified_pdf_path(&pdf_sha).is_none());
        assert!(!saved.exists());

        let _ = fs::remove_dir_all(&cache_dir);
    }

    #[test]
    fn parse_pdfinfo_stdout_extracts_pages_and_rejects_bad_values() {
        let sample = "Title:          LAN Issue 03\nAuthor:         Logos\nPages:          24\nPage size:      595.28 x 841.89 pts (A4)\n";
        assert_eq!(parse_pdfinfo_page_count(sample).unwrap(), 24);
        assert!(parse_pdfinfo_page_count("Title: No pages line\n").is_err());
        assert!(parse_pdfinfo_page_count("Pages: 0\n").is_err());
        assert!(parse_pdfinfo_page_count("Pages: 999999\n").is_err());
        assert!(parse_pdfinfo_page_count("Pages: NaN\n").is_err());
    }
}
