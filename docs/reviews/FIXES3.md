# Names Browser: Round 3 Fixes

These fixes answer `RECHECK3.md` section 2 (7 new findings) and two cheap "Partly" items from section 1. The baseline is commit `772d402`, the code shipped as Names Browser 0.4.4. Public claims (section 3) are unchanged; this change makes the code match them.

Paths are relative to the repository root. `Main.qml` and `logic.mjs` are in `basecamp/qml/`, and the `*.rs` files are in `basecamp-module/rust-lib/src/`. Line numbers refer to the committed tree.

**Tests:** Rust 68 passed, 0 failed (`cargo +1.95.0 test` on macOS; baseline 63). JS 55 passed, 0 failed (`node --test basecamp/logic.test.mjs`; baseline 44). QML load check: `Main.qml`, `StaticPage.qml` and `StaticNode.qml` all load. qmllint reports no new warning categories; the `Main.qml` unqualified-access count went from 733 to 732.

---

## 1. [High] Cross-name "older version" spoofing

**Status: Fixed**

**What changed**
- `logic.mjs:625` `extractSiteInfo(record, requestedName)` now binds the record to the name the user asked for. `info.name` is `parsed.name`, never the RPC's `record.name`, and `display` falls back to that same name. BiDi characters are also stripped from `display`.
- `Main.qml:1782` passes `parsed.name` into `extractSiteInfo`.
- `Main.qml:1866` `fetchCidPageNative(..., requestedName)` is called with `parsed.name`.
- `Main.qml:1876` the last-verified lookup is `getLastVerifiedSiteForName(lastVerifiedSites, requestedName)` only.
- Nothing in `Main.qml` reads `siteInfoObj.name` any more. The record is still written under `t.host` (the parsed name).

**Test:** `logic.test.mjs:2507` "Round 3 Finding 1". A hostile `record.name = "other"` for `lns://target` finds no cached site, and the test also asserts the `Main.qml` wiring.

## 2. [High] Stale-while-revalidate asset mix-and-match

**Status: Fixed**

**Cache-only stale render**
- `Main.qml:2080` sets `staleCacheOnlyNav = {tabId, navSeq}` when the older version is drawn.
- `Main.qml:2915` (`beginNetworkFetch` inside `startBasecampDownload`) refuses any network fetch for that navigation unless it is the background fetch of the new version (`dl.bgUpdate`). The check is `logic.mjs:5421` `isNetworkFetchBlockedForStale`.
- Refused CSS, images, fonts and folder lookups fail at once, so the CSS wait settles. Sub-assets already cached and verified on disk or in memory are still used, because those lookups run before the gate.
- This also covers assets queued later by `queueStaticAssetsForTab` and by re-renders.

**Verified swap**
- `Main.qml:2527` `startFreshNavSeqForTab` (with `logic.mjs:5433` `advanceTabNavSeq`) bumps the tab's `navSeq` and `activeNavSeq` and calls `resetActiveNavigationState()`. That replaces `activeDownloads`, clears the prefetch pool, CSS wait, retries and the cache-only flag, resets the image, font and stylesheet maps and the asset budget, and blanks `rawHtml` so a resize cannot re-render the old HTML.
- `Main.qml:2539` `swapInVerifiedBackgroundUpdate` renders the new version under the fresh seq.
- `Main.qml:1943`: the HTTP-backend path does the same before attaching a verified new version.
- Every late old-version callback (`render_static_page`, downloads, `applyVerified*ToTab`) is keyed to the old seq and is dropped.

**Belt and braces**
- `Main.qml:1126` `attachNativeStaticPage` uses `logic.mjs:5449` `canAttachPageToTab`. A cached older version never replaces a verified current page, even on the same seq.

**Test:** `logic.test.mjs:2531` "Round 3 Finding 2".

## 3. [Medium-High] "Clear history" leftovers and non-atomic state files

**Status: Fixed**

