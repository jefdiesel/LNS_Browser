# Names Browser Security Re-Check (Round 3)

- **Date:** 2026-11-26
- **Scope:** Static audit of `lns-browser/basecamp-module/rust-lib/src/` (`lib.rs`, `sanitize.rs`, `static_render.rs`, `cache.rs`, `links.rs`, `storage.rs`) and `lns-browser/basecamp/qml/` (`Main.qml`, `StaticPage.qml`, `StaticNode.qml`, `logic.mjs`), against `SECURITY-REVIEW-1.md`, `RECHECK.md`, `REPORT-SECURITY-2.md`, `REPORT-UI.md`, `REPORT-STORAGE.md`, and `CLAIMS.md`.
- **Threat model:** Hostile LNS site, hostile Logos Storage node, hostile name lookup (LEZ RPC).
- **Test baseline (reported in job brief):** 63 Rust tests pass, 44 JS tests pass (no commands executed during this static review).

---

## 1. Status of Every Finding from Round 1 (`SECURITY-REVIEW-1.md`) and Recheck 1 (`RECHECK.md`)

### A. Original Findings (`SECURITY-REVIEW-1.md`, Findings 1–16)

1. **Orig #1 — `Text.AutoText` HTML injection in QML (`<img src="https://...">` / local `file://` SSRF)**
   - **Status:** `Fixed`
   - **Evidence:** Every `Text` item in `Main.qml` (including all new Favorites, History, Back/Forward, menu, dialog, and stale-banner labels at `Main.qml:4517,4532`), `StaticPage.qml:191,215`, and non-RichText `StaticNode.qml:373,917,1019` sets `textFormat: Text.PlainText`. Only `StaticNode.qml:227,776` use `Text.RichText`, fed exclusively by `build_rich_html_from_runs` (`static_render.rs:4602-4690`) or `cleanFragment` (`logic.mjs:2046-2105`), neither of which emits `<img>`. `links.rs:138` and `logic.mjs:884` reject `< > " '` in segment names.
   - **Bypass attempt:** Tried injecting `"><img src="https://x.test/p">` via CSS `font-family` or `href` into `build_rich_html_from_runs`, and via new UI-round `<title>`, History, Favorites, and stale-banner text. Blocked: `static_render.rs:3151-3155` strips everything outside `[A-Za-z0-9 ,-_]` from `font-family`, `static_render.rs:4655,4662` HTML-escapes all style/href/text values, and every UI-round `Text` uses `Text.PlainText`.

2. **Orig #2 — Infinite loop in HTML attribute scanner on `/` (`sanitize.rs`)**
   - **Status:** `Fixed`
   - **Evidence:** `has_attr_flag` (`sanitize.rs:1952,1995`) and `extract_attr` (`sanitize.rs:2245,2265,2299`) skip `b'/'` alongside ASCII whitespace and guard every loop iteration with `if i == loop_start { i += 1; }`.
   - **Bypass attempt:** Tested `<a / download>`, `<img a/b=c/>`, `<svg =x/>`, and stray `/` inside unquoted/quoted values. Every branch strictly advances `i`; no non-terminating path remains.

3. **Orig #3 — CSS `var()` exponential OOM and selector-list amplification**
   - **Status:** `Fixed`
   - **Evidence:** `static_render.rs:1716-1738` shares one `Arc<Vec<CssDecl>>` across up to `MAX_SELECTORS_PER_RULE = 64` with `MAX_TOTAL_CSS_DECLS = 16_384`. `resolve_css_vars_into` (`static_render.rs:2904-2946`) enforces `MAX_VAR_DEPTH = 8`, `MAX_VAR_VALUE_BYTES = 4096`, and `MAX_VAR_EXPANSIONS = 64`. `resolve_dom_styles` (`static_render.rs:2587-2886`) caps `MAX_MATCHED_DECLS_PER_NODE = 512`, `MAX_TOTAL_STYLE_DECL_EVALS = 250_000`, and `MAX_TOTAL_SELECTOR_CHECKS = 2_000_000`.
   - **Bypass attempt:** Tried chained `--a`..`--z` doubling via `var(--prev) var(--prev)` and multi-rule selector amplification. `resolve_css_vars_into` stops at 4 KiB / 64 expansions / depth 8; global selector and declaration budgets cap worst-case work cleanly.

4. **Orig #4 — Exponential backtracking in CSS descendant selector matching**
   - **Status:** `Fixed`
   - **Evidence:** `MAX_SELECTOR_PARTS = 16` (`static_render.rs:35,2158`), and `selector_matches` (`static_render.rs:2316-2371`) uses an iterative $O(P \cdot D)$ dynamic-programming pass over fixed stack arrays `[usize; MAX_DEPTH + 4]` and `[bool; MAX_DEPTH + 4]`.
   - **Bypass attempt:** Tried `div div div ... div span` (16 parts) against a 64-deep `<div>` chain. Runs in at most $16 \times 64$ comparisons with zero heap allocations.

