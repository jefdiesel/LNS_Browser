//! `lns_browser_core`: Basecamp core module for the native LNS + CID Web Browser.
//!
//! Fetches CIDs from the user's local Logos Storage node, verifies SHA-256 commitments against
//! the on-chain LNS record, sanitizes HTML/Markdown into safe zero-JS Qt RichText with `lns://`,
//! `cid://`, and click-to-confirm `https://` links plus safe colors and inline SVG graphics, and
//! publishes local files/folders to Logos Storage CIDs.

#![recursion_limit = "256"]
mod cache;
mod lez_chunk;
mod links;
mod media;
mod network;
mod pdf;
mod sanitize;
mod static_render;
mod storage;

use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
#[cfg(not(target_os = "windows"))]
use std::process::Command;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::cache::{
    allowed_cache_roots_for_env, is_svg_bytes, is_valid_webvtt, path_to_file_url,
    resolve_default_cache_dir, run_bounded_parallel, sniff_image_extension,
    sniff_media_extension, validate_image_dimensions, AssetKind, CacheLocationEnv,
    CacheReadOutcome, SandboxImageOutcome, VerifiedDiskCache, MAX_AVATAR_DIM,
    MAX_CACHED_FILE_BYTES, MAX_CONCURRENT_PREFETCH, MAX_PAGE_IMAGE_PIXELS, MAX_VTT_BYTES,
    STALE_PART_MAX_AGE,
};
use crate::lez_chunk::{
    cid_from_hash_hex, fetch_and_verify_with_fetcher, hash_from_cid, is_lez_chunk_cid,
    lez_check_err, LezChunkClient, LezTxFetcher, MAX_BROWSER_FILE_BYTES,
    MAX_BROWSER_PIECES_PER_VIEW,
};
use crate::links::{
    clean_display_text, is_bidi_or_control, is_binary_download_path, is_links_list_text,
    is_valid_lns_name, is_valid_sha256, parse_links_list, resolve_links_tree, CachedLinksList,
    EntryKind, LinksEntry, LinksList, ResolveOutcome,
};
use crate::pdf::{
    is_pdf_bytes, parse_page_arg, parse_width_px_arg, render_verified_pdf_page,
};
use crate::sanitize::{
    base64_encode, markdown_to_safe_html, normalize_site_path, sanitize_html,
    sanitize_standalone_svg, DownloadLink, RenderBlock,
};
use crate::static_render::{
    base64_decode, extract_stylesheet_refs, render_static_html, render_static_markdown,
    ColorScheme, MediaPrefs, RenderNode, RenderOptions, StaticDocument, MAX_PAGE_SVG_OPS,
    MAX_PAGE_SVG_PATH_BYTES,
};
use crate::storage::{
    is_valid_cid, mime_for_path, sha256_hex, sniff_content_type, try_parse_manifest, SiteManifest,
    StorageClient, DEFAULT_STORAGE_API, MAX_DOWNLOAD_BYTES,
};

/// The trait `logos-module-builder` generates Qt/C++ bindings from.
pub trait LnsBrowserCoreModule: Send + 'static {
    /// Fetches `cid` from Logos Storage, verifies `expected_sha256` (if non-empty),
    /// resolves `path` if the CID is a v1 site manifest, and returns sanitized Qt RichText,
    /// safe page colors, and ordered render blocks ready to render natively inside Basecamp.
    fn fetch_site(
        &mut self,
        cid: String,
        expected_sha256: String,
        site_base: String,
        path: String,
    ) -> String;

    /// Sanitizes raw on-chain HTML (`SetPage`) into the same safe RichText + palette + blocks JSON.
    fn render_html(&mut self, html: String, site_base: String, path: String) -> String;

    /// Parses HTML + verified site stylesheets according to LNS Static Profile v1 and returns a
    /// native Qt Quick render tree (JSON) resolved for `viewport_width` and `color_scheme`.
    fn render_static_page(
        &mut self,
        html: String,
        stylesheets_json: String,
        site_base: String,
        path: String,
        viewport_width: String,
        color_scheme: String,
    ) -> String;

    /// Fetches a CID/manifest/`lns-links/1` site via HTTP Storage, resolves verified stylesheets,
    /// images, and fonts, and returns the resolved LNS Static Profile v1 render tree JSON.
    fn fetch_static_site(
        &mut self,
        cid: String,
        expected_sha256: String,
        site_base: String,
        path: String,
        viewport_width: String,
        color_scheme: String,
    ) -> String;

    /// Validates font magic bytes and SHA-256, writes the verified font into the local cache folder,
    /// and returns `{ file_url, sha256 }` for Qt Quick `FontLoader`.
    fn cache_verified_font(&mut self, base64_bytes: String, expected_sha256: String) -> String;

    /// Sets the verified disk cache directory (must be an absolute path inside the module's
    /// per-instance data folder or OS cache root, never inside a plugin/module install directory;
    /// rejects `..` and symlinks).
    fn cache_set_dir(&mut self, dir_path: String) -> String;

    /// Looks up a verified cached file strictly by `expected_sha256` (never by CID alone),
    /// re-checks its SHA-256 on disk, deletes it if corrupted, and returns `{ hit, corrupt, file_url, sha256, ext, ... }`.
    fn cache_get_verified(
        &mut self,
        cid: String,
        expected_sha256: String,
        kind: String,
    ) -> String;

    /// Looks up a verified cached raster image strictly by its 64-hex SHA-256 cache key (or a
    /// cached `file://.../<sha256>.<ext>` URL, from which only the 64-hex key is extracted),
    /// re-checks its SHA-256 on disk, passes PNG/JPEG through, converts WebP and GIF (first frame)
    /// to PNG, enforces Basecamp `SandboxImages` limits (6 MiB compressed, 4096 px, 16 Mpx), and
    /// returns `{ status: "ok", data_url, mime, width, height, bytes, converted }` or a plain
    /// `"unsupported"` / `"too_large"` / `"corrupt"` / `"not_found"` status with `data_url: null`.
    fn cache_get_image_data_url(&mut self, cache_key: String) -> String;

    /// Verifies `base64_bytes` against `expected_sha256`, sniffs type for `kind`
    /// (`image` | `font` | `blob`), writes `<sha256>.<ext>` inside the configured cache folder,
    /// and returns `{ file_url, sha256, ext }`. Never writes unverified bytes.
    fn cache_put_verified(
        &mut self,
        cid: String,
        base64_bytes: String,
        expected_sha256: String,
        kind: String,
    ) -> String;

    /// Decodes a JSON array of base64 chunks natively in Rust, verifies SHA-256, validates
    /// image dimensions or isolates font `name` tables, writes to the verified disk cache, and
    /// returns `{ file_url, sha256, ext, private_family, width, height }`.
    fn cache_put_verified_chunks(
        &mut self,
        chunks_json: String,
        expected_sha256: String,
        kind: String,
    ) -> String;

    /// Decodes an on-chain LNS `avatar` `data:image/png|jpeg|gif|webp;base64,...` URL (<= 12 KiB,
    /// <= 256x256 header dimensions), writes verified bytes to the disk cache by SHA-256,
    /// remembers the SHA-256 for `name` in `state.json`, and returns `{ file_url, sha256, ext, width, height }`.
    fn cache_avatar_data_url(&mut self, name: String, data_url: String) -> String;

    /// Sanitizes a standalone `.svg` file into safe Canvas draw ops for `<img src="...svg">`.
    fn parse_svg_bytes(&mut self, svg_text: String, default_fill: String) -> String;

    /// Uploads a local file or directory to Logos Storage (creating a v1 manifest for dirs)
    /// and returns `{mode, root_cid, sha256, size, files}`.
    fn publish_path(&mut self, local_path: String, title: String) -> String;

    /// Uploads raw HTML text directly to Logos Storage and returns `{mode, root_cid, sha256, size}`.
    fn publish_html(&mut self, html: String, title: String) -> String;

    /// Opens a strictly validated `https://` URL in the system default web browser.
    fn open_external_url(&mut self, url: String) -> String;

    /// Calls Basecamp's `storage_module.connect(peerId, peerAddresses)` through `logos-rust-sdk`
    /// with a real `Vec<String>` JSON array (avoiding QML bridge array marshalling limitations).
    fn storage_connect_peer(&mut self, peer_id: String, addrs_json: String) -> String;

    /// Calls `storage_module.downloadManifest(cid, isPrivate, advertise)` (asynchronous: the result
    /// arrives as the `storageDownloadManifestDone` event). The browser uses a private (Mix) manifest
    /// fetch as a short probe of the private route before it downloads anything: a private call
    /// never asks directly connected peers, so a failed probe reveals nothing to them. `advertise`
    /// is always false. With Settings > Only fetch privately (Mix) on, a direct call is refused.
    fn storage_download_manifest(&mut self, cid: String, is_private: String, advertise: String) -> String;

    /// Calls `storage_module.downloadChunks(cid, local, chunkSize, isPrivate, advertise)` via
    /// `logos-rust-sdk` with real Rust bool/integer arguments (QML passes strings).
    /// `isPrivate=false` is a direct fetch (connected peers can see the CID); it is refused while
    /// Settings > Only fetch privately (Mix) is on.
    fn storage_download_chunks(
        &mut self,
        cid: String,
        local: String,
        chunk_size: String,
        is_private: String,
        advertise: String,
    ) -> String;

    /// Verifies a staged download inside the plugin cache against its pinned SHA-256 and moves
    /// it into `$HOME/Downloads` ONLY on match; deletes the staging file on mismatch or error.
    fn finalize_staged_download(&mut self, save_id: String, expected_sha256: String) -> String;

    /// Cancels a staged download and deletes its private staging file inside the plugin cache.
    fn abort_staged_download(&mut self, save_id: String) -> String;

    /// Fetches a tapped same-site media file (`video`, `audio`, or `captions` WebVTT) under the
    /// configured size cap, verifies its pinned SHA-256 against the site manifest/`lns-links/1`
    /// commitment, and returns a verified temp `file://` URL (or VTT text for captions) — or
    /// stages via Basecamp `storage_module` until `finalize_staged_media`.
    /// `is_private`: "true" fetches over Mix, "false" fetches directly (refused while Only fetch
    /// privately is on); the HTTP Storage backend is always direct.
    fn fetch_verified_media(
        &mut self,
        cid: String,
        expected_sha256: String,
        media_kind: String,
        expected_size: String,
        is_private: String,
    ) -> String;

    /// Verifies a staged media file inside the plugin cache against its size cap, pinned SHA-256,
    /// and container/WebVTT format; moves verified video/audio to a tracked temp playback file
    /// (deleted on exit) or returns verified WebVTT text directly; deletes staging on any error.
    fn finalize_staged_media(&mut self, media_id: String, expected_sha256: String) -> String;

    /// Cancels a staged media fetch and deletes its private staging file inside the plugin cache.
    fn abort_staged_media(&mut self, media_id: String) -> String;

    /// Deletes all verified media copies created by this instance (called when the browser closes).
    fn cleanup_media_temp_files(&mut self) -> String;

    /// Opens a verified media copy (by the token `fetch_verified_media` / `finalize_staged_media`
    /// returned) in the computer's default player, after checking its SHA-256 again. Only files
    /// the core itself wrote into its private media folder can be opened.
    fn open_verified_media(&mut self, media_token: String) -> String;

    /// Verifies the SHA-256 of a file saved inside `$HOME/Downloads` and deletes it on mismatch.
    fn verify_saved_file(&mut self, file_path: String, expected_sha256: String) -> String;

    /// Calls `storage_module.uploadUrl(filePath, chunkSize, advertise)` via `logos-rust-sdk`
    /// with real Rust integer/bool arguments (QML passes strings).
    fn storage_upload_url(
        &mut self,
        file_path: String,
        chunk_size: String,
        advertise: String,
    ) -> String;

    /// Calls `storage_module.uploadInit(filename, chunkSize, advertise)` via `logos-rust-sdk`
    /// with real Rust integer/bool arguments (QML passes strings).
    fn storage_upload_init(
        &mut self,
        filename: String,
        chunk_size: String,
        advertise: String,
    ) -> String;

    /// Checks whether the configured local Logos Storage node is reachable.
    fn storage_status(&mut self) -> String;

    /// Returns `{storage_api, storage_peers, storage_peers_text}`.
    fn config_get(&mut self) -> String;

    /// Updates local settings (`storage_api`, `storage_peers` / `storage_peers_text`) and persists
    /// them to `~/.config/lns-browser/config.json`.
    fn config_set(&mut self, settings_json: String) -> String;

    /// Downloads a SHA-256-pinned file into `$HOME/Downloads` after user confirmation.
    /// Refuses downloads without a valid 64-hex `expected_sha256`.
    /// `is_private` as for `fetch_verified_media`.
    fn download_verified_file(
        &mut self,
        cid: String,
        expected_sha256: String,
        filename: String,
        is_private: String,
    ) -> String;

    /// Returns persisted bookmarks from `~/.config/lns-browser/bookmarks.json`.
    fn bookmarks_get(&mut self) -> String;

    /// Replaces and persists bookmarks to `~/.config/lns-browser/bookmarks.json`.
    fn bookmarks_set(&mut self, bookmarks_json: String) -> String;

    /// Returns persisted browsing history from `~/.config/lns-browser/history.json`.
    fn history_get(&mut self) -> String;

    /// Prepends a visited page entry to `~/.config/lns-browser/history.json`.
    fn history_add(&mut self, entry_json: String) -> String;

    /// Removes a single URL entry from `~/.config/lns-browser/history.json`.
    fn history_remove(&mut self, url: String) -> String;

    /// Clears persisted browsing history.
    fn history_clear(&mut self) -> String;

    /// Returns persisted browser window geometry and preferences from `~/.config/lns-browser/state.json`.
    fn browser_state_get(&mut self) -> String;

    /// Persists browser window geometry and preferences to `~/.config/lns-browser/state.json`.
    fn browser_state_set(&mut self, state_json: String) -> String;

    /// The network profile in use (`networks/*.json`, or the user's own file in
    /// `~/.config/lns-browser/networks/`): `{name, label, rpc, registry, zone_id, channel_id,
    /// lez_version, source, ready, problem, networks: [{name, label, ready, source}], user_dir,
    /// skipped}`. `ready` is false when the profile names no Names registry; `problem` then says
    /// so in plain words. Pick another profile with `config_set({"network": "<name>"})`.
    fn network_get(&mut self) -> String;

    /// "Save to my shelf": puts `source` (`lns://<name>` or a CID) and a plain-text `title` in a
    /// small inbox (at most 20 items, oldest dropped) in this core's data folder, for Parallel
    /// Shelf to pick up with `shelf_inbox_take`. Returns `{queued}` or an error.
    fn shelf_inbox_add(&mut self, source: String, title: String) -> String;

    /// Takes the oldest "Save to my shelf" item: `{source, title, queued_at}`, or `{empty: true}`.
    fn shelf_inbox_take(&mut self) -> String;

    /// Fetches a single CID through the unified byte layer: `lez-chunk` CIDs go ONLY to LEZ
    /// (self-verifying manifest -> Merkle root -> file SHA-256, plus optional parent-pinned
    /// `expected_sha256` check), never to Logos Storage; other CIDs require a pinned 64-hex
    /// `expected_sha256` and go to HTTP Storage when configured. Returns base64 bytes, verified
    /// SHA-256, content type, filename, and `"source": "LEZ" | "Logos Storage"`.
    fn fetch_cid_blob(
        &mut self,
        cid: String,
        expected_sha256: String,
        max_bytes: String,
        program_id: String,
    ) -> String;

    /// Same as `fetch_cid_blob`, for the browser's own pages: a PDF it has verified and cached is
    /// returned without its bytes (`base64` empty, `base64_omitted: true`, `pdf_cached: true`), so a
    /// large PDF does not cross IPC; the viewer draws it from the core's cache by CID and SHA-256.
    fn fetch_cid_blob_pdf_ref(
        &mut self,
        cid: String,
        expected_sha256: String,
        max_bytes: String,
        program_id: String,
    ) -> String;

    /// Same fetch and checks as `fetch_cid_blob`, but the verified bytes never cross IPC: they are
    /// written to a new file in `dest_dir`, which must be an existing folder inside Basecamp's
    /// `module_data` (another app's own data folder, e.g. Parallel Shelf's staging folder). The
    /// file is named from the file's own name (or `<sha256-prefix>.<ext>`), never replaces a file,
    /// and is owner-only. Returns `{path, filename, sha256, size, content_type, source,
    /// from_cache}`. The caller should still check the SHA-256 of the file it reads.
    fn fetch_cid_to_dir(
        &mut self,
        cid: String,
        expected_sha256: String,
        max_bytes: String,
        program_id: String,
        dest_dir: String,
    ) -> String;

    /// Renders a single 1-based page of a verified PDF (`cid`, pinned/verified `expected_sha256`,
    /// 1-based `page`, target pixel width `width_px`) to PNG using the module's bundled `pdfinfo`
    /// and `pdftoppm` tools in `bin/` (never `PATH`). Only renders bytes already verified by
    /// `lez-chunk` Merkle/SHA-256 or a pinned 64-hex SHA-256, caches rendered pages outside the
    /// install folder keyed by `sha256 + page + width`, registers the PNG for Basecamp 0.4.1
    /// `SandboxImages`, and returns `{pages, page, width, height, png_path, file_url, png_sha256,
    /// pdf_sha256, cached}` or an error.
    fn render_pdf_page(
        &mut self,
        cid: String,
        expected_sha256: String,
        page: String,
        width_px: String,
    ) -> String;

    /// Called once the module is wired to the Basecamp host.
    fn on_context_ready(&mut self, _ctx: &RustModuleContext) {}
}

#[cfg(not(test))]
include!(concat!(env!("CARGO_MANIFEST_DIR"), "/generated/provider_gen.rs"));

#[cfg(test)]
pub struct RustModuleContext;

pub const DEFAULT_MAX_MEDIA_MB: u32 = 50;

/// Refusal for any direct (non-Mix) Storage fetch while Settings > Only fetch privately (Mix) is on.
/// QML matches "private route unavailable" to show the error without retrying.
pub const PRIVATE_ROUTE_UNAVAILABLE: &str = "Private route unavailable: Settings > Only fetch privately (Mix) is on, so the browser does not fetch directly.";
pub const MIN_MAX_MEDIA_MB: u32 = 1;
pub const MAX_MAX_MEDIA_MB: u32 = 500;

fn clamp_max_media_mb(raw: u64) -> u32 {
    raw.clamp(MIN_MAX_MEDIA_MB as u64, MAX_MAX_MEDIA_MB as u64) as u32
}

struct PendingSave {
    #[allow(dead_code)]
    cid: String,
    expected_sha256: String,
    staging_path: PathBuf,
    target_path: PathBuf,
    filename: String,
}

struct PendingMedia {
    #[allow(dead_code)]
    cid: String,
    expected_sha256: String,
    media_kind: String, // "video" | "audio" | "captions"
    max_bytes: u64,
    staging_path: PathBuf,
    /// storage_module's download session, so a cancelled fetch also stops in Storage.
    session_id: String,
}

struct LnsBrowser {
    storage_api: String,
    storage_peers: Vec<String>,
    /// Round 3 Finding 4: whether the built-in seed peer is used when no peers are configured.
    use_default_seed_peer: bool,
    /// Page text size in percent (80-200, default 100), from Settings > Page text size.
    page_text_percent: u32,
    /// Settings > Reduce motion: pages get `prefers-reduced-motion: reduce` and the browser's own
    /// animations stop (Basecamp's Qt cannot read the system setting). Off by default.
    reduce_motion: bool,
    /// Settings > More contrast: pages get `prefers-contrast: more` even when the system setting
    /// cannot be read (Basecamp's Qt 6.9). Off by default.
    more_contrast: bool,
    /// Settings > Media size limit in MiB (1-500, default 50).
    max_media_mb: u32,
    /// Settings > Only fetch privately (Mix). Off by default. When on, the core refuses every
    /// direct (non-Mix) Storage fetch, including the HTTP Storage backend, which is always direct.
    private_only: bool,
    /// The network profile chosen in Settings ("" = the default one, see network.rs).
    network: String,
    config_path: Option<PathBuf>,
    folder_cache: HashMap<String, CachedLinksList>,
    disk_cache: VerifiedDiskCache,
    allowed_cache_roots: Vec<PathBuf>,
    pending_saves: HashMap<String, PendingSave>,
    save_seq: u64,
    pending_media: HashMap<String, PendingMedia>,
    media_seq: u64,
    /// Verified media copies for the system player (private folder, deleted on exit and after 24 h).
    media_tmp: media::MediaTemp,
}

impl Drop for LnsBrowser {
    fn drop(&mut self) {
        for (_, sv) in self.pending_saves.drain() {
            let _ = fs::remove_file(&sv.staging_path);
        }
        for (_, pm) in self.pending_media.drain() {
            let _ = fs::remove_file(&pm.staging_path);
        }
        self.media_tmp.clear();
    }
}

fn default_allowed_cache_roots(cache_env: &CacheLocationEnv) -> Vec<PathBuf> {
    allowed_cache_roots_for_env(cache_env)
}

fn default_media_tmp(config_path: Option<&PathBuf>) -> media::MediaTemp {
    // Next to the config (never a shared /tmp): ~/.config/lns-browser/media-tmp, mode 0700.
    let Some(dir) = config_path.and_then(|p| p.parent()).map(|d| d.join("media-tmp")) else {
        return media::MediaTemp::unconfigured();
    };
    media::MediaTemp::new(&dir).unwrap_or_else(|_| media::MediaTemp::unconfigured())
}

fn default_disk_cache(cache_env: &CacheLocationEnv) -> VerifiedDiskCache {
    // Security (Finding 15) & Basecamp 0.4.1 manifest integrity:
    // Never fall back to a shared world-writable `/tmp` directory, and never place the cache
    // inside a plugin/module install folder (e.g. `plugins/lns_browser/cache`).
    // Prefer Basecamp's `--instance-persistence-path <user dir>/module_data/<module>/<id>`,
    // falling back to the OS cache directory; fail closed if neither is available.
    let Some(dir) = resolve_default_cache_dir(cache_env) else {
        return VerifiedDiskCache::unconfigured();
    };
    match VerifiedDiskCache::new(&dir) {
        Ok(cache) => {
            // Round 3 Finding 7: reap `.part` staging files a previous session left behind.
            let _ = cache.reap_stale_partials(std::time::SystemTime::now(), STALE_PART_MAX_AGE);
            cache
        }
        Err(_) => VerifiedDiskCache::unconfigured(),
    }
}

impl Default for LnsBrowser {
    fn default() -> Self {
        let config_path = default_config_path();
        let cache_env = CacheLocationEnv::from_process();
        let disk_cache = default_disk_cache(&cache_env);
        let allowed_cache_roots = default_allowed_cache_roots(&cache_env);
        let media_tmp = default_media_tmp(config_path.as_ref());
        let mut me = Self {
            storage_api: DEFAULT_STORAGE_API.to_owned(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path,
            folder_cache: HashMap::new(),
            disk_cache,
            allowed_cache_roots,
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp,
            save_seq: 0,
        };
        me.load_config_from_disk();
        me
    }
}

fn default_config_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(PathBuf::from(home).join(".config").join("lns-browser").join("config.json"))
}

fn default_downloads_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .ok_or_else(|| "HOME environment variable is not set (no /tmp fallback allowed)".to_owned())?;
    let home_path = PathBuf::from(home);
    let dl_dir = home_path.join("Downloads");
    if !dl_dir.exists() && home_path.is_dir() {
        let _ = fs::create_dir(&dl_dir);
    }
    Ok(dl_dir)
}

fn validate_download_filename(name: &str) -> Result<(), String> {
    if name.is_empty() || name == "." || name == ".." {
        return Err(format!("Unsafe download filename `{name}`"));
    }
    if name.starts_with('.') {
        return Err(format!("Hidden dotfile download names are not allowed: `{name}`"));
    }
    if name.len() > 255 {
        return Err("Download filename exceeds 255 bytes".to_owned());
    }
    if name.chars().any(|c| {
        is_bidi_or_control(c) || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) {
        return Err("Download filename contains forbidden, BiDi, or control characters".to_owned());
    }
    Ok(())
}

fn resolve_path_in_downloads(
    file_path: &str,
    downloads_dir: &Path,
    must_not_exist: bool,
) -> Result<PathBuf, String> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("file_path is empty or contains control characters".to_owned());
    }
    let path = Path::new(trimmed);
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Download path must not contain parent traversal (`..`)".to_owned());
    }
    let fname = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid download filename".to_owned())?;
    validate_download_filename(fname)?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Downloads must be saved inside your Downloads folder".to_owned())?;
    let canon_downloads = fs::canonicalize(downloads_dir)
        .map_err(|e| format!("Downloads directory is unavailable: {e}"))?;
    let canon_parent = fs::canonicalize(parent)
        .map_err(|_| "Download target parent directory does not exist".to_owned())?;
    if canon_parent != canon_downloads {
        return Err("Downloads may only be saved directly inside your Downloads folder".to_owned());
    }
    let target = canon_downloads.join(fname);
    if must_not_exist && (target.exists() || fs::symlink_metadata(&target).is_ok()) {
        return Err(format!(
            "Refused to overwrite existing file `{fname}` in Downloads"
        ));
    }
    Ok(target)
}

fn hash_regular_file_sha256(path: &Path) -> Result<String, String> {
    let meta =
        fs::symlink_metadata(path).map_err(|e| format!("File does not exist: {e}"))?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err("Download target is a symlink or not a regular file".to_owned());
    }
    let mut file = fs::File::open(path).map_err(|e| format!("Cannot read file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Error hashing file: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut actual = String::with_capacity(64);
    for b in digest {
        actual.push_str(&format!("{b:02x}"));
    }
    Ok(actual)
}

fn move_verified_staging_to_downloads(staging: &Path, target: &Path) -> Result<(), String> {
    if target.exists() || fs::symlink_metadata(target).is_ok() {
        return Err("Refused to overwrite existing file in Downloads".to_owned());
    }
    if fs::rename(staging, target).is_ok() {
        return Ok(());
    }
    // Cross-device fallback (e.g. plugin cache and ~/Downloads on different filesystems)
    let mut src = fs::File::open(staging)
        .map_err(|e| format!("Cannot open verified staged file: {e}"))?;
    let mut dst = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|e| format!("Cannot create verified download in Downloads: {e}"))?;
    if let Err(e) = std::io::copy(&mut src, &mut dst).and_then(|_| dst.flush()) {
        drop(dst);
        let _ = fs::remove_file(target);
        return Err(format!("Failed to write verified download into Downloads: {e}"));
    }
    drop(dst);
    drop(src);
    let _ = fs::remove_file(staging);
    Ok(())
}

fn verify_saved_file_in_dir(
    file_path: &str,
    expected_sha256: &str,
    downloads_dir: &Path,
) -> Result<Value, String> {
    let target = resolve_path_in_downloads(file_path, downloads_dir, false)?;
    let actual = hash_regular_file_sha256(&target)?;

    let exp = expected_sha256.trim();
    if exp.is_empty() || !is_valid_sha256(exp) {
        let _ = fs::remove_file(&target);
        return Err(
            "Unverified file skipped: saved download requires a pinned 64-hex SHA-256 hash (deleted unverified file)"
                .to_owned(),
        );
    }
    let exp_lower = exp.to_ascii_lowercase();
    if actual != exp_lower {
        let _ = fs::remove_file(&target);
        return Err(format!(
            "SHA-256 mismatch for saved file: expected {exp_lower}, got {actual} (deleted tampered file)"
        ));
    }
    Ok(json!({
        "verified": true,
        "sha256": actual,
        "path": target.to_string_lossy(),
    }))
}

pub(crate) fn escape_html_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn is_port_8080_url(url: &str) -> bool {
    let low = url.trim().to_ascii_lowercase();
    low.starts_with("http://127.0.0.1:8080")
        || low.starts_with("https://127.0.0.1:8080")
        || low.starts_with("http://localhost:8080")
        || low.starts_with("https://localhost:8080")
}

pub(crate) fn is_safe_external_https_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.len() < 12 || trimmed.len() > 1024 {
        return false;
    }
    if !trimmed.is_ascii()
        || trimmed
            .bytes()
            .any(|b| b.is_ascii_control() || b.is_ascii_whitespace())
    {
        return false;
    }
    if !trimmed[..8].eq_ignore_ascii_case("https://") {
        return false;
    }
    let rest = &trimmed[8..];
    let (authority, tail) = match rest.find(['/', '?', '#']) {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let (host, port_opt) = match authority.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    if let Some(port) = port_opt {
        if port.is_empty()
            || port.len() > 5
            || !port.bytes().all(|b| b.is_ascii_digit())
            || port.parse::<u16>().ok().filter(|&n| n > 0).is_none()
        {
            return false;
        }
    }
    if host.is_empty()
        || host.len() > 253
        || host.starts_with('.')
        || host.ends_with('.')
        || !host.contains('.')
    {
        return false;
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 {
        return false;
    }
    for label in &labels {
        let bytes = label.as_bytes();
        if bytes.is_empty() || bytes.len() > 63 {
            return false;
        }
        if !bytes[0].is_ascii_alphanumeric() || !bytes[bytes.len() - 1].is_ascii_alphanumeric() {
            return false;
        }
        if !bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'-')
        {
            return false;
        }
    }
    let tld = labels[labels.len() - 1];
    if tld.len() < 2 || !tld.as_bytes()[0].is_ascii_alphabetic() {
        return false;
    }
    let tail_bytes = tail.as_bytes();
    let mut i = 0;
    while i < tail_bytes.len() {
        let b = tail_bytes[i];
        if b == b'%' {
            if i + 2 >= tail_bytes.len()
                || !tail_bytes[i + 1].is_ascii_hexdigit()
                || !tail_bytes[i + 2].is_ascii_hexdigit()
            {
                return false;
            }
            let hex = [
                tail_bytes[i + 1].to_ascii_lowercase(),
                tail_bytes[i + 2].to_ascii_lowercase(),
            ];
            if hex == *b"00" || hex == *b"0a" || hex == *b"0d" {
                return false;
            }
            i += 3;
            continue;
        }
        let ok_byte = b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'-' | b'.' | b'_' | b'~' | b'/' | b'?' | b'#' | b':' | b'@' | b'!' | b'$'
                    | b'&' | b'+' | b',' | b';' | b'='
            );
        if !ok_byte {
            return false;
        }
        i += 1;
    }
    true
}

/// The built-in seed peer is named by host, not by IP address: `seed.lnsweb.online` (a DNS-only
/// record), so the node can move without a new browser release.
const DEFAULT_STORAGE_SEED_PEER: &str =
    "16Uiu2HAmV94WU11PJqTHQJ5zaMmo4phh8M6ZQkEnBmSE2xE2uJio /dns4/seed.lnsweb.online/tcp/8173";
const STORAGE_CONNECT_TIMEOUT_SECS: u64 = 15;
/// Upper bound for one host lookup before a dial (the QML side gives the whole dial 12 s).
const STORAGE_DNS_RESOLVE_TIMEOUT_SECS: u64 = 5;

/// A `/dns/<host>/…`, `/dns4/<host>/…` or `/dns6/<host>/…` multiaddr, split into its parts.
#[derive(Debug, Clone, PartialEq, Eq)]
struct DnsMultiaddr {
    host: String,
    /// `None` = `/dns` (either family), `Some(false)` = `/dns4`, `Some(true)` = `/dns6`.
    want_v6: Option<bool>,
    /// Everything after the host, e.g. `/tcp/8173` or `/tcp/8173/p2p/<id>`.
    rest: String,
}

/// Parses a DNS multiaddr. `None` for anything else (an `/ip4/…` address is passed on unchanged).
fn parse_dns_multiaddr(addr: &str) -> Option<DnsMultiaddr> {
    let tail = addr.strip_prefix('/')?;
    let (proto, tail) = tail.split_once('/')?;
    let want_v6 = match proto {
        "dns" => None,
        "dns4" => Some(false),
        "dns6" => Some(true),
        _ => return None,
    };
    let (host, rest) = match tail.split_once('/') {
        Some((h, r)) => (h, format!("/{r}")),
        None => (tail, String::new()),
    };
    let host_ok = !host.is_empty()
        && host.len() <= 253
        && !host.starts_with(['.', '-'])
        && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-');
    if !host_ok {
        return None;
    }
    Some(DnsMultiaddr { host: host.to_ascii_lowercase(), want_v6, rest })
}

/// Logos Storage (v0.5.3 in Basecamp 0.3.2, and 0.6.0-rc1) builds its libp2p switch without a name
/// resolver, so it cannot dial a `/dns4/…` address ("Can't resolve DNS multiaddress without
/// NameResolver"). The core therefore resolves DNS multiaddrs itself, at every dial (so a changed
/// address is picked up on the next redial), and hands Storage plain `/ip4/…` / `/ip6/…` addresses.
/// Other addresses pass through unchanged. `resolve` is injected so the tests need no network.
fn resolve_storage_multiaddrs<F>(addrs: &[String], mut resolve: F) -> Result<Vec<String>, String>
where
    F: FnMut(&str) -> Result<Vec<std::net::IpAddr>, String>,
{
    let mut out: Vec<String> = Vec::new();
    let mut failures: Vec<String> = Vec::new();
    for addr in addrs {
        let Some(dns) = parse_dns_multiaddr(addr) else {
            if !out.contains(addr) {
                out.push(addr.clone());
            }
            continue;
        };
        match resolve(&dns.host) {
            Ok(ips) => {
                let before = out.len();
                for ip in ips {
                    let (proto, wanted) = match ip {
                        std::net::IpAddr::V4(_) => ("ip4", dns.want_v6 != Some(true)),
                        std::net::IpAddr::V6(_) => ("ip6", dns.want_v6 != Some(false)),
                    };
                    let mapped = format!("/{proto}/{ip}{}", dns.rest);
                    if wanted && !out.contains(&mapped) {
                        out.push(mapped);
                    }
                }
                if out.len() == before {
                    failures.push(format!("`{}` has no {} address", dns.host, match dns.want_v6 {
                        Some(true) => "IPv6",
                        Some(false) => "IPv4",
                        None => "IP",
                    }));
                }
            }
            Err(e) => failures.push(format!("could not look up `{}`: {e}", dns.host)),
        }
    }
    if out.is_empty() {
        return Err(if failures.is_empty() {
            "no address to dial".to_owned()
        } else {
            failures.join("; ")
        });
    }
    Ok(out)
}

/// The system resolver (getaddrinfo), bounded by `STORAGE_DNS_RESOLVE_TIMEOUT_SECS`.
fn system_resolve_host(host: &str) -> Result<Vec<std::net::IpAddr>, String> {
    use std::net::ToSocketAddrs;
    let (tx, rx) = std::sync::mpsc::channel();
    let target = host.to_owned();
    std::thread::spawn(move || {
        let res = (target.as_str(), 0u16)
            .to_socket_addrs()
            .map(|it| it.map(|sa| sa.ip()).collect::<Vec<_>>())
            .map_err(|e| e.to_string());
        let _ = tx.send(res);
    });
    match rx.recv_timeout(std::time::Duration::from_secs(STORAGE_DNS_RESOLVE_TIMEOUT_SECS)) {
        Ok(res) => res,
        Err(_) => Err(format!("no answer in {STORAGE_DNS_RESOLVE_TIMEOUT_SECS} s")),
    }
}
const STORAGE_DOWNLOAD_TIMEOUT_SECS: u64 = 60;
const STORAGE_UPLOAD_TIMEOUT_SECS: u64 = 30;

/// Page text size setting: 80-200 %, in steps of 10 (same rule as the QML).
fn clamp_page_text_percent(p: u64) -> u32 {
    let r = ((p.min(10_000) + 5) / 10 * 10) as u32;
    r.clamp(80, 200)
}

/// Round 3 Finding 4: the built-in seed peer is used only when the user has no peers of their
/// own AND has not switched it off in Settings (`use_default_seed_peer`, on by default).
fn effective_storage_peers(configured: &[String], use_default_seed_peer: bool) -> (Vec<String>, bool) {
    if !configured.is_empty() {
        (configured.to_vec(), false)
    } else if use_default_seed_peer {
        (vec![DEFAULT_STORAGE_SEED_PEER.to_owned()], true)
    } else {
        (Vec::new(), false)
    }
}

/// Short Settings text: what using the built-in seed peer means for privacy.
const DEFAULT_SEED_PEER_PRIVACY_NOTE: &str = "While the built-in seed peer is in use, that node sees your IP address and which files you fetch from Logos Storage, and your DNS resolver sees a lookup of its host name, seed.lnsweb.online. Turn it off in Settings to use only your own peers or Storage's own peer discovery.";

/// `fetch_cid_to_dir`: the destination must be an existing, real folder inside Basecamp's
/// `module_data` folder (where every app keeps its own data), after resolving symlinks.
pub fn export_dest_dir(module_data: &Path, raw: &str) -> Result<PathBuf, String> {
    const OUTSIDE: &str = "that folder is not an app data folder inside Basecamp";
    let raw = raw.trim();
    if raw.is_empty() || raw.contains('\0') {
        return Err(OUTSIDE.to_owned());
    }
    let wanted = Path::new(raw);
    if !wanted.is_absolute() {
        return Err(OUTSIDE.to_owned());
    }
    if module_data.file_name().and_then(|n| n.to_str()) != Some("module_data") {
        return Err("this browser's data folder is not inside Basecamp's module_data".to_owned());
    }
    let root = fs::canonicalize(module_data).map_err(|_| OUTSIDE.to_owned())?;
    let dir = fs::canonicalize(wanted).map_err(|_| OUTSIDE.to_owned())?;
    let meta = fs::metadata(&dir).map_err(|_| OUTSIDE.to_owned())?;
    if !meta.is_dir() || dir == root || !dir.starts_with(&root) {
        return Err(OUTSIDE.to_owned());
    }
    Ok(dir)
}

/// File name for `fetch_cid_to_dir`: always `lez-<first 16 of sha256>-...`, so a name chosen by
/// whoever uploaded the file can never match a file another app keeps in its folder. After the
/// prefix: the file's own name when it is a plain name with an extension, else `file.<pdf|bin>`.
pub fn export_file_name(filename: &str, sha256: &str, is_pdf: bool) -> String {
    let prefix: String = sha256.chars().filter(|c| c.is_ascii_hexdigit()).take(16).collect();
    let prefix = if prefix.is_empty() { "0".to_owned() } else { prefix.to_ascii_lowercase() };
    format!("lez-{prefix}-{}", export_plain_name(filename, is_pdf))
}

fn export_plain_name(filename: &str, is_pdf: bool) -> String {
    let base = filename.rsplit(['/', '\\']).next().unwrap_or("").trim();
    let clean: String = base
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| if matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c })
        .take(180)
        .collect();
    let clean = clean.trim_start_matches('.').trim().to_owned();
    let has_ext = clean
        .rsplit_once('.')
        .is_some_and(|(stem, ext)| !stem.is_empty() && (1..=5).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric()));
    if has_ext {
        return clean;
    }
    format!("file.{}", if is_pdf { "pdf" } else { "bin" })
}

/// Writes `body` to a NEW owner-only file `dir/name` (never replaces one; adds `-1`, `-2`, ...).
pub fn write_new_private_file(dir: &Path, name: &str, body: &[u8]) -> Result<PathBuf, String> {
    if name.is_empty() || name.contains(['/', '\\']) || name.starts_with('.') {
        return Err("invalid file name".to_owned());
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((a, b)) if !a.is_empty() => (a.to_owned(), format!(".{b}")),
        _ => (name.to_owned(), String::new()),
    };
    for n in 0..100u32 {
        let candidate = if n == 0 { name.to_owned() } else { format!("{stem}-{n}{ext}") };
        let path = dir.join(&candidate);
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        match opts.open(&path) {
            Ok(mut file) => {
                let res = file.write_all(body).and_then(|_| file.sync_all());
                drop(file);
                if let Err(e) = res {
                    let _ = fs::remove_file(&path);
                    return Err(format!("could not write the file: {e}"));
                }
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("could not create the file: {e}")),
        }
    }
    Err("too many files with that name".to_owned())
}

#[cfg(test)]
mod export_tests {
    use super::*;

    #[test]
    fn dest_must_be_inside_module_data() {
        let base = std::env::temp_dir().join(format!("lnsb-export-{}", std::process::id()));
        let md = base.join("module_data");
        let shelf = md.join("parallel_shelf_core").join("stage");
        fs::create_dir_all(&shelf).unwrap();
        let outside = base.join("elsewhere");
        fs::create_dir_all(&outside).unwrap();
        assert!(export_dest_dir(&md, shelf.to_str().unwrap()).is_ok());
        assert!(export_dest_dir(&md, outside.to_str().unwrap()).is_err());
        assert!(export_dest_dir(&md, md.to_str().unwrap()).is_err());
        assert!(export_dest_dir(&md, "relative/dir").is_err());
        assert!(export_dest_dir(&md, shelf.join("missing").to_str().unwrap()).is_err());
        let dotdot = format!("{}/../../elsewhere", shelf.to_str().unwrap());
        assert!(export_dest_dir(&md, &dotdot).is_err());
        #[cfg(unix)]
        {
            let link = md.join("parallel_shelf_core").join("link-out");
            let _ = std::os::unix::fs::symlink(&outside, &link);
            assert!(export_dest_dir(&md, link.to_str().unwrap()).is_err());
        }
        assert!(export_dest_dir(&base.join("not_module_data"), shelf.to_str().unwrap()).is_err());

        let p1 = write_new_private_file(&shelf, "lan-issue-03.pdf", b"%PDF-1").unwrap();
        let p2 = write_new_private_file(&shelf, "lan-issue-03.pdf", b"%PDF-2").unwrap();
        assert_eq!(p1.file_name().unwrap(), "lan-issue-03.pdf");
        assert_eq!(p2.file_name().unwrap(), "lan-issue-03-1.pdf");
        assert_eq!(fs::read(&p1).unwrap(), b"%PDF-1");
        assert!(write_new_private_file(&shelf, "../x.pdf", b"x").is_err());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn export_names() {
        let sha = "6814f64427f035faaf789ebe6e7754cd";
        assert_eq!(export_file_name("lan-issue-03.pdf", sha, true), "lez-6814f64427f035fa-lan-issue-03.pdf");
        assert_eq!(export_file_name("../../etc/passwd", sha, false), "lez-6814f64427f035fa-file.bin");
        assert_eq!(export_file_name("config.json", sha, false), "lez-6814f64427f035fa-config.json");
        assert_eq!(export_file_name("noext", sha, true), "lez-6814f64427f035fa-file.pdf");
        assert_eq!(export_file_name(".hidden.pdf", sha, true), "lez-6814f64427f035fa-hidden.pdf");
        assert_eq!(export_file_name("a:b?.epub", sha, false), "lez-6814f64427f035fa-a_b_.epub");
    }
}

/// Security (Round 3 Finding 3): every `~/.config/lns-browser/*.json` file is written atomically
/// (private temp file in the same directory + rename) with owner-only `0600` permissions, and a
/// symlinked or non-regular target is refused.
fn write_private_file_atomic(dir: &Path, filename: &str, body: &[u8]) -> Result<(), String> {
    static WRITE_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    if filename.is_empty() || filename.contains(['/', '\\']) || filename.starts_with('.') {
        return Err(format!("invalid state file name `{filename}`"));
    }
    fs::create_dir_all(dir).map_err(|e| format!("cannot create config dir: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::symlink_metadata(dir) {
            if meta.file_type().is_dir() && meta.permissions().mode() & 0o077 != 0 {
                let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
            }
        }
    }
    let target = dir.join(filename);
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return Err(format!("refusing to write {filename}: target is a symlink or not a regular file"));
        }
    }
    let n = WRITE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = dir.join(format!(".{filename}.tmp-{}-{n}", std::process::id()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(&tmp)
        .map_err(|e| format!("cannot create temp file for {filename}: {e}"))?;
    let write_res = file.write_all(body).and_then(|_| file.sync_all());
    drop(file);
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(format!("cannot write {filename}: {e}"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    if let Err(e) = fs::rename(&tmp, &target) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("cannot replace {filename}: {e}"));
    }
    Ok(())
}

/// Security (Round 3 Finding 5): Favorites and History may only hold a well-formed `lns://` or
/// `cid://` URL without BiDi/control characters; the canonical form is stored.
fn sanitize_stored_url(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 1024 || s.chars().any(is_bidi_or_control) {
        return None;
    }
    let scheme = s.get(..6)?;
    if !scheme.eq_ignore_ascii_case("lns://") && !scheme.eq_ignore_ascii_case("cid://") {
        return None;
    }
    crate::links::parse_url(s).ok().map(|p| p.canonical)
}

/// Security (Round 3 Finding 5): one cleaned Favorites/History entry, or None if its URL is bad.
fn sanitize_stored_entry(item: &Value, ts_key: &str, alt_ts_key: &str) -> Option<Value> {
    let url = sanitize_stored_url(item.get("url")?.as_str()?)?;
    let title = clean_display_text(item["title"].as_str().unwrap_or(""), 200);
    let name_raw = clean_display_text(item["name"].as_str().unwrap_or(""), 128).to_ascii_lowercase();
    let name = if is_valid_lns_name(&name_raw) { name_raw } else { String::new() };
    let ts = item[ts_key]
        .as_u64()
        .or_else(|| item[alt_ts_key].as_u64())
        .unwrap_or(0);
    let mut map = serde_json::Map::new();
    map.insert("url".to_owned(), Value::String(url));
    map.insert("title".to_owned(), Value::String(title));
    map.insert("name".to_owned(), Value::String(name));
    map.insert(ts_key.to_owned(), Value::from(ts));
    Some(Value::Object(map))
}

/// Cleans a whole list (disk or caller supplied): bad entries dropped, duplicates removed.
fn sanitize_stored_list(items: &[Value], ts_key: &str, alt_ts_key: &str, max: usize) -> Vec<Value> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        if out.len() >= max {
            break;
        }
        let Some(clean) = sanitize_stored_entry(item, ts_key, alt_ts_key) else {
            continue;
        };
        let url = clean["url"].as_str().unwrap_or("").to_owned();
        if seen.insert(url) {
            out.push(clean);
        }
    }
    out
}

/// The LNS name an `lns://` URL points at (None for `cid://` or invalid URLs).
fn lns_name_of_url(url: &str) -> Option<String> {
    let parsed = crate::links::parse_url(url).ok()?;
    if parsed.kind == crate::links::UrlKind::Lns {
        Some(parsed.host)
    } else {
        None
    }
}

fn storage_method_timeout_secs(method: &str) -> u64 {
    match method {
        "downloadChunks" | "downloadToUrl" => STORAGE_DOWNLOAD_TIMEOUT_SECS,
        "uploadUrl" | "uploadInit" => STORAGE_UPLOAD_TIMEOUT_SECS,
        _ => STORAGE_CONNECT_TIMEOUT_SECS,
    }
}

fn clean_peer_lines(lines: &[String]) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for (idx, raw) in lines.iter().enumerate() {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 2 {
            return Err(format!(
                "Storage peers line {} must be `peerId /ip4/…/tcp/…`",
                idx + 1
            ));
        }
        let peer_id = parts[0];
        if !(16..=128).contains(&peer_id.len()) || !peer_id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(format!(
                "Storage peers line {}: invalid peerId `{peer_id}`",
                idx + 1
            ));
        }
        for addr in &parts[1..] {
            if !addr.starts_with('/') || addr.chars().any(|c| c.is_control()) {
                return Err(format!(
                    "Storage peers line {}: invalid multiaddr `{addr}` (expected /ip4/…/tcp/…)",
                    idx + 1
                ));
            }
        }
        out.push(parts.join(" "));
    }
    Ok(out)
}

fn ok(value: Value) -> String {
    json!({ "success": true, "value": value, "error": Value::Null }).to_string()
}

fn err(msg: impl Into<String>) -> String {
    json!({ "success": false, "value": Value::Null, "error": msg.into() }).to_string()
}

/// The LNS Browser app. Basecamp gives each app its own credential, named after the app, so
/// the core knows which app is calling. Methods that publish, upload, read or change the
/// user's history, bookmarks, settings or saved files answer only the browser app (and the host:
/// Basecamp itself, or `logosctl` driving the module).
const BROWSER_APP: &str = "lns_browser";
/// Parallel Shelf, which takes what the browser saved for it.
const SHELF_APPS: [&str; 2] = ["parallel_shelf", "parallel_shelf_core"];

#[cfg(not(test))]
fn calling() -> logos_rust_sdk::LogosCaller {
    logos_rust_sdk::current_caller()
}

// Tests run outside any dispatch; they act as the host unless a test says otherwise.
#[cfg(test)]
thread_local! {
    static TEST_CALLER: std::cell::RefCell<logos_rust_sdk::LogosCaller> =
        const { std::cell::RefCell::new(logos_rust_sdk::LogosCaller::HostAnchor) };
}

#[cfg(test)]
fn calling() -> logos_rust_sdk::LogosCaller {
    TEST_CALLER.with(|caller| caller.borrow().clone())
}

/// `Err` (an error answer to return) unless the host or one of `apps` is calling.
fn only_from(apps: &[&str]) -> Result<(), String> {
    let caller = calling();
    if matches!(caller, logos_rust_sdk::LogosCaller::HostAnchor) || apps.iter().any(|a| caller.is_module(a)) {
        Ok(())
    } else {
        Err(err(format!("Only the LNS Browser can do this; refused for {}.", caller.describe_for_human())))
    }
}

fn is_allowed_storage_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("https://")
}

struct RenderedDoc {
    kind: String,
    title: Option<String>,
    html: Option<String>,
    truncated: bool,
    bg_color: Option<String>,
    fg_color: Option<String>,
    link_color: Option<String>,
    blocks: Vec<RenderBlock>,
    downloads: Vec<DownloadLink>,
}

fn blocks_to_json(blocks: &[RenderBlock]) -> Vec<Value> {
    blocks
        .iter()
        .map(|b| {
            let ops: Vec<Value> = b
                .ops
                .iter()
                .map(|op| {
                    json!({
                        "op": op.op,
                        "d": op.d,
                        "x": op.x,
                        "y": op.y,
                        "w": op.w,
                        "h": op.h,
                        "rx": op.rx,
                        "r": op.r,
                        "points": op.points,
                        "fill": op.fill,
                        "stroke": op.stroke,
                        "stroke_width": op.stroke_width,
                        "stroke_linecap": op.stroke_linecap,
                        "stroke_linejoin": op.stroke_linejoin,
                        "opacity": op.opacity,
                    })
                })
                .collect();
            json!({
                "kind": b.kind,
                "html": b.html,
                "data_uri": b.data_uri,
                "src_cid": b.src_cid,
                "src_path": b.src_path,
                "alt": b.alt,
                "width": b.width,
                "height": b.height,
                "vb_x": b.vb_x,
                "vb_y": b.vb_y,
                "vb_w": b.vb_w,
                "vb_h": b.vb_h,
                "ops": ops,
            })
        })
        .collect()
}

fn downloads_to_json(downloads: &[DownloadLink]) -> Vec<Value> {
    downloads
        .iter()
        .map(|d| {
            json!({
                "href": d.href,
                "cid": d.cid,
                "path": d.path,
                "filename": d.filename,
                "label": d.label,
            })
        })
        .collect()
}

fn folder_entries_to_json(dir_prefix: &str, entries: &[LinksEntry]) -> Vec<Value> {
    let base = dir_prefix.trim_end_matches('/');
    entries
        .iter()
        .map(|e| {
            let suffix = if e.kind == EntryKind::Dir { "/" } else { "" };
            let path = if base.is_empty() {
                format!("/{}{suffix}", e.name)
            } else {
                format!("{base}/{}{suffix}", e.name)
            };
            json!({
                "path": path,
                "name": e.name,
                "kind": if e.kind == EntryKind::Dir { "dir" } else { "file" },
                "cid": e.cid,
                "sha256": e.sha256,
            })
        })
        .collect()
}

fn sniff_raster_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8
        && bytes[0] == 0x89
        && bytes[1] == 0x50
        && bytes[2] == 0x4e
        && bytes[3] == 0x47
    {
        return Some("image/png");
    }
    if bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff {
        return Some("image/jpeg");
    }
    if bytes.len() >= 6 && &bytes[..4] == b"GIF8" {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    None
}

/// Provenance of verified bytes returned by the unified CID byte layer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BlobOrigin {
    Storage,
    Lez,
}

impl BlobOrigin {
    fn source_label(self) -> &'static str {
        match self {
            Self::Storage => "Logos Storage",
            Self::Lez => "LEZ",
        }
    }
}

/// Optional `lez-chunk` metadata carried alongside verified bytes when a blob came from LEZ.
#[derive(Debug, Clone)]
struct LezBlobMeta {
    handle: String,
    program_id: String,
    root_hex: String,
    file_sha256_hex: String,
    /// Size of the file itself (`original_size`; for version 1 the same as the stored size).
    size: u64,
    /// Size of the bytes stored on LEZ (`total_size`; smaller than `size` for zstd files).
    stored_size: u64,
    /// Manifest format version (1 or 2).
    version: u8,
    /// Stored encoding: "none" or "zstd".
    encoding: &'static str,
    piece_size: u32,
    pieces: u32,
    filename: String,
    mime: String,
    from_cache: bool,
}

impl LezBlobMeta {
    fn to_json(&self) -> Value {
        json!({
            "handle": self.handle,
            "program_id": self.program_id,
            "root": self.root_hex,
            "file_sha256": self.file_sha256_hex,
            "size": self.size,
            "stored_size": self.stored_size,
            "version": self.version,
            "encoding": self.encoding,
            "piece_size": self.piece_size,
            "pieces": self.pieces,
            "filename": clean_display_text(&self.filename, 256),
            "mime": clean_display_text(&self.mime, 128),
            "from_cache": self.from_cache,
        })
    }
}

/// Verified blob returned by the unified CID byte layer.
#[derive(Debug, Clone)]
struct VerifiedCidBlob {
    bytes: Vec<u8>,
    sha256: String,
    content_type: String,
    origin: BlobOrigin,
    lez_meta: Option<LezBlobMeta>,
}

/// Byte-layer backend for non-`lez-chunk` CIDs (Logos Storage).
trait StorageByteSource: Sync {
    fn fetch_storage(
        &self,
        cid: &str,
        expected_sha256: &str,
        expected_size: Option<usize>,
        max_bytes: usize,
    ) -> Result<crate::storage::Downloaded, String>;
}

struct HttpStorageSource {
    storage_api: String,
    private_only: bool,
}

impl StorageByteSource for HttpStorageSource {
    fn fetch_storage(
        &self,
        cid: &str,
        expected_sha256: &str,
        expected_size: Option<usize>,
        max_bytes: usize,
    ) -> Result<crate::storage::Downloaded, String> {
        if is_lez_chunk_cid(cid) {
            return Err(format!(
                "Refused to send lez-chunk CID `{cid}` to Logos Storage"
            ));
        }
        if self.private_only {
            return Err(PRIVATE_ROUTE_UNAVAILABLE.to_owned());
        }
        StorageClient::new(&self.storage_api).download_capped(
            cid,
            Some(expected_sha256),
            expected_size,
            max_bytes,
        )
    }
}

/// Byte-layer backend for `lez-chunk` CIDs (LEZ transactions only). `program_ids` are the
/// accepted lez-chunk programs (the network profile's list, or one LNS `chunk.program`).
struct LezSource<'a, L: LezTxFetcher> {
    fetcher: &'a L,
    program_ids: &'a [String],
}

/// Validates a CID + optional SHA-256 pin pair:
/// - `lez-chunk` CIDs self-verify via manifest -> Merkle root -> file SHA-256, so a missing pin
///   is allowed (`Ok(None)`), while a non-empty pin must be valid 64-hex and will be enforced.
/// - All other CIDs (Logos Storage) MUST carry a valid 64-hex SHA-256 pin.
fn validate_entry_pin(cid: &str, expected_sha256: Option<&str>) -> Result<Option<String>, String> {
    let trimmed_sha = expected_sha256.map(str::trim).filter(|s| !s.is_empty());
    if is_lez_chunk_cid(cid) {
        match trimmed_sha {
            None => Ok(None),
            Some(s) if is_valid_sha256(s) => Ok(Some(s.to_ascii_lowercase())),
            Some(_) => Err(lez_check_err("invalid pinned 64-hex SHA-256 hash")),
        }
    } else {
        match trimmed_sha {
            Some(s) if is_valid_sha256(s) => Ok(Some(s.to_ascii_lowercase())),
            _ => Err("Unverified file skipped: missing pinned 64-hex SHA-256 hash".to_owned()),
        }
    }
}

/// Unified CID byte layer: routes `lez-chunk` CIDs strictly to LEZ (never to Logos Storage) and
/// all other CIDs to Logos Storage. Checks any parent-pinned SHA-256 on both paths.
#[allow(clippy::too_many_arguments)]
fn fetch_cid_blob_with_sources<S: StorageByteSource, L: LezTxFetcher>(
    cid: &str,
    expected_sha256: Option<&str>,
    expected_size: Option<usize>,
    max_bytes: usize,
    storage: &S,
    lez: Option<&LezSource<'_, L>>,
    piece_budget_remaining: &mut usize,
    disk_cache: &mut VerifiedDiskCache,
) -> Result<VerifiedCidBlob, String> {
    let clean_cid = cid.trim();
    if !is_valid_cid(clean_cid) {
        return Err(format!("invalid CID `{clean_cid}`"));
    }
    let pinned_sha = validate_entry_pin(clean_cid, expected_sha256)?;

    if let Some(handle) = hash_from_cid(clean_cid) {
        // lez-chunk CID: NEVER contact Logos Storage.
        let Some(lez_src) = lez else {
            return Err(lez_check_err(
                "no LEZ RPC URL or lez-chunk program id is configured on the active network profile",
            ));
        };
        let verified = fetch_and_verify_with_fetcher(
            lez_src.fetcher,
            &handle,
            lez_src.program_ids,
            *piece_budget_remaining,
            (max_bytes as u64).min(MAX_BROWSER_FILE_BYTES),
            disk_cache,
        )?;
        *piece_budget_remaining =
            piece_budget_remaining.saturating_sub(verified.manifest.total as usize);
        if let Some(exp_sz) = expected_size {
            if verified.bytes.len() != exp_sz {
                return Err(lez_check_err(format!(
                    "file size mismatch for CID {clean_cid}: expected {exp_sz} bytes, got {}",
                    verified.bytes.len()
                )));
            }
        }
        if let Some(ref exp) = pinned_sha {
            if verified.file_sha256_hex != *exp {
                return Err(lez_check_err(format!(
                    "SHA-256 mismatch for CID {clean_cid}: expected {exp}, got {}",
                    verified.file_sha256_hex
                )));
            }
        }
        let ct = if verified.manifest.mime.trim().is_empty() {
            "application/octet-stream".to_owned()
        } else {
            verified.manifest.mime.trim().to_owned()
        };
        let meta = LezBlobMeta {
            handle: verified.handle,
            program_id: verified.program_id,
            root_hex: verified.root_hex,
            file_sha256_hex: verified.file_sha256_hex.clone(),
            size: verified.manifest.original_size,
            stored_size: verified.manifest.total_size,
            version: verified.manifest.version,
            encoding: verified.manifest.encoding_name(),
            piece_size: verified.manifest.piece_size,
            pieces: verified.manifest.total,
            filename: verified.manifest.filename,
            mime: verified.manifest.mime,
            from_cache: verified.from_cache,
        };
        return Ok(VerifiedCidBlob {
            bytes: verified.bytes,
            sha256: verified.file_sha256_hex,
            content_type: ct,
            origin: BlobOrigin::Lez,
            lez_meta: Some(meta),
        });
    }

    // Non-lez-chunk CID: Logos Storage only, with mandatory pinned 64-hex SHA-256.
    let exp_lower = pinned_sha.expect("validate_entry_pin guarantees pinned sha256 for Storage CIDs");
    if let CacheReadOutcome::Hit { bytes, sha256, .. } =
        disk_cache.get_verified(&exp_lower, None, AssetKind::Blob)
    {
        let size_ok = bytes.len() <= max_bytes && expected_size.map_or(true, |sz| bytes.len() == sz);
        if size_ok {
            return Ok(VerifiedCidBlob {
                bytes,
                sha256,
                content_type: "application/octet-stream".to_owned(),
                origin: BlobOrigin::Storage,
                lez_meta: None,
            });
        }
    }
    let dl = storage.fetch_storage(clean_cid, &exp_lower, expected_size, max_bytes)?;
    if !dl.verified || dl.sha256 != exp_lower {
        return Err(format!("Unverified file skipped for CID {clean_cid}"));
    }
    let _ = disk_cache.put_verified(&dl.bytes, &dl.sha256, AssetKind::Blob, None);
    Ok(VerifiedCidBlob {
        bytes: dl.bytes,
        sha256: dl.sha256,
        content_type: dl.content_type,
        origin: BlobOrigin::Storage,
        lez_meta: None,
    })
}

fn resolve_blob_content_type(blob: &VerifiedCidBlob, path_hint: Option<&str>) -> String {
    if blob.origin == BlobOrigin::Lez {
        let bare = bare_mime_type(&blob.content_type);
        if !bare.is_empty() {
            return blob.content_type.clone();
        }
    }
    let hint = path_hint
        .map(mime_for_path)
        .unwrap_or(blob.content_type.as_str());
    let sniffed = sniff_content_type(&blob.bytes, hint);
    if bare_mime_type(&sniffed) == "application/octet-stream" {
        if let Some(img_mime) = sniff_raster_image_mime(&blob.bytes) {
            return img_mime.to_owned();
        }
    }
    sniffed
}

fn safe_download_filename_for_blob(blob: &VerifiedCidBlob, cid: &str, path_hint: &str) -> String {
    if let Some(ref meta) = blob.lez_meta {
        if !meta.filename.trim().is_empty() {
            return safe_lez_chunk_download_filename(&meta.filename, &meta.handle);
        }
    }
    if let Some(base) = Path::new(path_hint).file_name().and_then(|s| s.to_str()) {
        let clean = clean_display_text(base, 200);
        if validate_download_filename(&clean).is_ok() {
            return clean;
        }
    }
    format!("file-{}.bin", &cid[..cid.len().min(12)])
}

struct StaticRenderOutcome {
    kind: String,
    raw_html: String,
    stylesheets_map: HashMap<String, String>,
    image_data_map: serde_json::Map<String, Value>,
    extra_downloads: Vec<Value>,
    can_save: bool,
    doc: StaticDocument,
}

#[allow(clippy::too_many_arguments)]
fn resolve_image_blocks_with_sources<S: StorageByteSource, L: LezTxFetcher>(
    blocks: &mut [RenderBlock],
    storage: &S,
    lez: Option<&LezSource<'_, L>>,
    piece_budget_remaining: &mut usize,
    links_root: Option<&LinksList>,
    folder_cache: &mut HashMap<String, CachedLinksList>,
    disk_cache: &mut VerifiedDiskCache,
) {
    const MAX_INLINE_IMAGE_BYTES: usize = 4 * 1024 * 1024;
    let mut page_pixels_used: u64 = 0;
    for block in blocks.iter_mut() {
        if block.kind != "image" || block.data_uri.is_some() {
            continue;
        }
        // Security (Findings 6 & 11): Never fetch unpinned `cid://` Storage subresources.
        if block.src_cid.is_some() {
            continue;
        }
        let target: Option<(String, Option<String>)> =
            if let (Some(ref img_path), Some(root)) = (&block.src_path, links_root) {
                let outcome = resolve_links_tree(root, img_path, folder_cache, |dir_cid, dir_sha| {
                    let blob = fetch_cid_blob_with_sources(
                        dir_cid,
                        dir_sha,
                        None,
                        crate::links::MAX_LINKS_LIST_BYTES,
                        storage,
                        lez,
                        piece_budget_remaining,
                        disk_cache,
                    )?;
                    let text = String::from_utf8(blob.bytes)
                        .map_err(|e| format!("invalid UTF-8 in subfolder {dir_cid}: {e}"))?;
                    let list = parse_links_list(&text)?;
                    Ok(CachedLinksList {
                        list,
                        sha256: Some(blob.sha256),
                    })
                });
                match outcome {
                    Ok(ResolveOutcome::Found(found)) if found.folders_verified => {
                        validate_entry_pin(&found.entry.cid, found.entry.sha256.as_deref())
                            .ok()
                            .map(|sha_opt| (found.entry.cid, sha_opt))
                    }
                    _ => None,
                }
            } else {
                None
            };

        let Some((cid, expected_sha)) = target else {
            continue;
        };
        if let Ok(dl) = fetch_cid_blob_with_sources(
            &cid,
            expected_sha.as_deref(),
            None,
            MAX_INLINE_IMAGE_BYTES,
            storage,
            lez,
            piece_budget_remaining,
            disk_cache,
        ) {
            if dl.bytes.len() <= MAX_INLINE_IMAGE_BYTES {
                if let Ok((w, h)) = validate_image_dimensions(&dl.bytes) {
                    let px = (w as u64).saturating_mul(h as u64);
                    if page_pixels_used.saturating_add(px) <= MAX_PAGE_IMAGE_PIXELS {
                        if let Some(mime) = sniff_raster_image_mime(&dl.bytes) {
                            page_pixels_used = page_pixels_used.saturating_add(px);
                            block.data_uri =
                                Some(format!("data:{mime};base64,{}", base64_encode(&dl.bytes)));
                        }
                    }
                }
            }
        }
    }
}

impl LnsBrowser {
    fn client(&self) -> StorageClient {
        StorageClient::new(&self.storage_api)
    }

    fn load_config_from_disk(&mut self) {
        let Some(ref path) = self.config_path else {
            return;
        };
        let Ok(raw) = fs::read_to_string(path) else {
            return;
        };
        let Ok(val) = serde_json::from_str::<Value>(&raw) else {
            return;
        };
        if let Some(api) = val["storage_api"].as_str() {
            let trimmed = api.trim();
            if !trimmed.is_empty() && is_allowed_storage_url(trimmed) && !is_port_8080_url(trimmed) {
                self.storage_api = trimmed.trim_end_matches('/').to_owned();
            }
        }
        if let Some(arr) = val["storage_peers"].as_array() {
            let lines: Vec<String> = arr
                .iter()
                .filter_map(|v| v.as_str().map(ToOwned::to_owned))
                .collect();
            if let Ok(clean) = clean_peer_lines(&lines) {
                self.storage_peers = clean;
            }
        }
        if let Some(use_seed) = val["use_default_seed_peer"].as_bool() {
            self.use_default_seed_peer = use_seed;
        }
        if let Some(p) = val["page_text_percent"].as_u64() {
            self.page_text_percent = clamp_page_text_percent(p);
        }
        if let Some(b) = val["reduce_motion"].as_bool() {
            self.reduce_motion = b;
        }
        if let Some(b) = val["more_contrast"].as_bool() {
            self.more_contrast = b;
        }
        if let Some(mb) = val["max_media_mb"].as_u64() {
            self.max_media_mb = clamp_max_media_mb(mb);
        }
        if let Some(b) = val["private_only"].as_bool() {
            self.private_only = b;
        }
        if let Some(n) = val["network"].as_str() {
            self.network = n.trim().chars().take(48).collect();
        }
    }

    /// Where the user's own network profiles live: `<config dir>/networks`.
    fn network_dir(&self) -> Option<PathBuf> {
        self.config_dir().map(|d| d.join("networks"))
    }

    fn network_json(&self) -> Value {
        let dir = self.network_dir();
        let (active, all, skipped) = network::select(&self.network, dir.as_deref());
        let mut v = active.to_json();
        v["networks"] = Value::Array(
            all.iter()
                .map(|p| json!({ "name": p.name, "label": p.label, "ready": p.ready(), "source": p.source }))
                .collect(),
        );
        v["user_dir"] = json!(dir.map(|d| d.to_string_lossy().into_owned()).unwrap_or_default());
        v["skipped"] = json!(skipped);
        v
    }

    fn max_media_bytes(&self) -> u64 {
        (self.max_media_mb as u64).saturating_mul(1024 * 1024)
    }

    fn save_config_to_disk(&self) -> Result<(), String> {
        let Some(ref path) = self.config_path else {
            return Ok(());
        };
        let body = serde_json::to_string_pretty(&json!({
            "storage_api": self.storage_api,
            "storage_peers": self.storage_peers,
            "use_default_seed_peer": self.use_default_seed_peer,
            "page_text_percent": self.page_text_percent,
            "reduce_motion": self.reduce_motion,
            "more_contrast": self.more_contrast,
            "max_media_mb": self.max_media_mb,
            "private_only": self.private_only,
            "network": self.network,
        }))
        .map_err(|e| format!("cannot serialize config: {e}"))?;
        let dir = path.parent().ok_or_else(|| "config path has no parent".to_owned())?;
        let fname = path
            .file_name()
            .and_then(|f| f.to_str())
            .ok_or_else(|| "config path has no file name".to_owned())?;
        write_private_file_atomic(dir, fname, (body + "\n").as_bytes())
    }

    fn config_dir(&self) -> Option<PathBuf> {
        self.config_path.as_ref()?.parent().map(Path::to_path_buf)
    }

    fn read_persisted_json(&self, filename: &str) -> Option<Value> {
        let dir = self.config_dir()?;
        let raw = fs::read_to_string(dir.join(filename)).ok()?;
        serde_json::from_str::<Value>(&raw).ok()
    }

    fn write_persisted_json(&self, filename: &str, value: &Value) -> Result<(), String> {
        let Some(dir) = self.config_dir() else {
            return Ok(());
        };
        let body = serde_json::to_string_pretty(value)
            .map_err(|e| format!("cannot serialize {filename}: {e}"))?;
        write_private_file_atomic(&dir, filename, (body + "\n").as_bytes())
    }

    /// Favorites' LNS names (from `bookmarks.json`); their avatars survive "Clear history".
    fn favorite_names(&self) -> HashSet<String> {
        let items = self
            .read_persisted_json("bookmarks.json")
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        let mut names = HashSet::new();
        for item in sanitize_stored_list(&items, "added_at", "addedAt", 500) {
            if let Some(n) = item["url"].as_str().and_then(lns_name_of_url) {
                names.insert(n);
            }
        }
        names
    }

    /// Security (Round 3 Finding 3): what "Clear history" (`only_name = None`) or removing the last
    /// History entry of one name (`only_name = Some(name)`) forgets besides `history.json`:
    /// the `last_verified_sites` record(s) and the avatar(s) of names that are not Favorites.
    /// A full clear also deletes every cached site blob except the Favorites' avatar files and
    /// empties the in-memory folder-list cache. Returns how many cached files were deleted.
    fn purge_history_derived_state(&mut self, only_name: Option<&str>) -> usize {
        let favorites = self.favorite_names();
        let mut keep_avatar_shas: HashSet<String> = HashSet::new();
        if let Some(mut state) = self.read_persisted_json("state.json") {
            if let Some(obj) = state.as_object_mut() {
                match only_name {
                    None => {
                        obj.insert("last_verified_sites".to_owned(), Value::Object(serde_json::Map::new()));
                    }
                    Some(name) => {
                        if let Some(map) = obj.get_mut("last_verified_sites").and_then(Value::as_object_mut) {
                            map.remove(name);
                        }
                    }
                }
                if let Some(av) = obj.get_mut("avatars").and_then(Value::as_object_mut) {
                    av.retain(|k, _| {
                        favorites.contains(k) || only_name.is_some_and(|n| n != k.as_str())
                    });
                    for v in av.values() {
                        if let Some(sha) = v.as_str().filter(|s| is_valid_sha256(s)) {
                            keep_avatar_shas.insert(sha.to_ascii_lowercase());
                        }
                    }
                }
            }
            let _ = self.write_persisted_json("state.json", &state);
        }
        if only_name.is_some() {
            return 0;
        }
        self.folder_cache.clear();
        self.disk_cache.purge_all_except(&keep_avatar_shas)
    }

    fn cache_verified_font_bytes(
        &mut self,
        bytes: &[u8],
        expected_sha256: &str,
        cid: Option<&str>,
    ) -> Result<(String, String, String), String> {
        const MAX_FONT_BYTES: usize = 4 * 1024 * 1024;
        if bytes.is_empty() || bytes.len() > MAX_FONT_BYTES {
            return Err("Font payload is empty or exceeds 4 MiB limit".to_owned());
        }
        let cached = self
            .disk_cache
            .put_verified(bytes, expected_sha256, AssetKind::Font, cid)?;
        let private_family = cached
            .font_family
            .ok_or_else(|| "Font isolation did not produce a private family name".to_owned())?;
        Ok((cached.file_url, cached.sha256, private_family))
    }

    fn materialize_inline_node_assets(
        &mut self,
        root: &mut RenderNode,
        budget: &mut PageAssetBudget,
        truncated: &mut bool,
    ) {
        let mut stack: Vec<&mut RenderNode> = vec![root];
        while let Some(node) = stack.pop() {
            if node.kind == "image" {
                if let Some(uri) = node.data_uri.take() {
                    let low = uri.to_ascii_lowercase();
                    if let Some((_, b64)) = uri.split_once(";base64,") {
                        if let Ok(raw) = base64_decode(b64) {
                            if low.starts_with("data:image/svg+xml") || is_svg_bytes(&raw) {
                                if raw.len() <= 64 * 1024 {
                                    if let Ok(svg_str) = String::from_utf8(raw) {
                                        if let Some(block) =
                                            sanitize_standalone_svg(&svg_str, &node.style.color)
                                        {
                                            if let Some(trimmed) =
                                                trim_svg_block_to_budget(block, budget, truncated)
                                            {
                                                apply_svg_block_to_node(node, trimmed);
                                            }
                                        }
                                    }
                                }
                            } else if sniff_image_extension(&raw).is_some() {
                                if let Ok((w, h)) = validate_image_dimensions(&raw) {
                                    let px = (w as u64).saturating_mul(h as u64);
                                    if budget.image_pixels_used.saturating_add(px)
                                        <= MAX_PAGE_IMAGE_PIXELS
                                    {
                                        let sha = sha256_hex(&raw);
                                        if let Ok(cached) = self.disk_cache.put_verified(
                                            &raw,
                                            &sha,
                                            AssetKind::Image,
                                            None,
                                        ) {
                                            budget.image_pixels_used =
                                                budget.image_pixels_used.saturating_add(px);
                                            node.file_url = Some(cached.file_url);
                                            if node.natural_width.is_none() {
                                                node.natural_width = Some(w);
                                            }
                                            if node.natural_height.is_none() {
                                                node.natural_height = Some(h);
                                            }
                                        }
                                    } else {
                                        *truncated = true;
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if let Some(ref mut sum) = node.summary {
                stack.push(sum.as_mut());
            }
            for ch in node.children.iter_mut().rev() {
                stack.push(ch);
            }
        }
    }

    fn materialize_inline_assets(&mut self, doc: &mut StaticDocument) -> PageAssetBudget {
        let (init_svg_ops, init_svg_bytes) = count_node_svg_work(&doc.root);
        let mut budget = PageAssetBudget {
            image_pixels_used: 0,
            svg_ops_used: init_svg_ops,
            svg_path_bytes_used: init_svg_bytes,
        };
        self.materialize_inline_node_assets(&mut doc.root, &mut budget, &mut doc.truncated);
        for ff in &mut doc.fonts {
            if let Some(uri) = ff.data_uri.take() {
                if ff.file_url.is_some() {
                    continue;
                }
                if let Some((_, b64)) = uri.split_once(";base64,") {
                    if let Ok(raw) = base64_decode(b64) {
                        let sha = sha256_hex(&raw);
                        if let Ok((file_url, _, private_family)) =
                            self.cache_verified_font_bytes(&raw, &sha, None)
                        {
                            ff.file_url = Some(file_url);
                            ff.private_family = Some(private_family);
                        }
                    }
                }
            }
        }
        budget
    }

    fn http_storage_source(&self) -> HttpStorageSource {
        HttpStorageSource {
            storage_api: self.storage_api.clone(),
            private_only: self.private_only,
        }
    }

    fn active_lez_client(&self, program_override: &str) -> Result<(LezChunkClient, Vec<String>), String> {
        let (rpc_url, eff_program) = self.active_lez_chunk_target(program_override)?;
        let client = LezChunkClient::new(&rpc_url)?;
        Ok((client, eff_program))
    }

    #[allow(clippy::too_many_arguments)]
    fn resolve_asset_target_with_sources<S: StorageByteSource, L: LezTxFetcher>(
        storage: &S,
        lez: Option<&LezSource<'_, L>>,
        piece_budget_remaining: &mut usize,
        src_cid: Option<&str>,
        src_path: Option<&str>,
        links_root: Option<&LinksList>,
        manifest: Option<&SiteManifest>,
        folder_cache: &mut HashMap<String, CachedLinksList>,
        disk_cache: &mut VerifiedDiskCache,
    ) -> Option<(String, Option<String>)> {
        // Security (Findings 6 & 11): Never fetch arbitrary unpinned `cid://` subresources.
        if src_cid.is_some() {
            return None;
        }
        if let (Some(p), Some(root)) = (src_path, links_root) {
            let outcome = resolve_links_tree(root, p, folder_cache, |dir_cid, dir_sha| {
                let blob = fetch_cid_blob_with_sources(
                    dir_cid,
                    dir_sha,
                    None,
                    crate::links::MAX_LINKS_LIST_BYTES,
                    storage,
                    lez,
                    piece_budget_remaining,
                    disk_cache,
                )?;
                let text = String::from_utf8(blob.bytes)
                    .map_err(|e| format!("invalid UTF-8 in subfolder {dir_cid}: {e}"))?;
                let list = parse_links_list(&text)?;
                Ok(CachedLinksList {
                    list,
                    sha256: Some(blob.sha256),
                })
            });
            match outcome {
                Ok(ResolveOutcome::Found(found)) if found.folders_verified => {
                    validate_entry_pin(&found.entry.cid, found.entry.sha256.as_deref())
                        .ok()
                        .map(|sha_opt| (found.entry.cid, sha_opt))
                }
                _ => None,
            }
        } else if let (Some(p), Some(m)) = (src_path, manifest) {
            let norm = normalize_site_path(p);
            m.files.get(&norm).and_then(|e| {
                validate_entry_pin(&e.cid, e.sha256.as_deref())
                    .ok()
                    .map(|sha_opt| (e.cid.clone(), sha_opt))
            })
        } else {
            None
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn populate_static_doc_assets_with_sources<S: StorageByteSource, L: LezTxFetcher>(
        &mut self,
        doc: &mut StaticDocument,
        storage: &S,
        lez: Option<&LezSource<'_, L>>,
        piece_budget_remaining: &mut usize,
        links_root: Option<&LinksList>,
        manifest: Option<&SiteManifest>,
    ) -> serde_json::Map<String, Value> {
        const MAX_INLINE_IMAGE_BYTES: usize = 4 * 1024 * 1024;
        const MAX_SVG_ASSET_BYTES: usize = 64 * 1024;
        let mut budget = self.materialize_inline_assets(doc);

        let mut img_file_urls: HashMap<String, (String, u32, u32)> = HashMap::new();
        let mut img_svg_blocks: HashMap<String, RenderBlock> = HashMap::new();
        let mut image_data_map = serde_json::Map::new();
        let mut pending_storage_imgs: Vec<(String, String, String)> = Vec::new();
        let mut pending_lez_imgs: Vec<(String, String, Option<String>, bool)> = Vec::new();

        // 1. Resolve image targets (site-local paths + legacy `lezchunk:<hex>` refs)
        for img_ref in &doc.images {
            let key = img_ref
                .src_path
                .clone()
                .or_else(|| img_ref.src_cid.as_ref().map(|c| format!("cid://{c}")))
                .or_else(|| img_ref.src_chunk.as_ref().map(|c| format!("lezchunk:{c}")))
                .unwrap_or_default();
            if key.is_empty()
                || img_file_urls.contains_key(&key)
                || img_svg_blocks.contains_key(&key)
                || image_data_map.contains_key(&key)
            {
                continue;
            }
            if let Some(ref ch) = img_ref.src_chunk {
                if let Ok(lez_cid) = cid_from_hash_hex(ch) {
                    pending_lez_imgs.push((key, lez_cid, None, true));
                } else {
                    doc.skipped_unverified += 1;
                    image_data_map.insert(key, json!({ "blocked": true }));
                }
                continue;
            }
            let Some((cid, expected_sha_opt)) = Self::resolve_asset_target_with_sources(
                storage,
                lez,
                piece_budget_remaining,
                img_ref.src_cid.as_deref(),
                img_ref.src_path.as_deref(),
                links_root,
                manifest,
                &mut self.folder_cache,
                &mut self.disk_cache,
            ) else {
                doc.skipped_unverified += 1;
                continue;
            };
            if is_lez_chunk_cid(&cid) {
                pending_lez_imgs.push((key, cid, expected_sha_opt, false));
                continue;
            }
            let Some(expected_sha) = expected_sha_opt else {
                doc.skipped_unverified += 1;
                continue;
            };
            let is_svg_hint = img_ref
                .src_path
                .as_deref()
                .map(|p| p.to_ascii_lowercase().ends_with(".svg"))
                .unwrap_or(false);
            let kind = if is_svg_hint {
                AssetKind::Blob
            } else {
                AssetKind::Image
            };
            if let CacheReadOutcome::Hit {
                bytes,
                file_url,
                width,
                height,
                ..
            } = self.disk_cache.get_verified(&expected_sha, None, kind)
            {
                if is_svg_bytes(&bytes) && bytes.len() <= MAX_SVG_ASSET_BYTES {
                    if let Ok(svg_str) = String::from_utf8(bytes) {
                        if let Some(block) = sanitize_standalone_svg(&svg_str, &doc.page_color) {
                            if let Some(trimmed) =
                                trim_svg_block_to_budget(block, &mut budget, &mut doc.truncated)
                            {
                                image_data_map
                                    .insert(key.clone(), svg_block_to_patch_json(&trimmed));
                                img_svg_blocks.insert(key, trimmed);
                            }
                            continue;
                        }
                    }
                } else if sniff_image_extension(&bytes).is_some() {
                    let dims = match (width, height) {
                        (Some(w), Some(h)) => Ok((w, h)),
                        _ => validate_image_dimensions(&bytes),
                    };
                    if let Ok((w, h)) = dims {
                        let px = (w as u64).saturating_mul(h as u64);
                        if budget.image_pixels_used.saturating_add(px) <= MAX_PAGE_IMAGE_PIXELS {
                            budget.image_pixels_used = budget.image_pixels_used.saturating_add(px);
                            image_data_map.insert(
                                key.clone(),
                                json!({
                                    "file_url": file_url,
                                    "natural_width": w,
                                    "natural_height": h,
                                }),
                            );
                            img_file_urls.insert(key, (file_url, w, h));
                        } else {
                            doc.truncated = true;
                        }
                        continue;
                    }
                }
            }
            pending_storage_imgs.push((key, cid, expected_sha));
        }

        // 2. Resolve font targets & serve verified cache hits immediately
        let mut pending_storage_fonts: Vec<(usize, String, String)> = Vec::new();
        let mut pending_lez_fonts: Vec<(usize, String, Option<String>)> = Vec::new();
        let font_refs: Vec<(usize, Option<String>, Option<String>)> = doc
            .fonts
            .iter()
            .enumerate()
            .filter(|(_, f)| f.file_url.is_none())
            .map(|(idx, f)| (idx, f.src_cid.clone(), f.src_path.clone()))
            .collect();
        for (idx, src_cid, src_path) in font_refs {
            let Some((cid, expected_sha_opt)) = Self::resolve_asset_target_with_sources(
                storage,
                lez,
                piece_budget_remaining,
                src_cid.as_deref(),
                src_path.as_deref(),
                links_root,
                manifest,
                &mut self.folder_cache,
                &mut self.disk_cache,
            ) else {
                doc.skipped_unverified += 1;
                continue;
            };
            if is_lez_chunk_cid(&cid) {
                pending_lez_fonts.push((idx, cid, expected_sha_opt));
                continue;
            }
            let Some(expected_sha) = expected_sha_opt else {
                doc.skipped_unverified += 1;
                continue;
            };
            if let CacheReadOutcome::Hit {
                file_url,
                font_family,
                ..
            } = self.disk_cache.get_verified(&expected_sha, None, AssetKind::Font)
            {
                if font_family.is_some() {
                    doc.fonts[idx].file_url = Some(file_url);
                    doc.fonts[idx].private_family = font_family;
                    continue;
                }
            }
            pending_storage_fonts.push((idx, cid, expected_sha));
        }

        // 3a. Fetch missing Storage images & fonts in bounded parallel (max 6 concurrent)
        enum PendingStorageAsset {
            Img(String, String, String),
            Font(usize, String, String),
        }
        let mut storage_batch: Vec<PendingStorageAsset> =
            Vec::with_capacity(pending_storage_imgs.len() + pending_storage_fonts.len());
        for (k, cid, sha) in pending_storage_imgs {
            storage_batch.push(PendingStorageAsset::Img(k, cid, sha));
        }
        for (idx, cid, sha) in pending_storage_fonts {
            storage_batch.push(PendingStorageAsset::Font(idx, cid, sha));
        }
        let fetched_storage = run_bounded_parallel(storage_batch, MAX_CONCURRENT_PREFETCH, |item| {
            match item {
                PendingStorageAsset::Img(key, cid, sha) => {
                    let res = storage
                        .fetch_storage(&cid, &sha, None, MAX_INLINE_IMAGE_BYTES)
                        .ok();
                    (Some(key), None, res)
                }
                PendingStorageAsset::Font(idx, cid, sha) => {
                    let res = storage
                        .fetch_storage(&cid, &sha, None, MAX_INLINE_IMAGE_BYTES)
                        .ok();
                    (None, Some(idx), res)
                }
            }
        });

        for (img_key_opt, font_idx_opt, dl_opt) in fetched_storage {
            let Some(dl) = dl_opt else {
                doc.skipped_unverified += 1;
                continue;
            };
            if !dl.verified {
                doc.skipped_unverified += 1;
                continue;
            }
            if let Some(key) = img_key_opt {
                if dl.bytes.len() <= MAX_INLINE_IMAGE_BYTES {
                    if is_svg_bytes(&dl.bytes) {
                        if dl.bytes.len() <= MAX_SVG_ASSET_BYTES {
                            let _ = self.disk_cache.put_verified(
                                &dl.bytes,
                                &dl.sha256,
                                AssetKind::Blob,
                                None,
                            );
                            if let Ok(svg_str) = String::from_utf8(dl.bytes) {
                                if let Some(block) =
                                    sanitize_standalone_svg(&svg_str, &doc.page_color)
                                {
                                    if let Some(trimmed) = trim_svg_block_to_budget(
                                        block,
                                        &mut budget,
                                        &mut doc.truncated,
                                    ) {
                                        image_data_map.insert(
                                            key.clone(),
                                            svg_block_to_patch_json(&trimmed),
                                        );
                                        img_svg_blocks.insert(key, trimmed);
                                    }
                                }
                            }
                        }
                    } else if sniff_image_extension(&dl.bytes).is_some() {
                        if let Ok((w, h)) = validate_image_dimensions(&dl.bytes) {
                            let px = (w as u64).saturating_mul(h as u64);
                            if budget.image_pixels_used.saturating_add(px) <= MAX_PAGE_IMAGE_PIXELS
                            {
                                if let Ok(cached) = self.disk_cache.put_verified(
                                    &dl.bytes,
                                    &dl.sha256,
                                    AssetKind::Image,
                                    None,
                                ) {
                                    budget.image_pixels_used =
                                        budget.image_pixels_used.saturating_add(px);
                                    image_data_map.insert(
                                        key.clone(),
                                        json!({
                                            "file_url": cached.file_url,
                                            "natural_width": w,
                                            "natural_height": h,
                                        }),
                                    );
                                    img_file_urls.insert(key, (cached.file_url, w, h));
                                }
                            } else {
                                doc.truncated = true;
                            }
                        }
                    }
                }
            } else if let Some(idx) = font_idx_opt {
                if let Ok((file_url, _, private_family)) =
                    self.cache_verified_font_bytes(&dl.bytes, &dl.sha256, None)
                {
                    doc.fonts[idx].file_url = Some(file_url);
                    doc.fonts[idx].private_family = Some(private_family);
                }
            }
        }

        // 3b. Fetch `lez-chunk` images & fonts strictly via LEZ (never Storage)
        for (key, cid, sha_opt, is_chunk_src) in pending_lez_imgs {
            if *piece_budget_remaining == 0 {
                doc.skipped_unverified += 1;
                doc.truncated = true;
                if is_chunk_src {
                    image_data_map.insert(key, json!({ "blocked": true }));
                }
                continue;
            }
            let Ok(blob) = fetch_cid_blob_with_sources(
                &cid,
                sha_opt.as_deref(),
                None,
                MAX_INLINE_IMAGE_BYTES,
                storage,
                lez,
                piece_budget_remaining,
                &mut self.disk_cache,
            ) else {
                doc.skipped_unverified += 1;
                if is_chunk_src {
                    image_data_map.insert(key, json!({ "blocked": true }));
                }
                continue;
            };
            let decl_mime = bare_mime_type(&blob.content_type);
            let mut applied = false;
            if blob.bytes.len() <= MAX_INLINE_IMAGE_BYTES {
                if (decl_mime == "image/svg+xml" || (decl_mime.is_empty() && is_svg_bytes(&blob.bytes)))
                    && blob.bytes.len() <= MAX_SVG_ASSET_BYTES
                    && is_svg_bytes(&blob.bytes)
                {
                    if let Ok(svg_str) = String::from_utf8(blob.bytes) {
                        if let Some(block) = sanitize_standalone_svg(&svg_str, &doc.page_color) {
                            if let Some(trimmed) =
                                trim_svg_block_to_budget(block, &mut budget, &mut doc.truncated)
                            {
                                image_data_map
                                    .insert(key.clone(), svg_block_to_patch_json(&trimmed));
                                img_svg_blocks.insert(key.clone(), trimmed);
                                applied = true;
                            }
                        }
                    }
                } else if let Some(sniffed) = sniff_raster_image_mime(&blob.bytes) {
                    let mime_ok = decl_mime.is_empty()
                        || decl_mime == "application/octet-stream"
                        || decl_mime == sniffed;
                    if mime_ok {
                        if let Ok((w, h)) = validate_image_dimensions(&blob.bytes) {
                            let px = (w as u64).saturating_mul(h as u64);
                            if budget.image_pixels_used.saturating_add(px) <= MAX_PAGE_IMAGE_PIXELS
                            {
                                if let Ok(cached) = self.disk_cache.put_verified(
                                    &blob.bytes,
                                    &blob.sha256,
                                    AssetKind::Image,
                                    None,
                                ) {
                                    budget.image_pixels_used =
                                        budget.image_pixels_used.saturating_add(px);
                                    image_data_map.insert(
                                        key.clone(),
                                        json!({
                                            "file_url": cached.file_url,
                                            "natural_width": w,
                                            "natural_height": h,
                                        }),
                                    );
                                    img_file_urls.insert(key.clone(), (cached.file_url, w, h));
                                    applied = true;
                                }
                            } else {
                                doc.truncated = true;
                            }
                        }
                    }
                }
            }
            if !applied {
                doc.skipped_unverified += 1;
                if is_chunk_src {
                    image_data_map.insert(key, json!({ "blocked": true }));
                }
            }
        }

        for (idx, cid, sha_opt) in pending_lez_fonts {
            if *piece_budget_remaining == 0 {
                doc.skipped_unverified += 1;
                doc.truncated = true;
                continue;
            }
            let Ok(blob) = fetch_cid_blob_with_sources(
                &cid,
                sha_opt.as_deref(),
                None,
                MAX_INLINE_IMAGE_BYTES,
                storage,
                lez,
                piece_budget_remaining,
                &mut self.disk_cache,
            ) else {
                doc.skipped_unverified += 1;
                continue;
            };
            if let Ok((file_url, _, private_family)) =
                self.cache_verified_font_bytes(&blob.bytes, &blob.sha256, None)
            {
                doc.fonts[idx].file_url = Some(file_url);
                doc.fonts[idx].private_family = Some(private_family);
            }
        }

        if !img_file_urls.is_empty() || !img_svg_blocks.is_empty() {
            apply_image_assets_to_node(&mut doc.root, &img_file_urls, &img_svg_blocks);
        }
        mark_unresolved_chunk_images_blocked(&mut doc.root);
        if let Some(m) = manifest {
            apply_manifest_media_sizes(&mut doc.root, m);
        }
        if doc.is_pdf_host || !doc.pdfs.is_empty() {
            let folder_cache = &mut self.folder_cache;
            let disk_cache = &mut self.disk_cache;
            doc.filter_and_resolve_pdfs(|pdf_path| {
                let (cid, sha_opt) = Self::resolve_asset_target_with_sources(
                    storage,
                    lez,
                    piece_budget_remaining,
                    None,
                    Some(pdf_path),
                    links_root,
                    manifest,
                    folder_cache,
                    disk_cache,
                )?;
                let size_opt = manifest.and_then(|m| {
                    m.files
                        .get(&normalize_site_path(pdf_path))
                        .and_then(|e| e.size)
                        .map(|s| s as u64)
                });
                let fname = pdf_path
                    .rsplit('/')
                    .next()
                    .filter(|s| !s.is_empty())
                    .map(|s| clean_display_text(s, 200));
                let src_label = if is_lez_chunk_cid(&cid) {
                    "LEZ".to_owned()
                } else {
                    "Logos Storage".to_owned()
                };
                Some((cid, sha_opt, fname, size_opt, src_label))
            });
        }
        image_data_map
    }

    #[allow(clippy::too_many_arguments)]
    fn render_static_bytes_with_sources<S: StorageByteSource, L: LezTxFetcher>(
        &mut self,
        blob: &VerifiedCidBlob,
        cid: &str,
        content_type: &str,
        site_base: &str,
        current_path: &str,
        viewport_width: f64,
        scheme: ColorScheme,
        media: MediaPrefs,
        storage: &S,
        lez: Option<&LezSource<'_, L>>,
        piece_budget_remaining: &mut usize,
        links_root: Option<&LinksList>,
        manifest: Option<&SiteManifest>,
    ) -> Result<StaticRenderOutcome, String> {
        const MAX_SVG_ASSET_BYTES: usize = 64 * 1024;
        let bare = bare_mime_type(content_type);
        let lower = content_type.to_ascii_lowercase();
        let opts = RenderOptions {
            site_base: site_base.to_owned(),
            current_path: current_path.to_owned(),
            viewport_width,
            color_scheme: scheme,
            media,
        };
        let mut stylesheets_map: HashMap<String, String> = HashMap::new();
        let mut skipped_css: usize = 0;

        if bare == "text/html" || bare == "application/xhtml+xml" || lower.contains("html") {
            let text = if blob.origin == BlobOrigin::Lez {
                String::from_utf8(blob.bytes.clone())
                    .map_err(|_| lez_check_err("HTML file is not valid UTF-8"))?
            } else {
                String::from_utf8_lossy(&blob.bytes).into_owned()
            };
            let mut pending_storage_sheets: Vec<(String, String, String)> = Vec::new();
            let mut pending_lez_sheets: Vec<(String, String, Option<String>)> = Vec::new();
            for sref in extract_stylesheet_refs(&text, site_base, current_path) {
                let key = sref
                    .src_path
                    .clone()
                    .or_else(|| sref.src_cid.as_ref().map(|c| format!("cid://{c}")))
                    .unwrap_or_default();
                if key.is_empty() || stylesheets_map.contains_key(&key) {
                    continue;
                }
                let Some((s_cid, expected_sha_opt)) = Self::resolve_asset_target_with_sources(
                    storage,
                    lez,
                    piece_budget_remaining,
                    sref.src_cid.as_deref(),
                    sref.src_path.as_deref(),
                    links_root,
                    manifest,
                    &mut self.folder_cache,
                    &mut self.disk_cache,
                ) else {
                    skipped_css += 1;
                    continue;
                };
                if is_lez_chunk_cid(&s_cid) {
                    pending_lez_sheets.push((key, s_cid, expected_sha_opt));
                    continue;
                }
                let Some(expected_sha) = expected_sha_opt else {
                    skipped_css += 1;
                    continue;
                };
                if let CacheReadOutcome::Hit { bytes, .. } =
                    self.disk_cache
                        .get_verified(&expected_sha, None, AssetKind::Blob)
                {
                    if bytes.len() <= crate::static_render::MAX_CSS_BYTES {
                        if let Ok(css_str) = String::from_utf8(bytes) {
                            stylesheets_map.insert(key, css_str);
                            continue;
                        }
                    }
                }
                pending_storage_sheets.push((key, s_cid, expected_sha));
            }
            if !pending_storage_sheets.is_empty() {
                let fetched_sheets = run_bounded_parallel(
                    pending_storage_sheets,
                    MAX_CONCURRENT_PREFETCH,
                    |(key, s_cid, sha)| {
                        let dl = storage
                            .fetch_storage(
                                &s_cid,
                                &sha,
                                None,
                                crate::static_render::MAX_CSS_BYTES,
                            )
                            .ok();
                        (key, dl)
                    },
                );
                for (key, dl_opt) in fetched_sheets {
                    let Some(dl) = dl_opt else {
                        skipped_css += 1;
                        continue;
                    };
                    if !dl.verified {
                        skipped_css += 1;
                        continue;
                    }
                    let _ = self.disk_cache.put_verified(
                        &dl.bytes,
                        &dl.sha256,
                        AssetKind::Blob,
                        None,
                    );
                    if dl.bytes.len() <= crate::static_render::MAX_CSS_BYTES {
                        if let Ok(css_str) = String::from_utf8(dl.bytes) {
                            stylesheets_map.insert(key, css_str);
                        }
                    }
                }
            }
            for (key, s_cid, sha_opt) in pending_lez_sheets {
                if let Ok(sheet_blob) = fetch_cid_blob_with_sources(
                    &s_cid,
                    sha_opt.as_deref(),
                    None,
                    crate::static_render::MAX_CSS_BYTES,
                    storage,
                    lez,
                    piece_budget_remaining,
                    &mut self.disk_cache,
                ) {
                    if sheet_blob.bytes.len() <= crate::static_render::MAX_CSS_BYTES {
                        if let Ok(css_str) = String::from_utf8(sheet_blob.bytes) {
                            stylesheets_map.insert(key, css_str);
                            continue;
                        }
                    }
                }
                skipped_css += 1;
            }
            let mut doc = render_static_html(&text, &stylesheets_map, &opts);
            doc.skipped_unverified += skipped_css;
            let image_data_map = self.populate_static_doc_assets_with_sources(
                &mut doc,
                storage,
                lez,
                piece_budget_remaining,
                links_root,
                manifest,
            );
            return Ok(StaticRenderOutcome {
                kind: "html".to_owned(),
                raw_html: text,
                stylesheets_map,
                image_data_map,
                extra_downloads: Vec::new(),
                can_save: false,
                doc,
            });
        }

        if bare == "text/markdown" || bare == "text/x-markdown" || lower.contains("markdown") {
            let text = String::from_utf8_lossy(&blob.bytes).into_owned();
            let mut doc = render_static_markdown(&text, &opts);
            let image_data_map = self.populate_static_doc_assets_with_sources(
                &mut doc,
                storage,
                lez,
                piece_budget_remaining,
                links_root,
                manifest,
            );
            return Ok(StaticRenderOutcome {
                kind: "markdown".to_owned(),
                raw_html: text,
                stylesheets_map,
                image_data_map,
                extra_downloads: Vec::new(),
                can_save: false,
                doc,
            });
        }

        if matches!(
            bare.as_str(),
            "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        ) {
            let fail = |msg: String| {
                if blob.origin == BlobOrigin::Lez {
                    lez_check_err(msg)
                } else {
                    msg
                }
            };
            if sniff_raster_image_mime(&blob.bytes) != Some(bare.as_str()) {
                return Err(fail(format!(
                    "file bytes do not match declared MIME `{bare}`"
                )));
            }
            let (w, h) = validate_image_dimensions(&blob.bytes).map_err(fail)?;
            let px = (w as u64).saturating_mul(h as u64);
            if px > MAX_PAGE_IMAGE_PIXELS {
                return Err(fail(
                    "image dimensions exceed the browser pixel budget".to_owned(),
                ));
            }
            let display_name = blob
                .lez_meta
                .as_ref()
                .map(|m| m.filename.trim())
                .filter(|s| !s.is_empty())
                .map(|s| clean_display_text(s, 200))
                .or_else(|| {
                    Path::new(current_path)
                        .file_name()
                        .and_then(|s| s.to_str())
                        .map(|s| clean_display_text(s, 200))
                        .filter(|s| !s.is_empty())
                })
                .unwrap_or_else(|| format!("Image {}", &cid[..cid.len().min(12)]));
            let esc_title = escape_html_text(&display_name);
            let wrapped_html = format!(
                "<!doctype html><html><head><title>{esc_title}</title><style>body{{margin:0;padding:24px;text-align:center;}}img{{max-width:100%;height:auto;}}</style></head><body><img src=\"cid://{cid}\" alt=\"{esc_title}\"></body></html>"
            );
            let mut doc = render_static_html(&wrapped_html, &stylesheets_map, &opts);
            let mut image_data_map = serde_json::Map::new();
            let key = format!("cid://{cid}");
            if let Ok(cached) = self.disk_cache.put_verified(
                &blob.bytes,
                &blob.sha256,
                AssetKind::Image,
                None,
            ) {
                let mut img_file_urls = HashMap::new();
                img_file_urls.insert(key.clone(), (cached.file_url.clone(), w, h));
                image_data_map.insert(
                    key,
                    json!({
                        "file_url": cached.file_url,
                        "natural_width": w,
                        "natural_height": h,
                    }),
                );
                apply_image_assets_to_node(&mut doc.root, &img_file_urls, &HashMap::new());
            } else {
                let data_uri = format!("data:{bare};base64,{}", base64_encode(&blob.bytes));
                let mut stack: Vec<&mut RenderNode> = vec![&mut doc.root];
                while let Some(node) = stack.pop() {
                    if node.kind == "image" && node.src_cid.as_deref() == Some(cid) {
                        node.data_uri = Some(data_uri.clone());
                        node.natural_width = Some(w);
                        node.natural_height = Some(h);
                    }
                    if let Some(ref mut sum) = node.summary {
                        stack.push(sum.as_mut());
                    }
                    for ch in node.children.iter_mut().rev() {
                        stack.push(ch);
                    }
                }
            }
            return Ok(StaticRenderOutcome {
                kind: "image".to_owned(),
                raw_html: wrapped_html,
                stylesheets_map,
                image_data_map,
                extra_downloads: Vec::new(),
                can_save: false,
                doc,
            });
        }

        if bare == "image/svg+xml" {
            let fail = |msg: &str| {
                if blob.origin == BlobOrigin::Lez {
                    lez_check_err(msg)
                } else {
                    msg.to_owned()
                }
            };
            if blob.bytes.len() > MAX_SVG_ASSET_BYTES {
                return Err(fail("SVG exceeds the 64 KiB browser limit"));
            }
            if !is_svg_bytes(&blob.bytes) {
                return Err(fail("file bytes are not a valid SVG image"));
            }
            let svg_str = String::from_utf8(blob.bytes.clone())
                .map_err(|_| fail("SVG file is not valid UTF-8"))?;
            let default_fill = match scheme {
                ColorScheme::Dark => "#e7e2d9",
                ColorScheme::Light => "#1b1a17",
            };
            let block = sanitize_standalone_svg(&svg_str, default_fill)
                .ok_or_else(|| fail("SVG contains unsafe or unsupported content"))?;
            let mut budget = PageAssetBudget {
                image_pixels_used: 0,
                svg_ops_used: 0,
                svg_path_bytes_used: 0,
            };
            let mut truncated = false;
            let trimmed = trim_svg_block_to_budget(block, &mut budget, &mut truncated)
                .ok_or_else(|| fail("SVG contains no safe drawable elements"))?;
            let display_name = blob
                .lez_meta
                .as_ref()
                .map(|m| m.filename.trim())
                .filter(|s| !s.is_empty())
                .map(|s| clean_display_text(s, 200))
                .unwrap_or_else(|| format!("SVG {}", &cid[..cid.len().min(12)]));
            let esc_title = escape_html_text(&display_name);
            let wrapped_html = format!(
                "<!doctype html><html><head><title>{esc_title}</title><style>body{{margin:0;padding:24px;text-align:center;}}</style></head><body><img src=\"cid://{cid}\" alt=\"{esc_title}\"></body></html>"
            );
            let mut doc = render_static_html(&wrapped_html, &stylesheets_map, &opts);
            doc.truncated = doc.truncated || truncated;
            let key = format!("cid://{cid}");
            let mut image_data_map = serde_json::Map::new();
            image_data_map.insert(key.clone(), svg_block_to_patch_json(&trimmed));
            let mut img_svg_blocks = HashMap::new();
            img_svg_blocks.insert(key, trimmed);
            apply_image_assets_to_node(&mut doc.root, &HashMap::new(), &img_svg_blocks);
            return Ok(StaticRenderOutcome {
                kind: "svg".to_owned(),
                raw_html: wrapped_html,
                stylesheets_map,
                image_data_map,
                extra_downloads: Vec::new(),
                can_save: false,
                doc,
            });
        }

        if bare.starts_with("text/") || lower.contains("json") {
            let text = if blob.origin == BlobOrigin::Lez && bare == "text/plain" {
                String::from_utf8(blob.bytes.clone())
                    .map_err(|_| lez_check_err("text/plain file is not valid UTF-8"))?
            } else {
                String::from_utf8_lossy(&blob.bytes).into_owned()
            };
            let escaped = escape_html_text(&text);
            let display_name = blob
                .lez_meta
                .as_ref()
                .map(|m| m.filename.trim())
                .filter(|s| !s.is_empty())
                .map(|s| clean_display_text(s, 200))
                .unwrap_or_default();
            let title_tag = if display_name.is_empty() {
                String::new()
            } else {
                format!("<head><title>{}</title></head>", escape_html_text(&display_name))
            };
            let wrapped_html = format!(
                "<!doctype html><html>{title_tag}<body><pre><code>{escaped}</code></pre></body></html>"
            );
            let doc = render_static_html(&wrapped_html, &stylesheets_map, &opts);
            return Ok(StaticRenderOutcome {
                kind: "text".to_owned(),
                raw_html: wrapped_html,
                stylesheets_map,
                image_data_map: serde_json::Map::new(),
                extra_downloads: Vec::new(),
                can_save: false,
                doc,
            });
        }

        // Binary asset: verified download card (unified across LEZ and Logos Storage)
        let safe_name = safe_download_filename_for_blob(blob, cid, current_path);
        let esc_name = escape_html_text(&safe_name);
        let safe_ct = escape_html_text(&clean_display_text(
            if bare.is_empty() {
                "application/octet-stream"
            } else {
                content_type
            },
            128,
        ));
        let esc_size = escape_html_text(&format_lez_byte_size(blob.bytes.len() as u64));
        let source_label = blob.origin.source_label();
        let dl_href = format!("cid://{cid}");
        let esc_href = escape_html_text(&dl_href);
        let wrapped_html = format!(
            "<!doctype html><html><head><title>{esc_name}</title><style>\
            body{{margin:0;padding:32px 24px;}}\
            .card{{max-width:640px;margin:0 auto;padding:24px;border:1px solid #8884;border-radius:10px;}}\
            .meta{{font-family:monospace;font-size:13px;word-break:break-all;}}\
            .dlbtn{{display:inline-block;margin-top:12px;padding:10px 16px;border-radius:6px;background:#1e66f5;color:#ffffff;text-decoration:none;font-weight:600;}}\
            </style></head><body><div class=\"card\">\
            <h1>{esc_name}</h1>\
            <p>Verified file from {source_label}. This MIME type (<code>{safe_ct}</code>) is not rendered inline; you can save the verified file to your Downloads folder.</p>\
            <p class=\"meta\">Size: {esc_size} ({} bytes)</p>\
            <p class=\"meta\">CID: {cid}</p>\
            <p class=\"meta\">SHA-256: {}</p>\
            <p><a class=\"dlbtn\" href=\"{esc_href}\" download=\"{esc_name}\">Save to Downloads</a></p>\
            </div></body></html>",
            blob.bytes.len(),
            blob.sha256,
        );
        let doc = render_static_html(&wrapped_html, &stylesheets_map, &opts);
        let mut dl_entry = json!({
            "href": dl_href,
            "cid": cid,
            "sha256": blob.sha256,
            "path": current_path,
            "filename": safe_name,
            "label": safe_name,
            "source": source_label,
        });
        if let Some(ref meta) = blob.lez_meta {
            dl_entry["root"] = json!(meta.root_hex);
        }
        Ok(StaticRenderOutcome {
            kind: "binary".to_owned(),
            raw_html: wrapped_html,
            stylesheets_map,
            image_data_map: serde_json::Map::new(),
            extra_downloads: vec![dl_entry],
            can_save: true,
            doc,
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn fetch_site_with_sources<S: StorageByteSource, L: LezTxFetcher>(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        site_base: &str,
        path: &str,
        storage: &S,
        lez: Option<&LezSource<'_, L>>,
    ) -> Result<Value, String> {
        let clean_cid = cid.trim();
        let exp_opt = {
            let e = expected_sha256.trim();
            if e.is_empty() {
                None
            } else {
                Some(e)
            }
        };
        let mut piece_budget = MAX_BROWSER_PIECES_PER_VIEW;
        let root_cap = if is_lez_chunk_cid(clean_cid) {
            MAX_BROWSER_FILE_BYTES as usize
        } else {
            MAX_DOWNLOAD_BYTES
        };
        let root = fetch_cid_blob_with_sources(
            clean_cid,
            exp_opt,
            None,
            root_cap,
            storage,
            lez,
            &mut piece_budget,
            &mut self.disk_cache,
        )?;

        // 1. Per-folder `lns-links/1` root list
        if let Ok(root_text) = std::str::from_utf8(&root.bytes) {
            if is_links_list_text(root_text) {
                let root_list = parse_links_list(root_text)
                    .map_err(|e| format!("invalid lns-links/1 list: {e}"))?;
                let req_path = if path.trim().is_empty() { "/" } else { path.trim() };
                let disk_cache = &mut self.disk_cache;
                let outcome = resolve_links_tree(
                    &root_list,
                    req_path,
                    &mut self.folder_cache,
                    |dir_cid, dir_sha| {
                        let blob = fetch_cid_blob_with_sources(
                            dir_cid,
                            dir_sha,
                            None,
                            crate::links::MAX_LINKS_LIST_BYTES,
                            storage,
                            lez,
                            &mut piece_budget,
                            disk_cache,
                        )?;
                        let txt = String::from_utf8(blob.bytes)
                            .map_err(|e| format!("invalid UTF-8 in folder CID {dir_cid}: {e}"))?;
                        let list = parse_links_list(&txt)?;
                        Ok(CachedLinksList {
                            list,
                            sha256: Some(blob.sha256),
                        })
                    },
                )?;

                match outcome {
                    ResolveOutcome::NotFound {
                        requested_path,
                        is_directory,
                        canonical_url_path,
                        folder_entries,
                    } => {
                        let dir_prefix = canonical_url_path.as_deref().unwrap_or("/");
                        return Ok(json!({
                            "mode": "links",
                            "kind": "not_found",
                            "not_found": true,
                            "single_page": false,
                            "is_directory": is_directory,
                            "path": requested_path,
                            "site_base": site_base,
                            "root_cid": clean_cid,
                            "root_sha256": root.sha256,
                            "source": root.origin.source_label(),
                            "root_source": root.origin.source_label(),
                            "verified": true,
                            "blocks": [],
                            "downloads": [],
                            "files": folder_entries_to_json(dir_prefix, &folder_entries),
                        }));
                    }
                    ResolveOutcome::Found(resolved) => {
                        let entry_sha_opt = validate_entry_pin(
                            &resolved.entry.cid,
                            resolved.entry.sha256.as_deref(),
                        )?;
                        if !resolved.folders_verified {
                            return Err(format!(
                                "Unverified file skipped: folder path to {} is not SHA-256 pinned",
                                resolved.resolved_path
                            ));
                        }
                        let files_list = folder_entries_to_json(
                            &resolved.canonical_dir,
                            &resolved.folder_entries,
                        );
                        let entry_source = if is_lez_chunk_cid(&resolved.entry.cid) {
                            "LEZ"
                        } else {
                            "Logos Storage"
                        };
                        if is_binary_download_path(&resolved.resolved_path) {
                            let filename = resolved.entry.name.clone();
                            let sha_str = entry_sha_opt.unwrap_or_default();
                            return Ok(json!({
                                "mode": "links",
                                "kind": "binary",
                                "can_save": true,
                                "filename": filename,
                                "title": filename,
                                "path": resolved.resolved_path,
                                "canonical_path": resolved.canonical_url_path,
                                "cid": resolved.entry.cid,
                                "root_cid": clean_cid,
                                "sha256": sha_str,
                                "root_sha256": root.sha256,
                                "source": entry_source,
                                "root_source": root.origin.source_label(),
                                "verified": true,
                                "content_type": mime_for_path(&resolved.resolved_path),
                                "html": "",
                                "blocks": [],
                                "downloads": [{
                                    "href": format!("cid://{}", resolved.entry.cid),
                                    "cid": resolved.entry.cid,
                                    "sha256": sha_str,
                                    "path": resolved.resolved_path,
                                    "filename": resolved.entry.name,
                                    "label": resolved.entry.name,
                                    "source": entry_source,
                                }],
                                "truncated": false,
                                "files": files_list,
                            }));
                        }

                        let asset = fetch_cid_blob_with_sources(
                            &resolved.entry.cid,
                            entry_sha_opt.as_deref(),
                            None,
                            MAX_DOWNLOAD_BYTES,
                            storage,
                            lez,
                            &mut piece_budget,
                            &mut self.disk_cache,
                        )?;
                        let ct = resolve_blob_content_type(&asset, Some(&resolved.resolved_path));
                        let mut doc = Self::render_bytes(
                            &asset.bytes,
                            &ct,
                            site_base,
                            &resolved.resolved_path,
                        );
                        resolve_image_blocks_with_sources(
                            &mut doc.blocks,
                            storage,
                            lez,
                            &mut piece_budget,
                            Some(&root_list),
                            &mut self.folder_cache,
                            &mut self.disk_cache,
                        );
                        return Ok(json!({
                            "mode": "links",
                            "kind": doc.kind,
                            "title": doc.title.or(resolved.folder_title),
                            "path": resolved.resolved_path,
                            "canonical_path": resolved.canonical_url_path,
                            "cid": resolved.entry.cid,
                            "root_cid": clean_cid,
                            "sha256": asset.sha256,
                            "root_sha256": root.sha256,
                            "source": asset.origin.source_label(),
                            "root_source": root.origin.source_label(),
                            "lez_chunk": asset.lez_meta.as_ref().map(LezBlobMeta::to_json),
                            "verified": true,
                            "content_type": ct,
                            "html": doc.html,
                            "bg_color": doc.bg_color,
                            "fg_color": doc.fg_color,
                            "link_color": doc.link_color,
                            "blocks": blocks_to_json(&doc.blocks),
                            "downloads": downloads_to_json(&doc.downloads),
                            "truncated": doc.truncated,
                            "files": files_list,
                        }));
                    }
                }
            }
        }

        // 2. Legacy v1 JSON `lns-site-manifest`
        if let Some(manifest) = try_parse_manifest(&root.bytes)? {
            let files_list: Vec<Value> = manifest
                .files
                .iter()
                .map(|(p, entry)| {
                    json!({
                        "path": p,
                        "cid": entry.cid,
                        "sha256": entry.sha256,
                        "size": entry.size,
                        "content_type": entry.content_type,
                    })
                })
                .collect();

            let req_path = normalize_site_path(if path.trim().is_empty() { "/" } else { path });
            let Some((resolved_path, entry)) = manifest.resolve(&req_path) else {
                return Ok(json!({
                    "mode": "manifest",
                    "kind": "not_found",
                    "not_found": true,
                    "single_page": false,
                    "path": req_path,
                    "site_base": site_base,
                    "root_cid": clean_cid,
                    "root_sha256": root.sha256,
                    "source": root.origin.source_label(),
                    "root_source": root.origin.source_label(),
                    "verified": true,
                    "blocks": [],
                    "downloads": [],
                    "files": files_list,
                }));
            };
            let entry_sha_opt = validate_entry_pin(&entry.cid, entry.sha256.as_deref())?;
            let asset = fetch_cid_blob_with_sources(
                &entry.cid,
                entry_sha_opt.as_deref(),
                entry.size,
                MAX_DOWNLOAD_BYTES,
                storage,
                lez,
                &mut piece_budget,
                &mut self.disk_cache,
            )?;
            let ct = if asset.origin == BlobOrigin::Lez && !bare_mime_type(&asset.content_type).is_empty() {
                asset.content_type.clone()
            } else {
                entry.content_type.clone()
            };
            let mut doc = Self::render_bytes(&asset.bytes, &ct, site_base, resolved_path);
            let mut empty_cache = HashMap::new();
            resolve_image_blocks_with_sources(
                &mut doc.blocks,
                storage,
                lez,
                &mut piece_budget,
                None,
                &mut empty_cache,
                &mut self.disk_cache,
            );
            return Ok(json!({
                "mode": "manifest",
                "kind": doc.kind,
                "title": doc.title.or(manifest.title.clone()),
                "path": resolved_path,
                "cid": entry.cid,
                "root_cid": clean_cid,
                "sha256": asset.sha256,
                "root_sha256": root.sha256,
                "source": asset.origin.source_label(),
                "root_source": root.origin.source_label(),
                "lez_chunk": asset.lez_meta.as_ref().map(LezBlobMeta::to_json),
                "verified": true,
                "content_type": ct,
                "html": doc.html,
                "bg_color": doc.bg_color,
                "fg_color": doc.fg_color,
                "link_color": doc.link_color,
                "blocks": blocks_to_json(&doc.blocks),
                "downloads": downloads_to_json(&doc.downloads),
                "truncated": doc.truncated,
                "files": files_list,
            }));
        }

        // 3. Single-file CID
        let req_path = normalize_site_path(if path.trim().is_empty() { "/" } else { path });
        if req_path != "/" && req_path != "/index.html" {
            return Ok(json!({
                "mode": "single",
                "kind": "not_found",
                "not_found": true,
                "single_page": true,
                "path": req_path,
                "site_base": site_base,
                "root_cid": clean_cid,
                "root_sha256": root.sha256,
                "source": root.origin.source_label(),
                "root_source": root.origin.source_label(),
                "verified": true,
                "blocks": [],
                "downloads": [],
                "files": [],
            }));
        }
        let ct = resolve_blob_content_type(&root, None);
        let mut doc = Self::render_bytes(&root.bytes, &ct, site_base, "/");
        let mut empty_cache = HashMap::new();
        resolve_image_blocks_with_sources(
            &mut doc.blocks,
            storage,
            lez,
            &mut piece_budget,
            None,
            &mut empty_cache,
            &mut self.disk_cache,
        );
        Ok(json!({
            "mode": "single",
            "kind": doc.kind,
            "title": doc.title,
            "path": "/",
            "cid": clean_cid,
            "root_cid": clean_cid,
            "sha256": root.sha256,
            "root_sha256": root.sha256,
            "source": root.origin.source_label(),
            "root_source": root.origin.source_label(),
            "lez_chunk": root.lez_meta.as_ref().map(LezBlobMeta::to_json),
            "verified": true,
            "content_type": ct,
            "html": doc.html,
            "bg_color": doc.bg_color,
            "fg_color": doc.fg_color,
            "link_color": doc.link_color,
            "blocks": blocks_to_json(&doc.blocks),
            "downloads": downloads_to_json(&doc.downloads),
            "truncated": doc.truncated,
            "files": [],
        }))
    }

    #[allow(clippy::too_many_arguments)]
    fn fetch_static_site_with_sources<S: StorageByteSource, L: LezTxFetcher>(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        site_base: &str,
        path: &str,
        viewport_width: f64,
        scheme: ColorScheme,
        media: MediaPrefs,
        storage: &S,
        lez: Option<&LezSource<'_, L>>,
    ) -> Result<Value, String> {
        let clean_cid = cid.trim();
        let exp_opt = {
            let e = expected_sha256.trim();
            if e.is_empty() {
                None
            } else {
                Some(e)
            }
        };
        let mut piece_budget = MAX_BROWSER_PIECES_PER_VIEW;
        let root_cap = if is_lez_chunk_cid(clean_cid) {
            MAX_BROWSER_FILE_BYTES as usize
        } else {
            MAX_DOWNLOAD_BYTES
        };
        let root = fetch_cid_blob_with_sources(
            clean_cid,
            exp_opt,
            None,
            root_cap,
            storage,
            lez,
            &mut piece_budget,
            &mut self.disk_cache,
        )?;

        // 1. Per-folder `lns-links/1` (identical detection for Storage and `lez-chunk` roots)
        if let Ok(root_text) = std::str::from_utf8(&root.bytes) {
            if is_links_list_text(root_text) {
                let root_list = parse_links_list(root_text)
                    .map_err(|e| format!("invalid lns-links/1 list: {e}"))?;
                let req_path = if path.trim().is_empty() { "/" } else { path.trim() };
                let disk_cache = &mut self.disk_cache;
                let outcome = resolve_links_tree(
                    &root_list,
                    req_path,
                    &mut self.folder_cache,
                    |dir_cid, dir_sha| {
                        let blob = fetch_cid_blob_with_sources(
                            dir_cid,
                            dir_sha,
                            None,
                            crate::links::MAX_LINKS_LIST_BYTES,
                            storage,
                            lez,
                            &mut piece_budget,
                            disk_cache,
                        )?;
                        let txt = String::from_utf8(blob.bytes)
                            .map_err(|e| format!("invalid UTF-8 in folder CID {dir_cid}: {e}"))?;
                        let list = parse_links_list(&txt)?;
                        Ok(CachedLinksList {
                            list,
                            sha256: Some(blob.sha256),
                        })
                    },
                )?;
                match outcome {
                    ResolveOutcome::NotFound {
                        requested_path,
                        is_directory,
                        canonical_url_path,
                        folder_entries,
                    } => {
                        let dir_prefix = canonical_url_path.as_deref().unwrap_or("/");
                        return Ok(json!({
                            "mode": "links",
                            "kind": "not_found",
                            "not_found": true,
                            "single_page": false,
                            "is_directory": is_directory,
                            "path": requested_path,
                            "site_base": site_base,
                            "root_cid": clean_cid,
                            "root_sha256": root.sha256,
                            "source": root.origin.source_label(),
                            "root_source": root.origin.source_label(),
                            "verified": true,
                            "files": folder_entries_to_json(dir_prefix, &folder_entries),
                        }));
                    }
                    ResolveOutcome::Found(resolved) => {
                        let entry_sha_opt = validate_entry_pin(
                            &resolved.entry.cid,
                            resolved.entry.sha256.as_deref(),
                        )?;
                        if !resolved.folders_verified {
                            return Err(format!(
                                "Unverified file skipped: folder path to {} is not SHA-256 pinned",
                                resolved.resolved_path
                            ));
                        }
                        let files_list = folder_entries_to_json(
                            &resolved.canonical_dir,
                            &resolved.folder_entries,
                        );
                        let entry_source = if is_lez_chunk_cid(&resolved.entry.cid) {
                            "LEZ"
                        } else {
                            "Logos Storage"
                        };
                        if is_binary_download_path(&resolved.resolved_path) {
                            let filename = resolved.entry.name.clone();
                            let sha_str = entry_sha_opt.unwrap_or_default();
                            return Ok(json!({
                                "mode": "links",
                                "kind": "binary",
                                "can_save": true,
                                "filename": filename,
                                "title": filename,
                                "path": resolved.resolved_path,
                                "canonical_path": resolved.canonical_url_path,
                                "cid": resolved.entry.cid,
                                "root_cid": clean_cid,
                                "sha256": sha_str,
                                "root_sha256": root.sha256,
                                "source": entry_source,
                                "root_source": root.origin.source_label(),
                                "verified": true,
                                "downloads": [{
                                    "href": format!("cid://{}", resolved.entry.cid),
                                    "cid": resolved.entry.cid,
                                    "sha256": sha_str,
                                    "path": resolved.resolved_path,
                                    "filename": resolved.entry.name,
                                    "label": resolved.entry.name,
                                    "source": entry_source,
                                }],
                                "files": files_list,
                            }));
                        }
                        let asset = fetch_cid_blob_with_sources(
                            &resolved.entry.cid,
                            entry_sha_opt.as_deref(),
                            None,
                            MAX_DOWNLOAD_BYTES,
                            storage,
                            lez,
                            &mut piece_budget,
                            &mut self.disk_cache,
                        )?;
                        let ct = resolve_blob_content_type(&asset, Some(&resolved.resolved_path));
                        let rendered = self.render_static_bytes_with_sources(
                            &asset,
                            &resolved.entry.cid,
                            &ct,
                            site_base,
                            &resolved.resolved_path,
                            viewport_width,
                            scheme,
                            media,
                            storage,
                            lez,
                            &mut piece_budget,
                            Some(&root_list),
                            None,
                        )?;
                        let downloads_val = if !rendered.extra_downloads.is_empty() {
                            rendered.extra_downloads
                        } else {
                            downloads_to_json(&rendered.doc.downloads)
                        };
                        return Ok(json!({
                            "mode": "links",
                            "kind": rendered.kind,
                            "can_save": rendered.can_save,
                            "title": rendered.doc.title.clone().or(resolved.folder_title),
                            "path": resolved.resolved_path,
                            "canonical_path": resolved.canonical_url_path,
                            "cid": resolved.entry.cid,
                            "root_cid": clean_cid,
                            "sha256": asset.sha256,
                            "root_sha256": root.sha256,
                            "source": asset.origin.source_label(),
                            "root_source": root.origin.source_label(),
                            "lez_chunk": asset.lez_meta.as_ref().map(LezBlobMeta::to_json),
                            "verified": true,
                            "skipped_unverified": rendered.doc.skipped_unverified,
                            "content_type": ct,
                            "raw_html": rendered.raw_html,
                            "stylesheets_map": rendered.stylesheets_map,
                            "image_data_map": Value::Object(rendered.image_data_map),
                            "render_tree": rendered.doc.to_json(),
                            "downloads": downloads_val,
                            "files": files_list,
                        }));
                    }
                }
            }
        }

        // 2. Legacy v1 JSON `lns-site-manifest`
        if let Some(manifest) = try_parse_manifest(&root.bytes)? {
            let files_list: Vec<Value> = manifest
                .files
                .iter()
                .map(|(p, entry)| {
                    json!({
                        "path": p,
                        "cid": entry.cid,
                        "sha256": entry.sha256,
                        "size": entry.size,
                        "content_type": entry.content_type,
                    })
                })
                .collect();
            let req_path = normalize_site_path(if path.trim().is_empty() { "/" } else { path });
            let Some((resolved_path, entry)) = manifest.resolve(&req_path) else {
                return Ok(json!({
                    "mode": "manifest",
                    "kind": "not_found",
                    "not_found": true,
                    "single_page": false,
                    "path": req_path,
                    "site_base": site_base,
                    "root_cid": clean_cid,
                    "root_sha256": root.sha256,
                    "source": root.origin.source_label(),
                    "root_source": root.origin.source_label(),
                    "verified": true,
                    "files": files_list,
                }));
            };
            let entry_sha_opt = validate_entry_pin(&entry.cid, entry.sha256.as_deref())?;
            let asset = fetch_cid_blob_with_sources(
                &entry.cid,
                entry_sha_opt.as_deref(),
                entry.size,
                MAX_DOWNLOAD_BYTES,
                storage,
                lez,
                &mut piece_budget,
                &mut self.disk_cache,
            )?;
            let ct = if asset.origin == BlobOrigin::Lez && !bare_mime_type(&asset.content_type).is_empty() {
                asset.content_type.clone()
            } else {
                entry.content_type.clone()
            };
            let rendered = self.render_static_bytes_with_sources(
                &asset,
                &entry.cid,
                &ct,
                site_base,
                resolved_path,
                viewport_width,
                scheme,
                media,
                storage,
                lez,
                &mut piece_budget,
                None,
                Some(&manifest),
            )?;
            let downloads_val = if !rendered.extra_downloads.is_empty() {
                rendered.extra_downloads
            } else {
                downloads_to_json(&rendered.doc.downloads)
            };
            return Ok(json!({
                "mode": "manifest",
                "kind": rendered.kind,
                "can_save": rendered.can_save,
                "title": rendered.doc.title.clone().or(manifest.title.clone()),
                "path": resolved_path,
                "cid": entry.cid,
                "root_cid": clean_cid,
                "sha256": asset.sha256,
                "root_sha256": root.sha256,
                "source": asset.origin.source_label(),
                "root_source": root.origin.source_label(),
                "lez_chunk": asset.lez_meta.as_ref().map(LezBlobMeta::to_json),
                "verified": true,
                "skipped_unverified": rendered.doc.skipped_unverified,
                "content_type": ct,
                "raw_html": rendered.raw_html,
                "stylesheets_map": rendered.stylesheets_map,
                "image_data_map": Value::Object(rendered.image_data_map),
                "render_tree": rendered.doc.to_json(),
                "downloads": downloads_val,
                "files": files_list,
            }));
        }

        // 3. Single-file CID (HTML, Markdown, raster image, SVG, text, or binary download card)
        let req_path = normalize_site_path(if path.trim().is_empty() { "/" } else { path });
        if req_path != "/" && req_path != "/index.html" {
            return Ok(json!({
                "mode": "single",
                "kind": "not_found",
                "not_found": true,
                "single_page": true,
                "path": req_path,
                "site_base": site_base,
                "root_cid": clean_cid,
                "root_sha256": root.sha256,
                "source": root.origin.source_label(),
                "root_source": root.origin.source_label(),
                "verified": true,
                "files": [],
            }));
        }
        let ct = resolve_blob_content_type(&root, None);
        let rendered = self.render_static_bytes_with_sources(
            &root,
            clean_cid,
            &ct,
            site_base,
            "/",
            viewport_width,
            scheme,
            media,
            storage,
            lez,
            &mut piece_budget,
            None,
            None,
        )?;
        let fallback_title = root
            .lez_meta
            .as_ref()
            .map(|m| clean_display_text(&m.filename, 256))
            .filter(|s| !s.is_empty());
        let downloads_val = if !rendered.extra_downloads.is_empty() {
            rendered.extra_downloads
        } else {
            downloads_to_json(&rendered.doc.downloads)
        };
        Ok(json!({
            "mode": "single",
            "kind": rendered.kind,
            "can_save": rendered.can_save,
            "title": rendered.doc.title.clone().or(fallback_title),
            "path": "/",
            "cid": clean_cid,
            "root_cid": clean_cid,
            "sha256": root.sha256,
            "root_sha256": root.sha256,
            "source": root.origin.source_label(),
            "root_source": root.origin.source_label(),
            "lez_chunk": root.lez_meta.as_ref().map(LezBlobMeta::to_json),
            "verified": true,
            "skipped_unverified": rendered.doc.skipped_unverified,
            "content_type": ct,
            "raw_html": rendered.raw_html,
            "stylesheets_map": rendered.stylesheets_map,
            "image_data_map": Value::Object(rendered.image_data_map),
            "render_tree": rendered.doc.to_json(),
            "downloads": downloads_val,
            "files": [],
        }))
    }

    fn render_bytes(
        bytes: &[u8],
        content_type: &str,
        site_base: &str,
        current_path: &str,
    ) -> RenderedDoc {
        let lower = content_type.to_ascii_lowercase();
        if lower.contains("html") {
            let text = String::from_utf8_lossy(bytes);
            let s = sanitize_html(&text, site_base, current_path);
            RenderedDoc {
                kind: "html".to_owned(),
                title: s.title,
                html: Some(s.html),
                truncated: s.truncated,
                bg_color: s.bg_color,
                fg_color: s.fg_color,
                link_color: s.link_color,
                blocks: s.blocks,
                downloads: s.downloads,
            }
        } else if lower.contains("markdown") {
            let text = String::from_utf8_lossy(bytes);
            let s = markdown_to_safe_html(&text, site_base, current_path);
            RenderedDoc {
                kind: "markdown".to_owned(),
                title: s.title,
                html: Some(s.html),
                truncated: s.truncated,
                bg_color: s.bg_color,
                fg_color: s.fg_color,
                link_color: s.link_color,
                blocks: s.blocks,
                downloads: s.downloads,
            }
        } else if lower.starts_with("text/") || lower.contains("json") {
            let text = String::from_utf8_lossy(bytes);
            let escaped = text
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;");
            let html = format!("<pre><code>{escaped}</code></pre>");
            RenderedDoc {
                kind: "text".to_owned(),
                title: None,
                blocks: vec![RenderBlock {
                    kind: "html".to_owned(),
                    html: Some(html.clone()),
                    data_uri: None,
                    src_cid: None,
                    src_path: None,
                    alt: None,
                    width: None,
                    height: None,
                    vb_x: None,
                    vb_y: None,
                    vb_w: None,
                    vb_h: None,
                    ops: Vec::new(),
                }],
                html: Some(html),
                truncated: false,
                bg_color: None,
                fg_color: None,
                link_color: None,
                downloads: Vec::new(),
            }
        } else {
            let safe_ct = escape_html_text(content_type);
            let html = format!(
                "<p>Binary asset ({} bytes, <code>{}</code>) — verified by SHA-256.</p>",
                bytes.len(),
                safe_ct
            );
            RenderedDoc {
                kind: "binary".to_owned(),
                title: None,
                blocks: vec![RenderBlock {
                    kind: "html".to_owned(),
                    html: Some(html.clone()),
                    data_uri: None,
                    src_cid: None,
                    src_path: None,
                    alt: None,
                    width: None,
                    height: None,
                    vb_x: None,
                    vb_y: None,
                    vb_w: None,
                    vb_h: None,
                    ops: Vec::new(),
                }],
                html: Some(html),
                truncated: false,
                bg_color: None,
                fg_color: None,
                link_color: None,
                downloads: Vec::new(),
            }
        }
    }
}

impl LnsBrowserCoreModule for LnsBrowser {
    fn fetch_site(
        &mut self,
        cid: String,
        expected_sha256: String,
        site_base: String,
        path: String,
    ) -> String {
        let storage = self.http_storage_source();
        let lez_opt = self.active_lez_client("").ok();
        let lez_src = lez_opt.as_ref().map(|(cl, prog)| LezSource {
            fetcher: cl,
            program_ids: prog.as_slice(),
        });
        match self.fetch_site_with_sources(
            &cid,
            &expected_sha256,
            &site_base,
            &path,
            &storage,
            lez_src.as_ref(),
        ) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn render_html(&mut self, html: String, site_base: String, path: String) -> String {
        let req_path = normalize_site_path(if path.trim().is_empty() { "/" } else { &path });
        let ct = sniff_content_type(html.as_bytes(), "text/html; charset=utf-8");
        let doc = Self::render_bytes(html.as_bytes(), &ct, &site_base, &req_path);
        ok(json!({
            "mode": "onchain-page",
            "kind": doc.kind,
            "title": doc.title,
            "path": req_path,
            "cid": "",
            "root_cid": "",
            "sha256": "",
            "root_sha256": "",
            "verified": true,
            "content_type": ct,
            "html": doc.html,
            "bg_color": doc.bg_color,
            "fg_color": doc.fg_color,
            "link_color": doc.link_color,
            "blocks": blocks_to_json(&doc.blocks),
            "downloads": downloads_to_json(&doc.downloads),
            "truncated": doc.truncated,
            "files": [],
        }))
    }

    fn render_static_page(
        &mut self,
        html: String,
        stylesheets_json: String,
        site_base: String,
        path: String,
        viewport_width: String,
        color_scheme: String,
    ) -> String {
        let req_path = normalize_site_path(if path.trim().is_empty() { "/" } else { &path });
        let vp_w = viewport_width
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(960.0)
            .clamp(320.0, 3840.0);
        let scheme = ColorScheme::from_str_lossy(&color_scheme);
        let media = MediaPrefs::from_scheme_param(&color_scheme);
        let mut sheets: HashMap<String, String> = HashMap::new();
        let trimmed_sheets = stylesheets_json.trim();
        if !trimmed_sheets.is_empty() {
            if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(trimmed_sheets) {
                for (k, v) in map {
                    if let Some(s) = v.as_str() {
                        sheets.insert(k, s.to_owned());
                    }
                }
            }
        }
        let ct = sniff_content_type(html.as_bytes(), "text/html; charset=utf-8");
        let opts = RenderOptions {
            site_base: site_base.clone(),
            current_path: req_path.clone(),
            viewport_width: vp_w,
            color_scheme: scheme,
            media,
        };
        let mut doc = if ct.contains("markdown") {
            render_static_markdown(&html, &opts)
        } else {
            render_static_html(&html, &sheets, &opts)
        };
        let inline_budget = self.materialize_inline_assets(&mut doc);
        let mut out = doc.to_json();
        // Recheck-1 New #4 (finished in Round 3): tell QML how many image pixels the inline
        // `data:` images already used, so Storage-fetched images share ONE 64 MP page budget.
        if let Some(obj) = out.as_object_mut() {
            obj.insert(
                "inline_image_pixels".to_owned(),
                Value::from(inline_budget.image_pixels_used),
            );
        }
        ok(out)
    }

    fn fetch_static_site(
        &mut self,
        cid: String,
        expected_sha256: String,
        site_base: String,
        path: String,
        viewport_width: String,
        color_scheme: String,
    ) -> String {
        let vp_w = viewport_width
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(960.0)
            .clamp(320.0, 3840.0);
        let scheme = ColorScheme::from_str_lossy(&color_scheme);
        let media = MediaPrefs::from_scheme_param(&color_scheme);
        let storage = self.http_storage_source();
        let lez_opt = self.active_lez_client("").ok();
        let lez_src = lez_opt.as_ref().map(|(cl, prog)| LezSource {
            fetcher: cl,
            program_ids: prog.as_slice(),
        });
        match self.fetch_static_site_with_sources(
            &cid,
            &expected_sha256,
            &site_base,
            &path,
            vp_w,
            scheme,
            media,
            &storage,
            lez_src.as_ref(),
        ) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn cache_verified_font(&mut self, base64_bytes: String, expected_sha256: String) -> String {
        let bytes = match base64_decode(&base64_bytes) {
            Ok(b) => b,
            Err(e) => return err(format!("invalid font base64: {e}")),
        };
        match self.cache_verified_font_bytes(&bytes, &expected_sha256, None) {
            Ok((file_url, actual_sha, private_family)) => ok(json!({
                "file_url": file_url,
                "sha256": actual_sha,
                "private_family": private_family,
            })),
            Err(e) => err(e),
        }
    }

    fn cache_set_dir(&mut self, dir_path: String) -> String {
        match self
            .disk_cache
            .set_dir_confined(&dir_path, &self.allowed_cache_roots)
        {
            Ok(canon) => {
                // Round 3 Finding 7: reap `.part` staging files a previous session left behind.
                let reaped = self
                    .disk_cache
                    .reap_stale_partials(std::time::SystemTime::now(), crate::cache::STALE_PART_MAX_AGE);
                ok(json!({
                    "cache_dir": canon.to_string_lossy(),
                    "max_bytes": self.disk_cache.max_bytes(),
                    "reaped_partials": reaped,
                }))
            }
            Err(e) => err(e),
        }
    }

    fn cache_get_verified(
        &mut self,
        _cid: String,
        expected_sha256: String,
        kind: String,
    ) -> String {
        // Security (Finding 10): Cache is strictly content-addressed by SHA-256, never by CID alone.
        let exp = expected_sha256.trim();
        if !is_valid_sha256(exp) {
            return ok(json!({ "hit": false, "corrupt": false }));
        }
        let asset_kind = AssetKind::from_str_lossy(&kind);
        match self.disk_cache.get_verified(exp, None, asset_kind) {
            CacheReadOutcome::Hit {
                bytes,
                sha256,
                ext,
                file_url,
                font_family,
                width,
                height,
            } => {
                if matches!(asset_kind, AssetKind::Image | AssetKind::Font) {
                    ok(json!({
                        "hit": true,
                        "corrupt": false,
                        "file_url": file_url,
                        "sha256": sha256,
                        "ext": ext,
                        "private_family": font_family,
                        "width": width,
                        "height": height,
                    }))
                } else {
                    let b64 = base64_encode(&bytes);
                    let text = String::from_utf8(bytes).ok();
                    ok(json!({
                        "hit": true,
                        "corrupt": false,
                        "file_url": file_url,
                        "sha256": sha256,
                        "ext": ext,
                        "base64": b64,
                        "text": text,
                    }))
                }
            }
            CacheReadOutcome::Miss => ok(json!({ "hit": false, "corrupt": false })),
            CacheReadOutcome::Corrupt => ok(json!({ "hit": false, "corrupt": true })),
        }
    }

    fn cache_get_image_data_url(&mut self, cache_key: String) -> String {
        match self.disk_cache.get_verified_image_data_url(&cache_key) {
            SandboxImageOutcome::Ok {
                data_url,
                mime,
                width,
                height,
                bytes,
                converted,
            } => ok(json!({
                "status": "ok",
                "data_url": data_url,
                "mime": mime,
                "width": width,
                "height": height,
                "bytes": bytes,
                "converted": converted,
                "reason": Value::Null,
            })),
            SandboxImageOutcome::Unsupported(reason) => ok(json!({
                "status": "unsupported",
                "data_url": Value::Null,
                "reason": reason,
            })),
            SandboxImageOutcome::TooLarge(reason) => ok(json!({
                "status": "too_large",
                "data_url": Value::Null,
                "reason": reason,
            })),
            SandboxImageOutcome::Corrupt => ok(json!({
                "status": "corrupt",
                "data_url": Value::Null,
                "reason": "hash mismatch",
            })),
            SandboxImageOutcome::NotFound => ok(json!({
                "status": "not_found",
                "data_url": Value::Null,
                "reason": "not found",
            })),
        }
    }

    fn cache_put_verified(
        &mut self,
        _cid: String,
        base64_bytes: String,
        expected_sha256: String,
        kind: String,
    ) -> String {
        let bytes = match base64_decode(&base64_bytes) {
            Ok(b) => b,
            Err(e) => return err(format!("invalid base64 payload: {e}")),
        };
        let asset_kind = AssetKind::from_str_lossy(&kind);
        // Security (Finding 10): Key strictly by verified SHA-256 (pass None for CID).
        match self
            .disk_cache
            .put_verified(&bytes, &expected_sha256, asset_kind, None)
        {
            Ok(cached) => ok(json!({
                "file_url": cached.file_url,
                "sha256": cached.sha256,
                "ext": cached.ext,
                "private_family": cached.font_family,
                "width": cached.width,
                "height": cached.height,
            })),
            Err(e) => err(e),
        }
    }

    fn cache_put_verified_chunks(
        &mut self,
        chunks_json: String,
        expected_sha256: String,
        kind: String,
    ) -> String {
        let chunks: Vec<String> = match serde_json::from_str::<Vec<String>>(&chunks_json) {
            Ok(v) => v,
            Err(e) => return err(format!("invalid chunks_json: {e}")),
        };
        let mut all_bytes: Vec<u8> = Vec::new();
        for ch in &chunks {
            let part = match base64_decode(ch) {
                Ok(b) => b,
                Err(e) => return err(format!("invalid base64 chunk: {e}")),
            };
            if all_bytes.len().saturating_add(part.len()) > MAX_CACHED_FILE_BYTES {
                return err("Payload exceeds maximum cached file size".to_owned());
            }
            all_bytes.extend_from_slice(&part);
        }
        let asset_kind = AssetKind::from_str_lossy(&kind);
        match self
            .disk_cache
            .put_verified(&all_bytes, &expected_sha256, asset_kind, None)
        {
            Ok(cached) => ok(json!({
                "file_url": cached.file_url,
                "sha256": cached.sha256,
                "ext": cached.ext,
                "private_family": cached.font_family,
                "width": cached.width,
                "height": cached.height,
            })),
            Err(e) => err(e),
        }
    }

    fn cache_avatar_data_url(&mut self, name: String, data_url: String) -> String {
        let cached = match self.disk_cache.put_verified_avatar_data_url(&data_url) {
            Ok(c) => c,
            Err(e) => return err(e),
        };
        let clean_name = name.trim().to_ascii_lowercase();
        if is_valid_lns_name(&clean_name) {
            let mut state = self.read_persisted_json("state.json").unwrap_or_else(|| {
                json!({
                    "window": { "x": 120, "y": 80, "width": 1120, "height": 760 },
                })
            });
            if !state.is_object() {
                state = json!({
                    "window": { "x": 120, "y": 80, "width": 1120, "height": 760 },
                });
            }
            if let Some(obj) = state.as_object_mut() {
                obj.remove("experimental_webkit");
                obj.remove("reader_mode");
                let avatars = obj
                    .entry("avatars")
                    .or_insert_with(|| Value::Object(serde_json::Map::new()));
                if !avatars.is_object() {
                    *avatars = Value::Object(serde_json::Map::new());
                }
                if let Some(map) = avatars.as_object_mut() {
                    map.insert(clean_name.clone(), Value::String(cached.sha256.clone()));
                    while map.len() > 256 {
                        let Some(first_key) = map.keys().next().cloned() else {
                            break;
                        };
                        if first_key == clean_name {
                            if let Some(other_key) = map
                                .keys()
                                .find(|k| k.as_str() != clean_name.as_str())
                                .cloned()
                            {
                                map.remove(&other_key);
                            } else {
                                break;
                            }
                        } else {
                            map.remove(&first_key);
                        }
                    }
                }
            }
            let _ = self.write_persisted_json("state.json", &state);
        }
        ok(json!({
            "file_url": cached.file_url,
            "sha256": cached.sha256,
            "ext": cached.ext,
            "width": cached.width,
            "height": cached.height,
            "name": if is_valid_lns_name(&clean_name) { clean_name } else { String::new() },
        }))
    }

    fn parse_svg_bytes(&mut self, svg_text: String, default_fill: String) -> String {
        let fill = if default_fill.trim().is_empty() {
            "#18202c"
        } else {
            default_fill.trim()
        };
        let Some(block) = sanitize_standalone_svg(&svg_text, fill) else {
            return err("Invalid or unsafe SVG payload");
        };
        let ops: Vec<Value> = block
            .ops
            .iter()
            .map(|op| {
                json!({
                    "op": op.op,
                    "d": op.d,
                    "x": op.x,
                    "y": op.y,
                    "w": op.w,
                    "h": op.h,
                    "rx": op.rx,
                    "r": op.r,
                    "points": op.points,
                    "fill": op.fill,
                    "stroke": op.stroke,
                    "stroke_width": op.stroke_width,
                    "stroke_linecap": op.stroke_linecap,
                    "stroke_linejoin": op.stroke_linejoin,
                    "opacity": op.opacity,
                })
            })
            .collect();
        ok(json!({
            "kind": "svg",
            "alt": block.alt,
            "natural_width": block.width,
            "natural_height": block.height,
            "vb_x": block.vb_x,
            "vb_y": block.vb_y,
            "vb_w": block.vb_w,
            "vb_h": block.vb_h,
            "ops": ops,
        }))
    }

    fn publish_path(&mut self, local_path: String, title: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let p = local_path.trim();
        if p.is_empty() {
            return err("provide a file or folder path to publish");
        }
        let t = if title.trim().is_empty() { None } else { Some(title.as_str()) };
        match self.client().publish_path(Path::new(p), t) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn publish_html(&mut self, html: String, title: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        if html.trim().is_empty() {
            return err("HTML content is empty");
        }
        let client = self.client();
        match client.upload("index.html", "text/html; charset=utf-8", html.as_bytes()) {
            Ok((cid, hash)) => ok(json!({
                "mode": "single",
                "title": title.trim(),
                "root_cid": cid,
                "sha256": hash,
                "size": html.len(),
                "files": [{ "path": "/index.html", "cid": cid, "sha256": hash, "size": html.len() }],
            })),
            Err(e) => err(e),
        }
    }

    fn open_external_url(&mut self, url: String) -> String {
        let trimmed = url.trim().to_owned();
        if !is_safe_external_https_url(&trimmed) {
            return err("Only well-formed https:// URLs without credentials can be opened.");
        }
        #[cfg(target_os = "macos")]
        let res = Command::new("/usr/bin/open")
            .arg(&trimmed)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string());
        #[cfg(target_os = "linux")]
        let res = Command::new("xdg-open")
            .arg(&trimmed)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string());
        #[cfg(target_os = "windows")]
        let res = open_url_windows(&trimmed);
        #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
        let res: Result<(), String> = Err("Unsupported platform for opening external URLs".to_owned());
        match res {
            Ok(()) => ok(json!({ "opened": true, "url": trimmed })),
            Err(e) => err(format!("Could not launch system browser: {e}")),
        }
    }

    fn storage_connect_peer(&mut self, peer_id: String, addrs_json: String) -> String {
        let clean_id = peer_id.trim().to_owned();
        if !(16..=128).contains(&clean_id.len())
            || !clean_id.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return err(format!("invalid peerId `{clean_id}`"));
        }
        let addrs: Vec<String> = match serde_json::from_str::<Vec<String>>(&addrs_json) {
            Ok(list) => list
                .into_iter()
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .collect(),
            Err(e) => return err(format!("invalid addrs_json (expected JSON string array): {e}")),
        };
        if addrs.is_empty() {
            return err("peerAddresses must contain at least one multiaddr (e.g. /ip4/…/tcp/…)");
        }
        for addr in &addrs {
            if !addr.starts_with('/') || addr.chars().any(|c| c.is_control() || c.is_whitespace()) {
                return err(format!("invalid multiaddr `{addr}`"));
            }
        }
        // Storage cannot dial `/dns4/…` addresses itself: resolve them here (see resolve_storage_multiaddrs).
        let dial_addrs = match resolve_storage_multiaddrs(&addrs, system_resolve_host) {
            Ok(list) => list,
            Err(e) => return err(format!("could not resolve the address of storage peer `{clean_id}`: {e}")),
        };
        match invoke_storage_module("connect", &json!([clean_id, dial_addrs])) {
            Ok(reply) => {
                if reply["success"].as_bool() == Some(false) {
                    let detail = reply["error"]
                        .as_str()
                        .or_else(|| reply["message"].as_str())
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| reply.to_string());
                    return err(format!("storage_module.connect refused: {detail}"));
                }
                ok(json!({
                    "sent": true,
                    "peer_id": clean_id,
                    "addrs": addrs,
                    "dialed_addrs": dial_addrs,
                    "reply": reply,
                }))
            }
            Err(e) => err(e),
        }
    }

    fn storage_download_manifest(&mut self, cid: String, is_private: String, _advertise: String) -> String {
        let clean_cid = cid.trim().to_owned();
        if !crate::storage::is_valid_cid(&clean_cid) {
            return err(format!("invalid CID `{clean_cid}`"));
        }
        if is_lez_chunk_cid(&clean_cid) {
            return err(format!(
                "Refused to send lez-chunk CID `{clean_cid}` to Logos Storage"
            ));
        }
        let priv_b = parse_bool_arg(&is_private, true);
        if !priv_b && self.private_only {
            return err(PRIVATE_ROUTE_UNAVAILABLE);
        }
        let args = json!([clean_cid, priv_b, false]);
        relay_storage_result("downloadManifest", &args)
    }

    fn storage_download_chunks(
        &mut self,
        cid: String,
        local: String,
        chunk_size: String,
        is_private: String,
        _advertise: String,
    ) -> String {
        let clean_cid = cid.trim().to_owned();
        if !crate::storage::is_valid_cid(&clean_cid) {
            return err(format!("invalid CID `{clean_cid}`"));
        }
        if is_lez_chunk_cid(&clean_cid) {
            return err(format!(
                "Refused to send lez-chunk CID `{clean_cid}` to Logos Storage"
            ));
        }
        let local_b = parse_bool_arg(&local, false);
        let chunk_i = parse_chunk_size_arg(&chunk_size, 65536);
        // Security (Finding 11): Reader downloads are private by default and NEVER advertise to DHT.
        // A direct fetch (isPrivate=false) is the browser's fallback when Mix is unavailable; it is
        // refused while Settings > Only fetch privately (Mix) is on.
        let priv_b = parse_bool_arg(&is_private, true);
        if !priv_b && self.private_only {
            return err(PRIVATE_ROUTE_UNAVAILABLE);
        }
        let adv_b = false;
        let args = json!([clean_cid, local_b, chunk_i, priv_b, adv_b]);
        relay_storage_result("downloadChunks", &args)
    }

    fn finalize_staged_download(&mut self, save_id: String, expected_sha256: String) -> String {
        let downloads_dir = match default_downloads_dir() {
            Ok(d) => d,
            Err(e) => {
                let _ = self.abort_staged_download_inner(&save_id);
                return err(e);
            }
        };
        match self.finalize_staged_download_in_dir(&save_id, &expected_sha256, &downloads_dir) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn abort_staged_download(&mut self, save_id: String) -> String {
        match self.abort_staged_download_inner(&save_id) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn fetch_verified_media(
        &mut self,
        cid: String,
        expected_sha256: String,
        media_kind: String,
        expected_size: String,
        is_private: String,
    ) -> String {
        let priv_b = parse_bool_arg(&is_private, true);
        match self.fetch_verified_media_inner(&cid, &expected_sha256, &media_kind, &expected_size, priv_b) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn finalize_staged_media(&mut self, media_id: String, expected_sha256: String) -> String {
        match self.finalize_staged_media_inner(&media_id, &expected_sha256) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn abort_staged_media(&mut self, media_id: String) -> String {
        match self.abort_staged_media_inner(&media_id) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn cleanup_media_temp_files(&mut self) -> String {
        let removed = self.cleanup_media_temp_files_inner();
        ok(json!({ "removed": removed }))
    }

    fn open_verified_media(&mut self, media_token: String) -> String {
        match self.open_verified_media_inner(&media_token) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn verify_saved_file(&mut self, file_path: String, expected_sha256: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let downloads_dir = match default_downloads_dir() {
            Ok(d) => d,
            Err(e) => return err(e),
        };
        match verify_saved_file_in_dir(&file_path, &expected_sha256, &downloads_dir) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn storage_upload_url(
        &mut self,
        file_path: String,
        chunk_size: String,
        advertise: String,
    ) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let clean_path = file_path.trim().to_owned();
        if clean_path.is_empty() {
            return err("file_path must not be empty");
        }
        let chunk_i = parse_chunk_size_arg(&chunk_size, 65536);
        let adv_b = parse_bool_arg(&advertise, true);
        let args = json!([clean_path, chunk_i, adv_b]);
        relay_storage_result("uploadUrl", &args)
    }

    fn storage_upload_init(
        &mut self,
        filename: String,
        chunk_size: String,
        advertise: String,
    ) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let clean_name = if filename.trim().is_empty() {
            "index.html".to_owned()
        } else {
            filename.trim().to_owned()
        };
        let chunk_i = parse_chunk_size_arg(&chunk_size, 65536);
        let adv_b = parse_bool_arg(&advertise, true);
        let args = json!([clean_name, chunk_i, adv_b]);
        relay_storage_result("uploadInit", &args)
    }

    fn storage_status(&mut self) -> String {
        let (eff_peers, using_default) =
            effective_storage_peers(&self.storage_peers, self.use_default_seed_peer);
        if self.storage_api.trim().is_empty() {
            return ok(json!({
                "online": false,
                "configured": false,
                "storage_api": "",
                "storage_peers": self.storage_peers,
                "storage_peers_text": self.storage_peers.join("\n"),
                "default_storage_peers": [DEFAULT_STORAGE_SEED_PEER],
                "effective_storage_peers": eff_peers,
                "using_default_storage_peers": using_default,
                "reason": "No external Logos Storage API URL configured (use Basecamp's built-in Storage module or set one in Settings).",
            }));
        }
        match self.client().debug_info() {
            Ok(info) => ok(json!({
                "online": true,
                "configured": true,
                "storage_api": self.storage_api,
                "storage_peers": self.storage_peers,
                "storage_peers_text": self.storage_peers.join("\n"),
                "default_storage_peers": [DEFAULT_STORAGE_SEED_PEER],
                "effective_storage_peers": eff_peers,
                "using_default_storage_peers": using_default,
                "peer_id": info["id"],
                "mock": info["mock"].as_bool().unwrap_or(false) || info["id"].as_str() == Some("16Uiu2HAmLocalLogosStorageSeed"),
            })),
            Err(e) => ok(json!({
                "online": false,
                "configured": true,
                "storage_api": self.storage_api,
                "storage_peers": self.storage_peers,
                "storage_peers_text": self.storage_peers.join("\n"),
                "default_storage_peers": [DEFAULT_STORAGE_SEED_PEER],
                "effective_storage_peers": eff_peers,
                "using_default_storage_peers": using_default,
                "reason": e,
            })),
        }
    }

    fn config_get(&mut self) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let downloads_dir = std::env::var_os("HOME")
            .map(|h| PathBuf::from(h).join("Downloads").to_string_lossy().into_owned())
            .unwrap_or_default();
        let (eff_peers, using_default) =
            effective_storage_peers(&self.storage_peers, self.use_default_seed_peer);
        ok(json!({
            "storage_api": self.storage_api,
            "storage_peers": self.storage_peers,
            "storage_peers_text": self.storage_peers.join("\n"),
            "default_storage_peers": [DEFAULT_STORAGE_SEED_PEER],
            "effective_storage_peers": eff_peers,
            "using_default_storage_peers": using_default,
            "use_default_seed_peer": self.use_default_seed_peer,
            "page_text_percent": self.page_text_percent,
            "reduce_motion": self.reduce_motion,
            "more_contrast": self.more_contrast,
            "max_media_mb": self.max_media_mb,
            "max_media_bytes": self.max_media_bytes(),
            "private_only": self.private_only,
            "default_seed_peer_note": DEFAULT_SEED_PEER_PRIVACY_NOTE,
            "downloads_dir": downloads_dir,
            "network": network::select(&self.network, self.network_dir().as_deref()).0.name,
        }))
    }

    fn network_get(&mut self) -> String {
        ok(self.network_json())
    }

    fn shelf_inbox_add(&mut self, source: String, title: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let Some(src) = shelf_inbox_source(&source) else {
            return err("Only an LNS name (lns://name) or a CID can be sent to Parallel Shelf.");
        };
        let title = clean_display_text(&title, SHELF_INBOX_TITLE_MAX);
        let mut items = self.shelf_inbox_items();
        let queued_at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        items.push(json!({ "source": src, "title": title, "queued_at": queued_at }));
        while items.len() > SHELF_INBOX_MAX {
            items.remove(0);
        }
        if self.config_dir().is_none() {
            return err("Parallel Shelf inbox is unavailable (no data folder).");
        }
        match self.write_persisted_json(SHELF_INBOX_FILE, &Value::Array(items.clone())) {
            Ok(()) => ok(json!({ "queued": items.len() })),
            Err(e) => err(format!("Could not save to the Parallel Shelf inbox: {e}")),
        }
    }

    fn shelf_inbox_take(&mut self) -> String {
        if let Err(refused) = only_from(&SHELF_APPS) {
            return refused;
        }
        let mut items = self.shelf_inbox_items();
        if items.is_empty() {
            return ok(json!({ "empty": true }));
        }
        let first = items.remove(0);
        if let Err(e) = self.write_persisted_json(SHELF_INBOX_FILE, &Value::Array(items)) {
            return err(format!("Could not update the Parallel Shelf inbox: {e}"));
        }
        ok(first)
    }

    fn fetch_cid_blob(
        &mut self,
        cid: String,
        expected_sha256: String,
        max_bytes: String,
        program_id: String,
    ) -> String {
        self.fetch_cid_blob_inner(cid, expected_sha256, max_bytes, program_id, false)
    }

    fn fetch_cid_blob_pdf_ref(
        &mut self,
        cid: String,
        expected_sha256: String,
        max_bytes: String,
        program_id: String,
    ) -> String {
        self.fetch_cid_blob_inner(cid, expected_sha256, max_bytes, program_id, true)
    }

    fn fetch_cid_to_dir(
        &mut self,
        cid: String,
        expected_sha256: String,
        max_bytes: String,
        program_id: String,
        dest_dir: String,
    ) -> String {
        // Writes into another app's folder: only Parallel Shelf (and the host) may ask.
        if let Err(refused) = only_from(&SHELF_APPS) {
            return refused;
        }
        let Some(module_data) = self
            .config_dir()
            .and_then(|d| d.parent().and_then(Path::parent).map(Path::to_path_buf))
        else {
            return err("this browser has no data folder, so it cannot hand over files");
        };
        let dir = match export_dest_dir(&module_data, &dest_dir) {
            Ok(d) => d,
            Err(e) => return err(e),
        };
        // Never into this core's own data folder (its config, history and inbox live there).
        if let Some(own) = self.config_dir().and_then(|d| fs::canonicalize(d).ok()) {
            if dir.starts_with(&own) {
                return err("that folder is not an app data folder inside Basecamp");
            }
        }
        let (clean_cid, blob) = match self.fetch_cid_blob_bytes(&cid, &expected_sha256, &max_bytes, &program_id) {
            Ok(v) => v,
            Err(e) => return err(e),
        };
        let filename = blob
            .lez_meta
            .as_ref()
            .map(|m| clean_display_text(&m.filename, 256))
            .unwrap_or_default();
        let from_cache = blob.lez_meta.as_ref().is_some_and(|m| m.from_cache);
        let is_pdf = is_pdf_bytes(&blob.bytes);
        let content_type = if is_pdf
            && (bare_mime_type(&blob.content_type).is_empty()
                || bare_mime_type(&blob.content_type) == "application/octet-stream")
        {
            "application/pdf".to_owned()
        } else {
            blob.content_type.clone()
        };
        let name = export_file_name(&filename, &blob.sha256, is_pdf);
        let path = match write_new_private_file(&dir, &name, &blob.bytes) {
            Ok(p) => p,
            Err(e) => return err(e),
        };
        ok(json!({
            "cid": clean_cid,
            "path": path.to_string_lossy(),
            "filename": filename,
            "sha256": blob.sha256,
            "size": blob.bytes.len(),
            "content_type": content_type,
            "is_pdf": is_pdf,
            "source": blob.origin.source_label(),
            "from_cache": from_cache,
        }))
    }

    fn render_pdf_page(
        &mut self,
        cid: String,
        expected_sha256: String,
        page: String,
        width_px: String,
    ) -> String {
        match self.render_pdf_page_inner(&cid, &expected_sha256, &page, &width_px, None) {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn config_set(&mut self, settings_json: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&settings_json) else {
            return err("settings_json must be valid JSON");
        };
        let mut next_storage_api: Option<String> = None;
        if let Some(api) = parsed["storage_api"].as_str() {
            let trimmed = api.trim();
            if trimmed.is_empty() {
                next_storage_api = Some(String::new());
            } else {
                if is_port_8080_url(trimmed) {
                    return err("Port 8080 is used by the Logos Blockchain node, not Logos Storage.");
                }
                if !is_allowed_storage_url(trimmed) {
                    return err("storage_api must start with http://127.0.0.1, http://localhost, or https://");
                }
                next_storage_api = Some(trimmed.trim_end_matches('/').to_owned());
            }
        }
        let mut next_storage_peers: Option<Vec<String>> = None;
        if let Some(peers_text) = parsed["storage_peers_text"].as_str() {
            let lines: Vec<String> = peers_text.lines().map(ToOwned::to_owned).collect();
            match clean_peer_lines(&lines) {
                Ok(clean) => next_storage_peers = Some(clean),
                Err(e) => return err(e),
            }
        } else if let Some(arr) = parsed["storage_peers"].as_array() {
            let lines: Vec<String> = arr
                .iter()
                .filter_map(|v| v.as_str().map(ToOwned::to_owned))
                .collect();
            match clean_peer_lines(&lines) {
                Ok(clean) => next_storage_peers = Some(clean),
                Err(e) => return err(e),
            }
        }
        if let Some(api) = next_storage_api {
            self.storage_api = api;
        }
        if let Some(peers) = next_storage_peers {
            self.storage_peers = peers;
        }
        if let Some(use_seed) = parsed["use_default_seed_peer"].as_bool() {
            self.use_default_seed_peer = use_seed;
        }
        if let Some(p) = parsed["page_text_percent"].as_u64() {
            self.page_text_percent = clamp_page_text_percent(p);
        }
        if let Some(b) = parsed["reduce_motion"].as_bool() {
            self.reduce_motion = b;
        }
        if let Some(b) = parsed["more_contrast"].as_bool() {
            self.more_contrast = b;
        }
        if let Some(mb) = parsed["max_media_mb"].as_u64() {
            self.max_media_mb = clamp_max_media_mb(mb);
        }
        if let Some(b) = parsed["private_only"].as_bool() {
            self.private_only = b;
        }
        if let Some(n) = parsed["network"].as_str() {
            let wanted = n.trim();
            let (all, _) = network::list(self.network_dir().as_deref());
            if !wanted.is_empty() && !all.iter().any(|p| p.name == wanted) {
                return err(format!("There is no network called {wanted}."));
            }
            self.network = wanted.to_owned();
        }
        if let Err(e) = self.save_config_to_disk() {
            return err(e);
        }
        self.config_get()
    }

    fn download_verified_file(
        &mut self,
        cid: String,
        expected_sha256: String,
        filename: String,
        is_private: String,
    ) -> String {
        let downloads_dir = match default_downloads_dir() {
            Ok(d) => d,
            Err(e) => return err(e),
        };
        let priv_b = parse_bool_arg(&is_private, true);
        match self.download_verified_file_in_dir(&cid, &expected_sha256, &filename, &downloads_dir, priv_b)
        {
            Ok(v) => ok(v),
            Err(e) => err(e),
        }
    }

    fn bookmarks_get(&mut self) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        // Security (Round 3 Finding 5): re-validate what is on disk before handing it to QML.
        let items = self
            .read_persisted_json("bookmarks.json")
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        ok(Value::Array(sanitize_stored_list(&items, "added_at", "addedAt", 500)))
    }

    fn bookmarks_set(&mut self, bookmarks_json: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&bookmarks_json) else {
            return err("bookmarks_json must be valid JSON");
        };
        let Some(arr) = parsed.as_array() else {
            return err("bookmarks_json must be a JSON array");
        };
        // Security (Round 3 Finding 5): only valid lns:// / cid:// URLs; BiDi/control stripped.
        let clean = sanitize_stored_list(arr, "added_at", "addedAt", 500);
        let val = Value::Array(clean);
        if let Err(e) = self.write_persisted_json("bookmarks.json", &val) {
            return err(e);
        }
        ok(val)
    }

    fn history_get(&mut self) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let items = self
            .read_persisted_json("history.json")
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        ok(Value::Array(sanitize_stored_list(&items, "visited_at", "visitedAt", 500)))
    }

    fn history_add(&mut self, entry_json: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let Ok(mut item) = serde_json::from_str::<Value>(&entry_json) else {
            return err("entry_json must be valid JSON");
        };
        if item["url"].as_str().map(str::trim).filter(|s| !s.is_empty()).is_none() {
            return err("history entry requires non-empty `url`");
        }
        if item["visited_at"].as_u64().or_else(|| item["visitedAt"].as_u64()).is_none() {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            item["visited_at"] = Value::from(now);
        }
        // Security (Round 3 Finding 5): validate the URL and strip BiDi/control from title/name.
        let Some(clean) = sanitize_stored_entry(&item, "visited_at", "visitedAt") else {
            return err("invalid history url (expected lns://… or cid://…)");
        };
        let url = clean["url"].as_str().unwrap_or("").to_owned();

        let existing = self
            .read_persisted_json("history.json")
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        let mut list = sanitize_stored_list(&existing, "visited_at", "visitedAt", 500);
        list.retain(|e| e["url"].as_str() != Some(url.as_str()));
        list.insert(0, clean);
        list.truncate(500);
        let val = Value::Array(list);
        if let Err(e) = self.write_persisted_json("history.json", &val) {
            return err(e);
        }
        ok(val)
    }

    fn history_remove(&mut self, url: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let raw_url = url.trim();
        if raw_url.is_empty() {
            return err("history_remove requires non-empty `url`");
        }
        let clean_url = sanitize_stored_url(raw_url).unwrap_or_else(|| raw_url.to_owned());
        let existing = self
            .read_persisted_json("history.json")
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        let mut list = sanitize_stored_list(&existing, "visited_at", "visitedAt", 500);
        list.retain(|e| e["url"].as_str() != Some(clean_url.as_str()));
        let val = Value::Array(list);
        if let Err(e) = self.write_persisted_json("history.json", &val) {
            return err(e);
        }
        // Round 3 Finding 3: once no History entry for this name is left, forget its
        // last-verified record and (unless it is a Favorite) its avatar.
        if let Some(name) = lns_name_of_url(&clean_url) {
            let still_listed = val
                .as_array()
                .is_some_and(|arr| arr.iter().any(|e| e["url"].as_str().and_then(lns_name_of_url).as_deref() == Some(name.as_str())));
            if !still_listed {
                let _ = self.purge_history_derived_state(Some(&name));
            }
        }
        ok(val)
    }

    fn history_clear(&mut self) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let empty = Value::Array(Vec::new());
        if let Err(e) = self.write_persisted_json("history.json", &empty) {
            return err(e);
        }
        // Round 3 Finding 3: also forget every last-verified site, non-Favorite avatars, and the
        // cached site files (Favorites' avatar images are kept).
        let _ = self.purge_history_derived_state(None);
        ok(empty)
    }

    fn browser_state_get(&mut self) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let mut state = self.read_persisted_json("state.json").unwrap_or_else(|| {
            json!({
                "window": { "x": 120, "y": 80, "width": 1120, "height": 760 },
            })
        });
        let mut resolved_avatars = serde_json::Map::new();
        let mut clean_verified_sites = serde_json::Map::new();
        if let Some(obj) = state.as_object_mut() {
            obj.remove("experimental_webkit");
            obj.remove("reader_mode");
            let seeded = obj
                .get("favorites_seeded")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            obj.insert("favorites_seeded".to_owned(), Value::Bool(seeded));
            if let Some(av_map) = obj.get("avatars").and_then(Value::as_object) {
                for (name, sha_val) in av_map {
                    if !is_valid_lns_name(name) {
                        continue;
                    }
                    let Some(sha) = sha_val.as_str().filter(|s| is_valid_sha256(s)) else {
                        continue;
                    };
                    if let CacheReadOutcome::Hit {
                        file_url,
                        width,
                        height,
                        ..
                    } = self.disk_cache.get_verified(sha, None, AssetKind::Image)
                    {
                        let dims_ok = matches!(
                            (width, height),
                            (Some(w), Some(h)) if w > 0 && h > 0 && w <= MAX_AVATAR_DIM && h <= MAX_AVATAR_DIM
                        );
                        if dims_ok && file_url.starts_with("file://") {
                            resolved_avatars.insert(name.clone(), Value::String(file_url));
                        }
                    }
                }
            }
            obj.insert("avatar_urls".to_owned(), Value::Object(resolved_avatars));

            if let Some(vs_map) = obj.get("last_verified_sites").and_then(Value::as_object) {
                for (name, entry) in vs_map {
                    if let Some(clean_rec) = sanitize_verified_site_record(name, entry) {
                        clean_verified_sites.insert(name.to_ascii_lowercase(), clean_rec);
                    }
                }
            }
            obj.insert(
                "last_verified_sites".to_owned(),
                Value::Object(clean_verified_sites),
            );
            let reading_view = obj
                .get("reading_view")
                .map(sanitize_reading_view_settings)
                .unwrap_or_else(|| sanitize_reading_view_settings(&Value::Null));
            obj.insert("reading_view".to_owned(), reading_view);
            // The character picked per game (look index), see game_look below
            let looks = obj.get("game_looks").map(sanitize_game_looks).unwrap_or_else(|| Value::Array(Vec::new()));
            obj.insert("game_looks".to_owned(), looks);
        }
        ok(state)
    }

    fn browser_state_set(&mut self, state_json: String) -> String {
        if let Err(refused) = only_from(&[BROWSER_APP]) {
            return refused;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&state_json) else {
            return err("state_json must be valid JSON");
        };
        let mut current = self.read_persisted_json("state.json").unwrap_or_else(|| {
            json!({
                "window": { "x": 120, "y": 80, "width": 1120, "height": 760 },
            })
        });
        if let Some(obj) = current.as_object_mut() {
            obj.remove("experimental_webkit");
            obj.remove("reader_mode");
        }
        if let Some(win) = parsed.get("window").and_then(Value::as_object) {
            let x = win
                .get("x")
                .and_then(Value::as_i64)
                .unwrap_or(120)
                .clamp(-4000, 8000);
            let y = win
                .get("y")
                .and_then(Value::as_i64)
                .unwrap_or(80)
                .clamp(0, 4000);
            let w = win
                .get("width")
                .and_then(Value::as_i64)
                .unwrap_or(1120)
                .clamp(720, 4096);
            let h = win
                .get("height")
                .and_then(Value::as_i64)
                .unwrap_or(760)
                .clamp(480, 2560);
            current["window"] = json!({ "x": x, "y": y, "width": w, "height": h });
        }
        if let Some(seeded) = parsed.get("favorites_seeded").and_then(Value::as_bool) {
            current["favorites_seeded"] = Value::Bool(seeded);
        }
        if let Some(rv) = parsed.get("reading_view").filter(|v| v.is_object()) {
            current["reading_view"] = sanitize_reading_view_settings(rv);
        }
        if let Some(clear_name) = parsed.get("clear_avatar_name").and_then(Value::as_str) {
            let clean = clear_name.trim().to_ascii_lowercase();
            if is_valid_lns_name(&clean) {
                if let Some(map) = current.get_mut("avatars").and_then(Value::as_object_mut) {
                    map.remove(&clean);
                }
            }
        }
        if let Some(rec) = parsed.get("record_verified_site").filter(|v| v.is_object()) {
            let raw_name = rec["name"].as_str().unwrap_or("");
            if let Some(clean_rec) = sanitize_verified_site_record(raw_name, rec) {
                let clean_name = clean_rec["name"].as_str().unwrap_or("").to_owned();
                if let Some(obj) = current.as_object_mut() {
                    let sites = obj
                        .entry("last_verified_sites")
                        .or_insert_with(|| Value::Object(serde_json::Map::new()));
                    if !sites.is_object() {
                        *sites = Value::Object(serde_json::Map::new());
                    }
                    if let Some(map) = sites.as_object_mut() {
                        map.insert(clean_name.clone(), clean_rec);
                        while map.len() > 256 {
                            let Some(oldest_key) = map
                                .iter()
                                .filter(|(k, _)| k.as_str() != clean_name.as_str())
                                .min_by_key(|(_, v)| v["verified_at"].as_u64().unwrap_or(0))
                                .map(|(k, _)| k.clone())
                            else {
                                break;
                            };
                            map.remove(&oldest_key);
                        }
                    }
                }
            }
        }
        // Remember the character picked in a game: {"game_look": {"key", "look"}}.
        // key = the game's id (lowercase letters, digits, ":._-", at most 80), look = 0..255. Stored as a list,
        // most recent last, at most MAX_GAME_LOOKS games (the oldest dropped). Cosmetic only: nothing else reads it.
        if let Some(gl) = parsed.get("game_look").and_then(Value::as_object) {
            let key = gl.get("key").and_then(Value::as_str).unwrap_or("");
            let look = gl.get("look").and_then(Value::as_u64).filter(|n| *n < 256);
            if let (true, Some(n)) = (is_valid_game_key(key), look) {
                let mut list: Vec<Value> = current
                    .get("game_looks")
                    .map(sanitize_game_looks)
                    .and_then(|v| v.as_array().cloned())
                    .unwrap_or_default();
                list.retain(|e| e["key"].as_str() != Some(key));
                list.push(json!({ "key": key, "look": n }));
                let extra = list.len().saturating_sub(MAX_GAME_LOOKS);
                list.drain(..extra);
                current["game_looks"] = Value::Array(list);
            }
        }
        if let Some(clear_site) = parsed
            .get("clear_verified_site_name")
            .and_then(Value::as_str)
        {
            let clean = clear_site.trim().to_ascii_lowercase();
            if is_valid_lns_name(&clean) {
                if let Some(map) = current
                    .get_mut("last_verified_sites")
                    .and_then(Value::as_object_mut)
                {
                    map.remove(&clean);
                }
            }
        }
        if let Err(e) = self.write_persisted_json("state.json", &current) {
            return err(e);
        }
        ok(current)
    }
}

/// Games whose picked character is remembered.
const MAX_GAME_LOOKS: usize = 32;

/// A game id for `game_looks`: 1-80 chars of lowercase letters, digits and `:._-`.
fn is_valid_game_key(k: &str) -> bool {
    !k.is_empty()
        && k.len() <= 80
        && k
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b':' | b'.' | b'-' | b'_'))
}

/// `game_looks` as stored: a list of {key, look}, most recent last; only valid keys with a look index
/// 0..255, each key once (its last entry), the last MAX_GAME_LOOKS kept.
fn sanitize_game_looks(raw: &Value) -> Value {
    let mut out: Vec<Value> = Vec::new();
    if let Some(list) = raw.as_array() {
        for e in list {
            let key = e.get("key").and_then(Value::as_str).unwrap_or("");
            let look = e.get("look").and_then(Value::as_u64).filter(|n| *n < 256);
            if let (true, Some(n)) = (is_valid_game_key(key), look) {
                out.retain(|o| o["key"].as_str() != Some(key));
                out.push(json!({ "key": key, "look": n }));
            }
        }
    }
    let extra = out.len().saturating_sub(MAX_GAME_LOOKS);
    out.drain(..extra);
    Value::Array(out)
}

fn sanitize_reading_view_settings(raw: &Value) -> Value {
    let font = match raw["font"].as_str().map(str::trim) {
        Some("serif") => "serif",
        Some("mono") => "mono",
        _ => "sans",
    };
    let font_size = raw["font_size"]
        .as_i64()
        .or_else(|| raw["fontSize"].as_i64())
        .or_else(|| {
            raw["font_size"]
                .as_f64()
                .or_else(|| raw["fontSize"].as_f64())
                .filter(|n| n.is_finite())
                .map(|n| n.round() as i64)
        })
        .unwrap_or(20)
        .clamp(14, 40);
    let line_spacing = match raw["line_spacing"]
        .as_str()
        .or_else(|| raw["lineSpacing"].as_str())
        .map(str::trim)
    {
        Some("compact") => "compact",
        Some("wide") => "wide",
        Some("extraWide") => "extraWide",
        _ => "standard",
    };
    let column_width = match raw["column_width"]
        .as_str()
        .or_else(|| raw["columnWidth"].as_str())
        .map(str::trim)
    {
        Some("narrow") => "narrow",
        Some("wide") => "wide",
        Some("full") => "full",
        _ => "medium",
    };
    let theme = match raw["theme"].as_str().map(str::trim) {
        Some("sepia") => "sepia",
        Some("dark") => "dark",
        Some("hc_black_on_yellow") => "hc_black_on_yellow",
        Some("hc_yellow_on_black") => "hc_yellow_on_black",
        _ => "light",
    };
    let image_mode = match raw["image_mode"]
        .as_str()
        .or_else(|| raw["imageMode"].as_str())
        .map(str::trim)
    {
        Some("show") => "show",
        _ => "alt",
    };
    json!({
        "font": font,
        "font_size": font_size,
        "line_spacing": line_spacing,
        "column_width": column_width,
        "theme": theme,
        "image_mode": image_mode,
    })
}

fn sanitize_verified_site_record(raw_name: &str, entry: &Value) -> Option<Value> {
    let clean_name = raw_name.trim().to_ascii_lowercase();
    if !is_valid_lns_name(&clean_name) {
        return None;
    }
    let root_cid = entry["root_cid"]
        .as_str()
        .or_else(|| entry["rootCid"].as_str())
        .map(str::trim)?;
    if !crate::storage::is_valid_cid(root_cid) {
        return None;
    }
    let root_sha = entry["root_sha256"]
        .as_str()
        .or_else(|| entry["rootSha256"].as_str())
        .map(str::trim)?;
    if !is_valid_sha256(root_sha) {
        return None;
    }
    let mode_raw = entry["mode"].as_str().unwrap_or("single").trim().to_ascii_lowercase();
    let mode = match mode_raw.as_str() {
        "links" => "links",
        "manifest" => "manifest",
        _ => "single",
    };
    let site_type: String = entry["site_type"]
        .as_str()
        .or_else(|| entry["siteType"].as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    let verified_at = entry["verified_at"]
        .as_u64()
        .or_else(|| entry["verifiedAt"].as_u64())
        .unwrap_or(0);
    Some(json!({
        "name": clean_name,
        "root_cid": root_cid,
        "root_sha256": root_sha.to_ascii_lowercase(),
        "mode": mode,
        "site_type": site_type,
        "verified_at": verified_at,
    }))
}

#[cfg(target_os = "windows")]
fn open_url_windows(url: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut std::ffi::c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    const SW_SHOWNORMAL: i32 = 1;
    let op: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
    let target: Vec<u16> = OsStr::new(url).encode_wide().chain(Some(0)).collect();
    let ret = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if ret > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecuteW failed with code {ret}"))
    }
}

pub const SHELF_INBOX_FILE: &str = "shelf-inbox.json";
pub const SHELF_INBOX_MAX: usize = 20;
pub const SHELF_INBOX_TITLE_MAX: usize = 200;

/// A "Save to my shelf" source in canonical form: `lns://<name>` for an LNS name (with or without
/// the scheme), or the CID itself for a lez-chunk or Logos Storage CID. Anything else is refused.
pub fn shelf_inbox_source(raw: &str) -> Option<String> {
    let t = raw.trim();
    let name = t.strip_prefix("lns://").unwrap_or(t).trim_end_matches('/');
    if is_lez_chunk_cid(t) || is_valid_cid(t) {
        return Some(t.to_owned());
    }
    if is_valid_lns_name(name) {
        return Some(format!("lns://{name}"));
    }
    None
}

#[cfg(test)]
mod shelf_inbox_tests {
    use super::*;

    #[test]
    fn shelf_inbox_source_forms() {
        assert_eq!(shelf_inbox_source("lns://lan-03").as_deref(), Some("lns://lan-03"));
        assert_eq!(shelf_inbox_source(" lan-03 ").as_deref(), Some("lns://lan-03"));
        let cid = "zz3MgqSM53Bm3SjaFHfR6XYZQoHrdVLBfaVyaWrapvCCeN8TheXNY";
        assert_eq!(shelf_inbox_source(cid).as_deref(), Some(cid));
        assert_eq!(shelf_inbox_source(""), None);
        assert_eq!(shelf_inbox_source("https://evil.example/x.pdf"), None);
        assert_eq!(shelf_inbox_source("lns://Bad Name"), None);
        assert_eq!(shelf_inbox_source("../etc/passwd"), None);
    }
}

impl LnsBrowser {
    /// Valid pending "Save to my shelf" items (bad entries in the file are dropped).
    fn shelf_inbox_items(&self) -> Vec<Value> {
        let Some(Value::Array(list)) = self.read_persisted_json(SHELF_INBOX_FILE) else {
            return Vec::new();
        };
        list.into_iter()
            .filter(|v| {
                v.get("source")
                    .and_then(Value::as_str)
                    .and_then(shelf_inbox_source)
                    .is_some()
            })
            .collect()
    }

    /// The fetch behind `fetch_cid_blob` and `fetch_cid_to_dir`: verified bytes, or an error.
    fn fetch_cid_blob_bytes(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        max_bytes: &str,
        program_id: &str,
    ) -> Result<(String, VerifiedCidBlob), String> {
        let clean_cid = cid.trim().to_owned();
        let max_cap = if is_lez_chunk_cid(&clean_cid) {
            MAX_BROWSER_FILE_BYTES as usize
        } else {
            MAX_DOWNLOAD_BYTES
        };
        let cap = max_bytes
            .trim()
            .parse::<usize>()
            .ok()
            .filter(|&n| n > 0)
            .unwrap_or(max_cap)
            .min(max_cap);
        let exp_opt = {
            let e = expected_sha256.trim();
            if e.is_empty() {
                None
            } else {
                Some(e)
            }
        };
        let storage = self.http_storage_source();
        let lez_res = if is_lez_chunk_cid(&clean_cid) {
            match self.active_lez_client(&program_id) {
                Ok(v) => Some(v),
                Err(e) => return Err(e),
            }
        } else {
            None
        };
        let lez_src = lez_res.as_ref().map(|(cl, prog)| LezSource {
            fetcher: cl,
            program_ids: prog.as_slice(),
        });
        let mut piece_budget = MAX_BROWSER_PIECES_PER_VIEW;
        fetch_cid_blob_with_sources(
            &clean_cid,
            exp_opt,
            None,
            cap,
            &storage,
            lez_src.as_ref(),
            &mut piece_budget,
            &mut self.disk_cache,
        )
        .map(|blob| (clean_cid, blob))
    }

    fn fetch_cid_blob_inner(
        &mut self,
        cid: String,
        expected_sha256: String,
        max_bytes: String,
        program_id: String,
        allow_pdf_ref: bool,
    ) -> String {
        match self.fetch_cid_blob_bytes(&cid, &expected_sha256, &max_bytes, &program_id) {
            Ok((clean_cid, blob)) => {
                let filename = blob
                    .lez_meta
                    .as_ref()
                    .map(|m| clean_display_text(&m.filename, 256))
                    .unwrap_or_default();
                let from_cache = blob.lez_meta.as_ref().is_some_and(|m| m.from_cache);
                let is_pdf = is_pdf_bytes(&blob.bytes);
                let mut pdf_cached = false;
                if is_pdf {
                    if self.disk_cache.put_verified_pdf(&blob.bytes, &blob.sha256).is_ok() {
                        self.disk_cache.remember_verified_pdf_cid(&clean_cid, &blob.sha256);
                        pdf_cached = true;
                    }
                }
                let content_type = if is_pdf
                    && (bare_mime_type(&blob.content_type).is_empty()
                        || bare_mime_type(&blob.content_type) == "application/octet-stream")
                {
                    "application/pdf".to_owned()
                } else {
                    blob.content_type
                };
                // Only `fetch_cid_blob_pdf_ref` (the browser itself) skips the bytes of a cached PDF; other
                // apps (Parallel Shelf) call `fetch_cid_blob` and always get the bytes.
                let omit_b64 = allow_pdf_ref && is_pdf && pdf_cached;
                let base64_payload = if omit_b64 {
                    String::new()
                } else {
                    base64_encode(&blob.bytes)
                };
                ok(json!({
                    "cid": clean_cid,
                    "base64": base64_payload,
                    "base64_omitted": omit_b64,
                    "is_pdf": is_pdf,
                    "pdf_cached": pdf_cached,
                    "sha256": blob.sha256,
                    "size": blob.bytes.len(),
                    "content_type": content_type,
                    "filename": filename,
                    "source": blob.origin.source_label(),
                    "from_cache": from_cache,
                    "lez_chunk": blob.lez_meta.as_ref().map(LezBlobMeta::to_json),
                }))
            }
            Err(e) => err(e),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn render_pdf_page_inner(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        page_raw: &str,
        width_raw: &str,
        plugin_dir_override: Option<&Path>,
    ) -> Result<Value, String> {
        let clean_cid = cid.trim().to_owned();
        if !is_valid_cid(&clean_cid) {
            return Err(format!("invalid CID `{clean_cid}`"));
        }
        let page_num = parse_page_arg(page_raw)?;
        let width_px = parse_width_px_arg(width_raw)?;
        let exp_opt = {
            let e = expected_sha256.trim();
            if e.is_empty() {
                None
            } else {
                Some(e)
            }
        };
        let pinned_sha = validate_entry_pin(&clean_cid, exp_opt)?;

        let (pdf_path, pdf_sha256) = if is_lez_chunk_cid(&clean_cid) {
            // Fast path: reuse verified PDF on disk only if this CID was already verified to this
            // exact SHA-256 and the on-disk file still hashes to it.
            let remembered_sha = self
                .disk_cache
                .verified_pdf_cid_sha256(&clean_cid)
                .map(ToOwned::to_owned);
            let cached_fast = remembered_sha.and_then(|sha| {
                if let Some(ref exp) = pinned_sha {
                    if *exp != sha {
                        return None;
                    }
                }
                self.disk_cache
                    .get_verified_pdf_path(&sha)
                    .map(|p| (p, sha))
            });
            if let Some(pair) = cached_fast {
                pair
            } else {
                let storage = self.http_storage_source();
                let (client, prog) = self.active_lez_client("")?;
                let lez = LezSource {
                    fetcher: &client,
                    program_ids: prog.as_slice(),
                };
                let mut piece_budget = MAX_BROWSER_PIECES_PER_VIEW;
                let blob = fetch_cid_blob_with_sources(
                    &clean_cid,
                    pinned_sha.as_deref(),
                    None,
                    MAX_BROWSER_FILE_BYTES as usize,
                    &storage,
                    Some(&lez),
                    &mut piece_budget,
                    &mut self.disk_cache,
                )?;
                if !is_pdf_bytes(&blob.bytes) {
                    return Err("Verified file is not a valid PDF document".to_owned());
                }
                let path = self
                    .disk_cache
                    .put_verified_pdf(&blob.bytes, &blob.sha256)?;
                self.disk_cache
                    .remember_verified_pdf_cid(&clean_cid, &blob.sha256);
                (path, blob.sha256)
            }
        } else {
            // Non-lez-chunk CID (Logos Storage): pinned 64-hex SHA-256 is mandatory.
            let exp_sha = pinned_sha.ok_or_else(|| {
                "Unverified PDF skipped: valid 64-hex expected_sha256 is required".to_owned()
            })?;
            if let Some(p) = self.disk_cache.get_verified_pdf_path(&exp_sha) {
                (p, exp_sha)
            } else if let CacheReadOutcome::Hit { bytes, .. } =
                self.disk_cache.get_verified(&exp_sha, None, AssetKind::Blob)
            {
                if !is_pdf_bytes(&bytes) {
                    return Err("Verified cached file is not a valid PDF document".to_owned());
                }
                let p = self.disk_cache.put_verified_pdf(&bytes, &exp_sha)?;
                (p, exp_sha)
            } else if !self.storage_api.is_empty() {
                if self.private_only {
                    return Err(PRIVATE_ROUTE_UNAVAILABLE.to_owned());
                }
                let client = StorageClient::new(&self.storage_api);
                let dl = client.download_capped(
                    &clean_cid,
                    Some(&exp_sha),
                    None,
                    MAX_BROWSER_FILE_BYTES as usize,
                )?;
                if !dl.verified || dl.sha256 != exp_sha {
                    return Err("Unverified PDF skipped: SHA-256 verification failed".to_owned());
                }
                if !is_pdf_bytes(&dl.bytes) {
                    return Err("Verified file is not a valid PDF document".to_owned());
                }
                let p = self.disk_cache.put_verified_pdf(&dl.bytes, &exp_sha)?;
                (p, exp_sha)
            } else {
                return Err("PDF file is not yet in the verified cache".to_owned());
            }
        };

        let cached_pages = self.disk_cache.pdf_page_count(&pdf_sha256);
        let rendered = render_verified_pdf_page(
            &mut self.disk_cache,
            &pdf_path,
            &pdf_sha256,
            cached_pages,
            page_num,
            width_px,
            plugin_dir_override,
        )?;
        self.disk_cache
            .remember_pdf_page_count(&pdf_sha256, rendered.pages);

        Ok(json!({
            "pages": rendered.pages,
            "page": rendered.page,
            "width": rendered.width,
            "height": rendered.height,
            "png_path": rendered.png_path.to_string_lossy().into_owned(),
            "file_url": rendered.file_url,
            "png_sha256": rendered.png_sha256,
            "pdf_sha256": rendered.pdf_sha256,
            "cached": rendered.cached,
        }))
    }

    #[allow(clippy::too_many_arguments)]
    fn download_verified_file_with_sources<S: StorageByteSource, L: LezTxFetcher>(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        filename: &str,
        downloads_dir: &Path,
        storage: &S,
        lez: Option<&LezSource<'_, L>>,
    ) -> Result<Value, String> {
        let clean_cid = cid.trim().to_owned();
        if !crate::storage::is_valid_cid(&clean_cid) {
            return Err(format!("invalid CID `{clean_cid}`"));
        }
        let exp_opt = {
            let e = expected_sha256.trim();
            if e.is_empty() {
                None
            } else {
                Some(e)
            }
        };
        let _pinned_sha = validate_entry_pin(&clean_cid, exp_opt)?;
        let final_name = filename.trim().to_owned();
        validate_download_filename(&final_name)?;
        let candidate = downloads_dir.join(&final_name);
        let target = resolve_path_in_downloads(&candidate.to_string_lossy(), downloads_dir, true)?;
        let target_str = target.to_string_lossy().into_owned();

        let mut piece_budget = MAX_BROWSER_PIECES_PER_VIEW;
        let dl_cap = if is_lez_chunk_cid(&clean_cid) {
            MAX_BROWSER_FILE_BYTES as usize
        } else {
            MAX_DOWNLOAD_BYTES
        };
        let blob = fetch_cid_blob_with_sources(
            &clean_cid,
            exp_opt,
            None,
            dl_cap,
            storage,
            lez,
            &mut piece_budget,
            &mut self.disk_cache,
        )?;

        if let Ok(staging_path) = self.disk_cache.allocate_download_staging_path() {
            let mut f = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&staging_path)
                .map_err(|e| format!("Failed to create staging file: {e}"))?;
            if let Err(e) = f.write_all(&blob.bytes).and_then(|_| f.flush()) {
                drop(f);
                let _ = fs::remove_file(&staging_path);
                return Err(format!("Failed to write staging file: {e}"));
            }
            drop(f);
            let staged_sha = match hash_regular_file_sha256(&staging_path) {
                Ok(h) => h,
                Err(e) => {
                    let _ = fs::remove_file(&staging_path);
                    return Err(e);
                }
            };
            if staged_sha != blob.sha256 {
                let _ = fs::remove_file(&staging_path);
                return Err("SHA-256 mismatch on staged download".to_owned());
            }
            if let Err(e) = move_verified_staging_to_downloads(&staging_path, &target) {
                let _ = fs::remove_file(&staging_path);
                return Err(e);
            }
        } else {
            let mut f = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .map_err(|e| format!("Failed to write download to {target_str}: {e}"))?;
            if let Err(e) = f.write_all(&blob.bytes).and_then(|_| f.flush()) {
                drop(f);
                let _ = fs::remove_file(&target);
                return Err(format!("Failed to write download to {target_str}: {e}"));
            }
        }

        let mode_str = if blob.origin == BlobOrigin::Lez {
            "lez"
        } else {
            "http"
        };
        let from_cache = blob.lez_meta.as_ref().is_some_and(|m| m.from_cache);
        let mut out = json!({
            "mode": mode_str,
            "source": blob.origin.source_label(),
            "done": true,
            "cid": clean_cid,
            "sha256": blob.sha256,
            "verified": true,
            "path": target_str,
            "filename": final_name,
            "size": blob.bytes.len(),
            "from_cache": from_cache,
        });
        if let Some(ref meta) = blob.lez_meta {
            out["root"] = json!(meta.root_hex);
            out["handle"] = json!(meta.handle);
        }
        Ok(out)
    }

    fn download_verified_file_in_dir(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        filename: &str,
        downloads_dir: &Path,
        is_private: bool,
    ) -> Result<Value, String> {
        let clean_cid = cid.trim().to_owned();
        if !crate::storage::is_valid_cid(&clean_cid) {
            return Err(format!("invalid CID `{clean_cid}`"));
        }
        if is_lez_chunk_cid(&clean_cid) {
            // lez-chunk CIDs route strictly to LEZ — never to Logos Storage or storage_module.
            let storage = self.http_storage_source();
            let (client, prog) = self.active_lez_client("")?;
            let lez = LezSource {
                fetcher: &client,
                program_ids: prog.as_slice(),
            };
            return self.download_verified_file_with_sources(
                &clean_cid,
                expected_sha256,
                filename,
                downloads_dir,
                &storage,
                Some(&lez),
            );
        }
        let exp_sha = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp_sha) {
            return Err(
                "Unverified file skipped: download requires a pinned 64-hex SHA-256 hash"
                    .to_owned(),
            );
        }
        let final_name = filename.trim().to_owned();
        validate_download_filename(&final_name)?;
        let candidate = downloads_dir.join(&final_name);
        let target = resolve_path_in_downloads(&candidate.to_string_lossy(), downloads_dir, true)?;
        let target_str = target.to_string_lossy().into_owned();
        // The HTTP Storage backend is always a direct fetch.
        if self.private_only && (!is_private || !self.storage_api.is_empty()) {
            return Err(PRIVATE_ROUTE_UNAVAILABLE.to_owned());
        }

        if !self.storage_api.is_empty() {
            let client = StorageClient::new(&self.storage_api);
            let dl = client.download(&clean_cid, Some(&exp_sha), None)?;
            if !dl.verified || dl.sha256 != exp_sha {
                return Err("Unverified file skipped: download could not be verified".to_owned());
            }
            // Write into private cache staging file, re-check SHA-256, then move to ~/Downloads
            if let Ok(staging_path) = self.disk_cache.allocate_download_staging_path() {
                let mut f = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&staging_path)
                    .map_err(|e| format!("Failed to create staging file: {e}"))?;
                if let Err(e) = f.write_all(&dl.bytes).and_then(|_| f.flush()) {
                    drop(f);
                    let _ = fs::remove_file(&staging_path);
                    return Err(format!("Failed to write staging file: {e}"));
                }
                drop(f);
                let staged_sha = match hash_regular_file_sha256(&staging_path) {
                    Ok(h) => h,
                    Err(e) => {
                        let _ = fs::remove_file(&staging_path);
                        return Err(e);
                    }
                };
                if staged_sha != exp_sha {
                    let _ = fs::remove_file(&staging_path);
                    return Err("SHA-256 mismatch on staged download".to_owned());
                }
                if let Err(e) = move_verified_staging_to_downloads(&staging_path, &target) {
                    let _ = fs::remove_file(&staging_path);
                    return Err(e);
                }
            } else {
                // Disk cache unconfigured: bytes are ALREADY verified in memory by StorageClient
                let mut f = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&target)
                    .map_err(|e| format!("Failed to write download to {target_str}: {e}"))?;
                if let Err(e) = f.write_all(&dl.bytes).and_then(|_| f.flush()) {
                    drop(f);
                    let _ = fs::remove_file(&target);
                    return Err(format!("Failed to write download to {target_str}: {e}"));
                }
            }
            return Ok(json!({
                "mode": "http",
                "source": "Logos Storage",
                "done": true,
                "cid": clean_cid,
                "sha256": dl.sha256,
                "verified": true,
                "path": target_str,
                "filename": final_name,
                "size": dl.bytes.len(),
            }));
        }

        // Security (New 1 / Finding 6): Basecamp storage_module writes ONLY into a private temp
        // staging file inside the plugin cache directory — NEVER into ~/Downloads before SHA-256 verification.
        if self.pending_saves.len() >= 32 {
            return Err("Too many concurrent downloads in progress".to_owned());
        }
        let staging_path = self.disk_cache.allocate_download_staging_path()?;
        let staging_str = staging_path.to_string_lossy().into_owned();
        // Never advertised; private (Mix) unless the browser fell back to a direct fetch.
        let args = json!([clean_cid, staging_str, false, 65536i64, is_private, false]);
        match invoke_storage_module("downloadToUrl", &args) {
            Ok(reply) => {
                if reply["success"].as_bool() == Some(false) {
                    let _ = fs::remove_file(&staging_path);
                    let detail = reply["error"]
                        .as_str()
                        .or_else(|| reply["message"].as_str())
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| reply.to_string());
                    return Err(format!("storage_module.downloadToUrl refused: {detail}"));
                }
                self.save_seq = self.save_seq.wrapping_add(1);
                let save_id = format!("save-{}-{}", std::process::id(), self.save_seq);
                let session_id = reply["value"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&clean_cid)
                    .to_owned();
                self.pending_saves.insert(
                    save_id.clone(),
                    PendingSave {
                        cid: clean_cid.clone(),
                        expected_sha256: exp_sha.clone(),
                        staging_path,
                        target_path: target,
                        filename: final_name.clone(),
                    },
                );
                Ok(json!({
                    "mode": "basecamp",
                    "source": "Logos Storage",
                    "done": false,
                    "save_id": save_id,
                    "session_id": session_id,
                    "cid": clean_cid,
                    "sha256": exp_sha,
                    "path": target_str,
                    "filename": final_name,
                }))
            }
            Err(e) => {
                let _ = fs::remove_file(&staging_path);
                Err(e)
            }
        }
    }

    fn finalize_staged_download_in_dir(
        &mut self,
        save_id: &str,
        expected_sha256: &str,
        downloads_dir: &Path,
    ) -> Result<Value, String> {
        let key = save_id.trim();
        let Some(sv) = self.pending_saves.remove(key) else {
            return Err("Unknown or expired staged download".to_owned());
        };
        let exp = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp) || exp != sv.expected_sha256 {
            let _ = fs::remove_file(&sv.staging_path);
            return Err(
                "Unverified file skipped: staged download SHA-256 pin mismatch (deleted staging file)"
                    .to_owned(),
            );
        }
        let resolved_staging = match self.disk_cache.validate_staging_path(&sv.staging_path) {
            Ok(p) => p,
            Err(e) => {
                let _ = fs::remove_file(&sv.staging_path);
                return Err(e);
            }
        };
        let actual = match hash_regular_file_sha256(&resolved_staging) {
            Ok(h) => h,
            Err(e) => {
                let _ = fs::remove_file(&resolved_staging);
                return Err(e);
            }
        };
        if actual != sv.expected_sha256 {
            let _ = fs::remove_file(&resolved_staging);
            return Err(format!(
                "SHA-256 mismatch for staged download: expected {}, got {actual} (deleted tampered staging file; nothing written to Downloads)",
                sv.expected_sha256
            ));
        }
        let target = match resolve_path_in_downloads(
            &sv.target_path.to_string_lossy(),
            downloads_dir,
            true,
        ) {
            Ok(p) => p,
            Err(e) => {
                let _ = fs::remove_file(&resolved_staging);
                return Err(e);
            }
        };
        if let Err(e) = move_verified_staging_to_downloads(&resolved_staging, &target) {
            let _ = fs::remove_file(&resolved_staging);
            return Err(e);
        }
        Ok(json!({
            "verified": true,
            "sha256": actual,
            "path": target.to_string_lossy(),
            "filename": sv.filename,
        }))
    }

    fn abort_staged_download_inner(&mut self, save_id: &str) -> Result<Value, String> {
        let key = save_id.trim();
        if let Some(sv) = self.pending_saves.remove(key) {
            let _ = fs::remove_file(&sv.staging_path);
            return Ok(json!({ "aborted": true, "save_id": key }));
        }
        Ok(json!({ "aborted": false, "save_id": key }))
    }

    #[allow(clippy::too_many_arguments)]
    fn fetch_verified_media_with_sources<S: StorageByteSource, L: LezTxFetcher>(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        media_kind: &str,
        expected_size: &str,
        storage: &S,
        lez: Option<&LezSource<'_, L>>,
    ) -> Result<Value, String> {
        let clean_cid = cid.trim().to_owned();
        if !crate::storage::is_valid_cid(&clean_cid) {
            return Err(format!("invalid CID `{clean_cid}`"));
        }
        let exp_opt = {
            let e = expected_sha256.trim();
            if e.is_empty() {
                None
            } else {
                Some(e)
            }
        };
        let pinned_sha = validate_entry_pin(&clean_cid, exp_opt)?;
        let kind_norm = match media_kind.trim().to_ascii_lowercase().as_str() {
            "video" => "video".to_owned(),
            "audio" => "audio".to_owned(),
            "captions" | "vtt" | "track" => "captions".to_owned(),
            other => return Err(format!("Unsupported media kind `{other}`")),
        };
        let cap: u64 = if kind_norm == "captions" {
            MAX_VTT_BYTES as u64
        } else {
            self.max_media_bytes()
        };
        let parsed_expected_size: Option<u64> = expected_size
            .trim()
            .parse::<u64>()
            .ok()
            .filter(|&n| n > 0);
        if let Some(sz) = parsed_expected_size {
            if sz > cap {
                if kind_norm == "captions" {
                    return Err(format!(
                        "Captions file ({sz} bytes) exceeds the {} KiB caption limit",
                        MAX_VTT_BYTES / 1024
                    ));
                }
                return Err(format!(
                    "Media file ({:.1} MB) exceeds the configured {} MB limit (change in Settings)",
                    (sz as f64) / (1024.0 * 1024.0),
                    self.max_media_mb
                ));
            }
        }

        if kind_norm != "captions" {
            self.media_tmp
                .reap_older_than(std::time::SystemTime::now(), media::MEDIA_TMP_MAX_AGE);
            if let Some(ref sha) = pinned_sha {
                if let Some((token, vm)) = self.media_tmp.token_for_sha(sha) {
                    if vm.size <= cap {
                        let mut out = verified_media_json(&token, &vm);
                        out["mode"] = json!("reused");
                        out["source"] = json!(if is_lez_chunk_cid(&clean_cid) {
                            "LEZ"
                        } else {
                            "Logos Storage"
                        });
                        out["done"] = json!(true);
                        return Ok(out);
                    }
                }
            }
        }

        let exp_sz_usize = parsed_expected_size.and_then(|s| usize::try_from(s).ok());
        let cap_usize = usize::try_from(cap).unwrap_or(usize::MAX);
        let mut piece_budget = MAX_BROWSER_PIECES_PER_VIEW;
        let blob = fetch_cid_blob_with_sources(
            &clean_cid,
            exp_opt,
            exp_sz_usize,
            cap_usize,
            storage,
            lez,
            &mut piece_budget,
            &mut self.disk_cache,
        )?;
        let mode_str = if blob.origin == BlobOrigin::Lez {
            "lez"
        } else {
            "http"
        };
        if kind_norm == "captions" {
            if !is_valid_webvtt(&blob.bytes) {
                return Err("Refused captions track: not a valid UTF-8 WebVTT file".to_owned());
            }
            let text = String::from_utf8(blob.bytes)
                .map_err(|_| "Refused captions track: invalid UTF-8".to_owned())?;
            return Ok(json!({
                "mode": mode_str,
                "source": blob.origin.source_label(),
                "done": true,
                "verified": true,
                "kind": "captions",
                "sha256": blob.sha256,
                "size": text.len(),
                "vtt_text": text,
            }));
        }
        let Some((ext, mime)) = sniff_media_extension(&blob.bytes) else {
            return Err(
                "Refused media file: unrecognized or unsupported audio/video container".to_owned(),
            );
        };
        let (token, vm) = self
            .media_tmp
            .store_bytes(&blob.bytes, &blob.sha256, ext, mime)?;
        let mut out = verified_media_json(&token, &vm);
        out["mode"] = json!(mode_str);
        out["source"] = json!(blob.origin.source_label());
        out["done"] = json!(true);
        Ok(out)
    }

    fn fetch_verified_media_inner(
        &mut self,
        cid: &str,
        expected_sha256: &str,
        media_kind: &str,
        expected_size: &str,
        is_private: bool,
    ) -> Result<Value, String> {
        let clean_cid = cid.trim().to_owned();
        if !crate::storage::is_valid_cid(&clean_cid) {
            return Err(format!("invalid CID `{clean_cid}`"));
        }
        if is_lez_chunk_cid(&clean_cid) {
            // lez-chunk CIDs route strictly to LEZ — never to Logos Storage or storage_module.
            let storage = self.http_storage_source();
            let (client, prog) = self.active_lez_client("")?;
            let lez = LezSource {
                fetcher: &client,
                program_ids: prog.as_slice(),
            };
            return self.fetch_verified_media_with_sources(
                &clean_cid,
                expected_sha256,
                media_kind,
                expected_size,
                &storage,
                Some(&lez),
            );
        }
        let exp_sha = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp_sha) {
            return Err(
                "Unverified media skipped: playback requires a pinned 64-hex SHA-256 hash"
                    .to_owned(),
            );
        }
        let kind_norm = match media_kind.trim().to_ascii_lowercase().as_str() {
            "video" => "video".to_owned(),
            "audio" => "audio".to_owned(),
            "captions" | "vtt" | "track" => "captions".to_owned(),
            other => return Err(format!("Unsupported media kind `{other}`")),
        };
        let cap: u64 = if kind_norm == "captions" {
            MAX_VTT_BYTES as u64
        } else {
            self.max_media_bytes()
        };
        let parsed_expected_size: Option<u64> = expected_size
            .trim()
            .parse::<u64>()
            .ok()
            .filter(|&n| n > 0);
        if let Some(sz) = parsed_expected_size {
            if sz > cap {
                if kind_norm == "captions" {
                    return Err(format!(
                        "Captions file ({sz} bytes) exceeds the {} KiB caption limit",
                        MAX_VTT_BYTES / 1024
                    ));
                }
                return Err(format!(
                    "Media file ({:.1} MB) exceeds the configured {} MB limit (change in Settings)",
                    (sz as f64) / (1024.0 * 1024.0),
                    self.max_media_mb
                ));
            }
        }

        if kind_norm != "captions" {
            self.media_tmp
                .reap_older_than(std::time::SystemTime::now(), media::MEDIA_TMP_MAX_AGE);
            // Pressing Play again re-uses the copy checked earlier in this session.
            if let Some((token, vm)) = self.media_tmp.token_for_sha(&exp_sha) {
                if vm.size <= cap {
                    let mut out = verified_media_json(&token, &vm);
                    out["mode"] = json!("reused");
                    out["source"] = json!("Logos Storage");
                    out["done"] = json!(true);
                    return Ok(out);
                }
            }
        }

        // The HTTP Storage backend is always a direct fetch.
        if self.private_only && (!is_private || !self.storage_api.is_empty()) {
            return Err(PRIVATE_ROUTE_UNAVAILABLE.to_owned());
        }

        // HTTP Storage backend: download directly with strict cap + SHA-256 verification
        if !self.storage_api.is_empty() {
            let client = StorageClient::new(&self.storage_api);
            let exp_sz_usize = parsed_expected_size.and_then(|s| usize::try_from(s).ok());
            let cap_usize = usize::try_from(cap).unwrap_or(usize::MAX);
            let dl = client.download_capped(&clean_cid, Some(&exp_sha), exp_sz_usize, cap_usize)?;
            if !dl.verified || dl.sha256 != exp_sha {
                return Err("Unverified media skipped: SHA-256 verification failed".to_owned());
            }
            if kind_norm == "captions" {
                if !is_valid_webvtt(&dl.bytes) {
                    return Err("Refused captions track: not a valid UTF-8 WebVTT file".to_owned());
                }
                let text = String::from_utf8(dl.bytes)
                    .map_err(|_| "Refused captions track: invalid UTF-8".to_owned())?;
                return Ok(json!({
                    "mode": "http",
                    "source": "Logos Storage",
                    "done": true,
                    "verified": true,
                    "kind": "captions",
                    "sha256": dl.sha256,
                    "size": text.len(),
                    "vtt_text": text,
                }));
            }
            let Some((ext, mime)) = sniff_media_extension(&dl.bytes) else {
                return Err(
                    "Refused media file: unrecognized or unsupported audio/video container"
                        .to_owned(),
                );
            };
            let (token, vm) = self.media_tmp.store_bytes(&dl.bytes, &dl.sha256, ext, mime)?;
            let mut out = verified_media_json(&token, &vm);
            out["mode"] = json!("http");
            out["source"] = json!("Logos Storage");
            out["done"] = json!(true);
            return Ok(out);
        }

        // Basecamp storage_module backend: stage privately inside plugin cache, verify SHA-256 + cap BEFORE playback
        if self.pending_media.len() >= 16 {
            return Err("Too many concurrent media fetches in progress".to_owned());
        }
        let staging_path = self.disk_cache.allocate_media_staging_path()?;
        let staging_str = staging_path.to_string_lossy().into_owned();
        // Never advertised; private (Mix) unless the browser fell back to a direct fetch.
        let args = json!([clean_cid, staging_str, false, 65536i64, is_private, false]);
        match invoke_storage_module("downloadToUrl", &args) {
            Ok(reply) => {
                if reply["success"].as_bool() == Some(false) {
                    let _ = fs::remove_file(&staging_path);
                    let detail = reply["error"]
                        .as_str()
                        .or_else(|| reply["message"].as_str())
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| reply.to_string());
                    return Err(format!("storage_module.downloadToUrl refused: {detail}"));
                }
                self.media_seq = self.media_seq.wrapping_add(1);
                let media_id = format!("media-{}-{}", std::process::id(), self.media_seq);
                let session_id = reply["value"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&clean_cid)
                    .to_owned();
                self.pending_media.insert(
                    media_id.clone(),
                    PendingMedia {
                        cid: clean_cid.clone(),
                        expected_sha256: exp_sha.clone(),
                        media_kind: kind_norm.clone(),
                        max_bytes: cap,
                        staging_path,
                        session_id: session_id.clone(),
                    },
                );
                Ok(json!({
                    "mode": "basecamp",
                    "source": "Logos Storage",
                    "done": false,
                    "media_id": media_id,
                    "session_id": session_id,
                    "cid": clean_cid,
                    "sha256": exp_sha,
                    "kind": kind_norm,
                    "max_bytes": cap,
                }))
            }
            Err(e) => {
                let _ = fs::remove_file(&staging_path);
                Err(e)
            }
        }
    }

    fn finalize_staged_media_inner(
        &mut self,
        media_id: &str,
        expected_sha256: &str,
    ) -> Result<Value, String> {
        let key = media_id.trim();
        let Some(pm) = self.pending_media.remove(key) else {
            return Err("Unknown or expired staged media fetch".to_owned());
        };
        let exp = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp) || exp != pm.expected_sha256 {
            let _ = fs::remove_file(&pm.staging_path);
            return Err(
                "Unverified media skipped: staged SHA-256 pin mismatch (deleted staging file)"
                    .to_owned(),
            );
        }
        let resolved_staging = match self.disk_cache.validate_media_staging_path(&pm.staging_path) {
            Ok(p) => p,
            Err(e) => {
                let _ = fs::remove_file(&pm.staging_path);
                return Err(e);
            }
        };
        let is_captions = pm.media_kind == "captions";
        let (actual_sha, size, inspected_bytes) =
            match hash_and_inspect_staged_media(&resolved_staging, pm.max_bytes, is_captions) {
                Ok(res) => res,
                Err(e) => {
                    let _ = fs::remove_file(&resolved_staging);
                    return Err(e);
                }
            };
        if actual_sha != pm.expected_sha256 {
            let _ = fs::remove_file(&resolved_staging);
            return Err(format!(
                "SHA-256 mismatch for media file: expected {}, got {actual_sha} (deleted tampered staging file)",
                pm.expected_sha256
            ));
        }

        if is_captions {
            let _ = fs::remove_file(&resolved_staging);
            if !is_valid_webvtt(&inspected_bytes) {
                return Err("Refused captions track: not a valid UTF-8 WebVTT file".to_owned());
            }
            let text = String::from_utf8(inspected_bytes)
                .map_err(|_| "Refused captions track: invalid UTF-8".to_owned())?;
            return Ok(json!({
                "verified": true,
                "kind": "captions",
                "sha256": actual_sha,
                "size": size,
                "vtt_text": text,
            }));
        }

        let Some((ext, mime)) = sniff_media_extension(&inspected_bytes) else {
            let _ = fs::remove_file(&resolved_staging);
            return Err(
                "Refused media file: unrecognized or unsupported audio/video container (deleted staging file)"
                    .to_owned(),
            );
        };
        let (token, vm) = self.media_tmp.adopt_file(&resolved_staging, &actual_sha, size, ext, mime)?;
        Ok(verified_media_json(&token, &vm))
    }

    fn abort_staged_media_inner(&mut self, media_id: &str) -> Result<Value, String> {
        let key = media_id.trim();
        if let Some(pm) = self.pending_media.remove(key) {
            // 0.3.13: Cancel also stops the download in Storage (best effort), so it doesn't keep
            // fetching and writing into the staging file after the browser gave up on it.
            let cancelled = !pm.session_id.is_empty()
                && invoke_storage_module("downloadCancel", &json!([pm.session_id]))
                    .map(|r| r["success"].as_bool() != Some(false))
                    .unwrap_or(false);
            let _ = fs::remove_file(&pm.staging_path);
            return Ok(json!({ "aborted": true, "media_id": key, "storage_cancelled": cancelled }));
        }
        Ok(json!({ "aborted": false, "media_id": key }))
    }

    fn cleanup_media_temp_files_inner(&mut self) -> usize {
        let mut removed = 0usize;
        for (_, pm) in self.pending_media.drain() {
            if fs::remove_file(&pm.staging_path).is_ok() {
                removed += 1;
            }
        }
        removed + self.media_tmp.clear()
    }

    fn open_verified_media_inner(&mut self, media_token: &str) -> Result<Value, String> {
        let token = media_token.trim();
        if token.is_empty() || token.len() > 64 || !token.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("Invalid media token".to_owned());
        }
        let vm = self.media_tmp.checked_path(token)?;
        media::open_with_system_player(&vm.path)?;
        let mut out = verified_media_json(token, &vm);
        out["opened"] = json!(true);
        Ok(out)
    }

    /// The LEZ RPC and the accepted lez-chunk program ids: the LNS record's `chunk.program` when
    /// given (that one id only), else every id in the network profile's `programs.lez_chunk`.
    fn active_lez_chunk_target(&self, program_override: &str) -> Result<(String, Vec<String>), String> {
        let (active, _, _) = network::select(&self.network, self.network_dir().as_deref());
        let rpc = active.rpc.trim().to_owned();
        if rpc.is_empty() {
            return Err(lez_check_err(
                "no LEZ RPC URL is configured in the active network profile",
            ));
        }
        let override_trimmed = program_override.trim();
        let eff_program = if !override_trimmed.is_empty() {
            if !network::is_program_id(override_trimmed) {
                return Err(lez_check_err(format!(
                    "invalid chunk.program id `{override_trimmed}`"
                )));
            }
            vec![override_trimmed.to_owned()]
        } else if !active.lez_chunk.is_empty() {
            active.lez_chunk.clone()
        } else {
            return Err(lez_check_err(
                "no lez-chunk program id is configured on this network profile or LNS record",
            ));
        };
        Ok((rpc, eff_program))
    }

    #[cfg(test)]
    fn fetch_lez_chunk_page_on_rpc(
        &mut self,
        rpc_url: &str,
        handle: &str,
        program_id: &str,
        site_base: &str,
        viewport_width: f64,
        scheme: ColorScheme,
        media: MediaPrefs,
    ) -> Result<Value, String> {
        const MAX_INLINE_IMAGE_BYTES: usize = 4 * 1024 * 1024;
        const MAX_SVG_ASSET_BYTES: usize = 64 * 1024;

        let client = LezChunkClient::new(rpc_url)?;
        let root_file = client.fetch_and_verify(
            handle,
            &[program_id],
            MAX_BROWSER_PIECES_PER_VIEW,
            &mut self.disk_cache,
        )?;
        let mut pieces_remaining =
            MAX_BROWSER_PIECES_PER_VIEW.saturating_sub(root_file.manifest.total as usize);
        let mut total_pieces_verified = root_file.manifest.total as usize;

        let bare_mime = bare_mime_type(&root_file.manifest.mime);
        let opts = RenderOptions {
            site_base: site_base.to_owned(),
            current_path: "/".to_owned(),
            viewport_width,
            color_scheme: scheme,
            media,
        };
        let mut image_data_map = serde_json::Map::new();
        let mut downloads_json: Vec<Value> = Vec::new();
        let mut can_save = false;
        let kind: &'static str;
        let raw_html: String;
        let mut doc: StaticDocument;

        match bare_mime.as_str() {
            "text/html" | "application/xhtml+xml" => {
                raw_html = String::from_utf8(root_file.bytes.clone())
                    .map_err(|_| lez_check_err("HTML file is not valid UTF-8"))?;
                doc = render_static_html(&raw_html, &HashMap::new(), &opts);
                let mut budget = self.materialize_inline_assets(&mut doc);

                let mut seen_handles: HashSet<String> = HashSet::new();
                let mut img_handles: Vec<String> = Vec::new();
                for iref in &doc.images {
                    if let Some(ref ch) = iref.src_chunk {
                        if seen_handles.insert(ch.clone()) {
                            img_handles.push(ch.clone());
                        }
                    }
                }

                let mut img_file_urls: HashMap<String, (String, u32, u32)> = HashMap::new();
                let mut img_svg_blocks: HashMap<String, RenderBlock> = HashMap::new();

                for img_handle in img_handles {
                    let key = format!("lezchunk:{img_handle}");
                    if pieces_remaining == 0 {
                        doc.skipped_unverified += 1;
                        doc.truncated = true;
                        image_data_map.insert(key, json!({ "blocked": true }));
                        continue;
                    }
                    let Ok(img_file) = client.fetch_and_verify(
                        &img_handle,
                        &[program_id],
                        pieces_remaining,
                        &mut self.disk_cache,
                    ) else {
                        doc.skipped_unverified += 1;
                        image_data_map.insert(key, json!({ "blocked": true }));
                        continue;
                    };
                    pieces_remaining =
                        pieces_remaining.saturating_sub(img_file.manifest.total as usize);
                    total_pieces_verified =
                        total_pieces_verified.saturating_add(img_file.manifest.total as usize);

                    if img_file.bytes.len() > MAX_INLINE_IMAGE_BYTES {
                        doc.skipped_unverified += 1;
                        image_data_map.insert(key, json!({ "blocked": true }));
                        continue;
                    }
                    let img_mime = bare_mime_type(&img_file.manifest.mime);
                    if img_mime == "image/svg+xml" {
                        if img_file.bytes.len() <= MAX_SVG_ASSET_BYTES && is_svg_bytes(&img_file.bytes) {
                            if let Ok(svg_str) = String::from_utf8(img_file.bytes) {
                                if let Some(block) =
                                    sanitize_standalone_svg(&svg_str, &doc.page_color)
                                {
                                    if let Some(trimmed) = trim_svg_block_to_budget(
                                        block,
                                        &mut budget,
                                        &mut doc.truncated,
                                    ) {
                                        image_data_map
                                            .insert(key.clone(), svg_block_to_patch_json(&trimmed));
                                        img_svg_blocks.insert(key, trimmed);
                                        continue;
                                    }
                                }
                            }
                        }
                        doc.skipped_unverified += 1;
                        image_data_map.insert(key, json!({ "blocked": true }));
                    } else if matches!(
                        img_mime.as_str(),
                        "image/png" | "image/jpeg" | "image/gif" | "image/webp"
                    ) {
                        let sniffed = sniff_raster_image_mime(&img_file.bytes);
                        if sniffed == Some(img_mime.as_str()) {
                            if let Ok((w, h)) = validate_image_dimensions(&img_file.bytes) {
                                let px = (w as u64).saturating_mul(h as u64);
                                if budget.image_pixels_used.saturating_add(px)
                                    <= MAX_PAGE_IMAGE_PIXELS
                                {
                                    if let Ok(cached) = self.disk_cache.put_verified(
                                        &img_file.bytes,
                                        &img_file.file_sha256_hex,
                                        AssetKind::Image,
                                        None,
                                    ) {
                                        budget.image_pixels_used =
                                            budget.image_pixels_used.saturating_add(px);
                                        image_data_map.insert(
                                            key.clone(),
                                            json!({
                                                "file_url": cached.file_url,
                                                "natural_width": w,
                                                "natural_height": h,
                                            }),
                                        );
                                        img_file_urls.insert(key, (cached.file_url, w, h));
                                        continue;
                                    }
                                } else {
                                    doc.truncated = true;
                                }
                            }
                        }
                        doc.skipped_unverified += 1;
                        image_data_map.insert(key, json!({ "blocked": true }));
                    } else {
                        doc.skipped_unverified += 1;
                        image_data_map.insert(key, json!({ "blocked": true }));
                    }
                }

                if !img_file_urls.is_empty() || !img_svg_blocks.is_empty() {
                    apply_image_assets_to_node(&mut doc.root, &img_file_urls, &img_svg_blocks);
                }
                mark_unresolved_chunk_images_blocked(&mut doc.root);
                kind = "html";
            }
            "image/png" | "image/jpeg" | "image/gif" | "image/webp" => {
                if sniff_raster_image_mime(&root_file.bytes) != Some(bare_mime.as_str()) {
                    return Err(lez_check_err(format!(
                        "file bytes do not match declared MIME `{bare_mime}`"
                    )));
                }
                let (w, h) = validate_image_dimensions(&root_file.bytes).map_err(lez_check_err)?;
                let px = (w as u64).saturating_mul(h as u64);
                if px > MAX_PAGE_IMAGE_PIXELS {
                    return Err(lez_check_err(
                        "image dimensions exceed the browser pixel budget",
                    ));
                }
                let cached = self
                    .disk_cache
                    .put_verified(
                        &root_file.bytes,
                        &root_file.file_sha256_hex,
                        AssetKind::Image,
                        None,
                    )
                    .map_err(lez_check_err)?;
                let display_name = if root_file.manifest.filename.trim().is_empty() {
                    format!("Image {}", &root_file.handle[..12])
                } else {
                    clean_display_text(&root_file.manifest.filename, 200)
                };
                let esc_title = escape_html_text(&display_name);
                raw_html = format!(
                    "<!doctype html><html><head><title>{esc_title}</title><style>body{{margin:0;padding:24px;text-align:center;}}img{{max-width:100%;height:auto;}}</style></head><body><img src=\"lezchunk:{}\" alt=\"{esc_title}\"></body></html>",
                    root_file.handle
                );
                doc = render_static_html(&raw_html, &HashMap::new(), &opts);
                let key = format!("lezchunk:{}", root_file.handle);
                let mut img_file_urls = HashMap::new();
                img_file_urls.insert(key.clone(), (cached.file_url.clone(), w, h));
                image_data_map.insert(
                    key,
                    json!({
                        "file_url": cached.file_url,
                        "natural_width": w,
                        "natural_height": h,
                    }),
                );
                apply_image_assets_to_node(&mut doc.root, &img_file_urls, &HashMap::new());
                kind = "image";
            }
            "image/svg+xml" => {
                if root_file.bytes.len() > MAX_SVG_ASSET_BYTES {
                    return Err(lez_check_err("SVG exceeds the 64 KiB browser limit"));
                }
                if !is_svg_bytes(&root_file.bytes) {
                    return Err(lez_check_err("file bytes are not a valid SVG image"));
                }
                let svg_str = String::from_utf8(root_file.bytes.clone())
                    .map_err(|_| lez_check_err("SVG file is not valid UTF-8"))?;
                let default_fill = match scheme {
                    ColorScheme::Dark => "#e7e2d9",
                    ColorScheme::Light => "#1b1a17",
                };
                let block = sanitize_standalone_svg(&svg_str, default_fill)
                    .ok_or_else(|| lez_check_err("SVG contains unsafe or unsupported content"))?;
                let mut budget = PageAssetBudget {
                    image_pixels_used: 0,
                    svg_ops_used: 0,
                    svg_path_bytes_used: 0,
                };
                let mut truncated = false;
                let trimmed = trim_svg_block_to_budget(block, &mut budget, &mut truncated)
                    .ok_or_else(|| lez_check_err("SVG contains no safe drawable elements"))?;
                let display_name = if root_file.manifest.filename.trim().is_empty() {
                    format!("SVG {}", &root_file.handle[..12])
                } else {
                    clean_display_text(&root_file.manifest.filename, 200)
                };
                let esc_title = escape_html_text(&display_name);
                raw_html = format!(
                    "<!doctype html><html><head><title>{esc_title}</title><style>body{{margin:0;padding:24px;text-align:center;}}</style></head><body><img src=\"lezchunk:{}\" alt=\"{esc_title}\"></body></html>",
                    root_file.handle
                );
                doc = render_static_html(&raw_html, &HashMap::new(), &opts);
                doc.truncated = doc.truncated || truncated;
                let key = format!("lezchunk:{}", root_file.handle);
                image_data_map.insert(key.clone(), svg_block_to_patch_json(&trimmed));
                let mut img_svg_blocks = HashMap::new();
                img_svg_blocks.insert(key, trimmed);
                apply_image_assets_to_node(&mut doc.root, &HashMap::new(), &img_svg_blocks);
                kind = "svg";
            }
            "text/plain" => {
                let text = String::from_utf8(root_file.bytes.clone())
                    .map_err(|_| lez_check_err("text/plain file is not valid UTF-8"))?;
                let escaped = escape_html_text(&text);
                let display_name = if root_file.manifest.filename.trim().is_empty() {
                    format!("Text {}", &root_file.handle[..12])
                } else {
                    clean_display_text(&root_file.manifest.filename, 200)
                };
                let esc_title = escape_html_text(&display_name);
                raw_html = format!(
                    "<!doctype html><html><head><title>{esc_title}</title></head><body><pre><code>{escaped}</code></pre></body></html>"
                );
                doc = render_static_html(&raw_html, &HashMap::new(), &opts);
                kind = "text";
            }
            _ => {
                let safe_name =
                    safe_lez_chunk_download_filename(&root_file.manifest.filename, &root_file.handle);
                let clean_base = site_base.trim_end_matches('/');
                let dl_href = if clean_base.is_empty() {
                    format!("/{safe_name}")
                } else {
                    format!("{clean_base}/{safe_name}")
                };
                let esc_name = escape_html_text(&safe_name);
                let esc_mime = escape_html_text(&clean_display_text(
                    if bare_mime.is_empty() {
                        "application/octet-stream"
                    } else {
                        &bare_mime
                    },
                    128,
                ));
                let esc_size = escape_html_text(&format_lez_byte_size(root_file.manifest.original_size));
                let esc_href = escape_html_text(&dl_href);
                raw_html = format!(
                    "<!doctype html><html><head><title>{esc_name}</title><style>\
                    body{{margin:0;padding:32px 24px;}}\
                    .card{{max-width:640px;margin:0 auto;padding:24px;border:1px solid #8884;border-radius:10px;}}\
                    .meta{{font-family:monospace;font-size:13px;word-break:break-all;}}\
                    .dlbtn{{display:inline-block;margin-top:12px;padding:10px 16px;border-radius:6px;background:#1e66f5;color:#ffffff;text-decoration:none;font-weight:600;}}\
                    </style></head><body><div class=\"card\">\
                    <h1>{esc_name}</h1>\
                    <p>Verified file on LEZ (<code>lez-chunk</code>). This MIME type (<code>{esc_mime}</code>) is not rendered inline; you can save the verified file to your Downloads folder.</p>\
                    <p class=\"meta\">Size: {esc_size} ({} bytes) · Pieces: {}</p>\
                    <p class=\"meta\">Root: {}</p>\
                    <p class=\"meta\">SHA-256: {}</p>\
                    <p><a class=\"dlbtn\" href=\"{esc_href}\" download=\"{esc_name}\">Save to Downloads</a></p>\
                    </div></body></html>",
                    root_file.manifest.original_size,
                    root_file.manifest.total,
                    root_file.root_hex,
                    root_file.file_sha256_hex,
                );
                doc = render_static_html(&raw_html, &HashMap::new(), &opts);
                downloads_json.push(json!({
                    "href": dl_href,
                    "chunk_handle": root_file.handle,
                    "chunk_program": root_file.program_id,
                    "root": root_file.root_hex,
                    "sha256": root_file.file_sha256_hex,
                    "filename": safe_name,
                    "label": safe_name,
                }));
                can_save = true;
                kind = "binary";
            }
        }

        let clean_filename = clean_display_text(&root_file.manifest.filename, 256);
        let clean_mime = clean_display_text(&root_file.manifest.mime, 128);
        let fallback_title = if !clean_filename.is_empty() {
            Some(clean_filename.clone())
        } else {
            None
        };

        Ok(json!({
            "mode": "lez-chunk",
            "kind": kind,
            "can_save": can_save,
            "title": doc.title.clone().or(fallback_title),
            "path": "/",
            "cid": "",
            "root_cid": "",
            "handle": root_file.handle,
            "root": root_file.root_hex,
            "sha256": root_file.file_sha256_hex,
            "root_sha256": root_file.root_hex,
            "file_sha256": root_file.file_sha256_hex,
            "size": root_file.manifest.original_size,
            "stored_size": root_file.manifest.total_size,
            "piece_size": root_file.manifest.piece_size,
            "pieces": root_file.manifest.total,
            "total_pieces_verified": total_pieces_verified,
            "mime": clean_mime,
            "filename": clean_filename,
            "program_id": root_file.program_id,
            "from_cache": root_file.from_cache,
            "verified": true,
            "content_type": clean_mime,
            "raw_html": raw_html,
            "stylesheets_map": {},
            "image_data_map": Value::Object(image_data_map),
            "render_tree": doc.to_json(),
            "downloads": downloads_json,
            "files": [],
        }))
    }

    #[cfg(test)]
    fn download_lez_chunk_file_in_dir(
        &mut self,
        rpc_url: &str,
        handle: &str,
        program_id: &str,
        expected_root: &str,
        expected_sha256: &str,
        filename: &str,
        downloads_dir: &Path,
    ) -> Result<Value, String> {
        let exp_root = expected_root.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp_root) {
            return Err(lez_check_err(
                "download requires a pinned 64-hex Merkle root",
            ));
        }
        let exp_sha = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256(&exp_sha) {
            return Err(lez_check_err(
                "download requires a pinned 64-hex file SHA-256 hash",
            ));
        }
        let final_name = filename.trim().to_owned();
        validate_download_filename(&final_name)?;
        let candidate = downloads_dir.join(&final_name);
        let target = resolve_path_in_downloads(&candidate.to_string_lossy(), downloads_dir, true)?;
        let target_str = target.to_string_lossy().into_owned();

        let client = LezChunkClient::new(rpc_url)?;
        let verified = client.fetch_and_verify(
            handle,
            &[program_id],
            MAX_BROWSER_PIECES_PER_VIEW,
            &mut self.disk_cache,
        )?;
        if verified.root_hex != exp_root || verified.file_sha256_hex != exp_sha {
            return Err(lez_check_err(
                "verified file root or SHA-256 did not match confirmed download commitment",
            ));
        }

        if let Ok(staging_path) = self.disk_cache.allocate_download_staging_path() {
            let mut f = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&staging_path)
                .map_err(|e| format!("Failed to create staging file: {e}"))?;
            if let Err(e) = f.write_all(&verified.bytes).and_then(|_| f.flush()) {
                drop(f);
                let _ = fs::remove_file(&staging_path);
                return Err(format!("Failed to write staging file: {e}"));
            }
            drop(f);
            let staged_sha = match hash_regular_file_sha256(&staging_path) {
                Ok(h) => h,
                Err(e) => {
                    let _ = fs::remove_file(&staging_path);
                    return Err(e);
                }
            };
            if staged_sha != exp_sha {
                let _ = fs::remove_file(&staging_path);
                return Err(lez_check_err("SHA-256 mismatch on staged download"));
            }
            if let Err(e) = move_verified_staging_to_downloads(&staging_path, &target) {
                let _ = fs::remove_file(&staging_path);
                return Err(e);
            }
        } else {
            let mut f = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .map_err(|e| format!("Failed to write download to {target_str}: {e}"))?;
            if let Err(e) = f.write_all(&verified.bytes).and_then(|_| f.flush()) {
                drop(f);
                let _ = fs::remove_file(&target);
                return Err(format!("Failed to write download to {target_str}: {e}"));
            }
        }

        Ok(json!({
            "mode": "lez-chunk",
            "done": true,
            "handle": verified.handle,
            "root": verified.root_hex,
            "sha256": verified.file_sha256_hex,
            "verified": true,
            "path": target_str,
            "filename": final_name,
            "size": verified.bytes.len(),
            "from_cache": verified.from_cache,
        }))
    }
}

/// What QML learns about a verified media copy: an opaque token, never the path.
fn verified_media_json(token: &str, vm: &media::VerifiedMedia) -> Value {
    let mut v = json!({
        "verified": true,
        "token": token,
        "sha256": vm.sha256,
        "size": vm.size,
        "ext": vm.ext,
        "mime": vm.mime,
    });
    if let Some(d) = vm.duration_ms {
        v["duration_ms"] = json!(d);
    }
    v
}

/// Streams a staged media file in 64 KiB chunks to compute its SHA-256 and enforce `max_bytes`
/// without loading multi-megabyte video files into RAM. Returns `(sha256_hex, size_bytes, head_or_full_bytes)`.
fn hash_and_inspect_staged_media(
    path: &Path,
    max_bytes: u64,
    read_full_bytes: bool,
) -> Result<(String, u64, Vec<u8>), String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Cannot inspect staged media file: {e}"))?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err("Staged media file is not a regular file".to_owned());
    }
    if meta.len() == 0 {
        return Err("Staged media file is empty".to_owned());
    }
    if meta.len() > max_bytes {
        return Err(format!(
            "Media file ({:.1} MB) exceeds the configured limit of {:.1} MB (change in Settings)",
            (meta.len() as f64) / (1024.0 * 1024.0),
            (max_bytes as f64) / (1024.0 * 1024.0)
        ));
    }
    let mut file =
        fs::File::open(path).map_err(|e| format!("Cannot open staged media file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut total: u64 = 0;
    let mut sample: Vec<u8> = Vec::with_capacity(if read_full_bytes {
        meta.len().min(MAX_VTT_BYTES as u64) as usize
    } else {
        64
    });
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Cannot read staged media file: {e}"))?;
        if n == 0 {
            break;
        }
        total = total.saturating_add(n as u64);
        if total > max_bytes {
            return Err(format!(
                "Media file exceeds the configured limit of {:.1} MB (change in Settings)",
                (max_bytes as f64) / (1024.0 * 1024.0)
            ));
        }
        hasher.update(&buf[..n]);
        if read_full_bytes {
            sample.extend_from_slice(&buf[..n]);
        } else if sample.len() < 64 {
            let take = (64 - sample.len()).min(n);
            sample.extend_from_slice(&buf[..take]);
        }
    }
    if total == 0 {
        return Err("Staged media file is empty".to_owned());
    }
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    Ok((out, total, sample))
}

struct PageAssetBudget {
    image_pixels_used: u64,
    svg_ops_used: usize,
    svg_path_bytes_used: usize,
}

fn count_node_svg_work(root: &RenderNode) -> (usize, usize) {
    let mut ops = 0usize;
    let mut path_bytes = 0usize;
    let mut stack: Vec<&RenderNode> = vec![root];
    while let Some(node) = stack.pop() {
        if node.kind == "svg" {
            for op in &node.ops {
                ops = ops.saturating_add(1);
                let b = op.d.as_deref().map(str::len).unwrap_or(0)
                    + op.points.as_deref().map(str::len).unwrap_or(0);
                path_bytes = path_bytes.saturating_add(b);
            }
        }
        if let Some(ref sum) = node.summary {
            stack.push(sum.as_ref());
        }
        for ch in &node.children {
            stack.push(ch);
        }
    }
    (ops, path_bytes)
}

fn trim_svg_block_to_budget(
    mut block: RenderBlock,
    budget: &mut PageAssetBudget,
    truncated: &mut bool,
) -> Option<RenderBlock> {
    if budget.svg_ops_used >= MAX_PAGE_SVG_OPS
        || budget.svg_path_bytes_used >= MAX_PAGE_SVG_PATH_BYTES
    {
        *truncated = true;
        return None;
    }
    let mut kept = Vec::new();
    for op in block.ops {
        if budget.svg_ops_used >= MAX_PAGE_SVG_OPS {
            *truncated = true;
            break;
        }
        let op_bytes = op.d.as_deref().map(str::len).unwrap_or(0)
            + op.points.as_deref().map(str::len).unwrap_or(0);
        if budget.svg_path_bytes_used.saturating_add(op_bytes) > MAX_PAGE_SVG_PATH_BYTES {
            *truncated = true;
            break;
        }
        budget.svg_ops_used += 1;
        budget.svg_path_bytes_used = budget.svg_path_bytes_used.saturating_add(op_bytes);
        kept.push(op);
    }
    if kept.is_empty() {
        return None;
    }
    block.ops = kept;
    Some(block)
}

fn apply_svg_block_to_node(node: &mut RenderNode, block: RenderBlock) {
    node.kind = "svg".to_owned();
    node.file_url = None;
    node.data_uri = None;
    if node.natural_width.is_none() {
        node.natural_width = block.width;
    }
    if node.natural_height.is_none() {
        node.natural_height = block.height;
    }
    node.vb_x = block.vb_x;
    node.vb_y = block.vb_y;
    node.vb_w = block.vb_w;
    node.vb_h = block.vb_h;
    node.ops = block.ops;
}

fn apply_image_assets_to_node(
    root: &mut RenderNode,
    file_urls: &HashMap<String, (String, u32, u32)>,
    svg_blocks: &HashMap<String, RenderBlock>,
) {
    let mut stack: Vec<&mut RenderNode> = vec![root];
    while let Some(node) = stack.pop() {
        if node.kind == "image" && node.file_url.is_none() {
            let key = node
                .src_path
                .clone()
                .or_else(|| node.src_cid.as_ref().map(|c| format!("cid://{c}")))
                .or_else(|| node.src_chunk.as_ref().map(|c| format!("lezchunk:{c}")))
                .unwrap_or_default();
            if let Some(block) = svg_blocks.get(&key) {
                apply_svg_block_to_node(node, block.clone());
            } else if let Some((url, w, h)) = file_urls.get(&key) {
                node.file_url = Some(url.clone());
                node.data_uri = None;
                if node.natural_width.is_none() {
                    node.natural_width = Some(*w);
                }
                if node.natural_height.is_none() {
                    node.natural_height = Some(*h);
                }
            }
        } else if node.kind == "media" && node.poster_file_url.is_none() {
            if let Some(ref pp) = node.poster_path {
                if let Some((url, _, _)) = file_urls.get(pp) {
                    node.poster_file_url = Some(url.clone());
                }
            }
        }
        if let Some(ref mut sum) = node.summary {
            stack.push(sum.as_mut());
        }
        for ch in node.children.iter_mut().rev() {
            stack.push(ch);
        }
    }
}

fn mark_unresolved_chunk_images_blocked(root: &mut RenderNode) -> usize {
    let mut count = 0usize;
    let mut stack: Vec<&mut RenderNode> = vec![root];
    while let Some(node) = stack.pop() {
        if node.kind == "image"
            && node.src_chunk.is_some()
            && node.file_url.is_none()
            && !node.blocked
        {
            node.blocked = true;
            count += 1;
        }
        if let Some(ref mut sum) = node.summary {
            stack.push(sum.as_mut());
        }
        for ch in node.children.iter_mut().rev() {
            stack.push(ch);
        }
    }
    count
}

fn svg_block_to_patch_json(block: &RenderBlock) -> Value {
    let ops: Vec<Value> = block
        .ops
        .iter()
        .map(|op| {
            json!({
                "op": op.op,
                "d": op.d,
                "x": op.x,
                "y": op.y,
                "w": op.w,
                "h": op.h,
                "rx": op.rx,
                "r": op.r,
                "points": op.points,
                "fill": op.fill,
                "stroke": op.stroke,
                "stroke_width": op.stroke_width,
                "stroke_linecap": op.stroke_linecap,
                "stroke_linejoin": op.stroke_linejoin,
                "opacity": op.opacity,
            })
        })
        .collect();
    json!({
        "kind": "svg",
        "alt": block.alt,
        "natural_width": block.width,
        "natural_height": block.height,
        "vb_x": block.vb_x,
        "vb_y": block.vb_y,
        "vb_w": block.vb_w,
        "vb_h": block.vb_h,
        "ops": ops,
    })
}

fn bare_mime_type(raw: &str) -> String {
    raw.split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

fn format_lez_byte_size(bytes: u64) -> String {
    if bytes >= 1024 * 1024 {
        format!("{:.2} MiB", (bytes as f64) / (1024.0 * 1024.0))
    } else if bytes >= 1024 {
        format!("{:.1} KiB", (bytes as f64) / 1024.0)
    } else {
        format!("{bytes} B")
    }
}

fn safe_lez_chunk_download_filename(manifest_filename: &str, handle: &str) -> String {
    let fallback = format!("lez-chunk-{}.bin", &handle[..handle.len().min(12)]);
    let trimmed = manifest_filename.trim();
    if trimmed.is_empty() {
        return fallback;
    }
    let Some(base) = Path::new(trimmed).file_name().and_then(|s| s.to_str()) else {
        return fallback;
    };
    let clean = clean_display_text(base, 200);
    if validate_download_filename(&clean).is_ok() {
        clean
    } else {
        fallback
    }
}

/// Populates known `file_size` metadata onto `kind == "media"` placeholder nodes from the site
/// manifest without fetching any media bytes (preserving tap-to-play).
fn apply_manifest_media_sizes(root: &mut RenderNode, manifest: &SiteManifest) {
    let mut stack: Vec<&mut RenderNode> = vec![root];
    while let Some(node) = stack.pop() {
        if node.kind == "media" && node.file_size.is_none() {
            if let Some(ref sp) = node.src_path {
                if let Some(entry) = manifest.files.get(sp) {
                    if let Some(sz) = entry.size {
                        node.file_size = Some(sz as u64);
                    }
                }
            }
        }
        if let Some(ref mut sum) = node.summary {
            stack.push(sum.as_mut());
        }
        for ch in node.children.iter_mut().rev() {
            stack.push(ch);
        }
    }
}

fn parse_bool_arg(raw: &str, default: bool) -> bool {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => true,
        "false" | "0" | "no" => false,
        _ => default,
    }
}

fn parse_chunk_size_arg(raw: &str, default: i64) -> i64 {
    raw.trim()
        .parse::<i64>()
        .ok()
        .filter(|&n| n >= 1024 && n <= 16 * 1024 * 1024)
        .unwrap_or(default)
}

fn relay_storage_result(method: &str, args: &Value) -> String {
    match invoke_storage_module(method, args) {
        Ok(reply) => {
            if reply["success"].as_bool() == Some(false) {
                let detail = reply["error"]
                    .as_str()
                    .or_else(|| reply["message"].as_str())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| reply.to_string());
                return err(format!("storage_module.{method} refused: {detail}"));
            }
            // Unwrap StdLogosResult { success: true, value } cleanly for QML callers
            if reply["success"].as_bool() == Some(true) && reply.get("value").is_some() {
                ok(reply["value"].clone())
            } else {
                ok(reply)
            }
        }
        Err(e) => err(e),
    }
}

#[cfg(not(test))]
fn invoke_storage_module(method: &str, args: &Value) -> Result<Value, String> {
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::time::Duration;

    thread_local! {
        static STORAGE_CLIENT: RefCell<Option<Rc<logos_rust_sdk::PluginProxy>>> = const { RefCell::new(None) };
    }

    let proxy = STORAGE_CLIENT.with(|cell| {
        let mut slot = cell.borrow_mut();
        if let Some(ref existing) = *slot {
            Rc::clone(existing)
        } else {
            let created = Rc::new(logos_rust_sdk::LogosModuleSDK::new().plugin("storage_module"));
            *slot = Some(Rc::clone(&created));
            created
        }
    });

    let timeout = Duration::from_secs(storage_method_timeout_secs(method));
    proxy
        .call_json_with_timeout(method, args, timeout)
        .map_err(|e| format!("storage_module.{method} SDK error: {e}"))
}

#[cfg(test)]
thread_local! {
    static TEST_LAST_STORAGE_CALL: std::cell::RefCell<Option<(String, Value)>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
fn invoke_storage_module(method: &str, args: &Value) -> Result<Value, String> {
    TEST_LAST_STORAGE_CALL.with(|cell| {
        *cell.borrow_mut() = Some((method.to_owned(), args.clone()));
    });
    Ok(json!({ "success": true, "value": format!("mock-{method}"), "args": args }))
}

#[cfg(not(test))]
#[no_mangle]
pub extern "Rust" fn logos_module_install() {
    install::<LnsBrowser>();
}

#[cfg(test)]
mod tests {

    fn as_caller(name: &str) {
        let caller = logos_rust_sdk::LogosCaller::Module { name: name.to_owned(), instance: None };
        TEST_CALLER.with(|current| *current.borrow_mut() = caller);
    }

    /// Another app can't read the history, change settings, publish, or take the shelf inbox;
    /// Parallel Shelf can take its inbox; the browser app and the host can do everything.
    #[test]
    fn only_the_browser_app_reads_history_or_changes_settings() {
        let mut b = LnsBrowser::default();
        let refused = |answer: String| answer.contains("Only the LNS Browser");
        as_caller("some_other_app");
        assert!(refused(b.history_get()));
        assert!(refused(b.bookmarks_get()));
        assert!(refused(b.config_set(r#"{"private_only":false}"#.to_owned())));
        assert!(refused(b.publish_path("/etc/hosts".to_owned(), "x".to_owned())));
        assert!(refused(b.storage_upload_url("/etc/hosts".to_owned(), "1024".to_owned(), "true".to_owned())));
        assert!(refused(b.verify_saved_file("x".to_owned(), String::new())));
        assert!(refused(b.shelf_inbox_take()));
        assert!(refused(b.shelf_inbox_add("lns://alice".to_owned(), "t".to_owned())));
        as_caller("parallel_shelf");
        assert!(!refused(b.shelf_inbox_take()));
        assert!(refused(b.history_get()));
        as_caller("lns_browser");
        assert!(!refused(b.history_get()));
        assert!(!refused(b.config_get()));
        TEST_CALLER.with(|current| *current.borrow_mut() = logos_rust_sdk::LogosCaller::HostAnchor);
        assert!(!refused(b.history_get()));
    }

    use super::*;
    use crate::sanitize::resolve_safe_link;

    #[test]
    fn sanitizer_strips_scripts_and_unsafe_links_but_allows_lns_relative_and_https() {
        let html = r#"
            <html><head><title>My Site</title><script>fetch('https://evil.com')</script></head>
            <body>
              <h1>Hello</h1>
              <p><a href="about.html">About</a> | <a href="lns://logos">Logos</a> | <a href="https://nameswallet.app/browser">Web</a> | <a href="javascript:alert(1)">XSS</a></p>
            </body></html>
        "#;
        let s = sanitize_html(html, "lns://jef", "/index.html");
        assert_eq!(s.title.as_deref(), Some("My Site"));
        assert!(!s.html.contains("script"));
        assert!(!s.html.contains("evil.com"));
        assert!(!s.html.contains("javascript:"));
        assert!(s.html.contains(r#"href="lns://jef/about.html""#));
        assert!(s.html.contains(r#"href="lns://logos""#));
        assert!(s.html.contains(r#"href="https://nameswallet.app/browser""#));
    }

    #[test]
    fn relative_link_resolution_blocks_traversal_and_unsafe_schemes() {
        assert_eq!(
            resolve_safe_link("../secret.html", "lns://jef", "/docs/guide.html").as_deref(),
            Some("lns://jef/secret.html")
        );
        assert_eq!(
            resolve_safe_link("https://nameswallet.app/browser", "lns://jef", "/").as_deref(),
            Some("https://nameswallet.app/browser")
        );
        assert_eq!(resolve_safe_link("http://example.com", "lns://jef", "/"), None);
        assert_eq!(resolve_safe_link("https://user:pass@example.com", "lns://jef", "/"), None);
        assert_eq!(resolve_safe_link("data:text/html,hi", "lns://jef", "/"), None);
    }

    #[test]
    fn render_html_returns_palette_and_blocks() {
        let mut m = LnsBrowser::default();
        let raw = m.render_html(
            r##"<html><head><title>Hi</title><style>body{background:#fff;color:#111} a{color:#0055ff}</style></head><body><img src="cid://z4W2jShot00000000000000000000000000000000000000" alt="Shot"><p><a href="https://nameswallet.app/browser">Go</a> <a href="cid://z4W2jLgx000000000000000000000000000000000000000" download="app.lgx">Save</a></p></body></html>"##.to_owned(),
            "lns://helloworld".to_owned(),
            "/".to_owned(),
        );
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["success"], true);
        assert_eq!(parsed["value"]["bg_color"], "#ffffff");
        assert_eq!(parsed["value"]["fg_color"], "#111111");
        assert_eq!(parsed["value"]["link_color"], "#0055ff");
        assert_eq!(parsed["value"]["mode"], "onchain-page");
        assert_eq!(
            parsed["value"]["blocks"][0]["src_cid"],
            "z4W2jShot00000000000000000000000000000000000000"
        );
        assert_eq!(parsed["value"]["downloads"][0]["filename"], "app.lgx");
    }

    #[test]
    fn finding4_render_bytes_escapes_untrusted_content_type() {
        let doc = LnsBrowser::render_bytes(
            b"\x00\x01\x02\x03",
            r#"application/octet-stream<img src="https://evil.example/leak.png">"#,
            "lns://demo",
            "/",
        );
        let html = doc.html.unwrap();
        assert!(!html.contains("<img"));
        assert!(html.contains("&lt;img src=&quot;https://evil.example/leak.png&quot;&gt;"));
    }

    #[test]
    fn finding5_download_path_validation_blocks_traversal_dotfiles_overwrite_and_verifies_sha256() {
        let unique = format!(
            "lns-dl-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base = std::env::temp_dir().join(unique);
        let dl_dir = base.join("Downloads");
        let outside_dir = base.join("Outside");
        fs::create_dir_all(&dl_dir).unwrap();
        fs::create_dir_all(&outside_dir).unwrap();

        // Reject traversal, `.`, `..`, dotfiles, control chars, outside Downloads
        assert!(resolve_path_in_downloads(&format!("{}/..", dl_dir.display()), &dl_dir, true).is_err());
        assert!(resolve_path_in_downloads(&format!("{}/.", dl_dir.display()), &dl_dir, true).is_err());
        assert!(resolve_path_in_downloads(&format!("{}/.bashrc", dl_dir.display()), &dl_dir, true).is_err());
        assert!(resolve_path_in_downloads(&format!("{}/bad\x07name.lgx", dl_dir.display()), &dl_dir, true).is_err());
        assert!(resolve_path_in_downloads(&format!("{}/../Outside/x.lgx", dl_dir.display()), &dl_dir, true).is_err());
        assert!(resolve_path_in_downloads(&format!("{}/evil.lgx", outside_dir.display()), &dl_dir, true).is_err());
        assert!(resolve_path_in_downloads("/tmp/evil.lgx", &dl_dir, true).is_err());

        // Accept clean non-existing file inside Downloads
        let ok_path = dl_dir.join("lns-browser-0.2.8.lgx");
        let resolved = resolve_path_in_downloads(&ok_path.to_string_lossy(), &dl_dir, true).unwrap();
        assert_eq!(resolved, fs::canonicalize(&dl_dir).unwrap().join("lns-browser-0.2.8.lgx"));

        // Write file and verify overwrite is refused
        let payload = b"REAL-LGX-BYTES";
        fs::write(&ok_path, payload).unwrap();
        assert!(resolve_path_in_downloads(&ok_path.to_string_lossy(), &dl_dir, true).is_err());

        // Matching SHA-256 passes verification and keeps file
        let good_sha = crate::storage::sha256_hex(payload);
        let ok_res = verify_saved_file_in_dir(&ok_path.to_string_lossy(), &good_sha, &dl_dir).unwrap();
        assert_eq!(ok_res["verified"], true);
        assert_eq!(ok_res["sha256"], good_sha);
        assert!(ok_path.exists());

        // Mismatched SHA-256 fails AND deletes the tampered file
        let bad_sha = "0".repeat(64);
        let bad_res = verify_saved_file_in_dir(&ok_path.to_string_lossy(), &bad_sha, &dl_dir);
        assert!(bad_res.is_err());
        assert!(bad_res.unwrap_err().contains("SHA-256 mismatch"));
        assert!(!ok_path.exists());

        // Missing SHA-256 also fails AND deletes the unverified file (Finding 6)
        fs::write(&ok_path, payload).unwrap();
        let unpinned_res = verify_saved_file_in_dir(&ok_path.to_string_lossy(), "", &dl_dir);
        assert!(unpinned_res.is_err());
        assert!(unpinned_res.unwrap_err().contains("Unverified file skipped"));
        assert!(!ok_path.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn network_profile_default_switch_persist_and_user_file() {
        let cfg_dir = std::env::temp_dir().join(format!(
            "lns-net-core-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&cfg_dir).unwrap();
        let fresh = |dir: &PathBuf| {
            let mut m = LnsBrowser {
                storage_api: String::new(),
                storage_peers: Vec::new(),
                use_default_seed_peer: true,
                page_text_percent: 100,
                reduce_motion: false,
                more_contrast: false,
                private_only: false,
                network: String::new(),
                config_path: Some(dir.join("config.json")),
                folder_cache: HashMap::new(),
                disk_cache: VerifiedDiskCache::unconfigured(),
                allowed_cache_roots: vec![dir.clone()],
                max_media_mb: DEFAULT_MAX_MEDIA_MB,
                pending_saves: HashMap::new(),
                pending_media: HashMap::new(),
                media_seq: 0,
                media_tmp: media::MediaTemp::unconfigured(),
                save_seq: 0,
            };
            m.load_config_from_disk();
            m
        };
        let mut m = fresh(&cfg_dir);
        // Default: official LEZ testnet, ready, both networks listed.
        let v: Value = serde_json::from_str(&m.network_get()).unwrap();
        assert_eq!(v["success"], true);
        assert_eq!(v["value"]["name"], "lez-testnet");
        assert_eq!(v["value"]["rpc"], "https://testnet.lez.logos.co/");
        assert_eq!(v["value"]["registry"], "7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U");
        assert_eq!(v["value"]["channel_id"], "0404040404040404040404040404040404040404040404040404040404040404");
        assert_eq!(v["value"]["zone_id"], "52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb");
        assert_eq!(v["value"]["ready"], true);
        assert_eq!(v["value"]["networks"].as_array().unwrap().len(), 2);
        assert!(v["value"]["user_dir"].as_str().unwrap().ends_with("networks"));
        // config_get names the network but still carries no RPC URL (Finding 14).
        let cfg: Value = serde_json::from_str(&m.config_get()).unwrap();
        assert_eq!(cfg["value"]["network"], "lez-testnet");
        assert!(cfg["value"].get("rpc_url").is_none() && cfg["value"].get("rpc").is_none());

        // An unknown network is refused and changes nothing.
        let bad: Value = serde_json::from_str(&m.config_set(json!({ "network": "nope" }).to_string())).unwrap();
        assert_eq!(bad["success"], false);
        assert!(bad["error"].as_str().unwrap().contains("no network called nope"));

        // Switching to the legacy test network persists across reloads.
        let set: Value = serde_json::from_str(&m.config_set(json!({ "network": "nameswallet-test" }).to_string())).unwrap();
        assert_eq!(set["success"], true);
        let v: Value = serde_json::from_str(&m.network_get()).unwrap();
        assert_eq!(v["value"]["name"], "nameswallet-test");
        assert_eq!(v["value"]["rpc"], "https://lez.nameswallet.app/");
        assert_eq!(v["value"]["ready"], true);
        assert_eq!(v["value"]["registry"], "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA");
        assert_eq!(v["value"]["zone_id"], "");

        // The choice is saved: a new module instance starts on it.
        let m2 = fresh(&cfg_dir);
        assert_eq!(m2.network, "nameswallet-test");

        // User profile files add or override networks without a rebuild (including an empty-registry one).
        fs::create_dir_all(cfg_dir.join("networks")).unwrap();
        fs::write(
            cfg_dir.join("networks").join("empty-net.json"),
            json!({ "name": "empty-net", "label": "Empty testnet", "rpc": "https://empty.example/",
                    "programs": { "registry": "" } }).to_string(),
        )
        .unwrap();
        let set_empty: Value = serde_json::from_str(&m.config_set(json!({ "network": "empty-net" }).to_string())).unwrap();
        assert_eq!(set_empty["success"], true);
        let v: Value = serde_json::from_str(&m.network_get()).unwrap();
        assert_eq!(v["value"]["name"], "empty-net");
        assert_eq!(v["value"]["ready"], false);
        assert_eq!(v["value"]["registry"], "");
        assert!(v["value"]["problem"].as_str().unwrap().contains("has no Names registry set yet"));

        fs::write(
            cfg_dir.join("networks").join("lez-testnet.json"),
            json!({ "name": "lez-testnet", "rpc": "https://testnet.lez.logos.co/",
                    "zone_id": "52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb",
                    "programs": { "registry": "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA" } }).to_string(),
        )
        .unwrap();

        // Back to the default with an empty name (picks up the user override of lez-testnet).
        let _ = m.config_set(json!({ "network": "" }).to_string());
        let v: Value = serde_json::from_str(&m.network_get()).unwrap();
        assert_eq!(v["value"]["name"], "lez-testnet");
        assert_eq!(v["value"]["ready"], true);
        assert_eq!(v["value"]["registry"], "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA");
        assert!(v["value"]["source"].as_str().unwrap().ends_with("lez-testnet.json"));
        let _ = fs::remove_dir_all(&cfg_dir);
    }

    #[test]
    fn persistence_bookmarks_history_window_state() {
        let unique = format!(
            "lns-r6-core-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let cfg_dir = std::env::temp_dir().join(unique);
        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(cfg_dir.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::new(&cfg_dir.join("asset-cache")).unwrap(),
            allowed_cache_roots: vec![cfg_dir.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // 1. Bookmarks persistence
        let bm_set: Value = serde_json::from_str(&m.bookmarks_set(
            json!([
                { "url": "lns://nameswallet", "title": "Names Wallet", "name": "nameswallet", "added_at": 1700000000 }
            ])
            .to_string(),
        ))
        .unwrap();
        assert_eq!(bm_set["success"], true);
        let bm_get: Value = serde_json::from_str(&m.bookmarks_get()).unwrap();
        assert_eq!(bm_get["value"].as_array().unwrap().len(), 1);
        assert_eq!(bm_get["value"][0]["url"], "lns://nameswallet");

        // 2. History persistence + deduplication + clear
        let _ = m.history_add(
            json!({ "url": "lns://nameswallet", "title": "Home", "name": "nameswallet", "visited_at": 100 }).to_string(),
        );
        let _ = m.history_add(
            json!({ "url": "lns://nameswallet/browser/", "title": "Browser", "name": "nameswallet", "visited_at": 200 }).to_string(),
        );
        let _ = m.history_add(
            json!({ "url": "lns://nameswallet", "title": "Home Updated", "name": "nameswallet", "visited_at": 300 }).to_string(),
        );
        let hist: Value = serde_json::from_str(&m.history_get()).unwrap();
        let arr = hist["value"].as_array().unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["url"], "lns://nameswallet");
        assert_eq!(arr[0]["title"], "Home Updated");
        let cleared: Value = serde_json::from_str(&m.history_clear()).unwrap();
        assert_eq!(cleared["value"].as_array().unwrap().len(), 0);

        // 3. Browser window geometry persistence + clamping (no webkit/reader_mode flags)
        let st_set: Value = serde_json::from_str(&m.browser_state_set(
            json!({
                "window": { "x": 240, "y": 90, "width": 1280, "height": 840 },
                "experimental_webkit": true,
                "reader_mode": true
            })
            .to_string(),
        ))
        .unwrap();
        assert_eq!(st_set["success"], true);
        let st_get: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st_get["value"]["window"]["width"], 1280);
        assert_eq!(st_get["value"]["window"]["height"], 840);
        assert!(st_get["value"].get("experimental_webkit").is_none());
        assert!(st_get["value"].get("reader_mode").is_none());

        let _ = fs::remove_dir_all(&cfg_dir);
    }

    #[test]
    fn native_static_profile_core_methods_render_and_cache_font() {
        let unique = format!(
            "lns-native-static-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let cfg_dir = std::env::temp_dir().join(unique);
        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(cfg_dir.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::new(&cfg_dir.join("asset-cache")).unwrap(),
            allowed_cache_roots: vec![cfg_dir.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // 1. render_static_page resolves linked CSS + media query + dark scheme
        let html = r#"<!doctype html><html><head><title>Native</title><link rel="stylesheet" href="./s.css"></head><body><div class="box"><p>Hello</p></div></body></html>"#;
        let sheets = json!({
            "/s.css": ":root { --c: #111111; } @media (prefers-color-scheme: dark) { :root { --c: #f8fafc; } } body { color: var(--c); } .box { padding: 12px; }"
        })
        .to_string();
        let raw = m.render_static_page(
            html.to_owned(),
            sheets,
            "lns://demo".to_owned(),
            "/index.html".to_owned(),
            "900".to_owned(),
            "dark".to_owned(),
        );
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["success"], true);
        assert_eq!(parsed["value"]["title"], "Native");
        assert_eq!(parsed["value"]["color_scheme"], "dark");
        assert_eq!(parsed["value"]["page_color"], "#f8fafc");
        assert_eq!(parsed["value"]["root"]["children"][0]["style"]["padding_top"], 12.0);

        // 2. cache_verified_font accepts valid SFNT TTF + matching SHA-256 (returning isolated private_family) and rejects bad magic or hash
        let valid_ttf = crate::cache::build_minimal_sfnt_ttf_for_test("NativeSiteDisplay");
        let good_sha = sha256_hex(&valid_ttf);
        let b64 = base64_encode(&valid_ttf);
        let ok_font: Value =
            serde_json::from_str(&m.cache_verified_font(b64.clone(), good_sha.clone())).unwrap();
        assert_eq!(ok_font["success"], true);
        assert!(ok_font["value"]["file_url"]
            .as_str()
            .unwrap()
            .ends_with(".ttf"));
        assert_eq!(
            ok_font["value"]["private_family"].as_str(),
            Some(format!("lns-{}", &good_sha[..12]).as_str())
        );

        let bad_hash: Value =
            serde_json::from_str(&m.cache_verified_font(b64, "0".repeat(64))).unwrap();
        assert_eq!(bad_hash["success"], false);

        let bad_magic: Value =
            serde_json::from_str(&m.cache_verified_font(base64_encode(b"<script>"), String::new()))
                .unwrap();
        assert_eq!(bad_magic["success"], false);

        let _ = fs::remove_dir_all(&cfg_dir);
    }

    #[test]
    fn round_native_2_image_nodes_use_file_urls_never_data_urls_and_svg_bytes_parse_cleanly() {
        let unique = format!(
            "lns-native-2-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base_dir = std::env::temp_dir().join(unique);
        let module_data_dir = base_dir
            .join("module_data")
            .join("lns_browser_core")
            .join("test-inst");
        fs::create_dir_all(&module_data_dir).unwrap();
        let cache_dir = module_data_dir.join("cache");
        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(base_dir.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::unconfigured(),
            allowed_cache_roots: vec![module_data_dir.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // 1. cache_set_dir rejects traversal and plugin install folders, and creates valid cache dir in module_data
        let bad_dir: Value = serde_json::from_str(
            &m.cache_set_dir(format!("{}/../escape", cache_dir.display())),
        )
        .unwrap();
        assert_eq!(bad_dir["success"], false);

        let plugin_cache_attempt: Value = serde_json::from_str(
            &m.cache_set_dir(
                base_dir
                    .join("plugins")
                    .join("lns_browser")
                    .join("cache")
                    .to_string_lossy()
                    .into_owned(),
            ),
        )
        .unwrap();
        assert_eq!(plugin_cache_attempt["success"], false);

        let ok_dir: Value =
            serde_json::from_str(&m.cache_set_dir(cache_dir.to_string_lossy().into_owned()))
                .unwrap();
        assert_eq!(ok_dir["success"], true);
        assert!(cache_dir.is_dir());

        // 2. render_static_page turns inline data:image/gif into a verified file:// URL (NEVER a data: URL!)
        let html = include_str!("../testdata/static-profile/index.html");
        let raw = m.render_static_page(
            html.to_owned(),
            "{}".to_owned(),
            "lns://demo".to_owned(),
            "/index.html".to_owned(),
            "1024".to_owned(),
            "light".to_owned(),
        );
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["success"], true);

        fn find_first_image(node: &Value) -> Option<&Value> {
            if node["kind"].as_str() == Some("image") {
                return Some(node);
            }
            if let Some(arr) = node["children"].as_array() {
                for ch in arr {
                    if let Some(found) = find_first_image(ch) {
                        return Some(found);
                    }
                }
            }
            None
        }

        let img_node = find_first_image(&parsed["value"]["root"]).expect("image node in demo page");
        let file_url = img_node["file_url"].as_str().expect("file_url on image node");
        assert!(file_url.starts_with("file://"), "expected file:// URL, got {file_url}");
        assert!(file_url.ends_with(".gif"), "expected sniffed .gif extension, got {file_url}");
        assert!(img_node["data_uri"].is_null(), "image node JSON must NOT carry a data: URL");
        assert!(
            !raw.contains("data:image/"),
            "rendered static document JSON must never contain data:image/ URLs"
        );

        // 3. cache_put_verified rejects unverified bytes and caches verified PNG by sha256
        let png = [
            0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        ];
        let png_b64 = base64_encode(&png);
        let png_sha = sha256_hex(&png);
        let cid = "z4W2jVerifiedPng00000000000000000000000000000000";

        let unverified: Value = serde_json::from_str(&m.cache_put_verified(
            cid.to_owned(),
            png_b64.clone(),
            String::new(),
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(unverified["success"], false);

        let wrong_sha: Value = serde_json::from_str(&m.cache_put_verified(
            cid.to_owned(),
            png_b64.clone(),
            "0".repeat(64),
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(wrong_sha["success"], false);

        let put_ok: Value = serde_json::from_str(&m.cache_put_verified(
            cid.to_owned(),
            png_b64,
            png_sha.clone(),
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(put_ok["success"], true);
        let put_url = put_ok["value"]["file_url"].as_str().unwrap();
        assert!(put_url.starts_with("file://"));
        assert!(put_url.ends_with(&format!("{png_sha}.png")));

        // cache_get_verified hits strictly by sha256 and misses when sha256 is empty
        let miss_by_cid_only: Value = serde_json::from_str(&m.cache_get_verified(
            cid.to_owned(),
            String::new(),
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(miss_by_cid_only["value"]["hit"], false);

        let hit: Value = serde_json::from_str(&m.cache_get_verified(
            cid.to_owned(),
            png_sha.clone(),
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(hit["success"], true);
        assert_eq!(hit["value"]["hit"], true);
        assert_eq!(hit["value"]["file_url"], put_url);

        // Tamper with cached file -> cache_get_verified reports corrupt and deletes file
        let cached_file = cache_dir.join(format!("{png_sha}.png"));
        fs::write(&cached_file, b"\x89PNG\r\n\x1a\nTAMPERED").unwrap();
        let corrupt: Value = serde_json::from_str(&m.cache_get_verified(
            cid.to_owned(),
            png_sha,
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(corrupt["success"], true);
        assert_eq!(corrupt["value"]["hit"], false);
        assert_eq!(corrupt["value"]["corrupt"], true);
        assert!(!cached_file.exists());

        // 4. parse_svg_bytes parses examples/static-profile/mark.svg cleanly
        let svg_src = include_str!("../testdata/static-profile/mark.svg");
        let svg_res: Value =
            serde_json::from_str(&m.parse_svg_bytes(svg_src.to_owned(), "#1b1a17".to_owned()))
                .unwrap();
        assert_eq!(svg_res["success"], true);
        assert_eq!(svg_res["value"]["kind"], "svg");
        assert_eq!(svg_res["value"]["natural_width"], 28);
        assert_eq!(svg_res["value"]["natural_height"], 28);
        assert!(svg_res["value"]["ops"].as_array().unwrap().len() >= 2);

        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn security_finding6_unverified_root_subresources_and_downloads_are_refused() {
        let mut m = LnsBrowser {
            storage_api: "http://127.0.0.1:9".to_owned(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: None,
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::unconfigured(),
            allowed_cache_roots: Vec::new(),
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };
        let cid = "z4W2jUnverifiedTest000000000000000000000000000000".to_owned();

        let r1: Value = serde_json::from_str(&m.fetch_site(
            cid.clone(),
            String::new(),
            "lns://demo".to_owned(),
            "/".to_owned(),
        ))
        .unwrap();
        assert_eq!(r1["success"], false);
        assert!(r1["error"].as_str().unwrap().contains("Unverified file skipped"));

        let r2: Value = serde_json::from_str(&m.fetch_static_site(
            cid.clone(),
            "not-a-sha256".to_owned(),
            "lns://demo".to_owned(),
            "/".to_owned(),
            "960".to_owned(),
            "light".to_owned(),
        ))
        .unwrap();
        assert_eq!(r2["success"], false);
        assert!(r2["error"].as_str().unwrap().contains("Unverified file skipped"));

        let r3: Value = serde_json::from_str(&m.download_verified_file(
            cid.clone(),
            String::new(),
            "app.lgx".to_owned(),
            "true".to_owned(),
        ))
        .unwrap();
        assert_eq!(r3["success"], false);
        assert!(r3["error"].as_str().unwrap().contains("Unverified file skipped"));

        // the asset resolver refuses unpinned cid:// subresources and unpinned Storage links entries, without fetching
        let mut piece_budget: usize = 128;
        let unpinned_links = parse_links_list("# lns-links/1\nlogo.png z4W2jLogo0000000000000000000000000000000000000000\n").unwrap();
        assert!(LnsBrowser::resolve_asset_target_with_sources::<FailingStorageSource, MemoryLezFetcher>(
            &FailingStorageSource, // panics if Storage is asked: an unpinned entry is refused before any fetch
            None,
            &mut piece_budget,
            Some(&cid),
            None,
            Some(&unpinned_links),
            None,
            &mut m.folder_cache,
            &mut m.disk_cache,
        )
        .is_none());
        assert!(LnsBrowser::resolve_asset_target_with_sources::<FailingStorageSource, MemoryLezFetcher>(
            &FailingStorageSource, // panics if Storage is asked: an unpinned entry is refused before any fetch
            None,
            &mut piece_budget,
            None,
            Some("/logo.png"),
            Some(&unpinned_links),
            None,
            &mut m.folder_cache,
            &mut m.disk_cache,
        )
        .is_none());
    }

    #[test]
    fn security_finding8_external_https_validation_rejects_metachars_and_no_cmd_shell() {
        assert!(is_safe_external_https_url("https://nameswallet.app/browser"));
        assert!(is_safe_external_https_url("https://example.org:8443/path?a=1&b=2#top"));

        for bad in [
            "https://evil.com&calc.exe",
            "https://evil.com/a\"b",
            "https://evil.com/a'b",
            "https://evil.com/a`whoami`",
            "https://evil.com/a|calc",
            "https://evil.com/a%0d%0aSet-Cookie:x",
            "https://evil.com/a%00b",
            "https://evil.com/a>b",
            "https://user:pass@example.com/",
            "http://example.com/",
            "file:///etc/passwd",
            "https://-bad.example.com/",
            "https://a..b.com/",
            "https://example.com/a b",
        ] {
            assert!(
                !is_safe_external_https_url(bad),
                "expected rejection for external URL: {bad}"
            );
        }

        let mut m = LnsBrowser::default();
        let rejected: Value = serde_json::from_str(
            &m.open_external_url("https://evil.com&calc.exe".to_owned()),
        )
        .unwrap();
        assert_eq!(rejected["success"], false);

        // Verify production source code never shells out to `cmd` / `/C`
        let prod = include_str!("lib.rs")
            .split("mod tests {")
            .next()
            .unwrap_or("");
        assert!(!prod.contains(concat!("Command::new(", "\"cmd\")")));
    }

    #[test]
    fn security_finding11_storage_downloads_force_private_and_never_advertise() {
        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: None,
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::unconfigured(),
            allowed_cache_roots: Vec::new(),
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };
        let cid = "z4W2jPrivacyTest00000000000000000000000000000000".to_owned();

        // Even if caller passes advertise="true", Rust forces advertise=false and defaults isPrivate=true
        let res: Value = serde_json::from_str(&m.storage_download_chunks(
            cid.clone(),
            "false".to_owned(),
            "65536".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        assert_eq!(res["success"], true);

        let last = TEST_LAST_STORAGE_CALL.with(|cell| cell.borrow().clone()).unwrap();
        assert_eq!(last.0, "downloadChunks");
        assert_eq!(last.1[3], true, "isPrivate must default to true");
        assert_eq!(last.1[4], false, "advertise must always be false for reader downloads");
    }

    #[test]
    fn security_finding14_and_15_no_rpc_config_no_tmp_cache_and_confined_cache_dir() {
        // Finding 15: default_disk_cache with empty env must NOT fall back to /tmp
        let mut unconf = default_disk_cache(&CacheLocationEnv::default());
        let sample = b"hello";
        let sha = sha256_hex(sample);
        assert!(unconf.put_verified(sample, &sha, AssetKind::Blob, None).is_err());

        let unique = format!(
            "lns-f15-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let root = std::env::temp_dir().join(unique);
        let inst_dir = root
            .join("module_data")
            .join("lns_browser_core")
            .join("inst-1");
        let os_cache_root = root.join("Library").join("Caches");
        fs::create_dir_all(&inst_dir).unwrap();
        fs::create_dir_all(&os_cache_root).unwrap();

        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(root.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::unconfigured(),
            allowed_cache_roots: vec![inst_dir.clone(), os_cache_root.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // Finding 14: config_get has no rpc_url
        let cfg: Value = serde_json::from_str(&m.config_get()).unwrap();
        assert!(cfg["value"].get("rpc_url").is_none());

        // Finding 15 & Basecamp 0.4.1: cache_set_dir rejects arbitrary dirs and plugin/module install dirs
        let evil_dir: Value = serde_json::from_str(
            &m.cache_set_dir(std::env::temp_dir().join("arbitrary-dir").to_string_lossy().into_owned()),
        )
        .unwrap();
        assert_eq!(evil_dir["success"], false);

        let plugin_dir: Value = serde_json::from_str(
            &m.cache_set_dir(
                root.join("plugins")
                    .join("lns_browser")
                    .join("cache")
                    .to_string_lossy()
                    .into_owned(),
            ),
        )
        .unwrap();
        assert_eq!(plugin_dir["success"], false);

        let module_dir: Value = serde_json::from_str(
            &m.cache_set_dir(
                root.join("modules")
                    .join("lns_browser_core")
                    .join("cache")
                    .to_string_lossy()
                    .into_owned(),
            ),
        )
        .unwrap();
        assert_eq!(module_dir["success"], false);

        // Accepts per-instance module_data cache dir and OS cache dir
        let good_cache = inst_dir.join("cache");
        let ok_dir: Value = serde_json::from_str(
            &m.cache_set_dir(good_cache.to_string_lossy().into_owned()),
        )
        .unwrap();
        assert_eq!(ok_dir["success"], true);

        let good_os_cache = os_cache_root
            .join(crate::cache::MACOS_CACHE_APP_ID)
            .join("lns_browser");
        let ok_os_dir: Value = serde_json::from_str(
            &m.cache_set_dir(good_os_cache.to_string_lossy().into_owned()),
        )
        .unwrap();
        assert_eq!(ok_os_dir["success"], true);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn basecamp_041_cache_root_uses_module_data_never_install_dir_and_ignores_legacy_plugin_cache() {
        let unique = format!(
            "lns-041-cache-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base = std::env::temp_dir().join(unique);
        let user_dir = base.join("LogosBasecamp");
        let plugin_install = user_dir.join("plugins").join("lns_browser");
        let legacy_cache = plugin_install.join("cache");
        let module_data_inst = user_dir
            .join("module_data")
            .join("lns_browser_core")
            .join("inst-041");
        let home_dir = base.join("home");
        fs::create_dir_all(&legacy_cache).unwrap();
        fs::create_dir_all(&module_data_inst).unwrap();
        fs::create_dir_all(&home_dir).unwrap();

        let png = [
            0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        ];
        let png_sha = sha256_hex(&png);
        let legacy_file = legacy_cache.join(format!("{png_sha}.png"));
        fs::write(&legacy_file, &png).unwrap();

        let cache_env = CacheLocationEnv {
            instance_persistence_path: Some(module_data_inst.clone()),
            home: Some(home_dir.clone()),
            xdg_cache_home: None,
            local_app_data: None,
        };
        let disk_cache = default_disk_cache(&cache_env);
        let allowed_cache_roots = default_allowed_cache_roots(&cache_env);
        let chosen_root = disk_cache.root_dir().expect("cache root configured").to_path_buf();
        let canon_plugin_install = fs::canonicalize(&plugin_install).unwrap();
        assert!(!chosen_root.starts_with(&plugin_install));
        assert!(!chosen_root.starts_with(&canon_plugin_install));
        assert!(!crate::cache::is_inside_install_dir(&chosen_root));
        assert!(chosen_root.starts_with(fs::canonicalize(&module_data_inst).unwrap()));

        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(base.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache,
            allowed_cache_roots,
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // Legacy plugins/lns_browser/cache must NOT be read and must NOT be deleted
        let legacy_lookup: Value = serde_json::from_str(&m.cache_get_verified(
            "z4W2jLegacyCid000000000000000000000000000000000".to_owned(),
            png_sha.clone(),
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(legacy_lookup["value"]["hit"], false);
        assert!(legacy_file.exists());

        // An older QML build attempting cache_set_dir("<user dir>/plugins/lns_browser/cache") is refused
        let refused: Value = serde_json::from_str(
            &m.cache_set_dir(legacy_cache.to_string_lossy().into_owned()),
        )
        .unwrap();
        assert_eq!(refused["success"], false);
        assert_eq!(m.disk_cache.root_dir(), Some(chosen_root.as_path()));

        // Writing a verified asset writes only inside module_data, never inside plugins/lns_browser
        let put_res: Value = serde_json::from_str(&m.cache_put_verified(
            "z4W2jNewCid000000000000000000000000000000000000".to_owned(),
            base64_encode(&png),
            png_sha.clone(),
            "image".to_owned(),
        ))
        .unwrap();
        assert_eq!(put_res["success"], true);
        let new_file = chosen_root.join(format!("{png_sha}.png"));
        assert!(new_file.is_file());
        assert!(!new_file.starts_with(&plugin_install));
        assert!(!new_file.starts_with(&canon_plugin_install));
        assert!(legacy_file.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn security_round2_staged_downloads_never_touch_downloads_before_sha256_and_bidi_rejected() {
        let unique = format!(
            "lns-r2-stage-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base = std::env::temp_dir().join(unique);
        let dl_dir = base.join("Downloads");
        let cache_dir = base.join("lns_browser").join("cache");
        fs::create_dir_all(&dl_dir).unwrap();
        fs::create_dir_all(&cache_dir).unwrap();

        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(base.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::new(&cache_dir).unwrap(),
            allowed_cache_roots: vec![base.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // 1. New 7: BiDi/RLO filenames are strictly rejected & storage_download_to_url is gone
        assert!(validate_download_filename("Report_\u{202E}fdp.command").is_err());
        assert!(validate_download_filename("file\u{2066}pdf\u{2069}.exe").is_err());
        assert!(validate_download_filename("\u{FEFF}a.lgx").is_err());
        let prod = include_str!("lib.rs")
            .split("mod tests {")
            .next()
            .unwrap_or("");
        assert!(!prod.contains("fn storage_download_to_url"));

        // 2. New 1: Basecamp download stages inside plugin cache, NOT ~/Downloads
        let payload1 = b"VERIFIED-PAYLOAD-ONE";
        let sha1 = sha256_hex(payload1);
        let payload2 = b"VERIFIED-PAYLOAD-TWO";
        let sha2 = sha256_hex(payload2);
        let cid1 = "z4W2jStagedOne0000000000000000000000000000000000";
        let cid2 = "z4W2jStagedTwo0000000000000000000000000000000000";

        let s1 = m
            .download_verified_file_in_dir(cid1, &sha1, "one.lgx", &dl_dir, true)
            .unwrap();
        let save_id_1 = s1["save_id"].as_str().unwrap().to_owned();
        let call1 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        assert_eq!(call1.0, "downloadToUrl");
        let staged_path_1 = PathBuf::from(call1.1[1].as_str().unwrap());
        assert!(staged_path_1.starts_with(fs::canonicalize(&cache_dir).unwrap()));
        assert!(!staged_path_1.starts_with(fs::canonicalize(&dl_dir).unwrap()));

        // Starting a second concurrent download creates a second save_id without overwriting save_id_1
        let s2 = m
            .download_verified_file_in_dir(cid2, &sha2, "two.lgx", &dl_dir, true)
            .unwrap();
        let save_id_2 = s2["save_id"].as_str().unwrap().to_owned();
        assert_ne!(save_id_1, save_id_2);
        let call2 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let staged_path_2 = PathBuf::from(call2.1[1].as_str().unwrap());
        assert_ne!(staged_path_1, staged_path_2);

        // Downloads folder is STILL completely empty!
        assert_eq!(fs::read_dir(&dl_dir).unwrap().count(), 0);

        // 3. Tampered bytes in staging_1 fail verification, delete staging_1, and leave ~/Downloads empty
        fs::write(&staged_path_1, b"TAMPERED-MALWARE").unwrap();
        let mismatch = m.finalize_staged_download_in_dir(&save_id_1, &sha1, &dl_dir);
        assert!(mismatch.is_err());
        assert!(mismatch.unwrap_err().contains("SHA-256 mismatch"));
        assert!(!staged_path_1.exists(), "tampered staging file must be deleted");
        assert!(!dl_dir.join("one.lgx").exists(), "nothing left in Downloads on mismatch");

        // 4. Valid bytes in staging_2 pass verification and move cleanly into ~/Downloads
        fs::write(&staged_path_2, payload2).unwrap();
        let ok2 = m
            .finalize_staged_download_in_dir(&save_id_2, &sha2, &dl_dir)
            .unwrap();
        assert_eq!(ok2["verified"], true);
        assert_eq!(ok2["sha256"], sha2);
        assert!(!staged_path_2.exists(), "staging file must be moved/removed");
        assert_eq!(fs::read(dl_dir.join("two.lgx")).unwrap(), payload2);

        // 5. Aborting a staged download (timeout/error) deletes staging file and leaves nothing in Downloads
        let s3 = m
            .download_verified_file_in_dir(cid1, &sha1, "three.lgx", &dl_dir, true)
            .unwrap();
        let save_id_3 = s3["save_id"].as_str().unwrap().to_owned();
        let call3 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let staged_path_3 = PathBuf::from(call3.1[1].as_str().unwrap());
        fs::write(&staged_path_3, b"PARTIAL-BYTES").unwrap();
        m.abort_staged_download_inner(&save_id_3).unwrap();
        assert!(!staged_path_3.exists());
        assert!(!dl_dir.join("three.lgx").exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn security_round2_page_image_pixel_cap_svg_budget_chunks_and_no_stderr_logging() {
        let unique = format!(
            "lns-r2-budget-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base = std::env::temp_dir().join(unique);
        let cache_dir = base.join("lns_browser").join("cache");
        fs::create_dir_all(&cache_dir).unwrap();

        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(base.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::new(&cache_dir).unwrap(),
            allowed_cache_roots: vec![base.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // 1. New 4: 8 distinct 4096x4096 PNGs (16 MP each = 128 MP > 64 MP page cap)
        // Only at most 4 (64 MP) may be materialized with file_url; doc.truncated must be true.
        let mut html = String::from("<!doctype html><html><body>");
        for i in 0u8..8 {
            let mut png = vec![
                0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
                0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            ];
            png.extend_from_slice(&4096u32.to_be_bytes());
            png.extend_from_slice(&4096u32.to_be_bytes());
            png.push(i); // distinct bytes & SHA-256
            let uri = format!("data:image/png;base64,{}", base64_encode(&png));
            html.push_str(&format!(r#"<img src="{uri}">"#));
        }
        html.push_str("</body></html>");

        let raw = m.render_static_page(
            html,
            "{}".to_owned(),
            "lns://demo".to_owned(),
            "/".to_owned(),
            "960".to_owned(),
            "light".to_owned(),
        );
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["success"], true);
        assert_eq!(parsed["value"]["truncated"], true);
        let mut materialized = 0usize;
        for ch in parsed["value"]["root"]["children"].as_array().unwrap() {
            if ch["kind"] == "image" && ch["file_url"].is_string() {
                materialized += 1;
            }
        }
        assert_eq!(
            materialized, 4,
            "page image pixel budget (64 MP) must allow at most 4x 16 MP images, got {materialized}"
        );

        // 2. Native chunked base64 verification (`cache_put_verified_chunks`) verifies split chunks & rejects hostile font
        let ok_ttf = crate::cache::build_minimal_sfnt_ttf_for_test("ChunkedSiteFont");
        let mid = ok_ttf.len() / 2;
        let chunks = json!([base64_encode(&ok_ttf[..mid]), base64_encode(&ok_ttf[mid..])]).to_string();
        let sha_ok = sha256_hex(&ok_ttf);
        let put_font: Value = serde_json::from_str(
            &m.cache_put_verified_chunks(chunks, sha_ok.clone(), "font".to_owned()),
        )
        .unwrap();
        assert_eq!(put_font["success"], true);
        assert_eq!(
            put_font["value"]["private_family"].as_str(),
            Some(format!("lns-{}", &sha_ok[..12]).as_str())
        );

        let evil_ttf = crate::cache::build_minimal_sfnt_ttf_for_test("Menlo");
        let evil_chunks = json!([base64_encode(&evil_ttf)]).to_string();
        let put_evil: Value = serde_json::from_str(
            &m.cache_put_verified_chunks(evil_chunks, sha256_hex(&evil_ttf), "font".to_owned()),
        )
        .unwrap();
        assert_eq!(put_evil["success"], false);

        // 3. New 6: Full render_static_page (render + materialize + to_json + serde_json::to_string) at MAX_DEPTH on a 1 MiB stack
        let cache_dir2 = cache_dir.clone();
        let base2 = base.clone();
        let handle = std::thread::Builder::new()
            .name("r2-small-stack-core".to_owned())
            .stack_size(1024 * 1024)
            .spawn(move || {
                let mut m2 = LnsBrowser {
                    storage_api: String::new(),
                    storage_peers: Vec::new(),
            use_default_seed_peer: true,
                    page_text_percent: 100,
                    reduce_motion: false,
                    more_contrast: false,
                    private_only: false,
                    network: String::new(),
                    config_path: Some(base2.join("config.json")),
                    folder_cache: HashMap::new(),
                    disk_cache: VerifiedDiskCache::new(&cache_dir2).unwrap(),
                    allowed_cache_roots: vec![base2],
                    max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
                    save_seq: 0,
                };
                let deep = format!(
                    "<!doctype html><html><body>{}<p>deep-ok</p>{}</body></html>",
                    "<div>".repeat(70),
                    "</div>".repeat(70)
                );
                let out = m2.render_static_page(
                    deep,
                    "{}".to_owned(),
                    "lns://demo".to_owned(),
                    "/".to_owned(),
                    "960".to_owned(),
                    "light".to_owned(),
                );
                // Not re-parsed with serde_json: its default 128-level recursion limit is below
                // the nesting of this tree. QML reads it with JSON.parse, which has no such limit.
                assert!(out.contains("\"success\":true"), "render failed: {}", &out[..out.len().min(300)]);
                assert!(out.contains("deep-ok"));
            })
            .unwrap();
        handle.join().expect("render_static_page must not overflow small stack at MAX_DEPTH");

        // 4. Item 9: Zero `eprintln!` calls anywhere in production Rust source files
        for (name, src) in [
            ("lib.rs", include_str!("lib.rs")),
            ("cache.rs", include_str!("cache.rs")),
            ("lez_chunk.rs", include_str!("lez_chunk.rs")),
            ("links.rs", include_str!("links.rs")),
            ("sanitize.rs", include_str!("sanitize.rs")),
            ("static_render.rs", include_str!("static_render.rs")),
            ("storage.rs", include_str!("storage.rs")),
        ] {
            let prod_part = src.split("mod tests {").next().unwrap_or(src);
            assert!(
                !prod_part.contains("eprintln!"),
                "production file {name} must not log to stderr via eprintln!"
            );
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn ui_round_avatar_cache_history_remove_and_favorites_seeded_persistence() {
        let unique = format!(
            "lns-ui-round-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base = std::env::temp_dir().join(unique);
        let cache_dir = base.join("lns_browser").join("cache");
        fs::create_dir_all(&cache_dir).unwrap();

        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(base.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::new(&cache_dir).unwrap(),
            allowed_cache_roots: vec![base.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // 1. Valid small PNG avatar caches to file:// URL and is remembered per name
        let small_png = [
            0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x10,
        ];
        let png_uri = format!("data:image/png;base64,{}", base64_encode(&small_png));
        let ok_av: Value = serde_json::from_str(
            &m.cache_avatar_data_url("nameswallet".to_owned(), png_uri),
        )
        .unwrap();
        assert_eq!(ok_av["success"], true);
        let file_url = ok_av["value"]["file_url"].as_str().unwrap();
        assert!(file_url.starts_with("file://"));
        assert!(file_url.ends_with(".png"));

        // Remembered across reads in browser_state_get (without another lookup)
        let st1: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st1["value"]["avatar_urls"]["nameswallet"], file_url);
        assert_eq!(st1["value"]["favorites_seeded"], false);

        // 2. Oversize, wrong type, bad base64, and >256x256 dimensions are refused
        let mut oversize = small_png.to_vec();
        oversize.resize(10 * 1024, 1);
        let oversize_uri = format!("data:image/png;base64,{}", base64_encode(&oversize));
        assert_eq!(
            serde_json::from_str::<Value>(&m.cache_avatar_data_url("big".to_owned(), oversize_uri))
                .unwrap()["success"],
            false
        );
        assert_eq!(
            serde_json::from_str::<Value>(&m.cache_avatar_data_url(
                "svg".to_owned(),
                format!("data:image/svg+xml;base64,{}", base64_encode(b"<svg/>"))
            ))
            .unwrap()["success"],
            false
        );
        assert_eq!(
            serde_json::from_str::<Value>(&m.cache_avatar_data_url(
                "badb64".to_owned(),
                "data:image/png;base64,not-valid!!!".to_owned()
            ))
            .unwrap()["success"],
            false
        );
        let mut huge_dims = vec![
            0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
        ];
        huge_dims.extend_from_slice(&512u32.to_be_bytes());
        huge_dims.extend_from_slice(&512u32.to_be_bytes());
        assert_eq!(
            serde_json::from_str::<Value>(&m.cache_avatar_data_url(
                "huge".to_owned(),
                format!("data:image/png;base64,{}", base64_encode(&huge_dims))
            ))
            .unwrap()["success"],
            false
        );

        // 3. Clearing an avatar removes it from remembered avatar_urls
        let _ = m.browser_state_set(json!({ "clear_avatar_name": "nameswallet", "favorites_seeded": true }).to_string());
        let st2: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st2["value"]["favorites_seeded"], true);
        assert!(st2["value"]["avatar_urls"].get("nameswallet").is_none());

        // 4. history_remove deletes only the requested entry
        let _ = m.history_add(json!({ "url": "lns://nameswallet", "title": "NW", "name": "nameswallet", "visited_at": 1000 }).to_string());
        let _ = m.history_add(json!({ "url": "lns://helloworld", "title": "HW", "name": "helloworld", "visited_at": 2000 }).to_string());
        let after_rm: Value = serde_json::from_str(&m.history_remove("lns://nameswallet".to_owned())).unwrap();
        assert_eq!(after_rm["success"], true);
        let arr = after_rm["value"].as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["url"], "lns://helloworld");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn storage_round_default_seed_peer_timeouts_and_last_verified_sites_persistence() {
        let unique = format!(
            "lns-storage-round-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base = std::env::temp_dir().join(unique);
        let cache_dir = base.join("lns_browser").join("cache");
        fs::create_dir_all(&cache_dir).unwrap();

        let mut m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(base.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::new(&cache_dir).unwrap(),
            allowed_cache_roots: vec![base.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::unconfigured(),
            save_seq: 0,
        };

        // 1. Default seed peer is used when storage_peers setting is empty
        let cfg1: Value = serde_json::from_str(&m.config_get()).unwrap();
        assert_eq!(cfg1["success"], true);
        assert_eq!(cfg1["value"]["storage_peers_text"], "");
        assert_eq!(cfg1["value"]["using_default_storage_peers"], true);
        assert_eq!(
            cfg1["value"]["effective_storage_peers"],
            json!([DEFAULT_STORAGE_SEED_PEER])
        );
        assert!(DEFAULT_STORAGE_SEED_PEER.contains("16Uiu2HAmV94WU11PJqTHQJ5zaMmo4phh8M6ZQkEnBmSE2xE2uJio"));
        assert!(DEFAULT_STORAGE_SEED_PEER.contains("/dns4/seed.lnsweb.online/tcp/8173"));
        assert!(!DEFAULT_STORAGE_SEED_PEER.contains("/ip4/"), "the seed peer is named by host, never by IP");

        // 2. User's own peer list completely replaces the default seed peer
        let custom_peer =
            "16Uiu2HAmCustomPeer000000000000000000000000000000000 /ip4/10.0.0.5/tcp/8070";
        let cfg2: Value = serde_json::from_str(&m.config_set(
            json!({ "storage_peers_text": custom_peer }).to_string(),
        ))
        .unwrap();
        assert_eq!(cfg2["success"], true);
        assert_eq!(cfg2["value"]["using_default_storage_peers"], false);
        assert_eq!(cfg2["value"]["effective_storage_peers"], json!([custom_peer]));

        // Clearing the user's list reverts to the built-in default seed peer
        let cfg3: Value = serde_json::from_str(&m.config_set(
            json!({ "storage_peers_text": "" }).to_string(),
        ))
        .unwrap();
        assert_eq!(cfg3["value"]["using_default_storage_peers"], true);
        assert_eq!(
            cfg3["value"]["effective_storage_peers"],
            json!([DEFAULT_STORAGE_SEED_PEER])
        );

        // 3. Storage download calls use 60s timeout (not 15s)
        assert_eq!(storage_method_timeout_secs("downloadChunks"), 60);
        assert_eq!(storage_method_timeout_secs("downloadToUrl"), 60);
        assert_eq!(storage_method_timeout_secs("connect"), 15);

        // 4. last_verified_sites persists valid SHA-256-pinned site roots and rejects unpinned/invalid records
        let valid_sha = "a".repeat(64);
        let valid_cid = "z4W2jVerifiedRoot0000000000000000000000000000000";
        let _ = m.browser_state_set(
            json!({
                "record_verified_site": {
                    "name": "nameswallet",
                    "root_cid": valid_cid,
                    "root_sha256": valid_sha.to_uppercase(),
                    "mode": "links",
                    "site_type": "links",
                    "verified_at": 1700001234
                }
            })
            .to_string(),
        );
        // Unpinned (missing/invalid SHA-256) record must be rejected
        let _ = m.browser_state_set(
            json!({
                "record_verified_site": {
                    "name": "unpinned",
                    "root_cid": valid_cid,
                    "root_sha256": "",
                    "mode": "links",
                    "verified_at": 1700001235
                }
            })
            .to_string(),
        );
        let st: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st["value"]["last_verified_sites"]["nameswallet"]["root_cid"], valid_cid);
        assert_eq!(st["value"]["last_verified_sites"]["nameswallet"]["root_sha256"], valid_sha);
        assert_eq!(st["value"]["last_verified_sites"]["nameswallet"]["mode"], "links");
        assert_eq!(st["value"]["last_verified_sites"]["nameswallet"]["verified_at"], 1700001234);
        assert!(st["value"]["last_verified_sites"].get("unpinned").is_none());

        let _ = fs::remove_dir_all(&base);
    }

    fn round3_test_browser(tag: &str) -> (LnsBrowser, PathBuf) {
        let unique = format!(
            "lns-round3-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let base = std::env::temp_dir().join(unique);
        let cache_dir = base.join("lns_browser").join("cache");
        fs::create_dir_all(&cache_dir).unwrap();
        let m = LnsBrowser {
            storage_api: String::new(),
            storage_peers: Vec::new(),
            use_default_seed_peer: true,
            page_text_percent: 100,
            reduce_motion: false,
            more_contrast: false,
            private_only: false,
            network: String::new(),
            config_path: Some(base.join("config.json")),
            folder_cache: HashMap::new(),
            disk_cache: VerifiedDiskCache::new(&cache_dir).unwrap(),
            allowed_cache_roots: vec![base.clone()],
            max_media_mb: DEFAULT_MAX_MEDIA_MB,
            pending_saves: HashMap::new(),
            pending_media: HashMap::new(),
            media_seq: 0,
            media_tmp: media::MediaTemp::new(&base.join("media-tmp")).unwrap(),
            save_seq: 0,
        };
        (m, base)
    }

    fn round3_png(w: u8) -> String {
        let png = [
            0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, w, 0x00, 0x00, 0x00, 0x10,
        ];
        format!("data:image/png;base64,{}", base64_encode(&png))
    }

    #[test]
    fn round3_finding3_clear_history_purges_verified_sites_avatars_blobs_and_writes_0600_atomically() {
        let (mut m, base) = round3_test_browser("f3");
        let cid = "z4W2jVerifiedRoot0000000000000000000000000000000";

        // Favorite with an avatar, plus a visited non-favorite site with an avatar
        assert_eq!(
            serde_json::from_str::<Value>(&m.bookmarks_set(
                json!([{ "url": "lns://nameswallet", "title": "NW", "name": "nameswallet" }]).to_string()
            ))
            .unwrap()["success"],
            true
        );
        let fav_av: Value = serde_json::from_str(&m.cache_avatar_data_url("nameswallet".to_owned(), round3_png(0x10))).unwrap();
        let other_av: Value = serde_json::from_str(&m.cache_avatar_data_url("visited".to_owned(), round3_png(0x11))).unwrap();
        assert_eq!(fav_av["success"], true);
        assert_eq!(other_av["success"], true);
        for name in ["nameswallet", "visited"] {
            let _ = m.browser_state_set(
                json!({ "record_verified_site": { "name": name, "root_cid": cid, "root_sha256": "c".repeat(64), "mode": "single", "verified_at": 1700000000 } })
                    .to_string(),
            );
        }
        // A cached site blob
        let blob = b"<!doctype html><p>visited site page</p>".to_vec();
        let blob_sha = sha256_hex(&blob);
        m.disk_cache.put_verified(&blob, &blob_sha, AssetKind::Blob, None).unwrap();
        assert!(matches!(m.disk_cache.get_verified(&blob_sha, None, AssetKind::Blob), CacheReadOutcome::Hit { .. }));
        let _ = m.history_add(json!({ "url": "lns://visited", "title": "V", "name": "visited", "visited_at": 10 }).to_string());

        // Clear history
        let cleared: Value = serde_json::from_str(&m.history_clear()).unwrap();
        assert_eq!(cleared["success"], true);
        assert_eq!(cleared["value"].as_array().unwrap().len(), 0);
        let st: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st["value"]["last_verified_sites"].as_object().unwrap().len(), 0, "last_verified_sites purged");
        assert!(st["value"]["avatar_urls"].get("visited").is_none(), "non-favorite avatar purged");
        assert_eq!(st["value"]["avatar_urls"]["nameswallet"], fav_av["value"]["file_url"], "favorite avatar kept");
        assert!(
            !matches!(m.disk_cache.get_verified(&blob_sha, None, AssetKind::Blob), CacheReadOutcome::Hit { .. }),
            "cached site blobs deleted"
        );

        // Removing the LAST History entry of a name forgets that name's record (not before)
        let _ = m.browser_state_set(
            json!({ "record_verified_site": { "name": "visited", "root_cid": cid, "root_sha256": "d".repeat(64), "verified_at": 1 } }).to_string(),
        );
        let _ = m.history_add(json!({ "url": "lns://visited", "title": "V", "visited_at": 11 }).to_string());
        let _ = m.history_add(json!({ "url": "lns://visited/about", "title": "A", "visited_at": 12 }).to_string());
        let _ = m.history_remove("lns://visited".to_owned());
        let st1: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert!(st1["value"]["last_verified_sites"].get("visited").is_some(), "another entry for the name remains");
        let _ = m.history_remove("lns://visited/about".to_owned());
        let st2: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert!(st2["value"]["last_verified_sites"].get("visited").is_none());

        // Every state file is owner-only and no temp files are left behind
        let _ = m.config_set(json!({ "storage_peers_text": "" }).to_string());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for f in ["config.json", "bookmarks.json", "history.json", "state.json"] {
                let mode = fs::metadata(base.join(f)).unwrap().permissions().mode() & 0o777;
                assert_eq!(mode, 0o600, "{f} must be 0600, got {mode:o}");
            }
            let dir_mode = fs::metadata(&base).unwrap().permissions().mode() & 0o777;
            assert_eq!(dir_mode & 0o077, 0, "config dir must not be group/world accessible");
        }
        let leftovers: Vec<String> = fs::read_dir(&base)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "temp files left: {leftovers:?}");

        // A symlinked state file is refused, its target untouched
        #[cfg(unix)]
        {
            let outside = base.join("outside.txt");
            fs::write(&outside, "keep").unwrap();
            let _ = fs::remove_file(base.join("history.json"));
            std::os::unix::fs::symlink(&outside, base.join("history.json")).unwrap();
            let res: Value = serde_json::from_str(&m.history_clear()).unwrap();
            assert_eq!(res["success"], false);
            assert_eq!(fs::read_to_string(&outside).unwrap(), "keep");
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn seed_host_dns_multiaddrs_are_resolved_before_the_dial() {
        use std::net::IpAddr;
        let v4: IpAddr = "203.0.113.7".parse().unwrap();
        let v6: IpAddr = "2001:db8::7".parse().unwrap();
        let fake = |host: &str| -> Result<Vec<IpAddr>, String> {
            match host {
                "seed.lnsweb.online" => Ok(vec![v4, v6]),
                "v6only.example" => Ok(vec![v6]),
                _ => Err("not found".to_owned()),
            }
        };
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();

        // The built-in seed peer: /dns4 keeps only IPv4, the rest of the address is kept.
        let seed_addr = DEFAULT_STORAGE_SEED_PEER.split_whitespace().nth(1).unwrap();
        assert_eq!(
            resolve_storage_multiaddrs(&s(&[seed_addr]), fake).unwrap(),
            s(&["/ip4/203.0.113.7/tcp/8173"])
        );
        // /dns gives both families, /dns6 only IPv6; a /p2p suffix stays on.
        assert_eq!(
            resolve_storage_multiaddrs(&s(&["/dns/seed.lnsweb.online/tcp/1/p2p/16Uiu2HAmX"]), fake).unwrap(),
            s(&["/ip4/203.0.113.7/tcp/1/p2p/16Uiu2HAmX", "/ip6/2001:db8::7/tcp/1/p2p/16Uiu2HAmX"])
        );
        assert_eq!(
            resolve_storage_multiaddrs(&s(&["/dns6/SEED.lnsweb.online/udp/9"]), fake).unwrap(),
            s(&["/ip6/2001:db8::7/udp/9"])
        );
        // IP addresses pass through untouched (and the resolver is not asked).
        let mut asked = 0;
        assert_eq!(
            resolve_storage_multiaddrs(&s(&["/ip4/10.0.0.5/tcp/8070", "/ip4/10.0.0.5/tcp/8070"]), |_| {
                asked += 1;
                Ok(vec![])
            })
            .unwrap(),
            s(&["/ip4/10.0.0.5/tcp/8070"])
        );
        assert_eq!(asked, 0);
        // One unresolvable host next to a good address: the good one is dialled.
        assert_eq!(
            resolve_storage_multiaddrs(&s(&["/dns4/nope.example/tcp/1", "/ip4/10.0.0.5/tcp/8070"]), fake).unwrap(),
            s(&["/ip4/10.0.0.5/tcp/8070"])
        );
        // Nothing left to dial: a clear error, never a fallback IP.
        let e = resolve_storage_multiaddrs(&s(&["/dns4/nope.example/tcp/1"]), fake).unwrap_err();
        assert!(e.contains("could not look up `nope.example`"), "{e}");
        let e = resolve_storage_multiaddrs(&s(&["/dns4/v6only.example/tcp/1"]), fake).unwrap_err();
        assert!(e.contains("has no IPv4 address"), "{e}");
        // Not a DNS multiaddr (bad host): passed on as is, Storage refuses it as before.
        assert_eq!(parse_dns_multiaddr("/dns4/bad_host!/tcp/1"), None);
        assert_eq!(parse_dns_multiaddr("/dns4//tcp/1"), None);
        assert_eq!(parse_dns_multiaddr("/ip4/1.2.3.4/tcp/1"), None);
        assert_eq!(
            parse_dns_multiaddr("/dns4/seed.lnsweb.online"),
            Some(DnsMultiaddr { host: "seed.lnsweb.online".into(), want_v6: Some(false), rest: String::new() })
        );
    }

    #[test]
    fn round3_finding4_builtin_seed_peer_toggle_defaults_on_and_persists() {
        let (mut m, base) = round3_test_browser("f4");
        let cfg0: Value = serde_json::from_str(&m.config_get()).unwrap();
        assert_eq!(cfg0["value"]["use_default_seed_peer"], true, "on by default");
        assert_eq!(cfg0["value"]["effective_storage_peers"], json!([DEFAULT_STORAGE_SEED_PEER]));
        assert!(cfg0["value"]["default_seed_peer_note"]
            .as_str()
            .unwrap()
            .contains("which files you fetch from Logos Storage"));
        assert!(cfg0["value"]["default_seed_peer_note"].as_str().unwrap().contains("seed.lnsweb.online"));

        let off: Value = serde_json::from_str(&m.config_set(json!({ "use_default_seed_peer": false }).to_string())).unwrap();
        assert_eq!(off["success"], true);
        assert_eq!(off["value"]["use_default_seed_peer"], false);
        assert_eq!(off["value"]["using_default_storage_peers"], false);
        assert_eq!(off["value"]["effective_storage_peers"], json!([]), "no seed peer when switched off");

        // Persisted: a fresh instance reading the same config keeps it off
        let (mut fresh, other_base) = round3_test_browser("f4b");
        fresh.config_path = m.config_path.clone();
        fresh.load_config_from_disk();
        assert!(!fresh.use_default_seed_peer);

        // Own peers are still used with the seed off; turning it back on restores the default
        let custom = "16Uiu2HAmCustomPeer000000000000000000000000000000000 /ip4/10.0.0.5/tcp/8070";
        let c: Value = serde_json::from_str(&m.config_set(json!({ "storage_peers_text": custom }).to_string())).unwrap();
        assert_eq!(c["value"]["effective_storage_peers"], json!([custom]));
        let on: Value = serde_json::from_str(
            &m.config_set(json!({ "storage_peers_text": "", "use_default_seed_peer": true }).to_string()),
        )
        .unwrap();
        assert_eq!(on["value"]["effective_storage_peers"], json!([DEFAULT_STORAGE_SEED_PEER]));
        assert_eq!(effective_storage_peers(&[], false), (Vec::<String>::new(), false));

        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&other_base);
    }

    #[test]
    fn a11y_module_render_keeps_new_fields_and_reads_media_prefs() {
        let (mut m, base) = round3_test_browser("a11yr");
        let html = r##"<!doctype html><html><head><style>
            .skip { position: absolute; left: -9999px; }
            p { color: #111111; }
            @media (prefers-contrast: more) { p { color: #000000; } }
          </style></head><body>
          <a class="skip" href="#main">Skip to content</a>
          <p>Price <span class="skip">in dollars</span> 5</p>
          <img src="https://elsewhere.example/x.png" alt="Harbor">
          <img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" alt="Dot">
          <table><caption>Hours</caption><tr><td>Mon</td></tr></table>
          <main id="main"><p>Body</p></main>
        </body></html>"##;
        let render = |m: &mut LnsBrowser, scheme: &str| -> Value {
            let raw = m.render_static_page(html.to_owned(), "{}".to_owned(), "lns://demo".to_owned(), "/".to_owned(), "900".to_owned(), scheme.to_owned());
            let v: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(v["success"], true);
            v["value"].clone()
        };
        let doc = render(&mut m, "light");
        let s = doc.to_string();
        assert!(s.contains("\"sr_only\":true") && s.contains("\"anchor_id\":\"main\"") && s.contains("\"caption\"") && s.contains("\"blocked\":true"),
            "module output keeps the new fields: {s}");
        assert!(s.contains("\"href\":\"#main\""));
        assert!(!s.contains("elsewhere.example"));
        let kids = doc["root"]["children"].as_array().unwrap();
        let p = kids.iter().find(|k| k["tag"] == "p").unwrap();
        assert_eq!(p["style"]["color"], "#111111");
        assert!(p["runs"].as_array().unwrap().iter().any(|r| r["sr_only"] == true), "run-level sr_only survives");
        let imgs: Vec<&Value> = kids.iter().filter(|k| k["kind"] == "image").collect();
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0]["blocked"], true);
        assert!(imgs[0]["file_url"].is_null() && imgs[0]["data_uri"].is_null());
        assert!(imgs[1]["blocked"].is_null(), "the inline data: image is a normal image");
        // contrast preference arrives through the color_scheme parameter; the scheme itself is unchanged
        let more = render(&mut m, "light;contrast=more");
        let p2 = more["root"]["children"].as_array().unwrap().iter().find(|k| k["tag"] == "p").unwrap().clone();
        assert_eq!(p2["style"]["color"], "#000000");
        assert_eq!(more["color_scheme"], "light");
        let dark = render(&mut m, "dark;contrast=more");
        assert_eq!(dark["color_scheme"], "dark");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a11y_page_text_size_setting_is_clamped_and_persists() {
        let (mut m, base) = round3_test_browser("pts");
        let cfg0: Value = serde_json::from_str(&m.config_get()).unwrap();
        assert_eq!(cfg0["value"]["page_text_percent"], 100, "100% by default");
        let v: Value = serde_json::from_str(&m.config_set(json!({ "page_text_percent": 137 }).to_string())).unwrap();
        assert_eq!(v["value"]["page_text_percent"], 140, "steps of 10");
        assert_eq!(v["value"]["use_default_seed_peer"], true, "other settings untouched");
        let big: Value = serde_json::from_str(&m.config_set(json!({ "page_text_percent": 900 }).to_string())).unwrap();
        assert_eq!(big["value"]["page_text_percent"], 200);
        let small: Value = serde_json::from_str(&m.config_set(json!({ "page_text_percent": 10 }).to_string())).unwrap();
        assert_eq!(small["value"]["page_text_percent"], 80);
        let _ = m.config_set(json!({ "page_text_percent": 150 }).to_string());
        let (mut fresh, other_base) = round3_test_browser("ptsb");
        fresh.config_path = m.config_path.clone();
        fresh.load_config_from_disk();
        assert_eq!(fresh.page_text_percent, 150, "saved in the config file");
        // A setting change that does not mention it keeps it
        let _ = m.config_set(json!({ "use_default_seed_peer": false }).to_string());
        assert_eq!(m.page_text_percent, 150);
        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&other_base);
    }

    #[test]
    fn a11y_reduce_motion_and_more_contrast_settings_persist() {
        let (mut m, base) = round3_test_browser("rmc");
        let cfg0: Value = serde_json::from_str(&m.config_get()).unwrap();
        assert_eq!(cfg0["value"]["reduce_motion"], false, "off by default");
        assert_eq!(cfg0["value"]["more_contrast"], false, "off by default");
        let v: Value = serde_json::from_str(&m.config_set(json!({ "reduce_motion": true }).to_string())).unwrap();
        assert_eq!(v["value"]["reduce_motion"], true);
        assert_eq!(v["value"]["more_contrast"], false, "other settings untouched");
        let v: Value = serde_json::from_str(&m.config_set(json!({ "more_contrast": true }).to_string())).unwrap();
        assert_eq!(v["value"]["more_contrast"], true);
        assert_eq!(v["value"]["reduce_motion"], true);
        // Not a bool: ignored
        let v: Value = serde_json::from_str(&m.config_set(json!({ "reduce_motion": "yes" }).to_string())).unwrap();
        assert_eq!(v["value"]["reduce_motion"], true);
        let (mut fresh, other_base) = round3_test_browser("rmcb");
        fresh.config_path = m.config_path.clone();
        fresh.load_config_from_disk();
        assert!(fresh.reduce_motion && fresh.more_contrast, "saved in the config file");
        let _ = m.config_set(json!({ "page_text_percent": 120 }).to_string());
        assert!(m.reduce_motion && m.more_contrast, "a change that does not mention them keeps them");
        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&other_base);
    }

    #[test]
    fn round3_finding5_bidi_stripped_from_titles_and_stored_urls_validated() {
        let rlo = "Bank \u{202E}fdp.exe\u{2066}x\u{2069}\u{200F}\u{7} Login";
        let clean = "Bank fdp.exex Login";
        assert_eq!(clean_display_text(rlo, 200), clean);
        assert_eq!(clean_display_text(&"a".repeat(300), 200).chars().count(), 200);
        assert!(crate::links::parse_url("lns://site/\u{202E}x").is_err(), "navigation refuses BiDi in URLs");
        assert!(crate::links::parse_url("lns://site/\u{2066}x\u{2069}").is_err());
        // Stored canonical URLs match the QML (logic.mjs parseUrl) canonical form, so the
        // Favorites star and history_remove keep matching (same expectations as the JS side).
        for (input, want) in [
            ("lns://Site/About/", "lns://site/About/"),
            ("lns://site/A%20b", "lns://site/A%20b"),
            ("lns://site.lez/x", "lns://site/x"),
            ("lns://site/p?q=1", "lns://site/p"),
            ("lns://site/a/../b", "lns://site/b"),
            ("lns://Blog.Alice/Page.html?v=1#top", "lns://blog.alice/Page.html"),
            ("lns://blog.alice", "lns://blog.alice"),
            ("lns://Docs.Jef.lez/about.html", "lns://docs.jef/about.html"),
            ("lns://Jef.lez/about.html", "lns://jef/about.html"),
            ("cid://zAbcdef12345678/x/", "cid://zAbcdef12345678/x/"),
        ] {
            assert_eq!(sanitize_stored_url(input).as_deref(), Some(want), "canonical of {input}");
        }
        for bad in [
            "lns://a.b.c/page.html",
            "lns://a--b.alice",
            "lns://blog.a--b",
            "lns://.alice",
            "lns://alice.",
            "lns://-a.alice",
            "lns://a-.alice",
            "lns://a.-b",
            "lns://a.b-",
            "lns://.lez",
        ] {
            assert_eq!(sanitize_stored_url(bad), None, "must reject stored url {bad}");
        }

        // Every title source
        let html = format!("<html><head><title>{rlo}</title></head><body><p>x</p></body></html>");
        assert_eq!(sanitize_html(&html, "lns://site", "/").title.as_deref(), Some(clean));
        let md = format!("# {rlo}\n\ntext\n");
        assert_eq!(markdown_to_safe_html(&md, "lns://site", "/").title.as_deref(), Some(clean));
        let doc = render_static_html(&html, &HashMap::new(), &RenderOptions::default());
        assert_eq!(doc.title.as_deref(), Some(clean));
        let list = parse_links_list(
            "# lns-links/1\n# title Names \u{202E}Wallet\u{2066}x\u{2069}\nindex.html z4W2jHomeHtml00000000000000000000000000000000000\n",
        )
        .unwrap();
        assert_eq!(list.title.as_deref(), Some("Names Walletx"));

        let (mut m, base) = round3_test_browser("f5");
        // bookmarks_set keeps only valid lns:// / cid:// URLs and strips BiDi
        let saved: Value = serde_json::from_str(&m.bookmarks_set(
            json!([
                { "url": "javascript:alert(1)", "title": "x" },
                { "url": "lns://ok\u{202E}x", "title": "x" },
                { "url": "https://example.com", "title": "x" },
                { "url": "lns://Good/About", "title": rlo, "name": "good\u{202E}", "added_at": 5 },
                { "url": "lns://good/About", "title": "dup" }
            ])
            .to_string(),
        ))
        .unwrap();
        let arr = saved["value"].as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["url"], "lns://good/About");
        assert_eq!(arr[0]["title"], clean);
        assert_eq!(arr[0]["name"], "good");
        assert_eq!(arr[0]["added_at"], 5);

        // history_add validates the URL
        let bad: Value = serde_json::from_str(&m.history_add(json!({ "url": "file:///etc/passwd" }).to_string())).unwrap();
        assert_eq!(bad["success"], false);
        let good: Value = serde_json::from_str(&m.history_add(json!({ "url": "lns://site", "title": rlo, "visited_at": 7 }).to_string())).unwrap();
        assert_eq!(good["value"][0]["title"], clean);

        // Entries tampered on disk are re-validated on read
        fs::write(
            base.join("bookmarks.json"),
            json!([{ "url": "lns://a\u{202E}b" }, { "url": "lns://fine", "title": rlo }, 42]).to_string(),
        )
        .unwrap();
        fs::write(
            base.join("history.json"),
            json!([{ "url": "cid://bad cid" }, { "url": "lns://fine", "title": rlo, "visited_at": 3 }]).to_string(),
        )
        .unwrap();
        let bms: Value = serde_json::from_str(&m.bookmarks_get()).unwrap();
        assert_eq!(bms["value"].as_array().unwrap().len(), 1);
        assert_eq!(bms["value"][0]["title"], clean);
        let hist: Value = serde_json::from_str(&m.history_get()).unwrap();
        assert_eq!(hist["value"].as_array().unwrap().len(), 1);
        assert_eq!(hist["value"][0]["title"], clean);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn round3_finding7_orphaned_part_files_are_reaped_after_max_age() {
        let (mut m, base) = round3_test_browser("f7");
        assert!(crate::cache::STALE_PART_MAX_AGE >= std::time::Duration::from_secs(65));
        let root = m.disk_cache.root_dir().unwrap().to_path_buf();
        for f in ["dl-stage-1-1.part", "tmp-1-2.part", "other.part"] {
            fs::write(root.join(f), b"partial").unwrap();
        }
        let blob = b"kept verified blob".to_vec();
        let sha = sha256_hex(&blob);
        m.disk_cache.put_verified(&blob, &sha, AssetKind::Blob, None).unwrap();

        // Fresh files are left alone (an in-flight save is still writing)
        let now = std::time::SystemTime::now();
        assert_eq!(m.disk_cache.reap_stale_partials(now, crate::cache::STALE_PART_MAX_AGE), 0);
        // Once older than the max age, only the staging/temp `.part` files go
        let later = now + std::time::Duration::from_secs(16 * 60);
        assert_eq!(m.disk_cache.reap_stale_partials(later, crate::cache::STALE_PART_MAX_AGE), 2);
        assert!(!root.join("dl-stage-1-1.part").exists());
        assert!(!root.join("tmp-1-2.part").exists());
        assert!(root.join("other.part").exists());
        assert!(matches!(m.disk_cache.get_verified(&sha, None, AssetKind::Blob), CacheReadOutcome::Hit { .. }));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn round3_recheck1_new4_render_static_page_reports_inline_image_pixels_for_one_page_budget() {
        let (mut m, base) = round3_test_browser("px");
        let html = format!(
            "<html><body><img src=\"{}\" alt=\"a\"><p>x</p></body></html>",
            round3_png(0x10)
        );
        let out: Value = serde_json::from_str(&m.render_static_page(
            html,
            "{}".to_owned(),
            "lns://site".to_owned(),
            "/".to_owned(),
            "960".to_owned(),
            "light".to_owned(),
        ))
        .unwrap();
        assert_eq!(out["success"], true);
        assert_eq!(out["value"]["inline_image_pixels"], 16 * 16);
        let none: Value = serde_json::from_str(&m.render_static_page(
            "<p>no images</p>".to_owned(),
            "{}".to_owned(),
            "lns://site".to_owned(),
            "/".to_owned(),
            "960".to_owned(),
            "light".to_owned(),
        ))
        .unwrap();
        assert_eq!(none["value"]["inline_image_pixels"], 0);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn game_look_persists_per_game_and_refuses_bad_input() {
        let (mut m, base) = round3_test_browser("game-look");
        let st0: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st0["value"]["game_looks"], json!([]));
        fn set(m: &mut LnsBrowser, v: Value) -> Value {
            serde_json::from_str(&m.browser_state_set(v.to_string())).unwrap()
        }
        assert_eq!(set(&mut m, json!({"game_look": {"key": "split-test", "look": 4}}))["success"], true);
        set(&mut m, json!({"game_look": {"key": "art:e7195980", "look": 9}}));
        set(&mut m, json!({"game_look": {"key": "split-test", "look": 2}}));
        // refused: bad keys, out-of-range or non-integer looks
        set(&mut m, json!({"game_look": {"key": "Bad Key", "look": 1}}));
        set(&mut m, json!({"game_look": {"key": "../x", "look": 1}}));
        set(&mut m, json!({"game_look": {"key": "x".repeat(81), "look": 1}}));
        set(&mut m, json!({"game_look": {"key": "big", "look": 256}}));
        set(&mut m, json!({"game_look": {"key": "neg", "look": -1}}));
        set(&mut m, json!({"game_look": {"key": "str", "look": "3"}}));
        let st: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st["value"]["game_looks"], json!([{"key": "art:e7195980", "look": 9}, {"key": "split-test", "look": 2}]));
        // at most MAX_GAME_LOOKS games, the oldest dropped
        for i in 0..40 {
            set(&mut m, json!({"game_look": {"key": format!("g{i}"), "look": 1}}));
        }
        let st: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        let looks = st["value"]["game_looks"].as_array().unwrap();
        assert_eq!(looks.len(), MAX_GAME_LOOKS);
        assert_eq!(looks.last().unwrap()["key"], "g39");
        assert!(!looks.iter().any(|e| e["key"] == "split-test"), "the oldest games are dropped");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn reading_view_settings_persist_and_clamp_in_browser_state() {
        let (mut m, base) = round3_test_browser("reading-view");

        // Defaults when state.json does not yet exist
        let st0: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st0["success"], true);
        assert_eq!(st0["value"]["reading_view"]["font"], "sans");
        assert_eq!(st0["value"]["reading_view"]["font_size"], 20);
        assert_eq!(st0["value"]["reading_view"]["line_spacing"], "standard");
        assert_eq!(st0["value"]["reading_view"]["column_width"], "medium");
        assert_eq!(st0["value"]["reading_view"]["theme"], "light");
        assert_eq!(st0["value"]["reading_view"]["image_mode"], "alt");

        // Saving valid high-contrast reading view preferences persists across reads
        let saved: Value = serde_json::from_str(&m.browser_state_set(
            json!({
                "reading_view": {
                    "font": "serif",
                    "font_size": 34,
                    "line_spacing": "extraWide",
                    "column_width": "wide",
                    "theme": "hc_yellow_on_black",
                    "image_mode": "show"
                }
            })
            .to_string(),
        ))
        .unwrap();
        assert_eq!(saved["success"], true);

        let st1: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st1["value"]["reading_view"]["font"], "serif");
        assert_eq!(st1["value"]["reading_view"]["font_size"], 34);
        assert_eq!(st1["value"]["reading_view"]["line_spacing"], "extraWide");
        assert_eq!(st1["value"]["reading_view"]["column_width"], "wide");
        assert_eq!(st1["value"]["reading_view"]["theme"], "hc_yellow_on_black");
        assert_eq!(st1["value"]["reading_view"]["image_mode"], "show");

        // Out-of-range and unknown values are safely clamped/defaulted
        let _ = m.browser_state_set(
            json!({
                "reading_view": {
                    "font": "comic-sans",
                    "font_size": 999,
                    "line_spacing": "bogus",
                    "column_width": "huge",
                    "theme": "neon",
                    "image_mode": "invalid"
                }
            })
            .to_string(),
        );
        let st2: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st2["value"]["reading_view"]["font"], "sans");
        assert_eq!(st2["value"]["reading_view"]["font_size"], 40);
        assert_eq!(st2["value"]["reading_view"]["line_spacing"], "standard");
        assert_eq!(st2["value"]["reading_view"]["column_width"], "medium");
        assert_eq!(st2["value"]["reading_view"]["theme"], "light");
        assert_eq!(st2["value"]["reading_view"]["image_mode"], "alt");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn media_size_cap_setting_defaults_to_50mb_clamps_and_persists() {
        let (mut m, base) = round3_test_browser("media-cap");
        let cfg0: Value = serde_json::from_str(&m.config_get()).unwrap();
        assert_eq!(cfg0["success"], true);
        assert_eq!(cfg0["value"]["max_media_mb"], DEFAULT_MAX_MEDIA_MB);
        assert_eq!(
            cfg0["value"]["max_media_bytes"],
            (DEFAULT_MAX_MEDIA_MB as u64) * 1024 * 1024
        );

        let low: Value =
            serde_json::from_str(&m.config_set(json!({ "max_media_mb": 0 }).to_string())).unwrap();
        assert_eq!(low["value"]["max_media_mb"], MIN_MAX_MEDIA_MB);

        let high: Value =
            serde_json::from_str(&m.config_set(json!({ "max_media_mb": 99999 }).to_string()))
                .unwrap();
        assert_eq!(high["value"]["max_media_mb"], MAX_MAX_MEDIA_MB);

        let mid: Value =
            serde_json::from_str(&m.config_set(json!({ "max_media_mb": 120 }).to_string()))
                .unwrap();
        assert_eq!(mid["value"]["max_media_mb"], 120);
        assert_eq!(mid["value"]["max_media_bytes"], 120u64 * 1024 * 1024);

        let (mut fresh, other_base) = round3_test_browser("media-cap-b");
        fresh.config_path = m.config_path.clone();
        fresh.load_config_from_disk();
        assert_eq!(fresh.max_media_mb, 120, "max_media_mb persisted in config.json");

        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&other_base);
    }

    #[test]
    fn fetch_route_direct_fallback_and_only_fetch_privately_setting() {
        let (mut m, base) = round3_test_browser("fetch-route");
        let cid = "z4W2jRouteTest000000000000000000000000000000000000";
        let last = || TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let clear = || TEST_LAST_STORAGE_CALL.with(|c| *c.borrow_mut() = None);
        let is_err_private = |v: &Value| {
            v["success"] == false
                && v["error"].as_str().unwrap_or("").to_ascii_lowercase().contains("private route unavailable")
        };
        assert!(!m.private_only, "Only fetch privately is off by default");

        // The private probe is an asynchronous private manifest fetch that never advertises.
        let probe: Value = serde_json::from_str(&m.storage_download_manifest(
            cid.to_owned(), "true".to_owned(), "true".to_owned())).unwrap();
        assert_eq!(probe["success"], true);
        let c = last();
        assert_eq!(c.0, "downloadManifest");
        assert_eq!(c.1, json!([cid, true, false]));

        // Setting off: the direct fallback reaches storage_module with isPrivate=false.
        let direct: Value = serde_json::from_str(&m.storage_download_chunks(
            cid.to_owned(), "false".to_owned(), "65536".to_owned(), "false".to_owned(), "true".to_owned())).unwrap();
        assert_eq!(direct["success"], true);
        let c = last();
        assert_eq!(c.0, "downloadChunks");
        assert_eq!(c.1[3], false, "direct fetch passes isPrivate=false");
        assert_eq!(c.1[4], false, "advertise is always false");

        let mp4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isomROUTEPAYLOAD";
        let mp4_sha = sha256_hex(mp4);
        let media: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(), mp4_sha.clone(), "video".to_owned(), mp4.len().to_string(), "false".to_owned())).unwrap();
        assert_eq!(media["success"], true);
        let c = last();
        assert_eq!(c.0, "downloadToUrl");
        assert_eq!(c.1[4], false, "direct media fetch passes isPrivate=false");
        assert_eq!(c.1[5], false);

        // Setting on (persisted): every direct path is refused before storage_module is called.
        let on: Value = serde_json::from_str(&m.config_set(json!({ "private_only": true }).to_string())).unwrap();
        assert_eq!(on["value"]["private_only"], true);
        let (mut fresh, other_base) = round3_test_browser("fetch-route-b");
        fresh.config_path = m.config_path.clone();
        fresh.load_config_from_disk();
        assert!(fresh.private_only, "private_only persisted in config.json");

        clear();
        let r: Value = serde_json::from_str(&m.storage_download_chunks(
            cid.to_owned(), "false".to_owned(), "65536".to_owned(), "false".to_owned(), "false".to_owned())).unwrap();
        assert!(is_err_private(&r), "{r}");
        let r: Value = serde_json::from_str(&m.storage_download_manifest(
            cid.to_owned(), "false".to_owned(), "false".to_owned())).unwrap();
        assert!(is_err_private(&r), "{r}");
        let r: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(), "b".repeat(64), "video".to_owned(), "10".to_owned(), "false".to_owned())).unwrap();
        assert!(is_err_private(&r), "{r}");
        let dl_dir = base.join("dl-route");
        fs::create_dir_all(&dl_dir).unwrap();
        let r = m.download_verified_file_in_dir(cid, &"c".repeat(64), "x.lgx", &dl_dir, false);
        assert!(r.unwrap_err().to_ascii_lowercase().contains("private route unavailable"));
        assert!(TEST_LAST_STORAGE_CALL.with(|c| c.borrow().is_none()), "nothing reached storage_module");

        // Private calls still work with the setting on.
        let r: Value = serde_json::from_str(&m.storage_download_chunks(
            cid.to_owned(), "false".to_owned(), "65536".to_owned(), "true".to_owned(), "false".to_owned())).unwrap();
        assert_eq!(r["success"], true);
        assert_eq!(last().1[3], true);

        // The HTTP Storage backend is always direct: refused while the setting is on.
        m.storage_api = "http://127.0.0.1:1".to_owned();
        let r: Value = serde_json::from_str(&m.fetch_static_site(
            cid.to_owned(), "d".repeat(64), "lns://demo".to_owned(), "/".to_owned(), "960".to_owned(), "light".to_owned())).unwrap();
        assert!(is_err_private(&r), "{r}");
        let r: Value = serde_json::from_str(&m.fetch_site(
            cid.to_owned(), "d".repeat(64), "lns://demo".to_owned(), "/".to_owned())).unwrap();
        assert!(is_err_private(&r), "{r}");
        let r: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(), "e".repeat(64), "video".to_owned(), "10".to_owned(), "true".to_owned())).unwrap();
        assert!(is_err_private(&r), "{r}");

        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&other_base);
    }

    #[test]
    fn media_fetch_verifies_sha256_enforces_cap_sniffs_format_and_deletes_temp_files_on_drop() {
        let (mut m, base) = round3_test_browser("media-verify");
        let cache_dir = m.disk_cache.root_dir().unwrap().to_path_buf();
        let cid = "z4W2jMediaClip0000000000000000000000000000000000";

        // 1. Missing/invalid SHA-256 is refused
        let no_sha: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            String::new(),
            "video".to_owned(),
            "1024".to_owned(),
            "true".to_owned(),
        ))
        .unwrap();
        assert_eq!(no_sha["success"], false);
        assert!(no_sha["error"].as_str().unwrap().contains("SHA-256"));

        // 2. Declared size exceeding configured cap (default 50 MB) is refused BEFORE staging
        let too_big_declared = ((DEFAULT_MAX_MEDIA_MB as u64) * 1024 * 1024 + 1).to_string();
        let over_cap: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            "a".repeat(64),
            "video".to_owned(),
            too_big_declared,
            "true".to_owned(),
        ))
        .unwrap();
        assert_eq!(over_cap["success"], false);
        assert!(over_cap["error"].as_str().unwrap().contains("exceeds"));

        // 3. Valid MP4 bytes: staged privately (isPrivate=true, advertise=false), verified, returns temp file:// URL
        let mp4_bytes = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isomFAKEPAYLOAD";
        let mp4_sha = sha256_hex(mp4_bytes);
        let st1: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            mp4_sha.clone(),
            "video".to_owned(),
            mp4_bytes.len().to_string(),
            "true".to_owned(),
        ))
        .unwrap();
        assert_eq!(st1["success"], true);
        assert_eq!(st1["value"]["mode"], "basecamp");
        let media_id_1 = st1["value"]["media_id"].as_str().unwrap().to_owned();
        let call1 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        assert_eq!(call1.0, "downloadToUrl");
        assert_eq!(call1.1[4], true, "isPrivate must be true");
        assert_eq!(call1.1[5], false, "advertise must be false");
        let stage_path_1 = PathBuf::from(call1.1[1].as_str().unwrap());

        // Write valid bytes and finalize -> succeeds and produces tracked temp playback file
        fs::write(&stage_path_1, mp4_bytes).unwrap();
        let fin1: Value =
            serde_json::from_str(&m.finalize_staged_media(media_id_1, mp4_sha.clone())).unwrap();
        assert_eq!(fin1["success"], true);
        assert_eq!(fin1["value"]["verified"], true);
        assert_eq!(fin1["value"]["ext"], "mp4");
        assert_eq!(fin1["value"]["mime"], "video/mp4");
        assert!(fin1["value"].get("file_url").is_none(), "QML never gets the path");
        let token1 = fin1["value"]["token"].as_str().unwrap().to_owned();
        assert!(!stage_path_1.exists(), "staging file moved into the private media folder");
        assert_eq!(m.media_tmp.token_count(), 1);

        // Open: only by token, re-checked, handed to the system player
        let opened: Value = serde_json::from_str(&m.open_verified_media(token1.clone())).unwrap();
        assert_eq!(opened["success"], true, "{opened}");
        assert_eq!(opened["value"]["opened"], true);
        let play_path_1 = crate::media::TEST_OPENED.with(|o| o.borrow().last().cloned()).unwrap();
        assert_eq!(play_path_1.parent().unwrap(), base.join("media-tmp"));
        assert!(play_path_1.to_string_lossy().ends_with(".mp4"), "extension from the sniffer");
        assert_eq!(fs::read(&play_path_1).unwrap(), mp4_bytes.to_vec());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&play_path_1).unwrap().permissions().mode() & 0o777, 0o600);
        }
        for bad in ["", "mdeadbeef", "../../etc/passwd", "file:///etc/passwd"] {
            let r: Value = serde_json::from_str(&m.open_verified_media(bad.to_owned())).unwrap();
            assert_eq!(r["success"], false, "token {bad:?} must be refused");
        }
        // Play again: the checked copy is re-used, no second download
        let again: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            mp4_sha.clone(),
            "video".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        assert_eq!(again["value"]["mode"], "reused");
        assert_eq!(again["value"]["token"], token1.as_str());
        // A copy changed on disk is never opened
        fs::write(&play_path_1, b"\x00\x00\x00\x18ftypmp42SWAPPED").unwrap();
        let swapped: Value = serde_json::from_str(&m.open_verified_media(token1.clone())).unwrap();
        assert_eq!(swapped["success"], false);
        assert!(!play_path_1.exists(), "changed copy deleted");
        let n_opened = crate::media::TEST_OPENED.with(|o| o.borrow().len());
        assert_eq!(n_opened, 1, "nothing else was opened");
        // Fetch it again for the Drop check below
        let st1b: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            mp4_sha.clone(),
            "video".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        let media_id_1b = st1b["value"]["media_id"].as_str().unwrap().to_owned();
        let call1b = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        fs::write(PathBuf::from(call1b.1[1].as_str().unwrap()), mp4_bytes).unwrap();
        let fin1b: Value =
            serde_json::from_str(&m.finalize_staged_media(media_id_1b, mp4_sha.clone())).unwrap();
        assert_eq!(fin1b["success"], true);
        assert_eq!(fs::read_dir(base.join("media-tmp")).unwrap().count(), 1);

        // 4. Tampered bytes fail SHA-256 verification and delete the staging file
        let other_sha = sha256_hex(b"another clip");
        let st2: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            other_sha.clone(),
            "video".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        let media_id_2 = st2["value"]["media_id"].as_str().unwrap().to_owned();
        let call2 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let stage_path_2 = PathBuf::from(call2.1[1].as_str().unwrap());
        fs::write(&stage_path_2, b"\x00\x00\x00\x18ftypmp42TAMPERED").unwrap();
        let fin2: Value =
            serde_json::from_str(&m.finalize_staged_media(media_id_2, other_sha.clone())).unwrap();
        assert_eq!(fin2["success"], false);
        assert!(fin2["error"].as_str().unwrap().contains("SHA-256 mismatch"));
        assert!(!stage_path_2.exists(), "tampered media staging file must be deleted");

        // 5. Non-media payload (HTML) with matching SHA-256 is refused by container sniffer and deleted
        let html_bytes = b"<!doctype html><script>alert(1)</script>";
        let html_sha = sha256_hex(html_bytes);
        let st3: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            html_sha.clone(),
            "video".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        let media_id_3 = st3["value"]["media_id"].as_str().unwrap().to_owned();
        let call3 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let stage_path_3 = PathBuf::from(call3.1[1].as_str().unwrap());
        fs::write(&stage_path_3, html_bytes).unwrap();
        let fin3: Value =
            serde_json::from_str(&m.finalize_staged_media(media_id_3, html_sha)).unwrap();
        assert_eq!(fin3["success"], false);
        assert!(fin3["error"].as_str().unwrap().contains("unrecognized"));
        assert!(!stage_path_3.exists());

        // 6. Staged file exceeding configured cap (1 MB) is refused and deleted even when declared size was unknown
        let _ = m.config_set(json!({ "max_media_mb": 1 }).to_string());
        let big_bytes = vec![0x41u8; 1024 * 1024 + 64];
        let big_sha = sha256_hex(&big_bytes);
        let st4: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            big_sha.clone(),
            "audio".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        let media_id_4 = st4["value"]["media_id"].as_str().unwrap().to_owned();
        let call4 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let stage_path_4 = PathBuf::from(call4.1[1].as_str().unwrap());
        fs::write(&stage_path_4, &big_bytes).unwrap();
        let fin4: Value =
            serde_json::from_str(&m.finalize_staged_media(media_id_4, big_sha)).unwrap();
        assert_eq!(fin4["success"], false);
        assert!(fin4["error"].as_str().unwrap().contains("exceeds"));
        assert!(!stage_path_4.exists(), "oversized staging file must be deleted");

        // 7. WebVTT captions track: verified, returns vtt_text directly, deletes staging file immediately
        let vtt_bytes = b"WEBVTT\n\n00:00.000 --> 00:03.500\nHello from LNS!\n";
        let vtt_sha = sha256_hex(vtt_bytes);
        let st5: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            vtt_sha.clone(),
            "captions".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        let media_id_5 = st5["value"]["media_id"].as_str().unwrap().to_owned();
        let call5 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let stage_path_5 = PathBuf::from(call5.1[1].as_str().unwrap());
        fs::write(&stage_path_5, vtt_bytes).unwrap();
        let fin5: Value =
            serde_json::from_str(&m.finalize_staged_media(media_id_5, vtt_sha)).unwrap();
        assert_eq!(fin5["success"], true);
        assert_eq!(fin5["value"]["kind"], "captions");
        assert!(fin5["value"]["vtt_text"].as_str().unwrap().contains("Hello from LNS!"));
        assert!(!stage_path_5.exists(), "caption staging file deleted immediately after read");

        // 8. Dropping LnsBrowser deletes the verified copies (and pending staging files)
        let st6: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(),
            sha256_hex(b"in-flight clip"),
            "video".to_owned(),
            String::new(),
            "true".to_owned(),
        ))
        .unwrap();
        assert_eq!(st6["success"], true);
        assert_eq!(st6["value"]["mode"], "basecamp");
        let call6 = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        let stage_path_6 = PathBuf::from(call6.1[1].as_str().unwrap());
        fs::write(&stage_path_6, b"in-flight").unwrap();
        assert!(stage_path_6.exists());
        let media_dir = base.join("media-tmp");
        assert_eq!(fs::read_dir(&media_dir).unwrap().count(), 1);
        drop(m);
        assert_eq!(fs::read_dir(&media_dir).unwrap().count(), 0, "Drop deletes the verified copies");
        assert!(!stage_path_6.exists(), "Drop must delete in-flight media staging file");
        assert_eq!(fs::read_dir(&cache_dir).unwrap().count(), 0);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn cancelled_media_fetch_also_cancels_the_storage_download_0313() {
        let (mut m, base) = round3_test_browser("media-cancel");
        let cid = "z4W2jMediaCancel000000000000000000000000000000000";
        let sha = "c".repeat(64);
        let st: Value = serde_json::from_str(&m.fetch_verified_media(
            cid.to_owned(), sha.clone(), "video".to_owned(), "1000".to_owned(), "false".to_owned())).unwrap();
        assert_eq!(st["success"], true, "{st}");
        assert_eq!(st["value"]["session_id"], "mock-downloadToUrl");
        let call = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        assert_eq!(call.0, "downloadToUrl");
        assert_eq!(call.1[4], false, "the direct route passes isPrivate=false");
        let stage = PathBuf::from(call.1[1].as_str().unwrap());
        fs::write(&stage, b"partial").unwrap();
        let media_id = st["value"]["media_id"].as_str().unwrap().to_owned();
        let ab: Value = serde_json::from_str(&m.abort_staged_media(media_id.clone())).unwrap();
        assert_eq!(ab["value"]["aborted"], true);
        assert_eq!(ab["value"]["storage_cancelled"], true);
        let call = TEST_LAST_STORAGE_CALL.with(|c| c.borrow().clone()).unwrap();
        assert_eq!(call.0, "downloadCancel", "Cancel stops the download in Storage too");
        assert_eq!(call.1, json!(["mock-downloadToUrl"]));
        assert!(!stage.exists(), "the staging file is deleted");
        // A second abort of the same id does nothing (no second cancel).
        TEST_LAST_STORAGE_CALL.with(|c| *c.borrow_mut() = None);
        let ab2: Value = serde_json::from_str(&m.abort_staged_media(media_id)).unwrap();
        assert_eq!(ab2["value"]["aborted"], false);
        assert!(TEST_LAST_STORAGE_CALL.with(|c| c.borrow().is_none()));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn subnames_work_in_bookmarks_history_avatars_and_verified_sites() {
        let (mut m, base) = round3_test_browser("subnames");
        let cid = "z4W2jVerifiedRoot0000000000000000000000000000000";
        let sha = "e".repeat(64);

        // Bookmarks accept one-level subnames and reject multi-level or `--` names
        let bm: Value = serde_json::from_str(&m.bookmarks_set(
            json!([
                { "url": "lns://Blog.Alice/Page.html", "title": "Blog", "name": "Blog.Alice", "added_at": 10 },
                { "url": "lns://a.b.c/page.html", "title": "Bad multi", "name": "a.b.c", "added_at": 11 },
                { "url": "lns://a--b.alice", "title": "Bad dashes", "name": "a--b.alice", "added_at": 12 }
            ])
            .to_string(),
        ))
        .unwrap();
        let arr = bm["value"].as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["url"], "lns://blog.alice/Page.html");
        assert_eq!(arr[0]["name"], "blog.alice");

        // History accepts one-level subnames and rejects multi-level / `--`
        let h_ok: Value = serde_json::from_str(&m.history_add(
            json!({ "url": "lns://Blog.Alice/post.html", "title": "Post", "name": "blog.alice", "visited_at": 20 })
                .to_string(),
        ))
        .unwrap();
        assert_eq!(h_ok["success"], true);
        assert_eq!(h_ok["value"][0]["url"], "lns://blog.alice/post.html");
        assert_eq!(h_ok["value"][0]["name"], "blog.alice");
        let h_bad: Value = serde_json::from_str(&m.history_add(
            json!({ "url": "lns://a.b.c", "title": "Bad", "visited_at": 21 }).to_string(),
        ))
        .unwrap();
        assert_eq!(h_bad["success"], false);

        // Avatar cache + verified site records accept one-level subnames and ignore invalid ones
        let av: Value = serde_json::from_str(
            &m.cache_avatar_data_url("Blog.Alice".to_owned(), round3_png(0x12)),
        )
        .unwrap();
        assert_eq!(av["success"], true);
        assert_eq!(av["value"]["name"], "blog.alice");
        let av_bad: Value = serde_json::from_str(
            &m.cache_avatar_data_url("a--b.alice".to_owned(), round3_png(0x13)),
        )
        .unwrap();
        assert_eq!(av_bad["value"]["name"], "");

        let _ = m.browser_state_set(
            json!({
                "record_verified_site": {
                    "name": "Blog.Alice",
                    "root_cid": cid,
                    "root_sha256": sha,
                    "mode": "links",
                    "verified_at": 30
                }
            })
            .to_string(),
        );
        let _ = m.browser_state_set(
            json!({
                "record_verified_site": {
                    "name": "a.b.c",
                    "root_cid": cid,
                    "root_sha256": sha,
                    "mode": "links",
                    "verified_at": 31
                }
            })
            .to_string(),
        );
        let st: Value = serde_json::from_str(&m.browser_state_get()).unwrap();
        assert_eq!(st["value"]["avatar_urls"]["blog.alice"], av["value"]["file_url"]);
        assert!(st["value"]["avatar_urls"].get("a--b.alice").is_none());
        assert_eq!(st["value"]["last_verified_sites"]["blog.alice"]["root_cid"], cid);
        assert!(st["value"]["last_verified_sites"].get("a.b.c").is_none());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    /// Live: the real ChunkTech uploads on the LEZ v0.4.1 testnet open in the browser.
    /// `LNS_LIVE=1 cargo test live_testnet_lez_chunk_names -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_testnet_lez_chunk_names() {
        let (mut m, _base) = round3_test_browser("lez-live-net");
        let prog = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        for (name, handle) in [
            ("chunktech", "582c077edf5fa6cef0ae8fcb53d6784d45f26560fff9a1d2003dfb6b802509e5"),
            ("roykeane", "4d0e28ecd389c49387b5fc26d745719552a1d98fbefd7c54407bdbe6f47df560"),
            ("fuckthisthing", "c9d8d8108875208661ad605d969324b52f3eb2475d949f186ab9a828eaecf82e"),
            ("e2e1204", "22746a2a33909b217c4781e830971dc9faf9fe6327ed075af89eb70c72c80dca"),
        ] {
            let t = std::time::Instant::now();
            let r = m.fetch_lez_chunk_page_on_rpc(
                "https://testnet.lez.logos.co/",
                handle,
                prog,
                &format!("lns://{name}"),
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
            );
            match r {
                Ok(v) => {
                    println!("{name}: kind={} verified={} title={} in {:?}", v["kind"], v["verified"], v["title"], t.elapsed());
                    assert_eq!(v["verified"], true, "{name}");
                }
                Err(e) => panic!("{name}: {e}"),
            }
        }
    }

    #[test]
    fn lez_chunk_page_render_images_text_binary_download_and_network_profile() {
        use std::io::{BufRead, BufReader};
        use std::net::TcpListener;
        use std::sync::{Arc, Mutex};

        let (mut m, base) = round3_test_browser("lez-chunk");
        let dl_dir = base.join("Downloads");
        fs::create_dir_all(&dl_dir).unwrap();

        // 1. Network profiles expose default lez_chunk program on lez-testnet and empty on nameswallet-test
        let net0: Value = serde_json::from_str(&m.network_get()).unwrap();
        assert_eq!(net0["success"], true);
        assert_eq!(
            net0["value"]["lez_chunk"],
            json!([
                "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE",
                "Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb"
            ])
        );
        let _ = m.config_set(json!({ "network": "nameswallet-test" }).to_string());
        let net1: Value = serde_json::from_str(&m.network_get()).unwrap();
        assert_eq!(net1["value"]["lez_chunk"], json!([]));
        let _ = m.config_set(json!({ "network": "lez-testnet" }).to_string());

        // Helper to build a Borsh public LEZ tx for the testnet program
        let prog_str = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let prog_bytes = crate::lez_chunk::base58_decode_32(prog_str).unwrap();
        // The real LEZ v0.4.1 answer: base64 of a Borsh LeeTransaction::Public.
        let make_tx_hex = |ix: &crate::lez_chunk::Instruction| -> String {
            crate::lez_chunk::base64_encode(&crate::lez_chunk::encode_public_tx_borsh([0x11u8; 32], prog_bytes, 0, ix))
        };
        // A public transaction's hash: SHA-256 of its bytes after the variant byte 0. Each
        // transaction is served under its real hash, as the reader checks.
        let real_tx_hash = |ix: &crate::lez_chunk::Instruction| -> [u8; 32] {
            let raw = crate::lez_chunk::encode_public_tx_borsh([0x11u8; 32], prog_bytes, 0, ix);
            crate::lez_chunk::sha256(&raw[1..])
        };

        let mut tx_map: HashMap<String, String> = HashMap::new();
        let mut insert_file = |tag: &str, data: &[u8], filename: &str, mime: &str| -> (String, String, String) {
            let bundle = crate::lez_chunk::build_bundle(data, 64).unwrap();
            let chunks = crate::lez_chunk::chunk_bytes(data, 64).unwrap();
            let mut piece_txs = Vec::new();
            for (i, ch) in chunks.iter().enumerate() {
                let ix = crate::lez_chunk::Instruction::Piece {
                    root: bundle.root,
                    index: i as u32,
                    total: bundle.total,
                    data: ch.to_vec(),
                };
                let tx_h = real_tx_hash(&ix);
                tx_map.insert(crate::lez_chunk::hex_encode(&tx_h), make_tx_hex(&ix));
                piece_txs.push(tx_h);
            }
            let manifest = crate::lez_chunk::Manifest {
                version: crate::lez_chunk::VERSION_1,
                root: bundle.root,
                total_size: bundle.total_size,
                piece_size: bundle.piece_size,
                total: bundle.total,
                file_sha256: bundle.file_sha256,
                filename: filename.to_owned(),
                mime: mime.to_owned(),
                piece_txs,
                encoding: crate::lez_chunk::ENCODING_NONE,
                original_size: bundle.total_size,
            };
            let _ = tag;
            let m_ix = crate::lez_chunk::Instruction::Manifest(manifest);
            let m_hex = crate::lez_chunk::hex_encode(&real_tx_hash(&m_ix));
            tx_map.insert(m_hex.clone(), make_tx_hex(&m_ix));
            (
                m_hex,
                crate::lez_chunk::hex_encode(&bundle.root),
                crate::lez_chunk::hex_encode(&bundle.file_sha256),
            )
        };

        // Build PNG, SVG, HTML (referencing both + one missing handle), text/plain, binary, and tampered file
        let png_bytes: [u8; 24] = [
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x08,
        ];
        let (png_handle, _, _) = insert_file("png", &png_bytes, "pic.png", "image/png");
        let svg_bytes = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><rect x="2" y="2" width="20" height="20" fill="#2244aa"/></svg>"##;
        let (svg_handle, _, _) = insert_file("svg", svg_bytes, "icon.svg", "image/svg+xml");
        let missing_handle = "f".repeat(64);
        let html_str = format!(
            "<!doctype html><html><head><title>LEZ Page</title></head><body><h1>Hello LEZ</h1>\
             <img src=\"lezchunk:{png_handle}\" alt=\"PNG\">\
             <img src=\"lezchunk:{svg_handle}\" alt=\"SVG\">\
             <img src=\"lezchunk:{missing_handle}\" alt=\"Missing\"></body></html>"
        );
        let (html_handle, html_root, _) =
            insert_file("html", html_str.as_bytes(), "index.html", "text/html; charset=utf-8");
        let (txt_handle, _, _) =
            insert_file("txt", b"Hello <script>escaped</script>", "note.txt", "text/plain");
        let bin_data = b"\x00\x01\x02BINARY-ARCHIVE-PAYLOAD-1234567890";
        let (bin_handle, bin_root, bin_sha) =
            insert_file("bin", bin_data, "release.tar.gz", "application/octet-stream");

        // Tampered file (piece bytes flipped relative to manifest root)
        let (tamper_handle, _, _) = insert_file("tamper", b"good payload bytes", "bad.txt", "text/plain");
        // The sequencer answers piece 0's address with other bytes.
        let good_bundle = crate::lez_chunk::build_bundle(b"good payload bytes", 64).unwrap();
        let tamper_p0 = crate::lez_chunk::hex_encode(&real_tx_hash(&crate::lez_chunk::Instruction::Piece {
            root: good_bundle.root,
            index: 0,
            total: good_bundle.total,
            data: b"good payload bytes".to_vec(),
        }));
        let bad_ix = crate::lez_chunk::Instruction::Piece {
            root: crate::lez_chunk::build_bundle(b"good payload bytes", 64).unwrap().root,
            index: 0,
            total: 1,
            data: b"evil payload bytes".to_vec(),
        };
        tx_map.insert(tamper_p0, make_tx_hex(&bad_ix));

        // Start a minimal mock JSON-RPC server on loopback
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let rpc_url = format!("http://{addr}/");
        let tx_map_arc = Arc::new(tx_map);
        let stop = Arc::new(Mutex::new(false));
        let stop_bg = Arc::clone(&stop);
        let tx_bg = Arc::clone(&tx_map_arc);
        let srv = std::thread::spawn(move || {
            for stream in listener.incoming() {
                if *stop_bg.lock().unwrap() {
                    break;
                }
                let Ok(mut stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                let mut content_len = 0usize;
                let _ = reader.read_line(&mut line);
                loop {
                    line.clear();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" || line == "\n" {
                        break;
                    }
                    if let Some((k, v)) = line.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            content_len = v.trim().parse().unwrap_or(0);
                        }
                    }
                }
                let mut body = vec![0u8; content_len];
                let _ = reader.read_exact(&mut body);
                let req: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                let hash = req["params"][0].as_str().unwrap_or("");
                let resp_json = if let Some(tx_hex) = tx_bg.get(hash) {
                    json!({ "jsonrpc": "2.0", "id": 1, "result": [tx_hex, 1] })
                } else {
                    json!({ "jsonrpc": "2.0", "id": 1, "result": Value::Null })
                };
                let resp_body = resp_json.to_string();
                let http = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    resp_body.len(),
                    resp_body
                );
                let _ = stream.write_all(http.as_bytes());
            }
        });

        // 2. HTML page with verified lezchunk PNG + SVG + missing blocked placeholder
        let html_res = m
            .fetch_lez_chunk_page_on_rpc(
                &rpc_url,
                &html_handle,
                prog_str,
                "lns://demo",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
            )
            .unwrap();
        assert_eq!(html_res["mode"], "lez-chunk");
        assert_eq!(html_res["kind"], "html");
        assert_eq!(html_res["verified"], true);
        assert_eq!(html_res["root"], html_root);
        assert_eq!(html_res["title"], "LEZ Page");
        assert!(html_res["image_data_map"][format!("lezchunk:{png_handle}")]["file_url"]
            .as_str()
            .unwrap()
            .starts_with("file://"));
        assert_eq!(
            html_res["image_data_map"][format!("lezchunk:{svg_handle}")]["kind"],
            "svg"
        );
        assert_eq!(
            html_res["image_data_map"][format!("lezchunk:{missing_handle}")]["blocked"],
            true
        );
        assert_eq!(html_res["render_tree"]["skipped_unverified"], 1);

        // 3. Standalone PNG
        let png_res = m
            .fetch_lez_chunk_page_on_rpc(
                &rpc_url,
                &png_handle,
                prog_str,
                "lns://pic",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
            )
            .unwrap();
        assert_eq!(png_res["kind"], "image");
        assert_eq!(png_res["from_cache"], true, "already cached by Merkle root from HTML view");

        // 4. Standalone SVG
        let svg_res = m
            .fetch_lez_chunk_page_on_rpc(
                &rpc_url,
                &svg_handle,
                prog_str,
                "lns://icon",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
            )
            .unwrap();
        assert_eq!(svg_res["kind"], "svg");

        // 5. text/plain escapes HTML
        let txt_res = m
            .fetch_lez_chunk_page_on_rpc(
                &rpc_url,
                &txt_handle,
                prog_str,
                "lns://note",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
            )
            .unwrap();
        assert_eq!(txt_res["kind"], "text");
        assert!(txt_res["raw_html"].as_str().unwrap().contains("&lt;script&gt;"));

        // 6. Binary download card + verified save to Downloads
        let bin_res = m
            .fetch_lez_chunk_page_on_rpc(
                &rpc_url,
                &bin_handle,
                prog_str,
                "lns://archive",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
            )
            .unwrap();
        assert_eq!(bin_res["kind"], "binary");
        assert_eq!(bin_res["can_save"], true);
        assert_eq!(bin_res["downloads"][0]["filename"], "release.tar.gz");
        assert_eq!(bin_res["downloads"][0]["root"], bin_root);

        let dl_ok = m
            .download_lez_chunk_file_in_dir(
                &rpc_url,
                &bin_handle,
                prog_str,
                &bin_root,
                &bin_sha,
                "release.tar.gz",
                &dl_dir,
            )
            .unwrap();
        assert_eq!(dl_ok["verified"], true);
        assert_eq!(dl_ok["from_cache"], true);
        assert_eq!(fs::read(dl_dir.join("release.tar.gz")).unwrap(), bin_data);

        // Overwrite is refused
        let dl_dup = m.download_lez_chunk_file_in_dir(
            &rpc_url,
            &bin_handle,
            prog_str,
            &bin_root,
            &bin_sha,
            "release.tar.gz",
            &dl_dir,
        );
        assert!(dl_dup.is_err());

        // 7. Tampered file fails with the exact required prefix
        let bad_res = m.fetch_lez_chunk_page_on_rpc(
            &rpc_url,
            &tamper_handle,
            prog_str,
            "lns://bad",
            960.0,
            ColorScheme::Light,
            MediaPrefs::default(),
        );
        let err_msg = bad_res.unwrap_err();
        assert!(
            err_msg.starts_with("This file failed its check on LEZ"),
            "unexpected error: {err_msg}"
        );

        // Stop mock server cleanly
        *stop.lock().unwrap() = true;
        let _ = std::net::TcpStream::connect(addr);
        let _ = srv.join();
        let _ = fs::remove_dir_all(&base);
    }

    struct MemoryLezFetcher {
        program_bytes: [u8; 32],
        txs: HashMap<String, crate::lez_chunk::Instruction>,
    }

    impl MemoryLezFetcher {
        fn new(program_id: &str) -> Self {
            Self {
                program_bytes: crate::lez_chunk::base58_decode_32(program_id).unwrap(),
                txs: HashMap::new(),
            }
        }

        fn insert_file(&mut self, tag: &str, data: &[u8], filename: &str, mime: &str) -> (String, String) {
            let bundle = crate::lez_chunk::build_bundle(data, 64).unwrap();
            let chunks = crate::lez_chunk::chunk_bytes(data, 64).unwrap();
            let mut piece_txs = Vec::new();
            for (i, ch) in chunks.iter().enumerate() {
                let tx_h = crate::lez_chunk::sha256(format!("{tag}-p-{i}").as_bytes());
                let ix = crate::lez_chunk::Instruction::Piece {
                    root: bundle.root,
                    index: i as u32,
                    total: bundle.total,
                    data: ch.to_vec(),
                };
                self.txs.insert(crate::lez_chunk::hex_encode(&tx_h), ix);
                piece_txs.push(tx_h);
            }
            let manifest = crate::lez_chunk::Manifest {
                version: crate::lez_chunk::VERSION_1,
                root: bundle.root,
                total_size: bundle.total_size,
                piece_size: bundle.piece_size,
                total: bundle.total,
                file_sha256: bundle.file_sha256,
                filename: filename.to_owned(),
                mime: mime.to_owned(),
                piece_txs,
                encoding: crate::lez_chunk::ENCODING_NONE,
                original_size: bundle.total_size,
            };
            let m_hash = crate::lez_chunk::sha256(format!("{tag}-manifest").as_bytes());
            let m_hex = crate::lez_chunk::hex_encode(&m_hash);
            self.txs
                .insert(m_hex.clone(), crate::lez_chunk::Instruction::Manifest(manifest));
            let cid = cid_from_hash_hex(&m_hex).unwrap();
            let sha = crate::lez_chunk::hex_encode(&bundle.file_sha256);
            (cid, sha)
        }
    }

    impl MemoryLezFetcher {
        /// A format 2 file: the whole file zstd-compressed, pieces of `piece_size` stored bytes.
        fn insert_file_v2_zstd(&mut self, tag: &str, data: &[u8], piece_size: u32, filename: &str, mime: &str) -> (String, String) {
            let stored = zstd::bulk::compress(data, 19).unwrap();
            let bundle = crate::lez_chunk::build_bundle(&stored, piece_size).unwrap();
            let chunks = crate::lez_chunk::chunk_bytes(&stored, piece_size).unwrap();
            let mut piece_txs = Vec::new();
            for (i, ch) in chunks.iter().enumerate() {
                let tx_h = crate::lez_chunk::sha256(format!("{tag}-p-{i}").as_bytes());
                let ix = crate::lez_chunk::Instruction::Piece {
                    root: bundle.root,
                    index: i as u32,
                    total: bundle.total,
                    data: ch.to_vec(),
                };
                self.txs.insert(crate::lez_chunk::hex_encode(&tx_h), ix);
                piece_txs.push(tx_h);
            }
            let file_sha256 = crate::lez_chunk::sha256(data);
            let manifest = crate::lez_chunk::Manifest {
                version: crate::lez_chunk::VERSION_2,
                root: bundle.root,
                total_size: bundle.total_size,
                piece_size,
                total: bundle.total,
                file_sha256,
                filename: filename.to_owned(),
                mime: mime.to_owned(),
                piece_txs,
                encoding: crate::lez_chunk::ENCODING_ZSTD,
                original_size: data.len() as u64,
            };
            let m_hex = crate::lez_chunk::hex_encode(&crate::lez_chunk::sha256(format!("{tag}-manifest").as_bytes()));
            self.txs.insert(m_hex.clone(), crate::lez_chunk::Instruction::Manifest(manifest));
            (cid_from_hash_hex(&m_hex).unwrap(), crate::lez_chunk::hex_encode(&file_sha256))
        }
    }

    impl LezTxFetcher for MemoryLezFetcher {
        fn fetch_tx_instruction(
            &self,
            tx_hash_hex: &str,
            accepted_programs: &[[u8; 32]],
        ) -> Result<(crate::lez_chunk::Instruction, [u8; 32]), String> {
            if !accepted_programs.contains(&self.program_bytes) {
                return Err("program id mismatch".to_owned());
            }
            self.txs
                .get(tx_hash_hex)
                .cloned()
                .map(|ix| (ix, self.program_bytes))
                .ok_or_else(|| format!("missing tx {tx_hash_hex}"))
        }
    }

    struct MemoryStorageSource {
        blobs: HashMap<String, Vec<u8>>,
        calls: std::sync::Mutex<Vec<String>>,
    }

    impl MemoryStorageSource {
        fn new() -> Self {
            Self {
                blobs: HashMap::new(),
                calls: std::sync::Mutex::new(Vec::new()),
            }
        }

        fn insert(&mut self, cid: &str, bytes: &[u8]) -> String {
            self.blobs.insert(cid.to_owned(), bytes.to_vec());
            sha256_hex(bytes)
        }

        fn recorded_calls(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl StorageByteSource for MemoryStorageSource {
        fn fetch_storage(
            &self,
            cid: &str,
            expected_sha256: &str,
            expected_size: Option<usize>,
            max_bytes: usize,
        ) -> Result<crate::storage::Downloaded, String> {
            assert!(
                !is_lez_chunk_cid(cid),
                "lez-chunk CID must NEVER be sent to Logos Storage: {cid}"
            );
            self.calls.lock().unwrap().push(cid.to_owned());
            let bytes = self
                .blobs
                .get(cid)
                .cloned()
                .ok_or_else(|| format!("missing storage CID {cid}"))?;
            if bytes.len() > max_bytes {
                return Err(format!("storage blob exceeds {max_bytes} bytes"));
            }
            if let Some(sz) = expected_size {
                if bytes.len() != sz {
                    return Err(format!("size mismatch: expected {sz}, got {}", bytes.len()));
                }
            }
            let sha = sha256_hex(&bytes);
            if sha != expected_sha256.to_ascii_lowercase() {
                return Err(format!(
                    "SHA-256 mismatch for {cid}: expected {expected_sha256}, got {sha}"
                ));
            }
            Ok(crate::storage::Downloaded {
                bytes,
                sha256: sha,
                content_type: "application/octet-stream".to_owned(),
                verified: true,
            })
        }
    }

    struct FailingStorageSource;

    impl StorageByteSource for FailingStorageSource {
        fn fetch_storage(
            &self,
            cid: &str,
            _expected_sha256: &str,
            _expected_size: Option<usize>,
            _max_bytes: usize,
        ) -> Result<crate::storage::Downloaded, String> {
            panic!("Storage must NEVER be called for lez-chunk CID `{cid}`");
        }
    }

    #[test]
    fn unified_cid_lez_chunk_folder_list_with_chunktech_and_storage_files() {
        let (mut m, base) = round3_test_browser("unified-folder-mixed");
        let prog_str = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let mut lez_fetcher = MemoryLezFetcher::new(prog_str);
        let mut storage = MemoryStorageSource::new();

        let css_bytes = b"body { color: #223344; }";
        let (css_cid, _) = lez_fetcher.insert_file("css", css_bytes, "style.css", "text/css");

        let index_html = b"<!doctype html><html><head><title>Mixed Home</title>\
            <link rel=\"stylesheet\" href=\"style.css\"></head>\
            <body><h1>ChunkTech Home</h1><a href=\"about.html\">About</a></body></html>";
        let (index_cid, _) =
            lez_fetcher.insert_file("index", index_html, "index.html", "text/html");

        let storage_cid = "zDvZRwzmStorageAboutPage0000000000000000000000000001";
        let about_html =
            b"<!doctype html><html><head><title>Storage About</title></head><body><p>From Storage</p></body></html>";
        let about_sha = storage.insert(storage_cid, about_html);

        // lns-links/1 root stored on LEZ: index.html + style.css are unpinned ChunkTech CIDs;
        // about.html is a pinned Storage CID.
        let root_links = format!(
            "# lns-links/1\n\
             index.html {index_cid}\n\
             style.css {css_cid}\n\
             about.html {storage_cid} {about_sha}\n"
        );
        let (root_cid, _) =
            lez_fetcher.insert_file("root", root_links.as_bytes(), "index.links", "text/plain");
        assert!(is_lez_chunk_cid(&root_cid));

        let lez = LezSource {
            fetcher: &lez_fetcher,
            program_ids: &[prog_str.to_owned()],
        };

        // 1. Opening `/` loads root + index.html + style.css solely from LEZ (0 Storage calls).
        let home = m
            .fetch_static_site_with_sources(
                &root_cid,
                "",
                "lns://mixed",
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &storage,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(home["mode"], "links");
        assert_eq!(home["kind"], "html");
        assert_eq!(home["title"], "Mixed Home");
        assert_eq!(home["source"], "LEZ");
        assert_eq!(home["root_source"], "LEZ");
        assert_eq!(home["verified"], true);
        assert_eq!(home["stylesheets_map"]["/style.css"], "body { color: #223344; }");
        assert!(
            storage.recorded_calls().is_empty(),
            "Storage should not be called when serving ChunkTech root/files"
        );

        // 2. Opening `/about.html` resolves the LEZ folder list and fetches only about.html from Storage.
        let about = m
            .fetch_static_site_with_sources(
                &root_cid,
                "",
                "lns://mixed",
                "/about.html",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &storage,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(about["mode"], "links");
        assert_eq!(about["kind"], "html");
        assert_eq!(about["title"], "Storage About");
        assert_eq!(about["source"], "Logos Storage");
        assert_eq!(about["root_source"], "LEZ");
        assert_eq!(about["verified"], true);
        assert_eq!(storage.recorded_calls(), vec![storage_cid.to_owned()]);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn unified_cid_pinned_sha256_mismatch_on_chunktech_entry_is_refused() {
        let (mut m, base) = round3_test_browser("unified-pin-mismatch");
        let dl_dir = base.join("Downloads");
        fs::create_dir_all(&dl_dir).unwrap();
        let prog_str = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let mut lez_fetcher = MemoryLezFetcher::new(prog_str);

        let page_bytes = b"<!doctype html><html><body>Hello pinned</body></html>";
        let (page_cid, actual_sha) =
            lez_fetcher.insert_file("page", page_bytes, "index.html", "text/html");
        let wrong_sha = if actual_sha.starts_with('a') {
            "b".repeat(64)
        } else {
            "a".repeat(64)
        };

        // Folder list pins a wrong SHA-256 on a valid ChunkTech entry.
        let root_links = format!("# lns-links/1\nindex.html {page_cid} {wrong_sha}\n");
        let (root_cid, _) =
            lez_fetcher.insert_file("root", root_links.as_bytes(), "index.links", "text/plain");

        let lez = LezSource {
            fetcher: &lez_fetcher,
            program_ids: &[prog_str.to_owned()],
        };

        // 1. Folder-list entry pin mismatch is refused.
        let folder_err = m
            .fetch_static_site_with_sources(
                &root_cid,
                "",
                "lns://pinned",
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap_err();
        assert!(
            folder_err.contains("SHA-256 mismatch"),
            "expected SHA-256 mismatch error, got: {folder_err}"
        );

        // 2. Root-level expected_sha256 pin mismatch on a ChunkTech CID is refused.
        let root_err = m
            .fetch_static_site_with_sources(
                &page_cid,
                &wrong_sha,
                "lns://pinned",
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap_err();
        assert!(
            root_err.contains("SHA-256 mismatch"),
            "expected root SHA-256 mismatch error, got: {root_err}"
        );

        // 3. Download pin mismatch on a ChunkTech CID is refused and writes nothing.
        let dl_err = m
            .download_verified_file_with_sources(
                &page_cid,
                &wrong_sha,
                "index.html",
                &dl_dir,
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap_err();
        assert!(
            dl_err.contains("SHA-256 mismatch"),
            "expected download SHA-256 mismatch error, got: {dl_err}"
        );
        assert!(!dl_dir.join("index.html").exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn unified_cid_lez_chunk_is_never_sent_to_storage() {
        let (mut m, base) = round3_test_browser("unified-never-storage");
        let dl_dir = base.join("Downloads");
        fs::create_dir_all(&dl_dir).unwrap();
        let prog_str = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let mut lez_fetcher = MemoryLezFetcher::new(prog_str);

        let html_bytes = b"<!doctype html><html><head><title>LEZ Only</title></head><body><p>Pure LEZ</p></body></html>";
        let (html_cid, _) = lez_fetcher.insert_file("html", html_bytes, "index.html", "text/html");
        let bin_bytes = b"chunktech-verified-download-payload";
        let (bin_cid, _) =
            lez_fetcher.insert_file("bin", bin_bytes, "tool.bin", "application/octet-stream");
        let vtt_bytes = b"WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello LEZ captions\n";
        let (vtt_cid, _) = lez_fetcher.insert_file("vtt", vtt_bytes, "sub.vtt", "text/vtt");
        let links_text = format!("# lns-links/1\nindex.html {html_cid}\n");
        let (root_cid, _) =
            lez_fetcher.insert_file("root", links_text.as_bytes(), "root.links", "text/plain");

        let lez = LezSource {
            fetcher: &lez_fetcher,
            program_ids: &[prog_str.to_owned()],
        };

        // 1. Static site fetch, legacy fetch_site, download, and media fetch all succeed with FailingStorageSource.
        let single_res = m
            .fetch_static_site_with_sources(
                &html_cid,
                "",
                &format!("cid://{html_cid}"),
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(single_res["source"], "LEZ");

        let folder_res = m
            .fetch_static_site_with_sources(
                &root_cid,
                "",
                &format!("cid://{root_cid}"),
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(folder_res["mode"], "links");
        assert_eq!(folder_res["source"], "LEZ");

        let legacy_res = m
            .fetch_site_with_sources(
                &html_cid,
                "",
                "lns://lezonly",
                "/",
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(legacy_res["source"], "LEZ");

        let dl_res = m
            .download_verified_file_with_sources(
                &bin_cid,
                "",
                "tool.bin",
                &dl_dir,
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(dl_res["source"], "LEZ");
        assert_eq!(dl_res["verified"], true);
        assert_eq!(fs::read(dl_dir.join("tool.bin")).unwrap(), bin_bytes);

        let vtt_res = m
            .fetch_verified_media_with_sources(
                &vtt_cid,
                "",
                "captions",
                "",
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(vtt_res["source"], "LEZ");
        assert_eq!(vtt_res["verified"], true);
        assert!(vtt_res["vtt_text"].as_str().unwrap().contains("Hello LEZ captions"));

        // 2. Defense-in-depth: StorageClient and storage_module relays refuse lez-chunk CIDs directly.
        let client_err = StorageClient::new("http://127.0.0.1:9")
            .download_capped(&html_cid, None, None, 1024)
            .unwrap_err();
        assert!(client_err.contains("lez-chunk"), "unexpected error: {client_err}");

        TEST_LAST_STORAGE_CALL.with(|cell| {
            *cell.borrow_mut() = None;
        });
        let mf_reply: Value = serde_json::from_str(&m.storage_download_manifest(
            html_cid.clone(),
            "true".to_owned(),
            "false".to_owned(),
        ))
        .unwrap();
        assert_eq!(mf_reply["success"], false);
        let ch_reply: Value = serde_json::from_str(&m.storage_download_chunks(
            html_cid.clone(),
            "false".to_owned(),
            "65536".to_owned(),
            "true".to_owned(),
            "false".to_owned(),
        ))
        .unwrap();
        assert_eq!(ch_reply["success"], false);
        TEST_LAST_STORAGE_CALL.with(|cell| {
            assert!(
                cell.borrow().is_none(),
                "storage_module must never be called for a lez-chunk CID"
            );
        });

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn unified_cid_format2_zstd_files_work_like_format1() {
        let (mut m, base) = round3_test_browser("unified-v2-zstd");
        let prog_str = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let mut lez_fetcher = MemoryLezFetcher::new(prog_str);
        let html = format!(
            "<html><head><title>Zstd Page</title></head><body><p>format two zstd body</p>{}</body></html>",
            "<p>filler line that compresses well</p>".repeat(200)
        );
        let (cid, sha) = lez_fetcher.insert_file_v2_zstd("v2html", html.as_bytes(), 256, "index.html", "text/html");
        let lez = LezSource {
            fetcher: &lez_fetcher,
            program_ids: &[prog_str.to_owned()],
        };

        // Opened as a site root: rendered like any LEZ html page.
        let res = m
            .fetch_static_site_with_sources(
                &cid,
                "",
                "lns://v2",
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(res["kind"], "html");
        assert_eq!(res["title"], "Zstd Page");
        assert_eq!(res["source"], "LEZ");
        assert_eq!(res["verified"], true);
        assert_eq!(res["sha256"], sha);
        assert!(res.to_string().contains("format two zstd body"));

        // The byte layer returns the original file; page info has the file and stored sizes.
        let mut budget = MAX_BROWSER_PIECES_PER_VIEW;
        let blob = fetch_cid_blob_with_sources(
            &cid,
            Some(sha.as_str()),
            Some(html.len()),
            MAX_DOWNLOAD_BYTES,
            &FailingStorageSource,
            Some(&lez),
            &mut budget,
            &mut m.disk_cache,
        )
        .unwrap();
        assert_eq!(blob.bytes, html.as_bytes());
        let meta = blob.lez_meta.as_ref().unwrap().to_json();
        assert_eq!(meta["size"], html.len());
        assert_eq!(meta["version"], 2);
        assert_eq!(meta["encoding"], "zstd");
        assert!(meta["stored_size"].as_u64().unwrap() < html.len() as u64);
        assert_eq!(meta["program_id"], prog_str);
        // A pinned SHA-256 of the stored (compressed) bytes is not the file's: refused.
        let wrong_pin = crate::lez_chunk::hex_encode(&[0x11u8; 32]);
        let mut budget = MAX_BROWSER_PIECES_PER_VIEW;
        assert!(fetch_cid_blob_with_sources(
            &cid,
            Some(wrong_pin.as_str()),
            None,
            MAX_DOWNLOAD_BYTES,
            &FailingStorageSource,
            Some(&lez),
            &mut budget,
            &mut m.disk_cache,
        )
        .is_err());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn unified_cid_single_chunktech_image_root_renders_with_mime() {
        let (mut m, base) = round3_test_browser("unified-single-image");
        let prog_str = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
        let mut lez_fetcher = MemoryLezFetcher::new(prog_str);

        let png_bytes: [u8; 24] = [
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x08,
        ];
        let (png_cid, png_sha) =
            lez_fetcher.insert_file("png", &png_bytes, "pic.png", "image/png");
        let (bad_png_cid, _) =
            lez_fetcher.insert_file("badpng", b"<html>not a png</html>", "fake.png", "image/png");

        let lez = LezSource {
            fetcher: &lez_fetcher,
            program_ids: &[prog_str.to_owned()],
        };

        let res = m
            .fetch_static_site_with_sources(
                &png_cid,
                "",
                "lns://pic",
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap();
        assert_eq!(res["mode"], "single");
        assert_eq!(res["kind"], "image");
        assert_eq!(res["content_type"], "image/png");
        assert_eq!(res["source"], "LEZ");
        assert_eq!(res["root_source"], "LEZ");
        assert_eq!(res["verified"], true);
        assert_eq!(res["sha256"], png_sha);
        assert_eq!(res["title"], "pic.png");
        let img_key = format!("cid://{png_cid}");
        assert!(res["image_data_map"][&img_key]["file_url"]
            .as_str()
            .unwrap()
            .starts_with("file://"));
        assert_eq!(res["image_data_map"][&img_key]["natural_width"], 8);
        assert_eq!(res["image_data_map"][&img_key]["natural_height"], 8);

        // Declared image/png whose bytes are not a PNG must be refused.
        let bad_err = m
            .fetch_static_site_with_sources(
                &bad_png_cid,
                "",
                "lns://fakepic",
                "/",
                960.0,
                ColorScheme::Light,
                MediaPrefs::default(),
                &FailingStorageSource,
                Some(&lez),
            )
            .unwrap_err();
        assert!(
            bad_err.starts_with("This file failed its check on LEZ"),
            "unexpected error: {bad_err}"
        );

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn basecamp_041_cache_get_image_data_url_handles_formats_limits_and_hash_mismatch() {
        let (mut m, base) = round3_test_browser("sandbox-img-api");

        // 1. PNG pass-through (by SHA-256 and by cached file:// URL)
        let rgba = image::RgbaImage::from_pixel(2, 2, image::Rgba([40, 80, 120, 255]));
        let mut png_cur = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(rgba.clone())
            .write_to(&mut png_cur, image::ImageFormat::Png)
            .unwrap();
        let png_bytes = png_cur.into_inner();
        let png_sha = sha256_hex(&png_bytes);
        let cached_png = m
            .disk_cache
            .put_verified(&png_bytes, &png_sha, AssetKind::Image, None)
            .unwrap();

        let png_reply: Value =
            serde_json::from_str(&m.cache_get_image_data_url(cached_png.file_url.clone())).unwrap();
        assert_eq!(png_reply["success"], true);
        assert_eq!(png_reply["value"]["status"], "ok");
        assert_eq!(png_reply["value"]["mime"], "image/png");
        assert_eq!(png_reply["value"]["converted"], false);
        assert!(png_reply["value"]["data_url"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,"));

        // 2. JPEG pass-through
        let jpg_bytes: Vec<u8> = vec![
            0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x03, 0x01, 0x11,
            0x00, 0xff, 0xd9,
        ];
        let jpg_sha = sha256_hex(&jpg_bytes);
        m.disk_cache
            .put_verified(&jpg_bytes, &jpg_sha, AssetKind::Image, None)
            .unwrap();
        let jpg_reply: Value =
            serde_json::from_str(&m.cache_get_image_data_url(jpg_sha.clone())).unwrap();
        assert_eq!(jpg_reply["success"], true);
        assert_eq!(jpg_reply["value"]["status"], "ok");
        assert_eq!(jpg_reply["value"]["mime"], "image/jpeg");
        assert_eq!(jpg_reply["value"]["converted"], false);
        assert!(jpg_reply["value"]["data_url"]
            .as_str()
            .unwrap()
            .starts_with("data:image/jpeg;base64,"));

        // 3. WebP -> PNG conversion
        let mut webp_cur = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(rgba)
            .write_to(&mut webp_cur, image::ImageFormat::WebP)
            .unwrap();
        let webp_bytes = webp_cur.into_inner();
        let webp_sha = sha256_hex(&webp_bytes);
        m.disk_cache
            .put_verified(&webp_bytes, &webp_sha, AssetKind::Image, None)
            .unwrap();
        let webp_reply: Value =
            serde_json::from_str(&m.cache_get_image_data_url(webp_sha)).unwrap();
        assert_eq!(webp_reply["success"], true);
        assert_eq!(webp_reply["value"]["status"], "ok");
        assert_eq!(webp_reply["value"]["mime"], "image/png");
        assert_eq!(webp_reply["value"]["converted"], true);
        assert!(webp_reply["value"]["data_url"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,"));

        // 4. GIF -> PNG conversion
        let gif_bytes: &[u8] = &[
            0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0xff,
            0xff, 0xff, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
            0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
        ];
        let gif_sha = sha256_hex(gif_bytes);
        m.disk_cache
            .put_verified(gif_bytes, &gif_sha, AssetKind::Image, None)
            .unwrap();
        let gif_reply: Value =
            serde_json::from_str(&m.cache_get_image_data_url(gif_sha)).unwrap();
        assert_eq!(gif_reply["success"], true);
        assert_eq!(gif_reply["value"]["status"], "ok");
        assert_eq!(gif_reply["value"]["mime"], "image/png");
        assert_eq!(gif_reply["value"]["converted"], true);

        // 5. Unsupported cached blob (BMP) returns plain "unsupported", no data_url
        let bmp_bytes = b"BM\x36\x00\x00\x00\x00\x00\x00\x00\x36\x00\x00\x00";
        let bmp_sha = sha256_hex(bmp_bytes);
        m.disk_cache
            .put_verified(bmp_bytes, &bmp_sha, AssetKind::Blob, None)
            .unwrap();
        let bmp_reply: Value =
            serde_json::from_str(&m.cache_get_image_data_url(bmp_sha)).unwrap();
        assert_eq!(bmp_reply["success"], true);
        assert_eq!(bmp_reply["value"]["status"], "unsupported");
        assert_eq!(bmp_reply["value"]["reason"], "unsupported");
        assert!(bmp_reply["value"]["data_url"].is_null());

        // 6. Over-limit cached PNG (> 6 MiB compressed) returns plain "too large", no data_url
        let mut big_png = vec![
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H',
            b'D', b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        ];
        big_png.resize(crate::cache::MAX_SANDBOX_IMAGE_BYTES + 1, 0);
        let big_sha = sha256_hex(&big_png);
        m.disk_cache
            .put_verified(&big_png, &big_sha, AssetKind::Image, None)
            .unwrap();
        let big_reply: Value =
            serde_json::from_str(&m.cache_get_image_data_url(big_sha)).unwrap();
        assert_eq!(big_reply["success"], true);
        assert_eq!(big_reply["value"]["status"], "too_large");
        assert_eq!(big_reply["value"]["reason"], "too large");
        assert!(big_reply["value"]["data_url"].is_null());

        // 7. Hash mismatch on disk is refused and never returns bytes
        let mut tampered = png_bytes.clone();
        tampered[0] ^= 0xff;
        fs::write(&cached_png.path, &tampered).unwrap();
        let corrupt_reply: Value =
            serde_json::from_str(&m.cache_get_image_data_url(png_sha)).unwrap();
        assert_eq!(corrupt_reply["success"], true);
        assert_eq!(corrupt_reply["value"]["status"], "corrupt");
        assert!(corrupt_reply["value"]["data_url"].is_null());
        assert!(!cached_png.path.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn render_pdf_page_validates_bounds_pinning_non_pdf_bytes_and_missing_tools() {
        let base = std::env::temp_dir().join(format!(
            "lns-render-pdf-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let cache_dir = base.join("cache");
        let empty_mod_dir = base.join("lns_browser_core");
        fs::create_dir_all(&cache_dir).unwrap();
        fs::create_dir_all(&empty_mod_dir).unwrap();

        let mut m = LnsBrowser::default();
        m.storage_api = String::new();
        m.disk_cache = VerifiedDiskCache::new(&cache_dir).unwrap();

        let storage_cid = "z4W2jPdfTestCid000000000000000000000000000000000";

        // 1. Page 0 and out-of-bounds page rejected.
        let r0: Value = serde_json::from_str(&m.render_pdf_page(
            storage_cid.to_owned(),
            "a".repeat(64),
            "0".to_owned(),
            "900".to_owned(),
        ))
        .unwrap();
        assert_eq!(r0["success"], false);
        assert!(r0["error"].as_str().unwrap_or("").contains("out of bounds"));

        let r_big: Value = serde_json::from_str(&m.render_pdf_page(
            storage_cid.to_owned(),
            "a".repeat(64),
            "99999".to_owned(),
            "900".to_owned(),
        ))
        .unwrap();
        assert_eq!(r_big["success"], false);

        // 2. Unpinned non-lez-chunk CID refused.
        let r_unpinned: Value = serde_json::from_str(&m.render_pdf_page(
            storage_cid.to_owned(),
            String::new(),
            "1".to_owned(),
            "900".to_owned(),
        ))
        .unwrap();
        assert_eq!(r_unpinned["success"], false);

        // 3. Cached non-PDF bytes produce a clear error.
        let html = b"<!doctype html><html><body>not a pdf</body></html>";
        let html_sha = sha256_hex(html);
        m.disk_cache
            .put_verified(html, &html_sha, AssetKind::Blob, None)
            .unwrap();
        let err_non_pdf = m
            .render_pdf_page_inner(
                storage_cid,
                &html_sha,
                "1",
                "900",
                Some(&empty_mod_dir),
            )
            .unwrap_err();
        assert!(err_non_pdf.contains("not a valid PDF"), "{err_non_pdf}");

        // 4. Valid cached PDF with missing bundled tools returns a clear error (never crashes).
        let pdf = b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n";
        let pdf_sha = sha256_hex(pdf);
        m.disk_cache.put_verified_pdf(pdf, &pdf_sha).unwrap();
        let err_missing_tools = m
            .render_pdf_page_inner(
                storage_cid,
                &pdf_sha,
                "1",
                "900",
                Some(&empty_mod_dir),
            )
            .unwrap_err();
        assert!(
            err_missing_tools.contains("pdfinfo") || err_missing_tools.contains("not found"),
            "{err_missing_tools}"
        );

        let _ = fs::remove_dir_all(&base);
    }
}