**Clear history**
- `lib.rs:3174` `history_clear` now calls `lib.rs:1089` `purge_history_derived_state(None)`. That empties `last_verified_sites` and drops avatars for names that are not Favorites (Favorites are read from `bookmarks.json`, `lib.rs:1070`).
- It also deletes every cached verified blob except the Favorites' avatar files: pages, folder lists, CSS, images and fonts (`cache.rs:1553` `purge_all_except`). It clears the in-memory folder cache too.
- `lib.rs:3145` `history_remove` forgets one name's record (and its avatar, unless it is a Favorite) once no History entry for that name is left. It does not delete blobs, because blobs are content-addressed and cannot be tied to one site cheaply.
- In QML, `Main.qml:1394` `clearBrowsingHistory` and `Main.qml:1379` `removeHistoryEntry` do the same in memory, so the stale lookup stops working at once. `clearBrowsingHistory` also clears the QML link, image, CSS and font caches. The pure helpers are `logic.mjs:5352` and `logic.mjs:5371`.
- The confirm text (`Main.qml:5501`) says what is cleared, and that open tabs keep their Back/Forward lists. Recent downloads are a separate list and are kept.

**State files**
- `lib.rs:644` `write_private_file_atomic` writes every `~/.config/lns-browser/*.json` file. It creates a `create_new` temp file in the same directory with mode `0600`, syncs it, then renames it over the target.
- It refuses a symlinked or non-regular target, and tightens the directory to `0700`.
- It is used for `config.json` (`lib.rs:1047`) and for `bookmarks.json`, `history.json` and `state.json` (`lib.rs:1066`).

**Test:** `lib.rs:4965` `round3_finding3_clear_history_purges_verified_sites_avatars_blobs_and_writes_0600_atomically`. It checks the purge, that the Favorite avatar is kept, the per-name removal, `0600` files, a `0700` directory, no temp leftovers, and a refused symlink. Also `logic.test.mjs:2578`.

## 4. [Medium] Built-in seed peer

**Status: Fixed**

**Toggle**
- There is a new Settings toggle (`Main.qml:4845`), on by default and saved at once (`Main.qml:3985` `setUseDefaultSeedPeer`).
- Rust stores it as `use_default_seed_peer` in `config.json`: `lib.rs:628` `effective_storage_peers(configured, use_default)`, `config_get`/`config_set`, and load at `lib.rs:1027`.
- QML honours it in `logic.mjs:234` `resolveEffectiveStoragePeers(text, useDefaultSeed)`.

**Settings text**
- Settings says that while the seed peer is in use, that node sees your IP address and which files you fetch from Logos Storage, but cannot change what you see because of SHA-256 checks.
- It also says that turning it off stops new dials at once, while a connection already open stays until the Storage node restarts. There is no disconnect call in `storage_module`.
- `config_get` returns the same note (`lib.rs:639`).

**No redial on every navigation**
- The per-navigation reset of `peersConnectedForNavSeq` is gone.
- `Main.qml:1741` `ensurePeersThen` dials only when the connected peer-set key (`logic.mjs:5408`) differs (`logic.mjs:5394` `shouldDialStoragePeers`), and at most once per navigation. A successful dial is refreshed after 5 minutes (`logic.mjs:66` `STORAGE_PEER_REDIAL_MS`), in case the link dropped during sleep or a network change.
- `Main.qml:1736` `forceStoragePeerRedial` runs only after a Storage failure or retry, a settings change, or a Storage (re)start. The key is set only on a successful dial (`Main.qml:1660`).

**Test:** `lib.rs:5056` `round3_finding4_builtin_seed_peer_toggle_defaults_on_and_persists` and `logic.test.mjs:2614`.

**Not done:** the report's "avoid single-operator dependence over time" needs more seed operators. That is an operational task, not a code change.

## 5. [Medium] BiDi/control spoofing and URL validation

**Status: Fixed**