5. **Orig #5 — Stack overflow in recursive CSS value parsers**
   - **Status:** `Fixed`
   - **Evidence:** `MAX_CSS_VALUE_DEPTH = 8` (`static_render.rs:36`) is enforced in `parse_length_px_depth` / `parse_length_expr_px_depth` (`static_render.rs:3678-3789`), `parse_grid_template_columns_depth` / `parse_single_grid_track_depth` (`static_render.rs:3967-4060`), and `parse_css_color_depth` / `parse_color_mix_depth` (`static_render.rs:4066-4199`).
   - **Bypass attempt:** Tried alternating `calc(min(max(clamp(...))))`, nested `repeat(1, minmax(...))`, and nested `color-mix(in srgb, color-mix(...), red)`. Every recursive path increments `depth` and returns `None` above 8.

6. **Orig #6 — Unverified bytes drawn or saved (direct `cid://`, unpinned subresources, download verification)**
   - **Status:** `Partly`
   - **Evidence:** Unpinned roots, direct `cid://`, folders, pages, CSS, images, SVGs, fonts, and downloads are refused unless a 64-hex SHA-256 pin is present and matches (`lib.rs:1063,1099,1626,1696,1832,2006,2092,2216,3268,3426`; `Main.qml:1677,1699,1780,2681,3092,3103,3220,3241,3263,3318`). Basecamp downloads stage into a private `.part` file in the plugin cache and move into `~/Downloads` only after SHA-256 verification (`lib.rs:3339-3454`).
   - **Bypass attempt:**
     1. *Stale-while-revalidate asset swap bypass (succeeded — see New Finding #2):* A hostile Storage node can delay an uncached old-version CSS/image/font until after `swapInVerifiedBackgroundUpdate` (`Main.qml:2396-2419`) renders the new version; because `navSeq` is not incremented and `activeDownloads` is not cleared, the old asset passes its old SHA-256 and overwrites the new page's asset while `✓ VERIFIED` shows.
     2. *CID multihash unchecked:* `storage.rs:46-48,281-291` never checks the CID multihash against downloaded bytes, relying solely on the RPC-supplied `cid.sha256` pin (a hostile RPC can pair any syntactically valid CID string with any SHA-256).
     3. *Staged-download timeout mismatch:* `Main.qml:278` aborts `activeSaves` after 30 s while `lib.rs:620,633` / `Main.qml:1383` allow 60 s; a Storage node stalling between 30 s and 60 s can still write the `.part` file in the cache after QML drops it, and `cache.rs:1523` skips `.part` files during size eviction (does not land in `~/Downloads`, only leaks cache disk space).

7. **Orig #7 — Persistent `✓ VERIFIED` badge & hostile RPC forging `✓ VERIFIED` / `✓ ON CHAIN`**
   - **Status:** `Partly` (UI transitions fixed; RPC trust **Open**; new stale/internal-tab regressions)
   - **Evidence:** `beginTabNavigationState`, `stopTabLoadingState`, `errorTabState`, `notFoundTabState`, `noSiteTabState`, and `formatBadgeState` (`logic.mjs:2960-3209`) clear `verified`, `onChainVerified`, and `staleVersion` across navigations/stops/errors. However, `names.resolve` and `names.page` (`Main.qml:1689,1715`) still have no light-client proof or signature check.
   - **Bypass attempt:**
     1. *Hostile RPC (succeeded — architectural open):* An attacker controlling the RPC returns `{ cid, texts: { "cid.sha256": <attacker-hash> } }` (or forged `SetPage` HTML) and receives `✓ VERIFIED` or `✓ ON CHAIN`. Worse, if the attacker's blob is already in the local SHA-256 cache, Logos Storage is never even contacted.
     2. *Cross-name `"older version"` spoofing (succeeded — see New Finding #1):* Hostile RPC sets `record.name = "evil"` when the user visits `lns://nameswallet`, causing `Main.qml:1786` to show `evil`'s cached page under `lns://nameswallet` as `"older version"`.
     3. *Home/History attachment race (succeeded — see New Finding #6):* Clicking Home or History while a navigation is in flight does not bump `navSeq` (`Main.qml:720-831`), allowing the in-flight page (with `verified: true`) to attach onto the Home/History tab.

8. **Orig #8 — Windows `cmd /C start` command injection & `Qt.openUrlExternally` fallback**
   - **Status:** `Fixed`
   - **Evidence:** Windows uses Win32 `ShellExecuteW` directly (`lib.rs:2608,3218-3253`), macOS uses `/usr/bin/open` (`lib.rs:2596`), Linux uses `xdg-open` (`lib.rs:2602`). `is_safe_external_https_url` (`lib.rs:515-615`, called in `sanitize.rs:573`) and `isExternalHttpsUrl` (`logic.mjs:432-480`) enforce a strict ASCII RFC 3986 `https://` allowlist rejecting quotes, whitespace, control characters, `%00`/`%0a`/`%0d`, userinfo (`@`), and shell metacharacters. `Qt.openUrlExternally` is gone (`Main.qml:1386-1400`).
   - **Bypass attempt:** Tried `https://example.com/a&calc.exe`, `https://example.com/%0a`, `https://user@example.com`, `javascript:alert(1)`, `file:///etc/passwd`, and Unicode fullwidth characters. All rejected before reaching the OS launcher.

9. **Orig #9 — Graphics memory & GUI-thread DoS (SVG `<use>`, giant `viewBox`, raster decompression bomb)**
   - **Status:** `Fixed`
   - **Evidence:** `StaticNode.qml:844,894-895` sets acyclic `Image.sourceSize` via `computeImageSourceSizeCap` (`logic.mjs:1786-1798`, max `2048x2048`). `cache.rs:32`, `lib.rs:859,989,1231,1345`, `logic.mjs:34,1800-1824`, and `Main.qml:3685` enforce `MAX_PAGE_IMAGE_PIXELS = 64 MP` and SVG header/pixel/op/path caps (`MAX_PAGE_SVG_OPS = 1024`, `MAX_PAGE_SVG_PATH_BYTES = 128 KiB`). `<use>` is not in the SVG allowlist (`sanitize.rs:1710-1715`; `logic.mjs:2562-2594`).
   - **Bypass attempt:** Tried combining 64 MP of inline `data:` images (counted inside Rust's `render_static_page` at `lib.rs:989-1008`) with 64 MP of fetched Storage images (counted inside QML's `createPageAssetBudget(0, 0)` at `Main.qml:1102`, which does not seed `image_pixels_used` from Rust). That reaches 128 MP (~512 MiB worst-case decoded RGBA, capped at 16 MiB per image) rather than 64 MP, and `<line>` in `sanitize.rs:1822` omits its ~20 bytes from `total_path_bytes` (capped at ~5 KiB by `MAX_SVG_OPS = 256`). Both remain bounded well below an OOM crash, though seeding Rust's inline pixel count into QML would tighten the budget to a strict 64 MP.

10. **Orig #10 — Cross-site cache poisoning via CID-keyed caches**
    - **Status:** `Fixed`
    - **Evidence:** `cid-index.json` is deleted. Disk cache (`cache.rs:1143-1465`) keys strictly by 64-hex SHA-256 and re-hashes bytes on every read, deleting any tampered file. `folder_cache` (`links.rs:142-159,538-588`, max 64 entries) and QML `linksCache`/`imageCache`/`cssCache`/`fontCache` (`Main.qml:69-72`; `logic.mjs:963-1018`, max 128 entries each) are all keyed by SHA-256.
    - **Bypass attempt:** Tried colliding two sites pointing at the same CID with different SHA-256 pins, and tampering with a cached file on disk. Disk reads re-verify SHA-256 and evict mismatches; memory caches never index by CID alone.

11. **Orig #11 — Privacy leaks (`advertise`, `cid://` beacons, `eprintln!`, per-click RPC)**
    - **Status:** `Partly`
    - **Evidence:** `storage_download_chunks` (`lib.rs:2676-2678`) and `download_verified_file_in_dir` (`lib.rs:3346`) force `advertise = false` and default `isPrivate = true`. Arbitrary unpinned `cid://` subresources are refused (`lib.rs:817,1099`; `Main.qml:3092,3103,3220,3241,3263,3318`). All `eprintln!` calls are removed from Rust production code.
    - **Bypass attempt:**
      1. Every navigation and intra-site link click still sends a live `names.resolve` RPC request (`Main.qml:1689`).
      2. Storage round added a single hardcoded seed peer (`seed.lnsweb.online:8173`, `lib.rs:617-618`; `Main.qml:1526,1672`) connected on startup and every navigation (see New Finding #4).
      3. UI/Storage rounds leave `last_verified_sites` and `avatars` in `state.json` after `"Clear history"` (see New Finding #3).

12. **Orig #12 — Font hijacking via persistent `loadedFontMap` & SFNT `name` table**
    - **Status:** `Fixed`
    - **Evidence:** `StaticPage.qml:139-143` clears `loadedFontMap` on `onPageKeyChanged` (which includes `navSeq`, `Main.qml:4875`). `cache.rs:105-174,203-424,1176-1215` accepts only raw SFNT (`ttf`/`otf`), rejects reserved UI/system names (`Menlo`, `Avenir Next`, `SF Pro`, etc.), rewrites the entire `name` table to `lns-<sha256[..12]>`, and serves only `isolated-<sha256>.<ext>`. `StaticPage.qml:42-47,89-96` refuses any `FontLoader` whose family does not match `lns-<12hex>`.
    - **Bypass attempt:** Tried `ttcf` font collections (rejected by `sniff_sfnt_font_extension` at `cache.rs:180-184`), WOFF/WOFF2 (rejected), and name IDs 1/3/4/6/16/18/21 claiming `Menlo` (rejected, and entire `name` table is replaced). Hardening note: an OTF (`OTTO`) font's internal `CFF ` table still retains its PostScript `FontName`, though `QFontDatabase` / CoreText family registration keys off the rewritten SFNT `name` table and `StaticPage.qml:46` checks `FontLoader.name`.

13. **Orig #13 — Disguised `<a download>` one-click save to `~/Downloads`**
    - **Status:** `Fixed`
    - **Evidence:** `handleStaticLinkActivated` (`Main.qml:943-958`) routes through `requestNativeDownload` (`Main.qml:962-992`) and `prepareDownloadConfirmation` (`logic.mjs:1254-1282`) to a chrome confirmation bar (`Main.qml:4359-4393`) showing the sanitized filename, CID, and pinned SHA-256 before `confirmPendingDownload` (`Main.qml:994-1022`) begins the save.
    - **Bypass attempt:** Tried triggering a download without clicking `Save file` in the chrome bar. No code path invokes `download_verified_file` directly from page markup or link clicks.

14. **Orig #14 — Leftover WebKit (`BrowserWindow.qml`) and loopback HTTP server (`server.rs`)**
    - **Status:** `Fixed`
    - **Evidence:** `BrowserWindow.qml`, `server.rs`, `QtWebView`, `site_open`, and `experimental_webkit` are absent from `lns-browser/basecamp/` and `lns-browser/basecamp-module/rust-lib/src/`. (Note: `lns-browser/package.json` still exists in the repository for the separate Node CLI/gateway, not compiled into or loaded by the Basecamp plugin.)
    - **Bypass attempt:** Searched QML and Rust for any web view or loopback socket listener; none exist.

15. **Orig #15 — In-page `Verified Downloads` spoofing & unscoped `cache_set_dir` / `/tmp` fallback**
    - **Status:** `Fixed`
    - **Evidence:** `cache_set_dir` confines paths to a private subdirectory under the Basecamp plugin cache root (`cache.rs:852-903`; `lib.rs:269-298,2323-2334`), rejecting symlinks and traversal; `default_disk_cache` fails closed with no `/tmp` fallback (`lib.rs:300-309`). The `Verified Downloads` strip is rendered in chrome outside `StaticPage` (`Main.qml:4436-4497`).
    - **Bypass attempt:** Tried passing `../` or a symlink path to `cache_set_dir`; rejected by `validate_and_create_confined_cache_dir`.

16. **Orig #16 — Unbounded URL length & 4 MiB pure-JS asset processing on the GUI thread**
    - **Status:** `Fixed`
    - **Evidence:** `MAX_URL_BYTES = 2048` (`links.rs:23,225`; `logic.mjs:20,551`). Asset byte caps are enforced per kind (`Main.qml:2696-2705`), SVG chunks are sniffed on chunk 0 (`Main.qml:438-444`), and binary image/font chunks are verified and cached in Rust via `cache_put_verified_chunks` (`lib.rs:2417-2453`; `Main.qml:2820-2891`).
    - **Bypass attempt:** Tried a 10 KiB `lns://` URL and a 2 MiB binary PNG over Basecamp chunks; URL is rejected early and binary chunks stay out of JS base64 decoding.

---

### B. Recheck-1 New Findings (`RECHECK.md`, New Findings 1–9)

17. **Recheck-1 New #1 — Basecamp download dedup bypass, unverified bytes written to `~/Downloads`, and `storage_download_to_url`**
    - **Status:** `Partly`
    - **Evidence:** `storage_download_to_url` is removed; `canCoalesceDownload` (`logic.mjs:1022-1032`) + unique-ID `DownloadRegistry` (`logic.mjs:1036-1106`) require matching `expectedSha256`; `download_verified_file` stages into `dl-stage-<pid>-<seq>.part` inside the private cache (`lib.rs:3339-3392`), tracks concurrent saves in `pending_saves`/`activeSaves` (`Main.qml:482,1366`; `logic.mjs:1110-1189`), and moves to `~/Downloads` only after SHA-256 verification (`lib.rs:3394-3454`).
    - **Bypass attempt:** Coalescing two downloads with the same CID and different `expectedSha256` is blocked. However, stalling a download between 30 s (`Main.qml:278`) and 60 s (`lib.rs:620,633`) causes QML to expire and abort the save before `storage_module` finishes, which can leave an uncleaned `.part` file in the cache directory (`cache.rs:1523` skips `.part` during eviction). Unverified bytes still never enter `~/Downloads`.

18. **Recheck-1 New #2 — CSS selector-list amplification & per-node `custom_vars` HashMap cloning**
    - **Status:** `Fixed`
    - **Evidence:** `Arc<Vec<CssDecl>>` sharing (`static_render.rs:1716-1738`), persistent layered `Arc<VarScope>` (`static_render.rs:2533-2576`), zero-copy `MatchedDecl<'a>` (`static_render.rs:2578-2585`), contiguous same-`Arc` rule deduplication (`static_render.rs:2662-2686`), and global budgets (`MAX_TOTAL_SELECTOR_CHECKS = 2_000_000`, `MAX_TOTAL_STYLE_DECL_EVALS = 250_000`).
    - **Bypass attempt:** Tried deeply nested custom-property definitions (depth 64, 6,000 nodes) and 64-selector rules matching the same node; no parent `HashMap` cloning occurs and duplicate matches of the same rule are skipped.

19. **Recheck-1 New #3 — Font-family collision via SFNT internal `name` table**
    - **Status:** `Fixed`
    - **Evidence:** `cache.rs:105-424,1176-1215` validates raw SFNT, rejects reserved names, rewrites the `name` table to `lns-<sha256[..12]>`, and writes `isolated-<sha256>.<ext>`; `StaticPage.qml:42-47,89-96` enforces the `lns-<12hex>` prefix.
    - **Bypass attempt:** Tried crafting a TTF whose `name` table declares `Avenir Next` or `Menlo`; rejected before caching, and even accepted fonts have their `name` table completely replaced.

20. **Recheck-1 New #4 — Multi-image RGBA & multi-SVG page memory exhaustion**
    - **Status:** `Fixed`
    - **Evidence:** Page-wide `MAX_PAGE_IMAGE_PIXELS = 64 MP`, `MAX_PAGE_SVG_OPS = 1024`, `MAX_PAGE_SVG_PATH_BYTES = 128 KiB` (`cache.rs:32`; `lib.rs:859,3472-3527`; `logic.mjs:29-34,1800-1875`; `Main.qml:3683-3687`) plus acyclic `Image.sourceSize <= 2048` (`StaticNode.qml:844,894-895`).
    - **Bypass attempt:** As noted in Orig #9, mixing Rust-materialized inline `data:` images (up to 64 MP) with QML-fetched Storage images (up to 64 MP) reaches 128 MP total because `Main.qml:1102` initializes `createPageAssetBudget(0, 0)` without importing Rust's inline pixel count. Still bounded far below the original multi-GiB crash.

21. **Recheck-1 New #5 — Unbounded `Verified Downloads` chrome bar & unpinned `cid://` labeling**
    - **Status:** `Fixed`
    - **Evidence:** `MAX_PAGE_DOWNLOADS = 16` (`sanitize.rs:33,345`; `static_render.rs:47,4755,4828`), `filterVerifiedBarDownloads` (`logic.mjs:1193-1250`) requires valid CID + 64-hex SHA-256 + safe filename and truncates labels to 48 chars, and `Main.qml:4436-4497` constrains the bar to fixed height `px(36)` inside a horizontal `Flickable`.
    - **Bypass attempt:** Tried embedding 500 `<a download>` links and unpinned `cid://` links; capped at 16 verified entries and never expands vertically over the page.

22. **Recheck-1 New #6 — Deep-DOM stack overflow outside the 64 MiB worker thread**
    - **Status:** `Fixed`
    - **Evidence:** `RenderNode.style` is boxed (`static_render.rs:509`), `Drop` (`:531-544`), `to_json` (`:628-657`), `resolve_dom_styles` (`:2587-2886`), `materialize_inline_node_assets` / `apply_image_assets_to_node` / `count_node_svg_work` (`lib.rs:959,3472,3546`), and QML `extractStaticTreeText` / `patchStaticTreeImages` (`logic.mjs:4748-4931`) are all iterative; both `render_static_html` and `render_static_markdown` fail closed on 64 MiB worker threads (`static_render.rs:800-821,966-996`).
    - **Bypass attempt:** Tested 64-deep nested HTML and Markdown paths across Rust render, JSON serialization, inline materialization, drop, and QML patching; all heavy walkers are heap-stack iterative.

23. **Recheck-1 New #7 — Unicode BiDi/RLO filename spoofing & unused `storage_download_to_url`**
    - **Status:** `Partly`
    - **Evidence:** `storage_download_to_url` is deleted, and BiDi/RLO/control characters are stripped from download filenames (`links.rs:117-140`; `lib.rs:348-364`; `sanitize.rs:2002-2065`; `logic.mjs:9-10,63-71,889-926`; `Main.qml:4373,4485`).
    - **Bypass attempt:** Tried putting `U+202E` (RLO) in `<title>` instead of `download="..."` — succeeded in UI-round Favorites, History, Tabs, and Back/Forward lists (see New Finding #5).

24. **Recheck-1 New #8 — `activeDownloads` CID-key overwrite & HTTP-mode binary handling**
    - **Status:** `Fixed`
    - **Evidence:** `DownloadRegistry` (`logic.mjs:1036-1106`; `Main.qml:2741-2782`) keys active transfers by unique download ID rather than CID; HTTP-mode binary assets are handled at `Main.qml:1851-1870`.
    - **Bypass attempt:** Tried concurrent downloads of the same CID with different `expectedSha256`; conflicting transfers no longer clobber each other in the map. (Minor Storage-round bug: on conflict, `Main.qml:2759-2767` calls `dispatchStorageError` even when `dl.bgUpdate` is set — see New Finding #7.)

25. **Recheck-1 New #9 — Remaining small-gap DoS (`polygon`/`polyline`, `selector_matches` allocs, fallback caps, `folder_cache` bound, `eprintln!`)**
    - **Status:** `Fixed`
    - **Evidence:** `MAX_SVG_POLYGON_TOKENS = 4096` (`logic.mjs:27,2638,2750`), `selector_matches` uses stack arrays (`static_render.rs:2328-2341`), `sanitizeHtmlFallback` caps at 256 blocks / 64 images (`logic.mjs:2147-2158`), `folder_cache` caps at 64 entries (`links.rs:24,142-159,578`), and no `eprintln!` calls exist in Rust production code.
    - **Bypass attempt:** Tried huge `<polygon points="...">` and flooding folder lookups; both hit hard bounds immediately.

---

## 2. New Problems Found in the Storage and UI Rounds (Ranked Most Serious First)

### 1. [High] Cross-name `"older version"` spoofing via RPC-controlled `record.name`
- **Where:** `lns-browser/basecamp/qml/Main.qml:1689-1711,1786-1789,1926-1969`, `lns-browser/basecamp/qml/logic.mjs:611-639`.
- **What goes wrong:** When a site's new root is not yet cached locally, `fetchCidPageNative` looks up the cached previous verified version using `siteInfoObj.name` (`Main.qml:1786`), which is populated from the RPC response's `record.name` field (`logic.mjs:629`), **not** `parsed.name` (the LNS name the user actually navigated to). By contrast, `cacheRecordAvatarIfPresent(parsed.name, info)` (`Main.qml:1696`) uses `parsed.name`.
- **Impact under the threat model:** If a user previously visited any site `lns://other` (so it is cached in `asset-cache/` and recorded in `lastVerifiedSites["other"]`) and later visits `lns://target`, a hostile name lookup (RPC) can return `{ name: "other", texts: { cid: "<unreachable>", "cid.sha256": "<random-64hex>" } }`. The browser immediately renders `lns://other`'s cached site under the address bar **`lns://target`** with badge **`older version`** and Inspector message `"Showing the last version of this site verified against this name's previous record"` — without needing to seed anything on Logos Storage.
- **Fix:** Pass `parsed.name` explicitly into `fetchCidPageNative` / `tryRenderCachedStaleVersion` and ignore RPC-returned `record.name` when keying `lastVerifiedSites`.

### 2. [High] Stale-while-revalidate asset mix-and-match downgrade (`✓ VERIFIED` new page drawn with old assets) & stale-render overwrite race
- **Where:** `lns-browser/basecamp/qml/Main.qml:1949-1969,2396-2419,2532-2547,3187-3196,3660-3711`.
- **What goes wrong:**
  1. `tryRenderCachedStaleVersion` calls `beginHtmlRenderWithParallelAssets` (`Main.qml:1967`), which dispatches network fetches for any uncached sub-assets (CSS, images, fonts) of the **older** version under the active `(tabId, navSeq)` — both generating unexpected network traffic for an old version and leaving old-version `activeDownloads` and `render_static_page` RPCs in flight.
  2. When the background fetch of the newer version verifies, `swapInVerifiedBackgroundUpdate` (`Main.qml:2396-2419`) swaps in the new page **without incrementing `navSeq` and without cancelling/clearing in-flight `activeDownloads`** from the stale render.
- **Impact under the threat model:** A hostile Logos Storage node can delay delivering an old `/style.css`, `/logo.png`, or `/font.ttf` until just after `swapInVerifiedBackgroundUpdate` swaps in the new version (which references the same relative path with a new SHA-256). Because `doneDl.navSeq === root.activeNavSeq` still matches, the old bytes pass their old `expectedSha256` and `onCssAssetResolved` / `applyVerifiedImageToTab` / `applyVerifiedFontToTab` apply the **old** stylesheet, image, or font to the **new** page while the chrome displays **`✓ VERIFIED`** for the new version. Likewise, a slow in-flight `render_static_page` callback from the stale version can complete after the swap and overwrite the new verified page.
- **Fix:** Increment `navSeq` / `activeNavSeq` and cancel/drop stale `activeDownloads` inside `swapInVerifiedBackgroundUpdate` before rendering the new version, and restrict `tryRenderCachedStaleVersion` sub-assets to local cache only (`cache_get_verified`, no network fetches).

### 3. [Medium-High] `"Clear history"` leaves timestamped visited sites (`last_verified_sites`), `avatars`, and cached blobs on disk; state files written non-atomically with default umask
- **Where:** `lns-browser/basecamp/qml/Main.qml:1153-1176,1341-1353`; `lns-browser/basecamp-module/rust-lib/src/lib.rs:904-938,2455-2505,2990-3013,3120-3161`.
- **What goes wrong:**
  1. Every verified site visit writes `{ name, root_cid, root_sha256, verified_at }` into `~/.config/lns-browser/state.json["last_verified_sites"]` (up to 256 sites) and `state.json["avatars"]` (up to 256 sites), alongside cached site files in `asset-cache/`. Clicking **History → Clear history → Confirm clear** (or deleting a single history item via `×`) calls `history_clear` / `history_remove` (`Main.qml:1349-1353`), which clears `history.json` **only** — leaving the full list of visited LNS names and timestamps in `state.json`, avatar cache files, `asset-cache/`, `recentDownloads`, and open tab back/forward stacks intact.
  2. `write_persisted_json` (`lib.rs:929-938`) and `save_config_to_disk` (`lib.rs:904-917`) write `history.json`, `bookmarks.json`, `state.json`, and `config.json` directly with `fs::write` (non-atomic, no symlink check, default process umask such as `0644`, which is readable by other local users on shared machines).
- **Fix:** Purge `last_verified_sites` (and non-favorite `avatars`, plus optionally cached assets) when clearing or removing history, and write all `~/.config/lns-browser/*.json` files atomically via a temp file + rename with `0600` permissions on Unix and symlink checks.

### 4. [Medium] Hardcoded single built-in seed peer observes all uncached browsing CIDs, redials on every navigation, and cannot be disabled without configuring custom peers
- **Where:** `lns-browser/basecamp-module/rust-lib/src/lib.rs:617-629`; `lns-browser/basecamp/qml/logic.mjs:52-54,227-242`; `lns-browser/basecamp/qml/Main.qml:1526,1535-1603,1656-1672,2438,2475`.
- **What goes wrong:** By default, the browser connects to one hardcoded address (`seed.lnsweb.online:8173`, peer `16Uiu2HAmV94WU11PJqTHQJ5zaMmo4phh8M6ZQkEnBmSE2xE2uJio`) on startup, resets `peersConnectedForNavSeq = -1` on every navigation (`Main.qml:1672`) causing a redial attempt on every page load, and falls back to this seed peer whenever the Settings peer box is empty or commented out (`resolveEffectiveStoragePeers`, `logic.mjs:227-242`).
- **Impact under the threat model:** A single operator sees the user's IP address, libp2p peer ID, activity timing, and every uncached CID fetched, and can selectively stall or blackhole sites (triggering up to 6 retry attempts across ~5.5 minutes unless the user clicks Stop). Users cannot disable the built-in seed peer to use DHT-only discovery without entering another peer multiaddr.
- **Fix:** Add an explicit Settings toggle to disable the built-in seed peer, avoid redialing on every navigation when already connected, and avoid single-operator dependence over time.

### 5. [Medium] Unicode BiDi/RLO spoofing and missing URL validation in Favorites, History, Tabs, and `<title>`
- **Where:** `lns-browser/basecamp-module/rust-lib/src/static_render.rs:1354-1357`; `lns-browser/basecamp-module/rust-lib/src/lib.rs:2878-2988`; `lns-browser/basecamp/qml/logic.mjs:3409-3415,3720-3725`; `lns-browser/basecamp/qml/Main.qml:3999,5142,5509,5899`.
- **What goes wrong:** Round 2 stripped Unicode BiDi/override characters (`U+202A–U+202E`, `U+2066–U+2069`, etc.) from download filenames, but `<title>` extraction (`static_render.rs:1354`, `sanitize.rs:194`), `bookmarks_set` (`lib.rs:2893-2908`), `history_add` (`lib.rs:2942-2957`), `toggleBookmark` (`logic.mjs:3411`), and `recordHistoryEntry` (`logic.mjs:3722`) only strip `c.is_control()`. A hostile site can include `U+202E` in `<title>` to visually reverse or spoof text in tabs, Favorites tiles, the History page, and Back/Forward menus. Additionally, `bookmarks_set` and `history_add` do not validate that `url` is a valid `lns://` URL, and `bookmarks_get` / `history_get` return disk JSON without re-validating its schema.
- **Fix:** Apply `is_bidi_or_control` stripping to page `<title>`, bookmarks, and history titles/URLs, validate `parse_url(url)` in `bookmarks_set` and `history_add`, and sanitize entries loaded from disk.

### 6. [Low-Medium] In-flight navigation can attach a page onto the Home or History internal tab
- **Where:** `lns-browser/basecamp/qml/Main.qml:720-769,775-831,1094-1143,4870-4874`.
- **What goes wrong:** `showHomeInActiveTab` and `showHistoryPageInActiveTab` do not increment `tab.navSeq` or `activeNavSeq`. If a slow `render_static_page` or HTTP `fetch_static_site` resolves after the user switches that tab to Home (`⌂`) or History (`⌘Y`), `attachNativeStaticPage` matches `(tabId, navSeq)` and attaches `staticDoc` (with `verified: true`) onto the Home/History tab. Because `StaticPage.visible` (`Main.qml:4872`) does not check `!activeTabIsHistory`, the page paints over History while the URL bar is blank.
- **Fix:** Increment `tab.navSeq` and `activeNavSeq` in `showHomeInActiveTab` and `showHistoryPageInActiveTab` and cancel active downloads for that tab.

### 7. [Low-Medium] Stale-version edge bugs (stuck `"still loading"`, `bgUpdate` conflict wipes stale view, 30 s vs 60 s `.part` leak)
- **Where:** `Main.qml:1792-1799,2759-2767,4525`, `Main.qml:278` vs `lib.rs:620,633` & `cache.rs:1523`.
- **What goes wrong:**
  1. When `!basecampStorageReady`, `Main.qml:1792-1799` calls `tryRenderCachedStaleVersion(..., false)` so the stale banner stays on `"still loading"` indefinitely, no background fetch is queued, and the Retry button is hidden (`Main.qml:4525`).
  2. When a background update hits a CID conflict in `checkActiveConflictOrCoalesce` (`Main.qml:2759-2767`), it calls `dispatchStorageError` instead of `handleBackgroundUpdateFailure`, wiping the already-rendered stale page.
  3. `sweepExpiredSaves` (`Main.qml:278`) aborts staged saves after 30 s while `downloadToUrl` (`lib.rs:620,633`) runs up to 60 s, which can leave orphaned `.part` files inside the cache folder that `enforce_size_cap` (`cache.rs:1523`) never evicts.
- **Fix:** Start/retry the background update once `basecampStorageReady` becomes true (or pass `true` so Retry is shown), route `dl.bgUpdate` conflicts to `handleBackgroundUpdateFailure`, align `activeSaves` timeout to `>= 65 s`, and reap old `.part` files older than the timeout during cache cleanup.

### Avatar Decode Check (`cache.rs:613-698`, `Main.qml:1244-1275,3973,5115,5484,5875`)
- **Result: Solid against hostile bytes, with two minor caveats.** `decode_and_validate_avatar_data_url` enforces `<= 12 KiB` decoded size, ASCII-only data URLs, strict `image/png|jpeg|gif|webp;base64,` allowlist (no SVG, no external URLs), strict base64 decoding, magic-byte verification matching the declared MIME type, and image header dimension bounds `<= 256x256` before writing a verified `file://` image under the confined cache. All avatar `Image` elements render local `file://` URLs only with `asynchronous: true` and `sourceSize <= 128`.
- **Minor notes:** (a) A hostile RPC can still supply a valid `<= 12 KiB, <= 256x256` spoofed icon for any visited LNS name (inherent to trusting RPC records); (b) if a name's record later changes from a valid avatar to an invalid data URL, `Main.qml:1254` fails silently and keeps showing the old cached avatar instead of clearing it.

---

## 3. Verification of Public Claims (`neon-job/CLAIMS.md`)

| # | Public Claim (`CLAIMS.md`) | Verdict | One-Line Evidence | Exact Wording That Makes It True |
|---|---|---|---|---|
| 1 | "Names Browser has no web engine: no WebKit, no Chromium, no JavaScript engine." | **Partly** | No WebKit, Chromium, or page JavaScript engine exists (`Main.qml:1-5`, `StaticPage.qml`, `StaticNode.qml`, `lib.rs:9-13`), but Qt Quick's own QV4 JS engine runs the browser's UI chrome (`Main.qml`, `logic.mjs`). | "Names Browser has no web engine: no WebKit, no Chromium, and no JavaScript engine for pages." |
| 2 | "No JavaScript, ever: a page's scripts are never run." | **True** | WebKit is deleted; `<script>` and event handlers are stripped in Rust/JS (`static_render.rs:65-69,1336-1342`; `sanitize.rs:44-47`; `logic.mjs:1984`) and pages draw only as Qt Quick primitives (`StaticPage.qml`, `StaticNode.qml`). | *(Already true.)* |
| 3 | "Pages are drawn natively in Qt inside Logos Basecamp." | **True** | `Main.qml:1-4,4867-4892` renders `StaticPage.qml` and `StaticNode.qml` natively inside Basecamp using only `QtQuick`, `QtQuick.Controls`, and `QtQuick.Layouts`. | *(Already true.)* |
| 4 | "Every file comes from Logos Storage and is checked against the SHA-256 pinned in the name's on-chain record (or its folder list) before it's shown. Mismatch = refused." | **Partly** | Logos Storage files require matching 64-hex SHA-256 pins before display or save (`lib.rs:1063,1626,3268,3426`; `Main.qml:1677,1699,2944`), but `SetPage` HTML and name avatars come from the RPC (`Main.qml:1696,1715`), RPC records are not cryptographically verified (`Main.qml:1689`), and the stale-swap race (`Main.qml:2396-2419`) can paint an old sub-asset onto a newly swapped page. | "Every Logos Storage file is checked against the SHA-256 pinned in the LNS record (or its folder list) returned by your configured LEZ RPC before it is shown or saved, and mismatches are refused; small on-chain `SetPage` pages and name avatars come directly from the LNS record via the RPC." *(Also fix the stale-swap race in `Main.qml:2396-2419`.)* |
| 5 | "The only network traffic: the name lookup and private Storage fetches of the site's own files. No trackers, no third-party requests." | **Partly** | Pages cannot make external `http(s)://` or unpinned `cid://` requests and Storage fetches force `isPrivate=true, advertise=false` (`lib.rs:2676-2678,3346`; `Main.qml:3092-3318`), but the browser also dials a hardcoded seed peer (`seed.lnsweb.online:8173`, `lib.rs:617-618`, `Main.qml:1526,1672`) on startup and every navigation, makes a live RPC lookup per click (`Main.qml:1689`), and can fetch uncached sub-assets for an older cached version (`Main.qml:1967`). | "Pages cannot make internet requests, load third-party trackers, or fetch arbitrary CIDs; network traffic is limited to LNS lookups via the configured LEZ RPC and private (non-advertising) Logos Storage fetches—including the built-in default seed peer unless replaced in Settings." |
| 6 | "While a site's newest version loads, the browser shows the last version it verified, marked as older." | **Partly** | `Main.qml:1819-1838,1926-2078,4500-4545` renders the cached previous verified version with an `"older version"` badge while fetching the new root, but `Main.qml:1786` keys the lookup on RPC-supplied `record.name` (allowing cross-name spoofing), `Main.qml:1792-1799` stalls without fetching when Storage is starting, and `Main.qml:1967,2396-2419` can fetch old sub-assets that race the new swap. | "When an LNS name's root changes and its previous verified version is still in the local cache, the browser shows that cached version marked as 'older version' while fetching the new version in the background once Storage is ready." *(And fix `Main.qml:1786` and `Main.qml:2396-2419`.)* |
| 7 | "Favorites, history, verified downloads." | **True** | Implemented in `Main.qml:4436-4497,5033-5571`, `logic.mjs:1193-1282,3389-3734`, and `lib.rs:2853-3013,3256-3463` (Favorites grid, searchable History page, and confirmation-gated SHA-256-staged downloads to `~/Downloads`; note New Finding #3 on `"Clear history"` leaving `state.json` records). | *(Already true; fix `"Clear history"` to also clear `last_verified_sites`.)* |