**Rust**
- `links.rs:134` `clean_display_text` strips BiDi overrides and isolates, zero-width marks and controls, and collapses whitespace.
- It is applied to all five title sources: HTML `<title>` (`static_render.rs:1356`, `sanitize.rs:195`, `sanitize.rs:687`), the Markdown `# ` title (`sanitize.rs:481`) and the `lns-links/1` folder title (`links.rs:378`).
- `bookmarks_set`, `history_add`, `bookmarks_get` and `history_get` (`lib.rs:3077`–`3110`) go through `lib.rs:697` `sanitize_stored_url`, which accepts only an `lns://` or `cid://` URL that passes `parse_url` and has no BiDi characters, and stores the canonical form. They also go through `lib.rs:710` `sanitize_stored_entry` and `lib.rs:728` `sanitize_stored_list`, which clean `title` and `name`.
- Entries loaded from disk are re-validated the same way.
- `links.rs:261` `parse_url` now refuses BiDi characters as well as controls, so the address bar and Back/Forward cannot carry them. Its JS twin is `logic.mjs:568` `parseUrl`. Canonical stored URLs match between Rust and JS; both test suites check the same cases.

**QML/JS**
- `logic.mjs:5265` `sanitizeDisplayText` and `logic.mjs:5284` `sanitizeStoredUrl` are applied to the page title (`Main.qml:1141`), `toggleBookmark`, `addOrUpdateBookmark`/`renameBookmark` (which already stripped BiDi), `recordHistoryEntry`, `pushTabHistory`, `updateTabHistoryMeta`, Back/Forward entries, `formatTabTitle`, `formatWindowTitle` and `groupHistoryByDay`.
- Disk lists go through `sanitizeBookmarkList` and `sanitizeHistoryList` (`Main.qml:1224`, `Main.qml:1255`, and every saved reply).

**Test:** `lib.rs:5094` `round3_finding5_bidi_stripped_from_titles_and_stored_urls_validated` and `logic.test.mjs:2649`.

## 6. [Low-Medium] Late page attaching to Home or History

**Status: Fixed**

- `Main.qml:792` `beginInternalPageNavSeq` always bumps the tab's `navSeq`. When the tab owns the active navigation, it also resets the navigation state (resolve, downloads, renders, background update) and sets `activeNavSeq`.
- It is used by Home (`Main.qml:746`) and History (`Main.qml:814`).
- `canAttachPageToTab` refuses internal or URL-less tabs, and `StaticPage.visible` now has `!root.activeTabIsHistory` (`Main.qml:5061`).

**Test:** `logic.test.mjs:2713` "Round 3 Finding 6".

## 7. [Low-Medium] Stale-version edge bugs

**Status: Fixed**

1. **Storage still starting.** `Main.qml:1887` passes `"when_ready"`, so the older version shows with the banner "…it will load once Basecamp's Storage node has started" (`logic.mjs:3144`). Retry is visible, because the status is not `loading`. The background fetch is queued and starts from `verifyBasecampStorageReadyAndConnect` through `Main.qml:2243` `runPendingBgStart`.
2. **Background CID conflict.** `Main.qml:2892` routes a `dl.bgUpdate` conflict to `handleBackgroundUpdateFailure` as retryable, through `logic.mjs:5462` `conflictActionForDownload`. The cached page stays on screen.
3. **Timeout mismatch.** `logic.mjs:64` sets `STAGED_SAVE_TIMEOUT_MS = 70000`, used at `Main.qml:293`; it is above the core's 60 s storage call. `cache.rs:1518` `reap_stale_partials` deletes orphaned `dl-stage-*.part` and `tmp-*.part` files untouched for 15 minutes (`cache.rs:36`). It runs on every cache write (`cache.rs:1590`) and on `cache_set_dir` (`lib.rs:2529`).

**Test:** `lib.rs:5175` `round3_finding7_orphaned_part_files_are_reaped_after_max_age` and `logic.test.mjs:2733`.

---

## Section 1 "Partly" items finished here

- **Orig #9 / Recheck-1 New #4 (128 MP vs 64 MP):** Fixed. `render_static_page` returns `inline_image_pixels` (`lib.rs:2173`). `attachNativeStaticPage` seeds the QML page budget with it (`Main.qml:1133`, `logic.mjs:5474`), so inline and Storage images share one 64 MP cap. The first version took the larger of the two counts instead of adding them; this was corrected after review (N1 below). Tests: `lib.rs:5201` and `logic.test.mjs:2755`.
- **Orig #6.3 / Recheck-1 New #1 (30 s vs 60 s `.part` leak):** Fixed (finding 7.3).
- **Recheck-1 New #7 (BiDi in titles):** Fixed (finding 5).
- **Avatar note (b):** Fixed. An invalid or missing avatar in a newer record now forgets the old cached avatar (`Main.qml:1295` `forgetCachedAvatar`). Test: `logic.test.mjs:2755`.

## Follow-up after independent review (`VERIFY-FIXES3.md`)

The review confirmed findings 1, 2, 3, 5, 6 and 7 as fixed. It rated finding 4 partly fixed, because there is still one default-on seed operator; that is accepted as a design limit. It also found three new low issues, all fixed here.

- **N1: page image budget took the larger count instead of the sum.** Status: **Fixed.** `logic.mjs:5474` `seedInlineImagePixels` now adds the inline `data:` image pixels, once per page (flag `inlineImagePixelsSeeded`), to the pixels already used by images applied before the page attached. The sum is capped at 64 MP. Test: `logic.test.mjs:2774`.
- **N2: seed-peer toggle failed open when settings could not be read.** Status: **Fixed.**
  - `Main.qml:86` now starts `useDefaultSeedPeer` as `false`.
  - `Main.qml:1598` `connectStoragePeers` dials nothing until settings have loaded (`storageConfigLoaded`, `Main.qml:87`). That also covers a `storageStart` event arriving before settings.
  - A failed `config_get` keeps the seed off and says so (`Main.qml:1550`, `logic.mjs:5492` `seedPeerSettingFromConfig`). A successful read with the field missing (an older core) means the default, on.
  - Test: `logic.test.mjs:2791`.
- **N3: the name record's bio was not filtered.** Status: **Fixed.** `logic.mjs:653` `extractSiteInfo` runs `bio` through `sanitizeDisplayText(bio, 500)`, which strips BiDi and control characters and caps the length. Test: `logic.test.mjs:2805`.

No Rust code changed in this follow-up, so the Rust count stays at 68. The QML load check passes, and qmllint reports no new warnings.

## Known limits

- **Runtime coverage.** The QML changes were checked by a QML load check, pure-helper tests and source-text assertions on `Main.qml`. Nothing was run inside Basecamp, and the non-test build (the generated bindings) was not compiled. Only new JSON fields and arguments were added, and no trait method changed.
- **Open tabs after Clear history.** Cached image and font files are deleted, so an open tab that re-renders (for example after a resize) may show missing images until it is reloaded.
- **Seed peer off.** An open libp2p connection to the seed stays until the Storage node restarts, because `storage_module` has no disconnect call.

## Still open (not fixed, with reasons)

- **Orig #7 (RPC trust):** `names.resolve` and `names.page` have no light-client proof or signature, so a hostile RPC can still pin its own SHA-256. This needs a LEZ proof or light client, which is architectural.
- **Orig #6.2 (CID multihash):** the CID multihash is not checked against the bytes; the SHA-256 pin from the record is the check. Fixing it means parsing Codex/Logos CIDs and their multihash in the core. It is not cheap, and the SHA-256 pin already binds the bytes.
- **Orig #11 (one RPC lookup per click):** every navigation still does a live `names.resolve`. Caching records would trade freshness for privacy, which is a product decision.
- **Seed-operator diversity (finding 4):** there is still one built-in seed peer. More operators is an operational task.
- **SVG `<line>` path bytes (Orig #9 note):** not counted; still bounded at about 5 KiB by `MAX_SVG_OPS`.
