import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decideFetchRoute,
  routeAfterProbe,
  nextMixState,
  mergeFetchRoute,
  formatFetchRouteDetails,
  formatPrivateRouteUnavailable,
  isRouteFailureDetail,
  privateOnlyFromConfig,
  MIX_PROBE_TIMEOUT_MS,
  MIX_DOWN_REMEMBER_MS,
  MIX_REPROBE_MS,
  MIX_BG_PROBE_MAX_MS,
  isMixRouteDetail,
  createManifestLedger,
  noteManifestRequest,
  dropManifestRequest,
  attributeManifestEvent,
  backgroundProbeVerdict,
  base58Decode,
  base58Encode,
  makeProbeCid,
  PROBE_CID_TEMPLATE,
  formatLoadStage,
  loadStageFileLabel,
  formatNotFoundOnNetwork,
  formatByteProgress,
  shouldPrewarm,
  selectPrewarmEntries,
  mediaProgressFraction,
  anyMediaStateLoading,
  findActiveMediaFetchBySession,
  DIRECT_MANIFEST_TIMEOUT_MS,
  FETCHED_DIRECTLY_TEXT,
  addOrUpdateBookmark,
  answer,
  assetRefKey,
  base64DecodedLength,
  base64ToBytes,
  beginTabNavigationState,
  boundedCacheSet,
  buildFallbackStaticTree,
  buildProfileEntries,
  buildPublishDeepLink,
  buildSaveTargetPath,
  bytesToBase64,
  bytesToUtf8,
  bytesToUtf8Strict,
  canCoalesceDownload,
  canTabGoBack,
  canTabGoForward,
  clampCanvasDim,
  clampWindowGeometry,
  clampZoomPercent,
  closeTabState,
  cmpCodePoint,
  computeFlexColChildShrink,
  computeFlexColHorizPass,
  computeFlexColNaturalHeight,
  computeFlexColVertPass,
  computeFlexHorizPass,
  computeFlexNaturalLinesHeight,
  computeFlexNaturalWidth,
  computeFlexRowLayout,
  computeFlexVertPass,
  computeGradientMeta,
  computeGridLayout,
  computeGridTrackWidths,
  computeImageSourceSizeCap,
  computeLineHeightPx,
  computeResolvedBoxWidth,
  computeTargetBoxWidth,
  consumeImagePixelBudget,
  consumeSvgWorkBudget,
  countStaticTreeMatches,
  countStaticTreeSvgWork,
  countTextMatches,
  createDownloadRegistry,
  createPageAssetBudget,
  createPrefetchPool,
  createSafeMap,
  createSaveRegistry,
  createTab,
  DEFAULT_FAVORITES,
  DEFAULT_MAX_CONCURRENT_PREFETCH,
  DEFAULT_STORAGE_SEED_PEERS,
  drawSvgToCanvas,
  enqueuePrefetchTask,
  errorTabState,
  escapeHtml,
  extractHtmlImageRefs,
  extractHtmlStylesheetRefs,
  extractRecentSites,
  extractSiteInfo,
  extractStaticTreeText,
  extractSvgCanvasOps,
  fileUrlToLocalPath,
  filterHistoryEntries,
  filterVerifiedBarDownloads,
  findActiveDownloadBySession,
  findCoalesceableDownload,
  findPinnedSha256,
  finishPrefetchTask,
  formatBadgeState,
  formatExhaustedStorageError,
  formatHistoryDayLabel,
  formatHistoryTime,
  formatLinksList,
  formatStaleVersionBanner,
  formatStorageFetchError,
  formatStorageRetryNotice,
  formatTabTitle,
  formatUnreachableCidError,
  formatVersionTime,
  formatWindowTitle,
  getAvatarUrlForName,
  getCachedImageEntry,
  getCachedLinksEntry,
  getLastVerifiedSiteForName,
  getStorageDownloadTimeoutMs,
  getStorageRetryDelayMs,
  getTabBackList,
  getTabForwardList,
  groupHistoryByDay,
  hasActiveDownloadsInRegistry,
  hasActiveSaves,
  hasBidiOrControlChars,
  hasConflictingActiveDownload,
  hasDifferentVerifiedRoot,
  INTERNAL_HISTORY_URL,
  INTERNAL_HOME_URL,
  isArrayLike,
  isBinaryDownloadPath,
  isBookmarked,
  isBusyReply,
  isCandidateAvatarDataUrl,
  isExternalHttpsUrl,
  isGenericFontFamily,
  isLinksContentType,
  isLinksListText,
  isNonRetryableStorageError,
  isPort8080Url,
  isPrivateSiteFontName,
  isReservedChromeFontFamily,
  isStaleDownload,
  isSvgBytes,
  isSvgPath,
  isTransientBusyNotice,
  isTransparentColor,
  isValidLabel,
  isValidName,
  isValidSegmentName,
  isValidSha256,
  keepStaleOnUpdateFailureTabState,
  listActiveDownloads,
  listActiveSaves,
  MAX_AVATAR_DATA_URL_BYTES,
  MAX_DECODED_IMAGE_DIM,
  MAX_DOWNLOADS_BAR_ITEMS,
  MAX_DOWNLOAD_LABEL_LEN,
  MAX_IMAGE_DIM,
  MAX_LINKS_ENTRIES,
  MAX_LINKS_LIST_BYTES,
  MAX_NAV_DROPDOWN_ITEMS,
  MAX_PAGE_IMAGE_PIXELS,
  MAX_PAGE_SVG_OPS,
  MAX_PAGE_SVG_PATH_BYTES,
  MAX_SUBNAME_LEN,
  MAX_SVG_CANVAS_DIM,
  MAX_SVG_OPS,
  MAX_SVG_POLYGON_TOKENS,
  MAX_SVG_USE_EXPANSIONS,
  MAX_URL_BYTES,
  measureSvgPatchWork,
  normalizeModuleValue,
  normalizeName,
  normalizePath,
  normalizeVerifiedSiteRecord,
  noSiteTabState,
  notFoundTabState,
  parseImageDimensions,
  parseLinksList,
  parseStandaloneSvgToNodePatch,
  parseStorageEventPayload,
  parseStoragePeers,
  parseUrl,
  patchStaticDocAssets,
  prepareDownloadConfirmation,
  pushTabHistory,
  qtColor,
  recordHistoryEntry,
  recordLastVerifiedSite,
  registerActiveDownload,
  registerActiveSave,
  removeActiveDownload,
  removeActiveSave,
  removeBookmark,
  removeHistoryEntry,
  renameBookmark,
  resetPrefetchPool,
  resolveEffectiveStoragePeers,
  resolveLinksSync,
  resolveQtFontFamily,
  resolveRelativeSitePath,
  safeMapSet,
  sanitizeFilenameDisplay,
  sanitizeHtmlFallback,
  seedDefaultFavorites,
  sha256HexUtf8,
  shortHash,
  shouldShowNoticeBanner,
  siteColorForName,
  siteInitial,
  siteNameForUrl,
  sniffImageMimeBytes,
  splitSubname,
  staleVersionTabState,
  stepLinksResolve,
  stopTabLoadingState,
  STORAGE_ASSET_TIMEOUT_MS,
  STORAGE_FIRST_ROOT_TIMEOUT_MS,
  STORAGE_MAX_RETRIES,
  STORAGE_RETRY_TIMEOUT_MS,
  swapVerifiedUpdateTabState,
  sweepExpiredSaves,
  takeMatchingActiveSave,
  takeNextPrefetchBatch,
  toArray,
  toggleBookmark,
  updateTabHistoryMeta,
  utf8ToBytes,
  validateImageDimensions,
  validateSaveFilename,
} from "./qml/logic.mjs";
import {
  advanceTabNavSeq,
  canAttachPageToTab,
  clearHistoryMemoryState,
  conflictActionForDownload,
  favoriteNameSet,
  forgetSiteAfterHistoryRemove,
  formatNoSiteMessage,
  isNameNotFoundError,
  isNetworkFetchBlockedForStale,
  safeMapGet,
  sanitizeBookmarkList,
  sanitizeDisplayText,
  sanitizeHistoryList,
  sanitizeStoredUrl,
  seedInlineImagePixels,
  seedPeerSettingFromConfig,
  shouldDialStoragePeers,
  STAGED_SAVE_TIMEOUT_MS,
  STORAGE_PEER_REDIAL_MS,
  storagePeersKey,
} from "./qml/logic.mjs";
import { addressInput, gatewayLinkToLns } from "./qml/logic.mjs";
import * as Logic from "./qml/logic.mjs";
import {
  A11Y_TEXT_NAME_MAX,
  computeEnsureVisibleX,
  computeEnsureVisibleY,
  computeNodeAccessibleInfo,
  computeScrollTargetY,
  computeTableCellHeaders,
  extractHtmlLang,
  extractInlineLinks,
  extractNodePlainText,
  focusRingColor,
  focusRingInnerColor,
  formatBadgeAccessibleInfo,
  headingLevelForTag,
  highlightFocusedRichLink,
  normalizeQtLocaleName,
} from "./qml/logic.mjs";
import {
  buildReadingBlocks,
  clampReadingFontSize,
  computeReadingHeadingFontSize,
  countReadingBlocksMatches,
  DEFAULT_READING_SETTINGS,
  extractReadingBlocksPlainText,
  extractReadingRunsLinks,
  formatReadingRunsHtml,
  getReadingColumnWidthPx,
  getReadingLineSpacing,
  getReadingTheme,
  getReadingWidthPreset,
  nextReadingPresetKey,
  normalizeReadingSettings,
  READING_FONT_PRESETS,
  READING_FONT_SIZE_MAX,
  READING_FONT_SIZE_MIN,
  READING_FONT_SIZE_STEP,
  READING_LINE_SPACING_PRESETS,
  READING_THEMES,
  READING_WIDTH_PRESETS,
  resolveReadingFontFamily,
  selectReadingRootNode,
  serializeReadingSettingsForCore,
} from "./qml/logic.mjs";

import {
  SELECTION_END,
  childOrderKey,
  computeSelectionPlan,
  isContextMenuKey,
  normalizeSelectedText,
  orderKeySegment,
  pickSelectionTarget,
  richHtmlForSelectableText,
  visibleTextOfNode,
} from "./qml/logic.mjs";

import {
  PAGE_TEXT_PERCENT_MAX,
  PAGE_TEXT_PERCENT_MIN,
  clampPageTextPercent,
  contrastMoreFrom,
  layoutChildNodes,
  mediaPrefsParam,
  pageTextScale,
  sameFragmentId,
  scaleRichFontSizes,
  srOnlyAccessibleInfo,
  srOnlyChildNodes,
} from "./qml/logic.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("parseUrl normalizes lns://, .lez, @name, and cid:// without ES2018 lookbehind", () => {
  assert.deepEqual(parseUrl("lns://helloworld"), {
    ok: true,
    kind: "lns",
    name: "helloworld",
    path: "/",
    siteBase: "lns://helloworld",
    canonical: "lns://helloworld",
  });
  assert.deepEqual(parseUrl("lns://Jef.lez/about.html"), {
    ok: true,
    kind: "lns",
    name: "jef",
    path: "/about.html",
    siteBase: "lns://jef",
    canonical: "lns://jef/about.html",
  });
  assert.deepEqual(parseUrl("@logos"), {
    ok: true,
    kind: "lns",
    name: "logos",
    path: "/",
    siteBase: "lns://logos",
    canonical: "lns://logos",
  });
  assert.deepEqual(parseUrl("a"), {
    ok: true,
    kind: "lns",
    name: "a",
    path: "/",
    siteBase: "lns://a",
    canonical: "lns://a",
  });
  assert.equal(parseUrl("-bad").ok, false);
  assert.equal(parseUrl("bad-").ok, false);
  assert.equal(parseUrl("bad name!").ok, false);
  assert.deepEqual(parseUrl("cid://zDvZRwzm8K4nJ2a7q9WTqN1/index.html"), {
    ok: true,
    kind: "cid",
    cid: "zDvZRwzm8K4nJ2a7q9WTqN1",
    path: "/index.html",
    siteBase: "cid://zDvZRwzm8K4nJ2a7q9WTqN1",
    canonical: "cid://zDvZRwzm8K4nJ2a7q9WTqN1/index.html",
  });
});

test("isExternalHttpsUrl allows safe https:// and blocks unsafe schemes", () => {
  assert.equal(isExternalHttpsUrl("https://nameswallet.app/browser"), true);
  assert.equal(isExternalHttpsUrl("http://nameswallet.app/browser"), false);
  assert.equal(isExternalHttpsUrl("https://user:pass@evil.com/x"), false);
  assert.equal(isExternalHttpsUrl("javascript:alert(1)"), false);
  assert.equal(isExternalHttpsUrl("lns://helloworld"), false);
});

test("buildPublishDeepLink encodes basecamp://intent/names.publish_site payload", () => {
  const link = buildPublishDeepLink({
    name: "lns://HelloWorld.lez",
    cid: "z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP",
    sha256: "cf7f4efa13d714d8e7b4af39d8e3c6bf8ba07daf938ba7c42b78c2cc8790d490",
    site_type: "single",
    return_app: "lns_browser",
  });
  assert.ok(link.startsWith("basecamp://intent/names.publish_site?p="));
  const encoded = link.split("?p=")[1];
  const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  assert.deepEqual(decoded, {
    name: "helloworld",
    cid: "z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP",
    sha256: "cf7f4efa13d714d8e7b4af39d8e3c6bf8ba07daf938ba7c42b78c2cc8790d490",
    site_type: "single",
    return_app: "lns_browser",
  });
  assert.equal(normalizeName("lns://HelloWorld.lez/foo"), "helloworld");
  assert.equal(isValidName("helloworld"), true);
});

test("extractSiteInfo reads cid, cid.sha256, and cid.type", () => {
  const hash = "a".repeat(64);
  const info = extractSiteInfo({
    name: "jef",
    texts: {
      display: "Jef",
      cid: "zDvZRwzm8K4nJ2a7q9WTqN1",
      "cid.sha256": hash.toUpperCase(),
      "cid.type": "manifest",
    },
  });
  assert.equal(info.hasSite, true);
  assert.equal(info.cid, "zDvZRwzm8K4nJ2a7q9WTqN1");
  assert.equal(info.sha256, hash);
  assert.equal(info.siteType, "manifest");
});

test("buildProfileEntries validates CID and SHA-256", () => {
  const ok = buildProfileEntries("zDvZRwzm8K4nJ2a7q9WTqN1", "b".repeat(64), "manifest");
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.entries, {
    cid: "zDvZRwzm8K4nJ2a7q9WTqN1",
    "cid.sha256": "b".repeat(64),
    "cid.type": "manifest",
  });
  assert.equal(buildProfileEntries("bad/cid", "", "").ok, false);
  assert.equal(buildProfileEntries("zDvZRwzm8K4nJ2a7q9WTqN1", "not-hex", "").ok, false);
});

test("answer + shortHash", () => {
  assert.deepEqual(answer(JSON.stringify({ success: true, value: { name: "jef" } })), { ok: true, value: { name: "jef" } });
  assert.deepEqual(answer(JSON.stringify({ code: "invalid_args", message: "expected [tstr] array" })), {
    ok: false,
    error: "expected [tstr] array",
  });
  assert.deepEqual(answer({ success: false, message: "exact bridge error" }), {
    ok: false,
    error: "exact bridge error",
  });
  assert.equal(shortHash("0123456789abcdef0123456789abcdef", 6, 4), "012345...cdef");
});

test("storage_module helpers: sha256, base64, port 8080 check, unreachable CID error, and HTML fallback", () => {
  assert.equal(sha256HexUtf8("hello"), "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  const roundtrip = bytesToUtf8(base64ToBytes(bytesToBase64(utf8ToBytes("Hello → LNS 🌐"))));
  assert.equal(roundtrip, "Hello → LNS 🌐");
  assert.equal(isPort8080Url("http://127.0.0.1:8080/api/storage/v1"), true);
  assert.equal(isPort8080Url("http://localhost:8080"), true);
  assert.equal(isPort8080Url("http://127.0.0.1:8089/api/storage/v1"), false);
  const msg = formatUnreachableCidError("z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP", "HTTP 404");
  assert.match(msg, /not on any Logos Storage node this browser can reach/i);
  // Never rewrite bridge/argument refusals as "CID not reachable"
  const refused = formatUnreachableCidError(
    "z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP",
    "Call refused: expected integer at arg 2, got number",
  );
  assert.equal(refused, "Call refused: expected integer at arg 2, got number");
  // names.resolve busy detection
  assert.equal(isBusyReply(JSON.stringify({ success: false, busy: true, error: "busy" }), "busy"), true);
  assert.equal(isBusyReply({ success: false, error: "Names module is busy" }, "Names module is busy"), true);
  assert.equal(isBusyReply({ success: false, error: "not found" }, "not found"), false);
  const clean = sanitizeHtmlFallback(
    `<html><head><style>body{background:#fff;color:#111} a{color:#0055ff} .hero{fill:#0055ff} .shadow{fill:#b8d0ff}</style></head><body><h1 class="sr">Hi</h1><svg class="hero" viewBox="0 0 63 8" aria-label="HELLO WORLD"><defs><path id="px" d="M0 0h1v7h-1z"/></defs><use class="shadow" href="#px" x="0.6" y="0.6"/><use href="#px" x="0" y="0"/></svg><p><a href="https://nameswallet.app/browser">Go &rarr;</a></p></body></html>`,
    "lns://helloworld",
  );
  assert.equal(clean.bg_color, "#ffffff");
  assert.equal(clean.fg_color, "#111111");
  assert.equal(clean.link_color, "#0055ff");
  const svgBlock = clean.blocks.find((b) => b.kind === "svg");
  assert.ok(svgBlock);
  assert.equal(svgBlock.ops.length, 2);
  assert.equal(svgBlock.ops[0].fill, "#b8d0ff");
  assert.equal(svgBlock.ops[1].fill, "#0055ff");
  assert.match(clean.html, /https:\/\/nameswallet\.app\/browser/);
  assert.match(clean.html, /Go →/);

  // Verify drawSvgToCanvas traces paths and fills both shadow and foreground layers
  const calls = [];
  const mockCtx = {
    globalAlpha: 1,
    fillStyle: "",
    clearRect: (...a) => calls.push(["clearRect", ...a]),
    save: () => calls.push(["save"]),
    restore: () => calls.push(["restore"]),
    scale: (...a) => calls.push(["scale", ...a]),
    translate: (...a) => calls.push(["translate", ...a]),
    beginPath: () => calls.push(["beginPath"]),
    moveTo: (...a) => calls.push(["moveTo", ...a]),
    lineTo: (...a) => calls.push(["lineTo", ...a]),
    closePath: () => calls.push(["closePath"]),
    fill: () => calls.push(["fill", mockCtx.fillStyle]),
    fillRect: (...a) => calls.push(["fillRect", ...a]),
    arc: (...a) => calls.push(["arc", ...a]),
  };
  drawSvgToCanvas(mockCtx, svgBlock, 630, 80);
  assert.deepEqual(calls.filter((c) => c[0] === "fill"), [
    ["fill", "#b8d0ff"],
    ["fill", "#0055ff"],
  ]);
  assert.ok(calls.some((c) => c[0] === "scale" && c[1] === 10 && c[2] === 10));
  assert.ok(calls.some((c) => c[0] === "lineTo" && c[1] === 1 && c[2] === 7));

  const peersOk = parseStoragePeers(
    "# seed peer\n16Uiu2HAm3xPbYz2zsq5XVGDCMqKhhNXZWyYV6WLVv3yzzUiRJWnW /ip4/178.128.140.206/tcp/8070\n\n16Uiu2HAmVFXLh9fs5mExDDwzsah2rWdiHR2Fy3cPmF5xPx29vrbB /ip4/129.212.221.44/tcp/8070 /ip4/129.212.221.44/tcp/8071\n",
  );
  assert.equal(peersOk.ok, true);
  assert.equal(peersOk.peers.length, 2);
  assert.deepEqual(peersOk.peers[0].addrs, ["/ip4/178.128.140.206/tcp/8070"]);
  assert.equal(peersOk.peers[1].addrs.length, 2);
  const peersBad = parseStoragePeers("short /ip4/1.2.3.4/tcp/8070\n16Uiu2HAm3xPbYz2zsq5XVGDCMqKhhNXZWyYV6WLVv3yzzUiRJWnW not-a-multiaddr");
  assert.equal(peersBad.ok, false);
  assert.equal(peersBad.errors.length, 2);

  // Exact Basecamp storageConnect / storage_* event payload shapes (Array, Qt QVariantList-like, and JSON string)
  assert.deepEqual(parseStorageEventPayload(["{\"message\":\"\",\"success\":true}"]), {
    message: "",
    success: true,
  });
  // Qt QML QVariantList where Array.isArray() is false
  const qVariantList = { 0: "{\"message\":\"\",\"success\":true}", length: 1 };
  assert.equal(Array.isArray(qVariantList), false);
  assert.deepEqual(parseStorageEventPayload(qVariantList), {
    message: "",
    success: true,
  });
  // Double-encoded stringified array
  assert.deepEqual(parseStorageEventPayload(JSON.stringify(["{\"sessionId\":\"zCid123\",\"success\":true}"])), {
    sessionId: "zCid123",
    success: true,
  });
  assert.deepEqual(parseStorageEventPayload(["{\"sessionId\":\"zCid123\",\"chunk\":\"SGVsbG8=\",\"success\":true}"]), {
    sessionId: "zCid123",
    chunk: "SGVsbG8=",
    success: true,
  });
  assert.equal(parseStorageEventPayload([]), null);
});

test("Qt QVariantList-like objects (Array.isArray === false) work across drawSvgToCanvas, answer(), and toArray()", () => {
  const qOps = {
    0: { op: "path", d: "M0 0h2v4h-2z", x: 0.5, y: 0.5, fill: "#b8d0ff", opacity: 1 },
    1: { op: "rect", x: 4, y: 1, w: 3, h: 5, fill: "#0055ff", opacity: 0.9 },
    2: { op: "circle", x: 10, y: 4, r: 2, fill: "#e8662f", opacity: 1 },
    length: 3,
  };
  assert.equal(Array.isArray(qOps), false);
  assert.equal(isArrayLike(qOps), true);
  assert.equal(toArray(qOps).length, 3);
  assert.equal(isArrayLike({ length: 0 }), true);
  assert.equal(isArrayLike({ kind: "svg", length: 5 }), false);
  assert.equal(isArrayLike("not-a-list"), false);
  assert.equal(isArrayLike(null), false);

  // drawSvgToCanvas must render when block.ops is a QVariantList-like object (not a JS Array)
  const qBlock = {
    kind: "svg",
    vb_x: 0,
    vb_y: 0,
    vb_w: 20,
    vb_h: 10,
    width: 200,
    height: 100,
    ops: qOps,
  };
  const calls = [];
  const mockCtx = {
    globalAlpha: 1,
    fillStyle: "",
    clearRect: (...a) => calls.push(["clearRect", ...a]),
    save: () => calls.push(["save"]),
    restore: () => calls.push(["restore"]),
    scale: (...a) => calls.push(["scale", ...a]),
    translate: (...a) => calls.push(["translate", ...a]),
    beginPath: () => calls.push(["beginPath"]),
    moveTo: (...a) => calls.push(["moveTo", ...a]),
    lineTo: (...a) => calls.push(["lineTo", ...a]),
    closePath: () => calls.push(["closePath"]),
    fill: () => calls.push(["fill", mockCtx.fillStyle]),
    fillRect: (...a) => calls.push(["fillRect", mockCtx.fillStyle, ...a]),
    arc: (...a) => calls.push(["arc", ...a]),
  };
  drawSvgToCanvas(mockCtx, qBlock, 200, 100);
  assert.deepEqual(calls.filter((c) => c[0] === "fill"), [
    ["fill", "#b8d0ff"],
    ["fill", "#e8662f"],
  ]);
  assert.deepEqual(calls.filter((c) => c[0] === "fillRect"), [
    ["fillRect", "#0055ff", 4, 1, 3, 5],
  ]);

  // answer() recursively converts nested QVariantList-like blocks, ops, files, and peers into real JS Arrays
  const qReply = {
    success: true,
    value: {
      blocks: { 0: qBlock, length: 1 },
      files: { 0: { path: "/index.html", cid: "zCid1" }, length: 1 },
      peers: { 0: "16Uiu2HAmTest", length: 1 },
    },
  };
  assert.equal(Array.isArray(qReply.value.blocks), false);
  assert.equal(Array.isArray(qReply.value.blocks[0].ops), false);
  const unwrapped = answer(qReply);
  assert.equal(unwrapped.ok, true);
  assert.equal(Array.isArray(unwrapped.value.blocks), true);
  assert.equal(Array.isArray(unwrapped.value.blocks[0].ops), true);
  assert.equal(unwrapped.value.blocks[0].ops.length, 3);
  assert.equal(Array.isArray(unwrapped.value.files), true);
  assert.equal(Array.isArray(unwrapped.value.peers), true);

  // Bare { busy: true } replies (as returned by names.resolve and names.page) are detected as busy
  assert.equal(isBusyReply({ busy: true }, ""), true);
  assert.equal(isBusyReply(JSON.stringify({ busy: true }), ""), true);
  assert.equal(isBusyReply({ success: true, value: { busy: true } }, ""), true);
  assert.equal(normalizeModuleValue({ length: 0 }).length, 0);
});

test("parseUrl supports bare name/path, one-level subnames, query/fragment, normalization, and rejects bad names/control chars", () => {
  assert.deepEqual(parseUrl("nameswallet/browser"), {
    ok: true,
    kind: "lns",
    name: "nameswallet",
    path: "/browser",
    siteBase: "lns://nameswallet",
    canonical: "lns://nameswallet/browser",
  });
  assert.deepEqual(parseUrl("nameswallet/browser/files/x.lgx"), {
    ok: true,
    kind: "lns",
    name: "nameswallet",
    path: "/browser/files/x.lgx",
    siteBase: "lns://nameswallet",
    canonical: "lns://nameswallet/browser/files/x.lgx",
  });
  assert.deepEqual(parseUrl("nameswallet/a/../browser/?v=2#dl"), {
    ok: true,
    kind: "lns",
    name: "nameswallet",
    path: "/browser/",
    siteBase: "lns://nameswallet",
    canonical: "lns://nameswallet/browser/",
    fragment: "#dl",
  });
  assert.deepEqual(parseUrl("nameswallet/../../etc/passwd"), {
    ok: true,
    kind: "lns",
    name: "nameswallet",
    path: "/etc/passwd",
    siteBase: "lns://nameswallet",
    canonical: "lns://nameswallet/etc/passwd",
  });
  assert.deepEqual(parseUrl("sub.nameswallet/browser"), {
    ok: true,
    kind: "lns",
    name: "sub.nameswallet",
    path: "/browser",
    siteBase: "lns://sub.nameswallet",
    canonical: "lns://sub.nameswallet/browser",
  });
  assert.equal(parseUrl("a.b.c/browser").ok, false);
  assert.equal(parseUrl("a--b.alice").ok, false);
  assert.equal(parseUrl("nameswallet/bad\0path").ok, false);
  assert.equal(parseUrl("nameswallet/bad\npath").ok, false);
  assert.equal(normalizePath("/browser/./shot.png?x=1#top").path, "/browser/shot.png");
  assert.equal(resolveRelativeSitePath("./shot.png", "/browser/index.html"), "/browser/shot.png");
  assert.equal(resolveRelativeSitePath("../assets/site.css", "/browser/index.html"), "/assets/site.css");
  assert.equal(resolveRelativeSitePath("/bridge/", "/browser/index.html"), "/bridge/");
});

test("parseUrl & name validators accept one-level subnames, enforce legacy .lez rule, and match Rust canonical URLs", () => {
  // Paired canonical URL expectations matching `browser/basecamp-module/rust-lib/src/links.rs`.
  assert.equal(MAX_SUBNAME_LEN, 62);
  const maxSubname = "a".repeat(31) + "." + "b".repeat(30); // 62 chars
  const maxLabel = "a".repeat(32);

  const validCases = [
    ["blog.alice", "blog.alice", "/", "lns://blog.alice", undefined],
    ["lns://blog.alice/page.html", "blog.alice", "/page.html", "lns://blog.alice/page.html", undefined],
    ["@blog.alice", "blog.alice", "/", "lns://blog.alice", undefined],
    ["@blog.alice/docs/index.html", "blog.alice", "/docs/index.html", "lns://blog.alice/docs/index.html", undefined],
    ["Blog.Alice", "blog.alice", "/", "lns://blog.alice", undefined],
    ["lns://Blog.Alice/About/?q=1#sec", "blog.alice", "/About/", "lns://blog.alice/About/", "#sec"],
    ["sub.nameswallet/browser", "sub.nameswallet", "/browser", "lns://sub.nameswallet/browser", undefined],
    // Legacy `.lez` suffix rule: `jef.lez` is the top-level name `jef`, NOT subname `jef` of `lez`.
    ["jef.lez", "jef", "/", "lns://jef", undefined],
    ["Jef.lez/about.html", "jef", "/about.html", "lns://jef/about.html", undefined],
    ["Docs.Jef.lez/about.html", "docs.jef", "/about.html", "lns://docs.jef/about.html", undefined],
    ["a-1.b-2", "a-1.b-2", "/", "lns://a-1.b-2", undefined],
    [maxSubname, maxSubname, "/", "lns://" + maxSubname, undefined],
    [maxLabel, maxLabel, "/", "lns://" + maxLabel, undefined],
  ];

  for (const [input, wantName, wantPath, wantCanonical, wantFrag] of validCases) {
    const res = parseUrl(input);
    assert.equal(res.ok, true, "expected ok for " + input);
    assert.equal(res.kind, "lns", "kind for " + input);
    assert.equal(res.name, wantName, "name for " + input);
    assert.equal(res.path, wantPath, "path for " + input);
    assert.equal(res.siteBase, "lns://" + wantName, "siteBase for " + input);
    assert.equal(res.canonical, wantCanonical, "canonical for " + input);
    assert.equal(res.fragment, wantFrag, "fragment for " + input);
  }

  // normalizeName & validator helpers directly
  assert.equal(normalizeName("Blog.Alice"), "blog.alice");
  assert.equal(normalizeName("@blog.alice"), "blog.alice");
  assert.equal(normalizeName("lns://blog.alice/page.html"), "blog.alice");
  assert.equal(normalizeName("Jef.lez/about.html"), "jef");
  assert.equal(normalizeName("Docs.Jef.lez/about.html"), "docs.jef");
  assert.equal(isValidLabel("alice"), true);
  assert.equal(isValidLabel("a-1"), true);
  assert.equal(isValidLabel("a--b"), false);
  assert.equal(isValidLabel("blog.alice"), false);
  assert.deepEqual(splitSubname("blog.alice"), { label: "blog", parent: "alice" });
  assert.equal(splitSubname("alice"), null);
  assert.equal(splitSubname("a.b.c"), null);
  assert.equal(splitSubname("a--b.alice"), null);
  assert.equal(isValidName("blog.alice"), true);
  assert.equal(isValidName("jef"), true);
  assert.equal(siteNameForUrl("lns://blog.alice/page.html"), "blog.alice");

  // Refused names/subnames (paired with `links.rs`)
  const overTotal = "a".repeat(31) + "." + "b".repeat(31); // 63 > 62
  const overLabel = "a".repeat(33) + ".b"; // label 33 > 32
  const overParent = "a." + "b".repeat(33); // parent 33 > 32
  for (const bad of [
    "a.b.c",
    "lns://a.b.c/page.html",
    "a--b.alice",
    "blog.a--b",
    "a--b",
    ".alice",
    "alice.",
    ".",
    "a..b",
    "-blog.alice",
    "blog-.alice",
    "blog.-alice",
    "blog.alice-",
    ".lez",
    "a.b.c.lez",
    overTotal,
    overLabel,
    overParent,
  ]) {
    assert.equal(parseUrl(bad).ok, false, "expected parseUrl to reject " + bad);
    assert.equal(isValidName(bad), false, "expected isValidName to reject " + bad);
  }
});

test("per-folder lns-links/1 parser, formatter, rejection rules, and nested resolver", () => {
  const cidHome = "z4W2jHomeHtml00000000000000000000000000000000000";
  const cidBrowserDir = "z4W2jBrowserDir000000000000000000000000000000000";
  const cidBrowserHtml = "z4W2jBrowserHtml00000000000000000000000000000000";
  const cidShot = "z4W2jShotPng000000000000000000000000000000000000";
  const cidFilesDir = "z4W2jFilesDir00000000000000000000000000000000000";
  const cidLgx = "z4W2jBrowserLgx000000000000000000000000000000000";
  const hashLgx = "3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b";

  const rootText = [
    "# lns-links/1",
    "# title Names Wallet",
    "# index index.html",
    "",
    "# comment line",
    `index.html ${cidHome}`,
    `browser/ ${cidBrowserDir}`,
    "",
  ].join("\n");

  assert.equal(isLinksListText(rootText), true);
  assert.equal(isLinksListText("<html><body>hi</body></html>"), false);
  assert.equal(isLinksContentType("text/vnd.logos.lns-links; version=1"), true);
  assert.equal(isLinksContentType("text/html; charset=utf-8"), false);

  const rootList = parseLinksList(rootText);
  assert.equal(rootList.ok, true);
  assert.equal(rootList.title, "Names Wallet");
  assert.equal(rootList.index, "index.html");
  assert.deepEqual(
    rootList.entries.map((e) => [e.name, e.kind]),
    [
      ["browser", "dir"],
      ["index.html", "file"],
    ],
  );

  // Formatting is deterministic and round-trips cleanly
  const formatted = formatLinksList(rootList);
  assert.equal(formatted.ok, true);
  assert.equal(
    formatted.text,
    `# lns-links/1\n# title Names Wallet\n# index index.html\nbrowser/ ${cidBrowserDir}\nindex.html ${cidHome}\n`,
  );
  assert.deepEqual(parseLinksList(formatted.text), rootList);

  // Reject bad header, bad lines, invalid CID/hash, duplicates, file/dir collision, traversal, control chars
  assert.equal(parseLinksList("index.html " + cidHome).ok, false);
  assert.equal(parseLinksList("# lns-links/2\n").ok, false);
  assert.equal(parseLinksList(`# lns-links/1\nonlyone\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\na.html ${cidHome} ${hashLgx} extra\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\na.html bad!cid\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\na.html ${cidHome} nothex\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\na.html ${cidHome}\na.html ${cidShot}\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\nbrowser ${cidHome}\nbrowser/ ${cidBrowserDir}\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\n.. ${cidHome}\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\n. ${cidHome}\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\nsub/a.html ${cidHome}\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\n/a.html ${cidHome}\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\n# index ../bad\n`).ok, false);
  assert.equal(parseLinksList(`# lns-links/1\na\0b ${cidHome}\n`).ok, false);

  // Walk nested folders with CID cache
  const browserList = parseLinksList(
    `# lns-links/1\n# index index.html\nfiles/ ${cidFilesDir}\nindex.html ${cidBrowserHtml}\nshot.png ${cidShot}\n`,
  );
  const filesList = parseLinksList(`# lns-links/1\nlns-browser-0.2.8.lgx ${cidLgx} ${hashLgx}\n`);
  const store = {};
  store[cidBrowserDir] = browserList;
  store[cidFilesDir] = filesList;

  const cache = {};
  let loads = 0;
  function loadFolder(cid) {
    loads += 1;
    return store[cid] || { ok: false, error: "not found" };
  }

  // Root `/`
  const rRoot = resolveLinksSync(rootList, "/", loadFolder, cache);
  assert.equal(rRoot.ok, true);
  assert.equal(rRoot.entry.cid, cidHome);
  assert.equal(rRoot.resolvedPath, "/index.html");
  assert.equal(rRoot.canonicalUrlPath, "/");
  assert.equal(loads, 0);

  // Folder without trailing slash -> canonicalized with trailing `/`
  const rBrowser = resolveLinksSync(rootList, "/browser", loadFolder, cache);
  assert.equal(rBrowser.ok, true);
  assert.equal(rBrowser.entry.cid, cidBrowserHtml);
  assert.equal(rBrowser.resolvedPath, "/browser/index.html");
  assert.equal(rBrowser.canonicalUrlPath, "/browser/");
  assert.equal(loads, 1);

  // Nested file re-fetches unpinned `browser/` (unpinned folders are never cached — Finding 10)
  const rLgx = resolveLinksSync(rootList, "/browser/files/lns-browser-0.2.8.lgx", loadFolder, cache);
  assert.equal(rLgx.ok, true);
  assert.equal(rLgx.entry.cid, cidLgx);
  assert.equal(rLgx.entry.sha256, hashLgx);
  assert.equal(rLgx.resolvedPath, "/browser/files/lns-browser-0.2.8.lgx");
  assert.equal(rLgx.canonicalUrlPath, "/browser/files/lns-browser-0.2.8.lgx");
  assert.equal(loads, 3);

  // Exact file with trailing slash -> not_found
  const rBadSlash = resolveLinksSync(rootList, "/browser/shot.png/", loadFolder, cache);
  assert.equal(rBadSlash.ok, false);
  assert.equal(rBadSlash.status, "not_found");

  // Directory without index file -> not_found (isDirectory = true)
  const rNoIdx = resolveLinksSync(rootList, "/browser/files/", loadFolder, cache);
  assert.equal(rNoIdx.ok, false);
  assert.equal(rNoIdx.status, "not_found");
  assert.equal(rNoIdx.isDirectory, true);

  // Missing path -> not_found
  const rMissing = resolveLinksSync(rootList, "/missing/page.html", loadFolder, cache);
  assert.equal(rMissing.ok, false);
  assert.equal(rMissing.status, "not_found");

  // stepLinksResolve directly
  assert.equal(stepLinksResolve(rootList, ["browser"], 0, false).action, "fetch_dir");
});

test("sanitizeHtmlFallback extracts cid:// and relative <img> blocks, downloads, and formats storage fetch errors", () => {
  const html =
    '<html><body>' +
    '<p><a href="./guide.html">Guide</a></p>' +
    '<img src="cid://z4W2jBrowserShot0000000000000000000000000000000000" alt="Shot">' +
    '<img src="./icon.png" alt="Icon">' +
    '<img src="https://evil.example/track.png" alt="Blocked">' +
    '<a href="cid://z4W2jBrowserUiLgx00000000000000000000000000000000" download="lns-browser-0.2.8.lgx">Download UI</a>' +
    '</body></html>';
  const clean = sanitizeHtmlFallback(html, "lns://nameswallet", "/browser/index.html");
  assert.match(clean.html, /href="lns:\/\/nameswallet\/browser\/guide\.html"/);
  const imgs = clean.blocks.filter((b) => b.kind === "image");
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].src_cid, "z4W2jBrowserShot0000000000000000000000000000000000");
  assert.equal(imgs[1].src_path, "/browser/icon.png");
  assert.equal(clean.downloads.length, 1);
  assert.equal(clean.downloads[0].filename, "lns-browser-0.2.8.lgx");
  assert.equal(clean.downloads[0].cid, "z4W2jBrowserUiLgx00000000000000000000000000000000");

  assert.equal(isBinaryDownloadPath("/browser/files/lns-browser-0.2.8.lgx"), true);
  assert.equal(isBinaryDownloadPath("/browser/index.html"), false);
  assert.equal(sniffImageMimeBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png");
  assert.equal(sniffImageMimeBytes([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg");

  const errMsg = formatStorageFetchError("z4W2jBrowserHtml00000000000000000000000000000000", "/browser/", "HTTP 404");
  assert.match(errMsg, /\/browser\//);
  assert.match(errMsg, /z4W2jBrowser/);
});

test("Finding 4 & 5: escapeHtml, save filename/path validation (no /tmp fallback), and pinned sha256 lookup", () => {
  // Finding 4: binary filename HTML escaping
  assert.equal(escapeHtml("<b><i>SPOOFED.lgx"), "&lt;b&gt;&lt;i&gt;SPOOFED.lgx");

  // Finding 5: reject `.`, `..`, leading dot, control chars, separators
  assert.equal(validateSaveFilename(".").ok, false);
  assert.equal(validateSaveFilename("..").ok, false);
  assert.equal(validateSaveFilename(".bashrc").ok, false);
  assert.equal(validateSaveFilename(".zshrc").ok, false);
  assert.equal(validateSaveFilename("bad\0name.lgx").ok, false);
  assert.equal(validateSaveFilename("bad\u0085name.lgx").ok, false);
  assert.equal(validateSaveFilename("../escape.lgx").ok, false);
  assert.equal(validateSaveFilename("sub/file.lgx").ok, false);
  assert.equal(validateSaveFilename("lns-browser-0.2.8.lgx").ok, true);

  // No /tmp fallback when downloadsDir is empty
  assert.equal(buildSaveTargetPath("", "app.lgx").ok, false);
  const target = buildSaveTargetPath("/Users/alice/Downloads/", "app.lgx");
  assert.equal(target.ok, true);
  assert.equal(target.path, "/Users/alice/Downloads/app.lgx");
  assert.equal(buildSaveTargetPath("/Users/alice/Downloads", "..").ok, false);
  assert.equal(buildSaveTargetPath("/Users/alice/Downloads", ".bashrc").ok, false);

  // findPinnedSha256 resolves pinned sha256 from pageData.files or pageData.cid
  const pinnedHash = "a".repeat(64);
  const pageData = {
    cid: "z4W2jPage0000000000000000000000000000000000000000",
    sha256: "b".repeat(64),
    files: [
      { path: "/browser/files/app.lgx", cid: "z4W2jLgx0000000000000000000000000000000000000000", sha256: pinnedHash },
    ],
  };
  assert.equal(findPinnedSha256("z4W2jLgx0000000000000000000000000000000000000000", "", pageData), pinnedHash);
  assert.equal(findPinnedSha256("z4W2jPage0000000000000000000000000000000000000000", "", pageData), "b".repeat(64));
  assert.equal(findPinnedSha256("z4W2jUnlisted00000000000000000000000000000000000", "", pageData), "");
});

test("Finding 7 & 10: caches are keyed strictly by SHA-256 (never CID), resist Object.prototype keys, and fold foldersVerified", () => {
  const cidSub = "z4W2jSubDir00000000000000000000000000000000000000";
  const cidPage = "z4W2jSubPage0000000000000000000000000000000000000";
  const realSha = "1".repeat(64);
  const wrongSha = "2".repeat(64);
  const subList = parseLinksList(`# lns-links/1\nindex.html ${cidPage} ${realSha}\n`);

  // Safe map ignores Object.prototype keys like "toString", "constructor", "hasOwnProperty"
  const plainCache = {};
  assert.equal(getCachedLinksEntry(plainCache, "toString", "").hit, false);
  assert.equal(getCachedLinksEntry(plainCache, "constructor", "").hit, false);
  assert.equal(getCachedImageEntry(plainCache, "hasOwnProperty", "").hit, false);

  // Keying by CID alone NEVER produces a cache hit; only valid 64-hex SHA-256 keys hit
  const safeCache = createSafeMap();
  safeMapSet(safeCache, cidSub, { list: subList, sha256: realSha });
  assert.equal(getCachedLinksEntry(safeCache, cidSub, realSha).hit, false);

  safeMapSet(safeCache, realSha, { list: subList, sha256: realSha });
  assert.equal(getCachedLinksEntry(safeCache, cidSub, realSha).hit, true);
  assert.equal(getCachedLinksEntry(safeCache, cidSub, "").hit, false);
  assert.equal(getCachedLinksEntry(safeCache, cidSub, wrongSha).hit, false);

  // resolveLinksSync caches ONLY pinned folders under SHA-256 and tracks foldersVerified
  const rootUnpinned = parseLinksList(`# lns-links/1\nsub/ ${cidSub}\n`);
  const rootPinnedWrong = parseLinksList(`# lns-links/1\nsub/ ${cidSub} ${wrongSha}\n`);
  const rootPinnedRight = parseLinksList(`# lns-links/1\nsub/ ${cidSub} ${realSha}\n`);

  const treeCache = createSafeMap();
  const r1 = resolveLinksSync(rootUnpinned, "/sub/", () => ({ ok: true, list: subList, sha256: realSha }), treeCache);
  assert.equal(r1.ok, true);
  assert.equal(r1.foldersVerified, false);
  // Unpinned folder was NOT cached
  assert.equal(Object.keys(treeCache).length, 0);

  let pinnedLoads = 0;
  const r2 = resolveLinksSync(rootPinnedRight, "/sub/", () => {
    pinnedLoads += 1;
    return { ok: true, list: subList, sha256: realSha };
  }, treeCache);
  assert.equal(r2.ok, true);
  assert.equal(r2.foldersVerified, true);
  assert.equal(pinnedLoads, 1);

  const r2Cached = resolveLinksSync(rootPinnedRight, "/sub/", () => {
    throw new Error("should hit SHA-256 verified cache");
  }, treeCache);
  assert.equal(r2Cached.ok, true);
  assert.equal(r2Cached.foldersVerified, true);

  // Different pinned hash for same CID does NOT collide with Site A's cache entry; loader mismatch is rejected
  const r3 = resolveLinksSync(rootPinnedWrong, "/sub/", () => ({ ok: true, list: subList, sha256: realSha }), treeCache);
  assert.equal(r3.ok, false);
  assert.match(r3.error, /SHA-256 mismatch/i);
});

test("Finding 9, 12 & 15: list limits, base64DecodedLength, JS/Rust parity, strict UTF-8, and stale download guard", () => {
  // Finding 9: base64DecodedLength + parseLinksList size & entry limits
  assert.equal(base64DecodedLength(bytesToBase64(utf8ToBytes("hello"))), 5);
  assert.equal(base64DecodedLength(bytesToBase64(utf8ToBytes("hi"))), 2);
  assert.equal(parseLinksList("# lns-links/1\n" + " ".repeat(MAX_LINKS_LIST_BYTES + 1)).ok, false);
  let many = "# lns-links/1\n";
  for (let i = 0; i <= MAX_LINKS_ENTRIES; i++) {
    many += "f" + i + ".txt z4W2jHomeHtml00000000000000000000000000000000000\n";
  }
  assert.equal(parseLinksList(many).ok, false);

  // Finding 12: C1 control chars rejected
  assert.equal(parseLinksList("# lns-links/1\nfoo\u0085bar z4W2jHomeHtml00000000000000000000000000000000000\n").ok, false);
  assert.equal(isValidSegmentName("foo\u0085bar"), false);
  assert.equal(normalizePath("/a\u009fb").ok, false);
  assert.equal(parseUrl("nameswallet/bad\u0085path").ok, false);

  // Finding 12: 255-byte UTF-8 cap (not UTF-16 code units)
  assert.equal(isValidSegmentName("é".repeat(130)), false); // 260 UTF-8 bytes
  assert.equal(isValidSegmentName("é".repeat(127)), true);  // 254 UTF-8 bytes

  // Finding 12: canonical sort order matches Rust UTF-8 / Unicode scalar order
  assert.ok(cmpCodePoint("\uFF01.png", "🚀.png") < 0);
  const sortedList = parseLinksList(
    "# lns-links/1\n🚀.png z4W2jHomeHtml00000000000000000000000000000000000\n\uFF01.png z4W2jShotPng000000000000000000000000000000000000\n",
  );
  assert.equal(sortedList.ok, true);
  assert.deepEqual(sortedList.entries.map((e) => e.name), ["\uFF01.png", "🚀.png"]);

  // Finding 12: `# title` with `\t` round-trips cleanly
  const tabbed = parseLinksList("# lns-links/1\n# title A\tB\n");
  assert.equal(tabbed.ok, true);
  assert.equal(tabbed.title, "A B");
  const formattedTab = formatLinksList(tabbed);
  assert.equal(formattedTab.ok, true);
  assert.match(formattedTab.text, /# title A B\n/);

  // Finding 12: bytesToUtf8Strict rejects invalid UTF-8 sequences
  assert.equal(bytesToUtf8Strict([0xff, 0xfe]).ok, false);
  assert.equal(bytesToUtf8Strict([0xc0, 0xaf]).ok, false); // overlong
  assert.equal(bytesToUtf8Strict([0xed, 0xa0, 0x80]).ok, false); // surrogate
  assert.equal(bytesToUtf8Strict(utf8ToBytes("Hello 🚀")).text, "Hello 🚀");

  // Finding 15: stale download guard
  assert.equal(isStaleDownload({ navSeq: 1 }, 2), true);
  assert.equal(isStaleDownload({ navSeq: 2 }, 2), false);
  assert.equal(isStaleDownload(null, 2), true);
});

test("Finding 10: sanitizeHtmlFallback blocks slash-separated attributes and prototype-key colors/defs", () => {
  const hostile =
    '<html><head><style>body{background:toString;color:constructor} a{color:valueOf}</style></head>' +
    '<body><table/background="https://evil.example/t.png"><a/href="http://evil.example">Go</a></table>' +
    '<a/href="javascript:alert(1)">XSS</a>' +
    '<svg viewBox="0 0 10 10"><use href="#constructor"/></svg></body></html>';
  const clean = sanitizeHtmlFallback(hostile, "lns://demo", "/");
  assert.equal(clean.bg_color, null);
  assert.equal(clean.fg_color, null);
  assert.equal(clean.link_color, null);
  assert.doesNotMatch(clean.html, /evil\.example/i);
  assert.doesNotMatch(clean.html, /<table/i);
  assert.doesNotMatch(clean.html, /javascript:/i);
  assert.doesNotMatch(clean.html, /<a\b/i);
  assert.equal(extractSvgCanvasOps('<svg><use href="#constructor"/></svg>', "#000000", {}).length, 0);
});

test("Round 6: tabs, window title/geometry, zoom, bookmarks, history, recent sites, and find", () => {
  const t1 = createTab(1, { kind: "lns", host: "nameswallet", url: "lns://nameswallet", siteBase: "lns://nameswallet" });
  const t2 = createTab(2, { kind: "cid", host: "z4W2jHomeHtml00000000000000000000000000000000000" });
  const t3 = createTab(3, {});

  assert.equal(formatWindowTitle(t1), "nameswallet — LNS Browser");
  assert.equal(formatWindowTitle(t2), "z4W2jHomeH...000000 — LNS Browser");
  assert.equal(formatWindowTitle(t3), "LNS Browser");
  assert.equal(formatTabTitle(t1), "nameswallet");
  assert.equal(formatTabTitle(t3), "New Tab");

  // History per tab
  const h1 = pushTabHistory(t1, "lns://nameswallet");
  t1.history = h1.history; t1.historyIdx = h1.historyIdx;
  const h2 = pushTabHistory(t1, "lns://nameswallet/browser/");
  t1.history = h2.history; t1.historyIdx = h2.historyIdx;
  assert.equal(canTabGoBack(t1), true);
  assert.equal(canTabGoForward(t1), false);
  t1.historyIdx -= 1;
  assert.equal(canTabGoBack(t1), false);
  assert.equal(canTabGoForward(t1), true);

  // Closing tabs adjusts activeIndex and signals window close on last tab
  const c1 = closeTabState([t1, t2, t3], 2, 1);
  assert.equal(c1.tabs.length, 2);
  assert.equal(c1.activeIndex, 1);
  assert.equal(c1.shouldCloseWindow, false);
  const cLast = closeTabState([t1], 0, 0);
  assert.equal(cLast.tabs.length, 0);
  assert.equal(cLast.shouldCloseWindow, true);

  // Window geometry & zoom clamping
  assert.deepEqual(clampWindowGeometry({ x: -5000, y: -50, width: 200, height: 100 }), {
    x: -200,
    y: 0,
    width: 720,
    height: 480,
  });
  assert.equal(clampZoomPercent(30), 50);
  assert.equal(clampZoomPercent(112), 110);
  assert.equal(clampZoomPercent(400), 200);

  // Bookmarks toggle & lookup
  let bms = [];
  const addRes = toggleBookmark(bms, { url: "lns://nameswallet", title: "Names Wallet", name: "nameswallet", added_at: 10 });
  bms = addRes.bookmarks;
  assert.equal(addRes.bookmarked, true);
  assert.equal(isBookmarked(bms, "lns://nameswallet"), true);
  const rmRes = toggleBookmark(bms, { url: "lns://nameswallet" });
  assert.equal(rmRes.bookmarked, false);
  assert.equal(isBookmarked(rmRes.bookmarks, "lns://nameswallet"), false);

  // History & recent sites extraction
  let hist = [];
  hist = recordHistoryEntry(hist, { url: "lns://nameswallet", title: "Names Wallet", name: "nameswallet", visited_at: 1 });
  hist = recordHistoryEntry(hist, { url: "lns://nameswallet/browser/", title: "Browser", name: "nameswallet", visited_at: 2 });
  hist = recordHistoryEntry(hist, { url: "lns://helloworld", title: "Hello", name: "helloworld", visited_at: 3 });
  assert.equal(hist.length, 3);
  const recent = extractRecentSites(hist, 8);
  assert.deepEqual(recent.map((r) => r.siteBase), ["lns://helloworld", "lns://nameswallet"]);

  // Reader Mode find count
  assert.equal(countTextMatches("<h1>Logos Browser</h1><p>Welcome to logos LNS!</p>", "logos"), 2);
  assert.equal(countTextMatches("<p>hello</p>", ""), 0);
});

test("Native Static Profile v1: qtColor, font resolution, grid tracks, gradients, asset patching, and find", () => {
  // qtColor converts CSS rgba() into Qt #aarrggbb and normalizes #rgb/#rrggbb;
  // explicit `transparent` or alpha-0 colors MUST stay `"transparent"` (never a visible fallback).
  assert.equal(qtColor("#fff"), "#ffffff");
  assert.equal(qtColor("#0055FF"), "#0055ff");
  assert.equal(qtColor("rgba(15,23,42,0.5)"), "#800f172a");
  assert.equal(qtColor("rgba(255,0,0,1)"), "#ff0000");
  assert.equal(qtColor("rgba(255,0,0,0)", "#123456"), "transparent");
  assert.equal(qtColor("transparent", "#123456"), "transparent");
  assert.equal(qtColor(null, "#123456"), "#123456");
  assert.equal(isTransparentColor("transparent"), true);
  assert.equal(isTransparentColor("rgba(10, 20, 30, 0)"), true);
  assert.equal(isTransparentColor("#00ffffff"), true);
  assert.equal(isTransparentColor("#123456"), false);

  // resolveQtFontFamily prefers loaded @font-face fonts, then generic stacks
  const loaded = { sitedisplay: "SiteDisplayLoaded" };
  assert.equal(resolveQtFontFamily('"SiteDisplay", sans-serif', loaded, "Avenir Next", "Menlo"), "SiteDisplayLoaded");
  assert.equal(resolveQtFontFamily('"MissingFont", monospace', loaded, "Avenir Next", "Menlo"), "Menlo");
  assert.equal(resolveQtFontFamily("system-ui, sans-serif", loaded, "Avenir Next", "Menlo"), "Avenir Next");
  assert.equal(resolveQtFontFamily("serif", loaded, "Avenir Next", "Menlo"), "Georgia");

  // computeGridTrackWidths handles fixed px + fr tracks cleanly
  const widths = computeGridTrackWidths(
    [
      { kind: "px", value: 200 },
      { kind: "fr", value: 1 },
      { kind: "fr", value: 2 },
    ],
    832,
    16,
  );
  // Usable = 832 - 32 = 800; fixed = 200; remaining = 600 -> 200, 200, 400
  assert.deepEqual(widths, [200, 200, 400]);

  // computeGradientMeta handles horizontal/vertical and stop reversal
  const gVert = computeGradientMeta({
    angle_deg: 180,
    stops: [
      { color: "#0f172a", pos: 0 },
      { color: "#1d4ed8", pos: 1 },
    ],
  });
  assert.equal(gVert.horizontal, false);
  assert.deepEqual(gVert.stops, [
    { pos: 0, color: "#0f172a" },
    { pos: 1, color: "#1d4ed8" },
  ]);
  const gRev = computeGradientMeta({
    angle_deg: 270,
    stops: [
      { color: "#ff0000", pos: 0 },
      { color: "#0000ff", pos: 1 },
    ],
  });
  assert.equal(gRev.horizontal, true);
  assert.deepEqual(gRev.stops, [
    { pos: 0, color: "#0000ff" },
    { pos: 1, color: "#ff0000" },
  ]);

  // Tree text search and asset patching (including QVariantList-like children)
  const doc = {
    version: 1,
    fonts: [{ family: "SiteDisplay", src_path: "/fonts/site.ttf", src_cid: null, file_url: null }],
    root: {
      kind: "box",
      tag: "body",
      children: {
        0: { kind: "text", runs: { 0: { text: "Hello Logos Native" }, length: 1 } },
        1: { kind: "image", src_path: "/hero.png", src_cid: null, data_uri: null, alt: "Logos Banner" },
        length: 2,
      },
    },
  };
  assert.equal(assetRefKey({ src_path: "/hero.png" }), "/hero.png");
  assert.equal(assetRefKey({ src_cid: "zCid123456" }), "cid://zCid123456");
  assert.match(extractStaticTreeText(doc.root), /Hello Logos Native/);
  assert.equal(countStaticTreeMatches(doc, "logos"), 2);

  const imgMap = createSafeMap();
  safeMapSet(imgMap, "/hero.png", "file:///cache/deadbeef.png");
  const fontMap = createSafeMap();
  safeMapSet(fontMap, "/fonts/site.ttf", "file:///cache/abc.ttf");
  const patched = patchStaticDocAssets(doc, imgMap, fontMap);
  assert.equal(patched.root.children[1].file_url, "file:///cache/deadbeef.png");
  assert.equal(patched.root.children[1].data_uri, null);
  assert.equal(patched.fonts[0].file_url, "file:///cache/abc.ttf");

  // patchStaticDocAssets MUST refuse `data:` URLs for images
  const badImgMap = createSafeMap();
  safeMapSet(badImgMap, "/hero.png", "data:image/png;base64,AAA=");
  const refused = patchStaticDocAssets(doc, badImgMap, fontMap);
  assert.equal(refused.root.children[1].file_url, undefined);
  assert.equal(refused.root.children[1].data_uri, null);

  // Fallback static tree builder
  const fb = buildFallbackStaticTree("<html><head><title>FB</title></head><body><h1>Hi</h1><p>Static</p></body></html>", "lns://demo", "/", "dark");
  assert.equal(fb.version, 1);
  assert.equal(fb.title, "FB");
  assert.equal(fb.color_scheme, "dark");
  assert.equal(fb.page_bg, "#ffffff", "a page with no colours shows on white even in a dark reader");
  assert.ok(fb.root.children.length > 0);
  const fbDark = buildFallbackStaticTree('<html><head><meta name="color-scheme" content="light dark"></head><body><p>x</p></body></html>', "lns://demo", "/", "dark");
  assert.equal(fbDark.page_bg, "#0f172a");
});

test("Native Static Profile v1: acyclic shrink-to-fit, padded pills, and flex-row layout math", () => {
  // Badge pills / buttons with padding resolve to textNaturalW + padding (never 0 or padding-only)
  const pillTarget = computeTargetBoxWidth({ margin_left: 0, margin_right: 0 }, 620, 1.0);
  assert.equal(pillTarget, 620);
  // e.g. "HTML5 Subset" (86px text + 20px padding = 106px)
  assert.equal(computeResolvedBoxWidth(pillTarget, 106, true), 106);
  // Hero button ("Explore Elements ->", 140px text + 36px padding = 176px)
  assert.equal(computeResolvedBoxWidth(896, 176, true), 176);
  // Clamps to container when natural width exceeds available slot
  assert.equal(computeResolvedBoxWidth(120, 176, true), 120);
  // Block elements (shrinkToFit=false) expand to targetBoxW
  assert.equal(computeResolvedBoxWidth(960, 176, false), 960);

  // Nav-links container natural width sums all link pills + gaps
  const navNatural = computeFlexNaturalWidth(
    [{ naturalW: 66, grow: 0 }, { naturalW: 179, grow: 0 }, { naturalW: 114, grow: 0 }],
    10,
  );
  assert.equal(navNatural, 66 + 179 + 114 + 20);

  // Topbar flex-row with space-between places brand left and nav-links right without clipping
  const topbar = computeFlexRowLayout(
    [{ naturalW: 190, grow: 0 }, { naturalW: navNatural, grow: 0 }],
    922,
    16,
    "space-between",
  );
  assert.equal(topbar.growTotal, 0);
  assert.equal(topbar.actualSum, 190 + navNatural);
  assert.equal(topbar.offsetX, 0);
  assert.equal(topbar.spacing, 922 - (190 + navNatural));
  assert.ok(topbar.slotWidths[0] >= 190 && topbar.slotWidths[1] >= navNatural);

  // Narrow viewport proportionally shrinks non-growing flex-row children instead of overflowing
  const narrow = computeFlexRowLayout(
    [{ naturalW: 550, grow: 0 }, { naturalW: 300, grow: 0 }],
    512,
    12,
    "space-between",
  );
  assert.ok(narrow.slotWidths[0] + narrow.slotWidths[1] + 12 <= 512);
  assert.ok(narrow.slotWidths[0] > narrow.slotWidths[1]);

  // Flex-grow proportional row (flex: 1 and flex: 2)
  const growRow = computeFlexRowLayout(
    [{ naturalW: 80, grow: 1 }, { naturalW: 80, grow: 2 }],
    912,
    12,
    "flex-start",
  );
  assert.equal(growRow.growTotal, 3);
  assert.deepEqual(growRow.slotWidths, [300, 600]);
  assert.equal(growRow.spacing, 12);
  assert.equal(growRow.offsetX, 0);
});

test("Round Native 2: cache file URL conversion, line-height math, SVG img patching, and bounded parallel prefetch", () => {
  // 1. fileUrlToLocalPath decodes macOS paths with spaces and rejects traversal / non-file schemes
  assert.equal(
    fileUrlToLocalPath("file:///Users/alice/Library/Application%20Support/Logos/plugins/lns_browser/cache/"),
    "/Users/alice/Library/Application Support/Logos/plugins/lns_browser/cache",
  );
  assert.equal(fileUrlToLocalPath("file:///tmp/cache/../escape"), "");
  assert.equal(fileUrlToLocalPath("https://example.com/cache"), "");
  assert.equal(fileUrlToLocalPath("data:text/plain;base64,QQ=="), "");

  // 2. Unitless CSS line-height multiplies the element's own font size (not font leading)
  assert.equal(computeLineHeightPx(16, 1.5, 1.0), 24);
  assert.equal(computeLineHeightPx(15, 1.2, 1.0), 18);
  assert.equal(computeLineHeightPx(20, 1.0, 1.0), 20);
  assert.equal(computeLineHeightPx(16, 1.5, 1.5), 36);

  // 3. Standalone SVG files from `<img>` parse safely (allowing standard SVG xmlns) and patch `image` -> `svg`
  const markSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28"><rect x="1" y="1" width="26" height="26" rx="7" fill="#1b1a17"/><path d="M8 20V8l12 12V8" stroke="#f6f4ef" stroke-width="2.4" fill="none"/></svg>';
  assert.equal(isSvgPath("/assets/mark.svg"), true);
  assert.equal(isSvgPath("/assets/hero.png"), false);
  assert.equal(isSvgBytes(Array.from(Buffer.from(markSvg, "utf8"))), true);

  const svgPatch = parseStandaloneSvgToNodePatch(markSvg, "#1b1a17");
  assert.ok(svgPatch);
  assert.equal(svgPatch.kind, "svg");
  assert.equal(svgPatch.vb_w, 28);
  assert.equal(svgPatch.ops.length, 2);
  assert.equal(svgPatch.ops[0].op, "rect");
  assert.equal(svgPatch.ops[0].rx, 7);
  assert.equal(svgPatch.ops[1].op, "path");
  assert.equal(svgPatch.ops[1].stroke, "#f6f4ef");

  // External URLs and scripts inside SVG files are strictly rejected
  assert.equal(
    parseStandaloneSvgToNodePatch('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>'),
    null,
  );
  assert.equal(
    parseStandaloneSvgToNodePatch('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>'),
    null,
  );

  // Patching an `<img>` node with an SVG patch converts it into a safe `svg` Canvas node with no `data_uri`
  const svgDoc = {
    version: 1,
    fonts: [],
    root: {
      kind: "box",
      tag: "a",
      children: [
        { kind: "image", src_path: "/assets/mark.svg", src_cid: null, file_url: null, data_uri: null, alt: "", natural_width: 28, natural_height: 28 },
      ],
    },
  };
  const svgImgMap = createSafeMap();
  safeMapSet(svgImgMap, "/assets/mark.svg", svgPatch);
  const patchedSvgDoc = patchStaticDocAssets(svgDoc, svgImgMap, null);
  assert.equal(patchedSvgDoc.root.children[0].kind, "svg");
  assert.equal(patchedSvgDoc.root.children[0].data_uri, null);
  assert.equal(patchedSvgDoc.root.children[0].file_url, null);
  assert.equal(patchedSvgDoc.root.children[0].ops.length, 2);

  // 4. HTML eager stylesheet & image reference extraction ignores external https:// and data: URLs
  const sampleHtml = `<!doctype html><html><head>
    <link rel="stylesheet" href="./tokens.css">
    <link rel="stylesheet" href="/chrome.css">
    <link rel="stylesheet" href="https://cdn.example/bad.css">
  </head><body>
    <img src="/assets/mark.svg" alt="" width="28" height="28">
    <img src="cid://zCidImage12345678" alt="ok">
    <img src="https://evil.example/track.png" alt="no">
  </body></html>`;
  const sheets = extractHtmlStylesheetRefs(sampleHtml, "/docs/index.html");
  assert.deepEqual(
    sheets.map((s) => s.key),
    ["/docs/tokens.css", "/chrome.css"],
  );
  const imgs = extractHtmlImageRefs(sampleHtml, "/docs/index.html");
  assert.deepEqual(
    imgs.map((i) => i.key),
    ["/assets/mark.svg", "cid://zCidImage12345678"],
  );

  // 5. Bounded parallel prefetch scheduler respects max concurrency (6) and prioritizes CSS ahead of images
  assert.equal(DEFAULT_MAX_CONCURRENT_PREFETCH, 6);
  const pool = createPrefetchPool(6);
  for (let i = 0; i < 12; i++) {
    assert.equal(enqueuePrefetchTask(pool, { kind: "image", key: "/img/" + i + ".png" }), true);
  }
  // Duplicate enqueue is ignored
  assert.equal(enqueuePrefetchTask(pool, { kind: "image", key: "/img/0.png" }), false);
  // Late-added CSS jumps ahead of queued images
  assert.equal(enqueuePrefetchTask(pool, { kind: "css", key: "/tokens.css" }), true);
  assert.equal(enqueuePrefetchTask(pool, { kind: "css", key: "/site.css" }), true);

  const batch1 = takeNextPrefetchBatch(pool);
  assert.equal(batch1.length, 6);
  assert.equal(pool.activeCount, 6);
  assert.equal(pool.maxObserved, 6);
  assert.equal(batch1[0].kind, "css");
  assert.equal(batch1[1].kind, "css");
  // Cannot exceed bound while 6 are active
  assert.equal(takeNextPrefetchBatch(pool).length, 0);

  // Finishing 2 tasks allows exactly 2 more to start
  finishPrefetchTask(pool, batch1[0].taskId);
  finishPrefetchTask(pool, batch1[1].taskId);
  const batch2 = takeNextPrefetchBatch(pool);
  assert.equal(batch2.length, 2);
  assert.equal(pool.activeCount, 6);
  assert.equal(pool.maxObserved, 6);

  // Drain remaining tasks and verify bound never exceeded
  const inFlight = batch1.slice(2).concat(batch2);
  while (inFlight.length > 0) {
    const done = inFlight.shift();
    finishPrefetchTask(pool, done.taskId);
    const more = takeNextPrefetchBatch(pool);
    for (let m = 0; m < more.length; m++) inFlight.push(more[m]);
    assert.ok(pool.activeCount <= 6);
  }
  assert.equal(pool.activeCount, 0);
  assert.equal(pool.pending.length, 0);
  assert.equal(pool.maxObserved, 6);

  resetPrefetchPool(pool);
  assert.equal(pool.pending.length, 0);
  assert.equal(pool.activeCount, 0);
});

test("Round Native 3: flex auto margins, cross-axis alignment, min-height align-content, equal-height grid cards, and outlined SVG strokes", () => {
  // 1. margin-left: auto / margin-right: auto on flex children (both nowrap and flex-wrap .site-top-in)
  const headerItems = [
    { naturalW: 150, grow: 0, marginLeftAuto: false, marginRightAuto: false }, // .site-brand
    { naturalW: 340, grow: 0, marginLeftAuto: true, marginRightAuto: false },  // .site-nav { margin-left: auto }
  ];
  const headerRow = computeFlexRowLayout(headerItems, 1016, 14, "flex-start");
  assert.equal(headerRow.positions[0], 0);
  assert.equal(headerRow.positions[1], 1016 - 340); // flush at right edge (676)
  assert.equal(headerRow.positions[1] + headerRow.widths[1], 1016);

  // Also works in flex-wrap: wrap (`.site-top-in { display: flex; flex-wrap: wrap; align-items: center; column-gap: 14px }`)
  const headerWrap = computeFlexHorizPass(headerItems, 1016, 14, true, "flex-start");
  assert.deepEqual(headerWrap.lines, [[0, 1]]);
  assert.equal(headerWrap.xs[0], 0);
  assert.equal(headerWrap.xs[1], 676);

  // Three items where middle has margin-left: auto pushes middle + trailing slot to right edge
  const threeHeader = computeFlexRowLayout(
    [
      { naturalW: 150, grow: 0 },
      { naturalW: 300, grow: 0, marginLeftAuto: true },
      { naturalW: 100, grow: 0 },
    ],
    1000,
    14,
    "flex-start",
  );
  assert.equal(threeHeader.positions[0], 0);
  assert.equal(threeHeader.positions[1], 1000 - 100 - 14 - 300); // 586
  assert.equal(threeHeader.positions[2], 1000 - 100); // 900

  // margin-right: auto pushes following siblings right; both margin-left/right: auto centers item
  const rightAuto = computeFlexRowLayout(
    [
      { naturalW: 120, grow: 0, marginRightAuto: true },
      { naturalW: 200, grow: 0 },
    ],
    600,
    10,
    "flex-start",
  );
  assert.equal(rightAuto.positions[0], 0);
  assert.equal(rightAuto.positions[1], 400);

  const centeredAuto = computeFlexRowLayout(
    [{ naturalW: 200, grow: 0, marginLeftAuto: true, marginRightAuto: true }],
    600,
    10,
    "flex-start",
  );
  assert.equal(centeredAuto.positions[0], 200);

  // 2. align-items (center, flex-start, flex-end, baseline, stretch) and align-self in flex row
  const headerVertItems = [
    { naturalH: 40, baselineOffset: 24, alignSelf: "auto" }, // .site-brand (28px logo + 12px padding)
    { naturalH: 56, baselineOffset: 34, alignSelf: "auto" }, // .site-nav
  ];
  const headerNatLines = computeFlexNaturalLinesHeight(headerWrap.lines, headerVertItems, 0, "center");
  assert.equal(headerNatLines.totalNaturalHeight, 56);
  const headerVert = computeFlexVertPass(headerWrap.lines, headerVertItems, headerNatLines, 56, 0, true, "center", "stretch");
  assert.equal(headerVert.ys[0], 8); // (56 - 40) / 2 = 8 -> brand centered against nav!
  assert.equal(headerVert.ys[1], 0);

  // align-self overrides container align-items (`flex-start`, `flex-end`, `center`, `stretch`, `baseline`)
  const alignLines = [[0, 1, 2, 3]];
  const alignVertItems = [
    { naturalH: 20, baselineOffset: 16, alignSelf: "flex-start" },
    { naturalH: 20, baselineOffset: 16, alignSelf: "center" },
    { naturalH: 20, baselineOffset: 16, alignSelf: "flex-end" },
    { naturalH: 20, baselineOffset: 16, alignSelf: "stretch", hasExplicitHeight: false },
  ];
  const alignNat = computeFlexNaturalLinesHeight(alignLines, alignVertItems, 0, "flex-start");
  const alignRes = computeFlexVertPass(alignLines, alignVertItems, alignNat, 60, 0, false, "flex-start", "stretch");
  assert.deepEqual(alignRes.ys, [0, 20, 40, 0]);
  assert.deepEqual(alignRes.forcedHeights, [-1, -1, -1, 60]);

  // Baseline alignment aligns different font heights on their text baselines
  const baseLines = [[0, 1]];
  const baseItems = [
    { naturalH: 30, baselineOffset: 24, alignSelf: "auto" },
    { naturalH: 18, baselineOffset: 14, alignSelf: "auto" },
  ];
  const baseNat = computeFlexNaturalLinesHeight(baseLines, baseItems, 0, "baseline");
  assert.equal(baseNat.lineMaxAscents[0], 24);
  const baseRes = computeFlexVertPass(baseLines, baseItems, baseNat, 30, 0, false, "baseline", "stretch");
  assert.equal(baseRes.ys[0], 0);
  assert.equal(baseRes.ys[1], 10); // 24 - 14 = 10 so both baselines sit at y = 24

  // 3. min-height + align-content: center in flex-wrap (`.dcard .site-on { min-height: 3.4em; display: flex; flex-wrap: wrap; align-content: center }`)
  const siteOnHoriz = computeFlexHorizPass(
    [{ naturalW: 52, grow: 0 }, { naturalW: 96, grow: 0 }],
    264,
    5,
    true,
    "flex-start",
  );
  assert.deepEqual(siteOnHoriz.lines, [[0, 1]]);
  const siteOnVertItems = [
    { naturalH: 21, baselineOffset: 14.7, alignSelf: "auto" },
    { naturalH: 21, baselineOffset: 14.7, alignSelf: "auto" },
  ];
  const siteOnNat = computeFlexNaturalLinesHeight(siteOnHoriz.lines, siteOnVertItems, 0, "baseline");
  assert.equal(siteOnNat.totalNaturalHeight, 21);
  // Inner height from min-height: 47.6px - 2px border - 6px padding = 39.6px -> centered at (39.6 - 21)/2 = 9.3px
  const siteOnVert = computeFlexVertPass(siteOnHoriz.lines, siteOnVertItems, siteOnNat, 39.6, 0, true, "baseline", "center");
  assert.ok(Math.abs(siteOnVert.ys[0] - 9.3) < 0.01);
  assert.ok(Math.abs(siteOnVert.ys[1] - 9.3) < 0.01);

  // min-height + justify-content: center in flex-column centers content vertically
  const minHColVert = computeFlexColVertPass([{ naturalH: 20, grow: 0 }], 60, 0, "center");
  assert.deepEqual(minHColVert.ys, [20]);

  // 4. Equal-height cards in `.doors3` grid + `.dcard` flex-column (`.dcard-body { flex: 1 0 auto }`, `.site-on { margin-top: auto }`)
  const cardCols = [
    { kind: "fr", value: 1 },
    { kind: "fr", value: 1 },
    { kind: "fr", value: 1 },
  ];
  // Three cards with different natural heights (short 210, medium 250, tall 290)
  const gridRes = computeGridLayout(
    cardCols,
    [
      { naturalH: 210, alignSelf: "auto" },
      { naturalH: 250, alignSelf: "auto" },
      { naturalH: 290, alignSelf: "auto" },
    ],
    1016,
    16,
    16,
    "stretch",
  );
  assert.equal(gridRes.totalHeight, 290);
  assert.deepEqual(gridRes.rowHeights, [290]);
  // All three cards stretch to 290px
  assert.deepEqual(gridRes.forcedHeights, [290, 290, 290]);
  assert.deepEqual(gridRes.ys, [0, 0, 0]);

  // Grid with align-items: flex-start keeps natural heights unless align-self: stretch
  const gridStart = computeGridLayout(
    cardCols,
    [
      { naturalH: 100, alignSelf: "auto" },
      { naturalH: 200, alignSelf: "center" },
      { naturalH: 120, alignSelf: "stretch" },
    ],
    932,
    16,
    16,
    "flex-start",
  );
  assert.deepEqual(gridStart.forcedHeights, [-1, -1, 200]);
  assert.deepEqual(gridStart.ys, [0, 0, 0]);

  // Inside each stretched 290px card (inner height = 250px, gap = 8px):
  // Card 1 (short body 60px), Card 2 (medium body 100px), Card 3 (tall body 140px)
  // All have .dcard-body (flex: 1 0 auto), .site-on (48px, margin-top: auto), .site-btn (46px)
  const card1Vert = computeFlexColVertPass(
    [
      { naturalH: 60, grow: 1 },
      { naturalH: 48, grow: 0, marginTopAuto: true },
      { naturalH: 46, grow: 0 },
    ],
    250,
    8,
    "flex-start",
  );
  const card2Vert = computeFlexColVertPass(
    [
      { naturalH: 100, grow: 1 },
      { naturalH: 48, grow: 0, marginTopAuto: true },
      { naturalH: 46, grow: 0 },
    ],
    250,
    8,
    "flex-start",
  );
  const card3Vert = computeFlexColVertPass(
    [
      { naturalH: 140, grow: 1 },
      { naturalH: 48, grow: 0, marginTopAuto: true },
      { naturalH: 46, grow: 0 },
    ],
    250,
    8,
    "flex-start",
  );
  // Across all 3 cards, .site-on and .site-btn line up at exact same y (148 and 204)!
  assert.equal(card1Vert.ys[1], 148);
  assert.equal(card2Vert.ys[1], 148);
  assert.equal(card3Vert.ys[1], 148);
  assert.equal(card1Vert.ys[2], 204);
  assert.equal(card2Vert.ys[2], 204);
  assert.equal(card3Vert.ys[2], 204);
  assert.equal(card1Vert.forcedHeights[0], 140); // .dcard-body grew from 60 -> 140

  // Also test margin-top: auto WITHOUT flex-grow (pushes .site-on and .site-btn to bottom directly)
  const autoPushVert = computeFlexColVertPass(
    [
      { naturalH: 60, grow: 0 },
      { naturalH: 48, grow: 0, marginTopAuto: true },
      { naturalH: 46, grow: 0 },
    ],
    250,
    8,
    "flex-start",
  );
  assert.equal(autoPushVert.ys[0], 0);
  assert.equal(autoPushVert.ys[1], 148);
  assert.equal(autoPushVert.ys[2], 204);

  // Flex-column cross-axis shrink & alignment: `.dcard` (align-items: flex-start) stretches `.site-on` (align-self: stretch)
  // and shrinks `.site-btn` (align-self: auto)
  assert.equal(computeFlexColChildShrink({ width_pct: 100 }, "flex-start"), false);
  assert.equal(computeFlexColChildShrink({ align_self: "stretch" }, "flex-start"), false);
  assert.equal(computeFlexColChildShrink({ align_self: "auto" }, "flex-start"), true);
  assert.equal(computeFlexColChildShrink({ align_self: "auto" }, "stretch"), false);
  const colHoriz = computeFlexColHorizPass(
    [
      { naturalW: 120, targetOuterW: 286, shrink: false, alignSelf: "stretch" },
      { naturalW: 120, targetOuterW: 286, shrink: true, alignSelf: "center" },
      { naturalW: 100, targetOuterW: 286, shrink: true, alignSelf: "flex-end" },
    ],
    286,
    "flex-start",
  );
  assert.deepEqual(colHoriz.xs, [0, 83, 186]);
  assert.equal(computeFlexColNaturalHeight([{ naturalH: 60 }, { naturalH: 48 }, { naturalH: 46 }], 8), 170);

  // 5. Outlined SVG shapes: stroke color, stroke-width, linecap/linejoin, root inheritance, and Canvas draw calls
  const outlinedIcon =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="2" y="2" width="20" height="20" rx="4"/>' +
    '<path d="M7 12h10"/>' +
    '<circle cx="12" cy="12" r="3" stroke="#e8662f" stroke-width="1.5"/>' +
    '</svg>';
  const iconPatch = parseStandaloneSvgToNodePatch(outlinedIcon, "#1b1a17");
  assert.ok(iconPatch);
  assert.equal(iconPatch.ops.length, 3);
  assert.equal(iconPatch.ops[0].op, "rect");
  assert.equal(iconPatch.ops[0].fill, "");
  assert.equal(iconPatch.ops[0].stroke, "#1b1a17");
  assert.equal(iconPatch.ops[0].stroke_width, 2);
  assert.equal(iconPatch.ops[0].stroke_linecap, "round");
  assert.equal(iconPatch.ops[0].stroke_linejoin, "round");
  assert.equal(iconPatch.ops[1].op, "path");
  assert.equal(iconPatch.ops[1].fill, "");
  assert.equal(iconPatch.ops[1].stroke, "#1b1a17");
  assert.equal(iconPatch.ops[2].op, "circle");
  assert.equal(iconPatch.ops[2].fill, "");
  assert.equal(iconPatch.ops[2].stroke, "#e8662f");
  assert.equal(iconPatch.ops[2].stroke_width, 1.5);

  const strokeCalls = [];
  const strokeCtx = {
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    scale: () => {},
    translate: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    closePath: () => {},
    arc: () => {},
    fill: () => strokeCalls.push(["fill", strokeCtx.fillStyle]),
    fillRect: () => strokeCalls.push(["fillRect", strokeCtx.fillStyle]),
    stroke: () => strokeCalls.push(["stroke", strokeCtx.strokeStyle, strokeCtx.lineWidth, strokeCtx.lineCap, strokeCtx.lineJoin]),
    strokeRect: () => strokeCalls.push(["strokeRect", strokeCtx.strokeStyle, strokeCtx.lineWidth]),
  };
  drawSvgToCanvas(strokeCtx, iconPatch, 24, 24);
  assert.deepEqual(strokeCalls, [
    ["stroke", "#1b1a17", 2, "round", "round"],
    ["stroke", "#1b1a17", 2, "round", "round"],
    ["stroke", "#e8662f", 1.5, "round", "round"],
  ]);
});

// ── Security Hardening Regression Suite (Findings 1–16) ───────────────────

function extractQmlTextBlocks(source) {
  const blocks = [];
  const re = /\bText\s*\{/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    let inStr = "";
    let esc = false;
    for (; i < source.length; i++) {
      const ch = source.charAt(i);
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === "\\") { esc = true; continue; }
        if (ch === inStr) inStr = "";
        continue;
      }
      if (ch === '"' || ch === "'") { inStr = ch; continue; }
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          blocks.push(source.slice(m.index, i + 1));
          break;
        }
      }
    }
  }
  return blocks;
}

test("Security Finding 1: HTML metacharacters rejected in segment names and every non-RichText QML Text sets Text.PlainText", () => {
  for (const bad of ["<img", "a>b", 'a"b', "a'b", "<img src=https://evil.example/x.png>"]) {
    assert.equal(isValidSegmentName(bad), false, `expected segment rejection: ${bad}`);
    const parsed = parseLinksList(`# lns-links/1\n${bad} z4W2jHomeHtml00000000000000000000000000000000000\n`);
    assert.equal(parsed.ok, false);
  }

  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const mainTexts = extractQmlTextBlocks(mainQml);
  assert.ok(mainTexts.length >= 25, "expected Text elements in Main.qml");
  for (const blk of mainTexts) {
    assert.ok(blk.includes("textFormat: Text.PlainText"), `Missing textFormat: Text.PlainText in Main.qml:\n${blk.slice(0, 160)}`);
    assert.ok(!blk.includes("Text.RichText") && !blk.includes("Text.StyledText"), "Main.qml must not use RichText/StyledText");
  }

  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  const pageTexts = extractQmlTextBlocks(pageQml);
  assert.ok(pageTexts.length >= 2);
  for (const blk of pageTexts) {
    assert.ok(blk.includes("textFormat: Text.PlainText"), `Missing textFormat: Text.PlainText in StaticPage.qml:\n${blk.slice(0, 160)}`);
  }

  const nodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  const nodeTexts = extractQmlTextBlocks(nodeQml);
  assert.ok(nodeTexts.length >= 5);
  let richCount = 0;
  for (const blk of nodeTexts) {
    if (blk.includes("textFormat: Text.RichText")) {
      assert.ok(blk.includes("id: textMeasure") || blk.includes("id: textItem"), "Only textMeasure/textItem may use RichText");
      richCount += 1;
    } else {
      assert.ok(blk.includes("textFormat: Text.PlainText"), `Missing textFormat: Text.PlainText in StaticNode.qml:\n${blk.slice(0, 160)}`);
    }
  }
  assert.equal(richCount, 2);
});

test("Security Finding 6: download coalescing requires identical valid 64-hex SHA-256 and Main.qml refuses unverified bytes", () => {
  const shaA = "a".repeat(64);
  const shaB = "b".repeat(64);
  const base = { tabId: 1, navSeq: 3, cid: "zCid12345678", purpose: "asset", assetKind: "image", expectedSha256: shaA };
  assert.equal(canCoalesceDownload(base, Object.assign({}, base)), true);
  // Mismatched hash, unpinned hash, different assetKind, different purpose, or different navSeq must NEVER coalesce
  assert.equal(canCoalesceDownload(base, Object.assign({}, base, { expectedSha256: shaB })), false);
  assert.equal(canCoalesceDownload(base, Object.assign({}, base, { expectedSha256: "" })), false);
  assert.equal(canCoalesceDownload(Object.assign({}, base, { expectedSha256: "" }), Object.assign({}, base, { expectedSha256: "" })), false);
  assert.equal(canCoalesceDownload(base, Object.assign({}, base, { assetKind: "css" })), false);
  assert.equal(canCoalesceDownload(base, Object.assign({}, base, { purpose: "page" })), false);
  assert.equal(canCoalesceDownload(base, Object.assign({}, base, { navSeq: 4 })), false);
  assert.equal(isValidSha256(shaA), true);
  assert.equal(isValidSha256("not-a-hash"), false);
});

test("Security Finding 7: verified badge clears on navigation, stop, error, 404, no-site, and restricts ON CHAIN", () => {
  const verifiedTab = createTab(1, {
    url: "lns://good",
    siteBase: "lns://good",
    host: "good",
    kind: "lns",
    mode: "links",
    verified: true,
    onChainVerified: false,
    staticDoc: { version: 1, root: {} },
  });
  assert.deepEqual(formatBadgeState(verifiedTab, false), { visible: true, verified: true, label: "✓" });
  assert.deepEqual(formatBadgeState(verifiedTab, true), { visible: true, verified: true, label: "✓ VERIFIED" });

  // ON CHAIN only when onChainVerified === true AND mode === "onchain-page"
  const onChainTab = createTab(2, {
    url: "lns://hello",
    mode: "onchain-page",
    verified: true,
    onChainVerified: true,
    staticDoc: { version: 1, root: {} },
  });
  assert.equal(formatBadgeState(onChainTab, true).label, "✓ ON CHAIN");
  const spoofedOnChain = Object.assign({}, onChainTab, { onChainVerified: false });
  assert.equal(formatBadgeState(spoofedOnChain, true).label, "✓ VERIFIED");

  // Starting a new navigation MUST immediately clear verified, onChainVerified, staticDoc
  const parsed = parseUrl("lns://evil");
  const navTab = beginTabNavigationState(verifiedTab, parsed, 2, { history: ["lns://good", "lns://evil"], historyIdx: 1 });
  assert.equal(navTab.verified, false);
  assert.equal(navTab.onChainVerified, false);
  assert.equal(navTab.staticDoc, null);
  assert.deepEqual(formatBadgeState(navTab, true), { visible: true, verified: false, label: "..." });

  // Stop while loading leaves badge unverified
  const stopped = stopTabLoadingState(navTab);
  assert.equal(stopped.verified, false);
  assert.deepEqual(formatBadgeState(stopped, true), { visible: true, verified: false, label: "UNVERIFIED" });

  // Error, 404, and No-Site all clear verified
  const errTab = errorTabState(verifiedTab, "zCid12345678", "/", "boom");
  assert.equal(errTab.verified, false);
  assert.equal(formatBadgeState(errTab, true).verified, false);

  const nfTab = notFoundTabState(verifiedTab, "/missing", "lns://good", false);
  assert.equal(nfTab.verified, false);
  assert.equal(formatBadgeState(nfTab, true).verified, false);

  const nsTab = noSiteTabState(verifiedTab, { name: "empty", hasSite: false });
  assert.equal(nsTab.verified, false);
  assert.equal(formatBadgeState(nsTab, true).verified, false);
});

test("Security Finding 8: strict RFC 3986 external HTTPS validation and no Qt.openUrlExternally fallback", () => {
  assert.equal(isExternalHttpsUrl("https://nameswallet.app/browser?a=1&b=2#top"), true);
  assert.equal(isExternalHttpsUrl("https://example.org:8443/path"), true);
  for (const bad of [
    "https://evil.com&calc.exe",
    'https://evil.com/a"b',
    "https://evil.com/a'b",
    "https://evil.com/a`id`",
    "https://evil.com/a|sh",
    "https://evil.com/a>out",
    "https://evil.com/a%0d%0a",
    "https://evil.com/a%00b",
    "https://evil.com/a%ZZ",
    "https://user:pass@evil.com/",
    "http://nameswallet.app/browser",
    "https://-bad.example.com/",
    "https://a..b.com/",
    "https://evil.com/a b",
  ]) {
    assert.equal(isExternalHttpsUrl(bad), false, `expected rejection for ${bad}`);
  }

  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(!mainQml.includes("Qt.openUrlExternally"), "Main.qml must not fall back to Qt.openUrlExternally");
});

test("Security Finding 9: SVG use/viewBox/dim caps and raster image dimension decompression bomb rejection", () => {
  // 1. SVG <use> amplification is capped at MAX_SVG_USE_EXPANSIONS and total path bytes <= 64 KiB
  const bigPath = "M0 0 " + "L1 1 ".repeat(400);
  let useBomb = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><path id="p" d="${bigPath}"/></defs>`;
  for (let i = 0; i < 200; i++) useBomb += `<use href="#p" x="${i}" y="0"/>`;
  useBomb += "</svg>";
  const ops = extractSvgCanvasOps(useBomb, "#111111", null);
  assert.ok(ops.length <= MAX_SVG_USE_EXPANSIONS && ops.length <= MAX_SVG_OPS);
  const totalBytes = ops.reduce((acc, o) => acc + (o.d ? o.d.length : 0), 0);
  assert.ok(totalBytes <= 65536, `expected <= 65536 path bytes, got ${totalBytes}`);

  // 2. Extreme viewBox aspect ratio is rejected; canvas dims clamped
  assert.equal(
    parseStandaloneSvgToNodePatch('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0.0001 100000"><rect x="0" y="0" width="1" height="1" fill="#000"/></svg>', "#000"),
    null,
  );
  assert.equal(clampCanvasDim(999999, MAX_SVG_CANVAS_DIM), MAX_SVG_CANVAS_DIM);
  assert.equal(clampCanvasDim(999999, MAX_IMAGE_DIM), MAX_IMAGE_DIM);

  // 3. Raster image dimension bombs rejected before decode
  const okPng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1];
  assert.deepEqual(parseImageDimensions(okPng), { width: 1, height: 1 });
  assert.equal(validateImageDimensions(okPng).ok, true);

  // 32768 x 32768 PNG decompression bomb (4 GB RGBA if decoded!)
  const bombPng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x80, 0, 0, 0, 0x80, 0];
  assert.deepEqual(parseImageDimensions(bombPng), { width: 32768, height: 32768 });
  assert.equal(validateImageDimensions(bombPng).ok, false);

  // 5000 x 5000 GIF89a bomb (> 4096)
  const bombGif = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x88, 0x13, 0x88, 0x13];
  assert.deepEqual(parseImageDimensions(bombGif), { width: 5000, height: 5000 });
  assert.equal(validateImageDimensions(bombGif).ok, false);

  // 640 x 480 JPEG SOF0 passes; 8192 x 8192 JPEG SOF0 fails
  const okJpg = [0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0x01, 0x11, 0x00];
  assert.deepEqual(parseImageDimensions(okJpg), { width: 640, height: 480 });
  assert.equal(validateImageDimensions(okJpg).ok, true);
  const bombJpg = [0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x20, 0x00, 0x20, 0x00, 0x03, 0x01, 0x11, 0x00];
  assert.equal(validateImageDimensions(bombJpg).ok, false);

  // Truncated / unknown bytes rejected
  assert.equal(validateImageDimensions([0x89, 0x50, 0x4e, 0x47]).ok, false);
});

test("Security Finding 10 & 11: hash-only image cache, boundedCacheSet, and private non-advertising downloads", () => {
  const imgCache = createSafeMap();
  const shaA = "a".repeat(64);
  const shaB = "b".repeat(64);
  const cidX = "z4W2jSharedCid0000000000000000000000000000000000";
  boundedCacheSet(imgCache, shaA, { file_url: "file:///cache/a.png", sha256: shaA }, 2);
  assert.equal(getCachedImageEntry(imgCache, cidX, shaA).hit, true);
  assert.equal(getCachedImageEntry(imgCache, cidX, shaB).hit, false);
  assert.equal(getCachedImageEntry(imgCache, cidX, "").hit, false);

  boundedCacheSet(imgCache, shaB, { file_url: "file:///cache/b.png", sha256: shaB }, 2);
  const shaC = "c".repeat(64);
  boundedCacheSet(imgCache, shaC, { file_url: "file:///cache/c.png", sha256: shaC }, 2);
  assert.equal(Object.keys(imgCache).length, 2);
  assert.equal(getCachedImageEntry(imgCache, cidX, shaA).hit, false);

  // Finding 11 (0.4.11): reader downloads never advertise; isPrivate follows the fetch route
  // (private through Mix, or the labelled direct fallback).
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes('var isPriv = dl.route === "private" ? "true" : "false"'));
  assert.ok(mainQml.includes('"storage_download_chunks", [dl.cid, "false", "65536", isPriv, "false"]'));
  assert.equal((mainQml.match(/"storage_download_chunks"/g) || []).length, 1, "one download call site");
});

test("Security Finding 12: generic CSS font families cannot be hijacked and loadedFontMap resets on navigation", () => {
  assert.equal(isGenericFontFamily("sans-serif"), true);
  assert.equal(isGenericFontFamily("monospace"), true);
  assert.equal(isGenericFontFamily("system-ui"), true);
  assert.equal(isGenericFontFamily("SiteDisplay"), false);

  const hostileLoaded = {
    "sans-serif": "SpoofedFont",
    monospace: "SpoofedMono",
    serif: "SpoofedSerif",
    "system-ui": "SpoofedSys",
    sitedisplay: "LegitSiteDisplay",
  };
  assert.equal(resolveQtFontFamily("sans-serif", hostileLoaded, "Avenir Next", "Menlo"), "Avenir Next");
  assert.equal(resolveQtFontFamily("monospace", hostileLoaded, "Avenir Next", "Menlo"), "Menlo");
  assert.equal(resolveQtFontFamily("serif", hostileLoaded, "Avenir Next", "Menlo"), "Georgia");
  assert.equal(resolveQtFontFamily("system-ui", hostileLoaded, "Avenir Next", "Menlo"), "Avenir Next");
  assert.equal(resolveQtFontFamily('"SiteDisplay", sans-serif', hostileLoaded, "Avenir Next", "Menlo"), "LegitSiteDisplay");

  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  assert.ok(pageQml.includes("loadedFontMap = ({})"), "StaticPage.qml must clear loadedFontMap on page change");
  assert.ok(pageQml.includes("Logic.isGenericFontFamily(key)"), "StaticPage.qml must reject generic font families");
});

test("Security Finding 13, 14, 15 & 16: download confirmation, WebKit/RPC removal, chrome downloads bar, and URL cap", () => {
  // Finding 13: prepareDownloadConfirmation requires pinned SHA-256 and safe filename
  const cid = "z4W2jLgxDownload00000000000000000000000000000000";
  const sha = "d".repeat(64);
  assert.equal(prepareDownloadConfirmation({ filename: "app.lgx" }, "/Users/a/Downloads", cid, "").ok, false);
  assert.equal(prepareDownloadConfirmation({ filename: ".bashrc" }, "/Users/a/Downloads", cid, sha).ok, false);
  const prep = prepareDownloadConfirmation({ filename: "app.lgx", path: "/app.lgx" }, "/Users/a/Downloads", cid, sha);
  assert.equal(prep.ok, true);
  assert.equal(prep.requiresConfirmation, true);
  assert.equal(prep.filename, "app.lgx");
  assert.equal(prep.sha256, sha);

  // Finding 14 & 15: No WebKit/loopback/RPC code remains in QML; Verified Downloads moved out of StaticPage into Main chrome
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  assert.ok(!fs.existsSync(path.join(__dirname, "qml/BrowserWindow.qml")), "the WebKit window file must be gone");
  for (const forbidden of ["QtWebView", "WebView", "experimentalWebKit", "site_open", "site_close_all", "site_blob_ready", "rpc_url", "rpcUrlInput"]) {
    assert.ok(!mainQml.includes(forbidden), `Main.qml must not reference removed feature: ${forbidden}`);
  }
  assert.ok(!pageQml.includes("Verified Downloads"), "StaticPage.qml must not embed Verified Downloads inside scrollable page content");
  assert.ok(mainQml.includes("Confirm Save") && mainQml.includes("pendingDownload"), "Main.qml must show download confirmation strip");

  // Finding 16: URL length capped at MAX_URL_BYTES (2048)
  assert.equal(MAX_URL_BYTES, 2048);
  assert.equal(parseUrl("lns://demo/" + "a".repeat(MAX_URL_BYTES + 10)).ok, false);
  assert.equal(parseUrl("lns://demo/short/path").ok, true);
});

// ── Security Round 2 Regression Suite (Recheck Findings + New 1–New 9) ────

test("Security Round 2 New 1: staged save registry tracks concurrent saves without overwriting and cleans up on timeout", () => {
  const reg = createSaveRegistry();
  const s1 = registerActiveSave(reg, { saveId: "save-1", sessionId: "zCidSaveOne00000000", cid: "zCidSaveOne00000000", sha256: "a".repeat(64), filename: "one.bin", startedAt: 1000 });
  const s2 = registerActiveSave(reg, { saveId: "save-2", sessionId: "zCidSaveTwo00000000", cid: "zCidSaveTwo00000000", sha256: "b".repeat(64), filename: "two.bin", startedAt: 2000 });
  assert.equal(s1.saveId, "save-1");
  assert.equal(s2.saveId, "save-2");
  assert.equal(hasActiveSaves(reg), true);
  assert.equal(listActiveSaves(reg).length, 2);

  // Completing the second save must NOT drop or overwrite the first save
  const taken2 = takeMatchingActiveSave(reg, "zCidSaveTwo00000000");
  assert.equal(taken2.saveId, "save-2");
  assert.equal(listActiveSaves(reg).length, 1);

  // Expiring saves returns the timed-out entry so QML can call abort_staged_download
  const expired = sweepExpiredSaves(reg, 35000, 30000);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].saveId, "save-1");
  assert.equal(hasActiveSaves(reg), false);

  // Explicit removal by saveId works
  const s3 = registerActiveSave(reg, { saveId: "save-3", sessionId: "zCidSaveThr00000000", cid: "zCidSaveThr00000000", sha256: "c".repeat(64), filename: "three.bin", startedAt: 5000 });
  assert.equal(removeActiveSave(reg, s3.saveId).saveId, "save-3");
  assert.equal(hasActiveSaves(reg), false);

  // Main.qml must use staged finalize/abort flow and must NEVER invoke storage_download_to_url
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes("finalize_staged_download"), "Main.qml must finalize staged downloads via core");
  assert.ok(mainQml.includes("abort_staged_download"), "Main.qml must abort staged downloads on error/timeout/destruction");
  assert.ok(!mainQml.includes("storage_download_to_url"), "Main.qml must not reference removed storage_download_to_url");
});

test("Security Round 2 New 3: chrome font families cannot be hijacked and StaticPage enforces private lns-<12hex> font names", () => {
  for (const reserved of ["Menlo", "Avenir Next", "SF Pro", "Helvetica Neue", "Georgia", "sans-serif", "monospace", ".SFNS-Regular", "lns-1234567890ab"]) {
    assert.equal(isReservedChromeFontFamily(reserved), true, `expected reserved chrome font: ${reserved}`);
  }
  assert.equal(isReservedChromeFontFamily("BrandDisplay"), false);
  assert.equal(isPrivateSiteFontName("lns-0123456789ab"), true);
  assert.equal(isPrivateSiteFontName("Menlo"), false);
  assert.equal(isPrivateSiteFontName("Avenir Next"), false);
  assert.equal(isPrivateSiteFontName("lns-short"), false);

  // Even if loadedFontMap were tampered with chrome keys or chrome target values, resolveQtFontFamily refuses hijacking
  const hostile = {
    menlo: "lns-111111111111",
    "avenir next": "lns-222222222222",
    sitehijack: "Menlo",
    sitehijack2: "Avenir Next",
    branddisplay: "lns-abcdef012345",
  };
  assert.equal(resolveQtFontFamily("Menlo, monospace", hostile, "Avenir Next", "Menlo"), "Menlo");
  assert.equal(resolveQtFontFamily('"Avenir Next", sans-serif', hostile, "Avenir Next", "Menlo"), "Avenir Next");
  assert.equal(resolveQtFontFamily('"SiteHijack", sans-serif', hostile, "Avenir Next", "Menlo"), "Avenir Next");
  assert.equal(resolveQtFontFamily('"SiteHijack2", sans-serif', hostile, "Avenir Next", "Menlo"), "Avenir Next");
  assert.equal(resolveQtFontFamily('"BrandDisplay", sans-serif', hostile, "Avenir Next", "Menlo"), "lns-abcdef012345");

  // patchStaticDocAssets propagates { file_url, private_family }
  const doc = {
    root: { kind: "box", children: [] },
    fonts: [{ family: "BrandDisplay", src_path: "/f.ttf", file_url: null, private_family: null }],
  };
  const patched = patchStaticDocAssets(doc, null, { "/f.ttf": { file_url: "file:///cache/isolated-abc.ttf", private_family: "lns-abcdef012345" } });
  assert.equal(patched.fonts[0].file_url, "file:///cache/isolated-abc.ttf");
  assert.equal(patched.fonts[0].private_family, "lns-abcdef012345");

  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  assert.ok(pageQml.includes("Logic.isReservedChromeFontFamily(key)"), "StaticPage.qml must reject reserved chrome font keys");
  assert.ok(pageQml.includes("Logic.isPrivateSiteFontName"), "StaticPage.qml must require private lns-<12hex> font family names");
});

test("Security Round 2 New 4 & New 9: page-wide pixel/SVG budgets, polygon/polyline caps, and StaticNode sourceSize", () => {
  // 1. Acyclic Image.sourceSize cap stays <= MAX_DECODED_IMAGE_DIM (2048)
  const smallCap = computeImageSourceSizeCap(800, { width: 64, height: 64 }, 1.0);
  assert.deepEqual(smallCap, { width: 128, height: 128 });
  const bigCap = computeImageSourceSizeCap(4000, {}, 2.0);
  assert.equal(bigCap.width, MAX_DECODED_IMAGE_DIM);
  assert.equal(bigCap.height, MAX_DECODED_IMAGE_DIM);

  // 2. Page-wide 64 MP decoded pixel cap rejects the 5th 4096x4096 (16 MP) image
  const budget = createPageAssetBudget(0, 0);
  assert.equal(MAX_PAGE_IMAGE_PIXELS, 64 * 1024 * 1024);
  for (let i = 0; i < 4; i++) {
    assert.equal(consumeImagePixelBudget(budget, 4096, 4096), true);
  }
  assert.equal(consumeImagePixelBudget(budget, 100, 100), false);

  // 3. Page-wide SVG op/path-byte budget rejects unbounded standalone SVG accumulation
  const bigSvgPatch = {
    kind: "svg",
    ops: Array.from({ length: 256 }, () => ({ op: "path", d: "M0 0 L10 10", fill: "#000" })),
  };
  assert.equal(measureSvgPatchWork(bigSvgPatch).ops, 256);
  for (let i = 0; i < 4; i++) {
    assert.equal(consumeSvgWorkBudget(budget, bigSvgPatch), true);
  }
  assert.equal(budget.svgOps, MAX_PAGE_SVG_OPS);
  assert.equal(consumeSvgWorkBudget(budget, { kind: "svg", ops: [{ op: "rect", fill: "#000" }] }), false);

  // 4. Multiple inline <svg> blocks in sanitizeHtmlFallback respect MAX_PAGE_SVG_OPS & MAX_PAGE_SVG_PATH_BYTES
  let multiSvgHtml = "<html><body>";
  const rectChunk = '<rect x="0" y="0" width="2" height="2" fill="#000"/>'.repeat(200);
  for (let i = 0; i < 10; i++) {
    multiSvgHtml += `<svg viewBox="0 0 100 100">${rectChunk}</svg>`;
  }
  multiSvgHtml += "</body></html>";
  const fb = sanitizeHtmlFallback(multiSvgHtml, "lns://demo", "/");
  const totalFbOps = fb.blocks.filter((b) => b.kind === "svg").reduce((acc, b) => acc + b.ops.length, 0);
  assert.ok(totalFbOps > 0 && totalFbOps <= MAX_PAGE_SVG_OPS, `expected <= ${MAX_PAGE_SVG_OPS} ops, got ${totalFbOps}`);

  // 5. Polygon/polyline points obey MAX_SVG_TOTAL_PATH_BYTES and MAX_SVG_POLYGON_TOKENS
  const hugePts = "1,2 ".repeat(8000); // 32 KiB per polygon
  const polySvg = `<svg viewBox="0 0 100 100"><polygon fill="#111" points="${hugePts}"/><polygon fill="#111" points="${hugePts}"/><polygon fill="#111" points="${hugePts}"/></svg>`;
  const polyOps = extractSvgCanvasOps(polySvg, "#111", null);
  assert.ok(polyOps.length <= 2, `expected totalPathBytes to cap 3x32KiB polygons to <=2, got ${polyOps.length}`);

  let lineToCount = 0;
  const mockCtx = {
    clearRect() {}, save() {}, restore() {}, scale() {}, translate() {},
    beginPath() {}, moveTo() {}, lineTo() { lineToCount += 1; }, closePath() {}, fill() {}, stroke() {},
  };
  drawSvgToCanvas(mockCtx, {
    vb_x: 0, vb_y: 0, vb_w: 100, vb_h: 100,
    ops: [{ op: "polygon", points: "1 2 ".repeat(6000), fill: "#000" }],
  }, 100, 100);
  assert.ok(lineToCount <= MAX_SVG_POLYGON_TOKENS / 2, `polygon lineTo calls must be capped, got ${lineToCount}`);

  // 6. StaticNode.qml sets sourceSize on Image and Main.qml offloads chunks via cache_put_verified_chunks
  const nodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  assert.ok(nodeQml.includes("sourceSize.width:") && nodeQml.includes("sourceSize.height:"), "StaticNode.qml must cap Image.sourceSize");
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes("cache_put_verified_chunks"), "Main.qml must offload binary asset verification/caching to Rust");
});

test("Security Round 2 New 5: Verified Downloads chrome bar excludes unpinned cid:// links, caps at 16, and uses fixed height", () => {
  const sha = "e".repeat(64);
  const raw = [];
  for (let i = 0; i < 30; i++) {
    raw.push({
      href: `lns://demo/file-${i}.bin`,
      cid: `z4W2jVerifiedFile${String(i).padStart(2, "0")}00000000000000`,
      sha256: sha,
      path: `/file-${i}.bin`,
      filename: `${"very-long-name-".repeat(5)}${i}.bin`,
    });
  }
  // Unpinned cid:// item (no SHA-256) and BiDi-spoofed filename must be excluded
  raw.unshift({ href: "cid://z4W2jUnpinned00000000000000000000", cid: "z4W2jUnpinned00000000000000000000", sha256: "", filename: "spoof.bin" });
  raw.unshift({ href: "cid://z4W2jBidiFile00000000000000000000", cid: "z4W2jBidiFile00000000000000000000", sha256: sha, filename: "evil\u202Efdp.exe" });

  const filtered = filterVerifiedBarDownloads(raw, null, null, null, createSafeMap());
  assert.equal(filtered.length, MAX_DOWNLOADS_BAR_ITEMS);
  for (const item of filtered) {
    assert.ok(item.displayLabel.length <= MAX_DOWNLOAD_LABEL_LEN);
    assert.equal(hasBidiOrControlChars(item.displayLabel), false);
    assert.equal(item.sha256, sha);
  }

  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes("activeTabVerifiedDownloads"), "Main.qml chrome bar must bind to verified downloads only");
  assert.ok(mainQml.includes("Flickable.HorizontalFlick"), "Main.qml chrome bar must scroll horizontally at fixed height");
});

test("Security Round 2 New 6: iterative JS tree walks handle MAX_DEPTH (64+) trees without recursion overflow", () => {
  // Build a 72-level nested render tree containing text and an image at the leaf
  let leaf = {
    kind: "box",
    children: [
      { kind: "text", runs: [{ text: "deep-needle-token" }] },
      { kind: "image", src_path: "/deep.png", file_url: null, alt: "deep-alt" },
      { kind: "svg", ops: [{ op: "rect", fill: "#000" }] },
    ],
  };
  let cur = leaf;
  for (let d = 0; d < 72; d++) {
    cur = { kind: "box", children: [cur] };
  }
  const doc = { root: cur, fonts: [] };
  assert.equal(extractStaticTreeText(cur).includes("deep-needle-token"), true);
  assert.equal(countStaticTreeMatches(doc, "deep-needle-token"), 1);
  assert.equal(countStaticTreeSvgWork(cur).ops, 1);

  // Structural sharing when nothing matches
  const unchanged = patchStaticDocAssets(doc, { "/other.png": "file:///cache/other.png" }, null);
  assert.equal(unchanged.root, doc.root);

  // Leaf image patched cleanly at depth 72
  const patched = patchStaticDocAssets(doc, { "/deep.png": { file_url: "file:///cache/deep.png", natural_width: 64, natural_height: 64 } }, null);
  assert.notEqual(patched.root, doc.root);
  let node = patched.root;
  for (let d = 0; d < 72; d++) node = node.children[0];
  assert.equal(node.children[1].file_url, "file:///cache/deep.png");
  assert.equal(node.children[1].natural_width, 64);
});

test("Security Round 2 New 7: BiDi override and invisible format characters rejected in filenames/segments and stripped in display", () => {
  const rloName = "invoice_\u202Efdp.exe";
  const lriName = "readme_\u2066txt.sh";
  const bomName = "\uFEFFreport.pdf";
  for (const bad of [rloName, lriName, bomName, "test\u200B.txt", "a\u061Cb.txt"]) {
    assert.equal(hasBidiOrControlChars(bad), true);
    assert.equal(validateSaveFilename(bad).ok, false, `validateSaveFilename must reject ${JSON.stringify(bad)}`);
    assert.equal(isValidSegmentName(bad), false, `isValidSegmentName must reject ${JSON.stringify(bad)}`);
    assert.equal(prepareDownloadConfirmation({ filename: bad }, "/Users/a/Downloads", "z4W2jBidi0000000000000", "f".repeat(64)).ok, false);
  }
  assert.equal(sanitizeFilenameDisplay(rloName), "invoice_fdp.exe");
  assert.equal(sanitizeFilenameDisplay(bomName), "report.pdf");
});

test("Security Round 2 New 8: download registry prevents CID-key overwrites across all purposes and Main.qml handles HTTP binary", () => {
  const reg = createDownloadRegistry();
  const cid = "z4W2jSharedCid0000000000000000000000000000000000";
  const shaA = "a".repeat(64);
  const shaB = "b".repeat(64);

  const dl1 = { tabId: 1, navSeq: 1, cid, sessionId: cid, purpose: "page", assetKind: "", expectedSha256: shaA };
  const id1 = registerActiveDownload(reg, dl1);
  assert.ok(id1.startsWith("dl-"));
  assert.equal(hasActiveDownloadsInRegistry(reg), true);
  assert.equal(findActiveDownloadBySession(reg, cid), dl1);

  // Same CID + different purpose/hash MUST be detected as conflicting (NEVER overwrite active slot!)
  const dlConflictPage = { tabId: 1, navSeq: 1, cid, purpose: "links_dir", assetKind: "", expectedSha256: shaB };
  assert.equal(findCoalesceableDownload(reg, dlConflictPage), null);
  assert.equal(hasConflictingActiveDownload(reg, dlConflictPage), true);

  // Identical CID/tab/nav/purpose/assetKind/sha256 CAN coalesce
  const dlSame = { tabId: 1, navSeq: 1, cid, purpose: "page", assetKind: "", expectedSha256: shaA };
  assert.equal(findCoalesceableDownload(reg, dlSame), dl1);
  assert.equal(hasConflictingActiveDownload(reg, dlSame), false);

  // Removing by unique downloadId cleans up cleanly
  assert.equal(removeActiveDownload(reg, id1), dl1);
  assert.equal(listActiveDownloads(reg).length, 0);
  assert.equal(hasActiveDownloadsInRegistry(reg), false);

  // Main.qml handles HTTP-mode binary response (kind === "binary" && can_save)
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes('data.kind === "binary" && data.can_save'), "Main.qml must handle HTTP binary responses");
  assert.ok(mainQml.includes("Logic.createDownloadRegistry()"), "Main.qml must use unique-ID download registry");
});

// ── UI Round Regression Suite (Favorites, History, Back/Forward, Avatars) ─

test("UI Round: Favorites default seeding (once), add/rename/remove, first-letter & stable site colors", () => {
  // 1. First run with empty favorites seeds lns://nameswallet and lns://helloworld once
  const first = seedDefaultFavorites([], false, 1700000000);
  assert.equal(first.seeded, true);
  assert.equal(first.shouldMarkSeeded, true);
  assert.deepEqual(
    first.bookmarks.map((b) => b.url),
    ["lns://nameswallet", "lns://helloworld"],
  );
  assert.equal(DEFAULT_FAVORITES.length, 2);

  // Removing seeded defaults sticks once favoritesSeeded is true
  const afterRemoveAll = removeBookmark(removeBookmark(first.bookmarks, "lns://nameswallet"), "lns://helloworld");
  assert.equal(afterRemoveAll.length, 0);
  const second = seedDefaultFavorites(afterRemoveAll, true, 1700000100);
  assert.equal(second.seeded, false);
  assert.equal(second.shouldMarkSeeded, false);
  assert.equal(second.bookmarks.length, 0);

  // Existing bookmarks on first run are NOT overwritten, just marked seeded
  const existing = [{ url: "lns://jef", title: "Jef", name: "jef", added_at: 100 }];
  const keepExisting = seedDefaultFavorites(existing, false, 1700000200);
  assert.equal(keepExisting.seeded, false);
  assert.equal(keepExisting.shouldMarkSeeded, true);
  assert.deepEqual(keepExisting.bookmarks.map((b) => b.url), ["lns://jef"]);

  // 2. Add, update, rename, and remove favorites
  const badAdd = addOrUpdateBookmark([], { url: "not a valid url!!!" });
  assert.equal(badAdd.ok, false);
  const okAdd = addOrUpdateBookmark([], { url: "nameswallet/browser", title: "Browser Docs" });
  assert.equal(okAdd.ok, true);
  assert.equal(okAdd.bookmarks.length, 1);
  assert.equal(okAdd.bookmarks[0].url, "lns://nameswallet/browser");
  assert.equal(okAdd.bookmarks[0].title, "Browser Docs");
  assert.equal(okAdd.bookmarks[0].name, "nameswallet");

  const renamed = renameBookmark(okAdd.bookmarks, "lns://nameswallet/browser", "LNS Browser");
  assert.equal(renamed[0].title, "LNS Browser");
  assert.equal(removeBookmark(renamed, "lns://nameswallet/browser").length, 0);

  // 3. First-letter initial & deterministic color from name
  assert.equal(siteInitial("Names Wallet", "nameswallet", "lns://nameswallet"), "N");
  assert.equal(siteInitial("lns://helloworld", "helloworld", "lns://helloworld"), "H");
  assert.equal(siteInitial("", "", "lns://vest"), "V");
  assert.equal(siteNameForUrl("lns://nameswallet/browser/", ""), "nameswallet");
  const c1 = siteColorForName("nameswallet");
  const c2 = siteColorForName("lns://nameswallet/browser/");
  assert.match(c1, /^#[0-9A-Fa-f]{6}$/);
  assert.equal(c1, c2, "same LNS site name must yield a stable color regardless of path");
});

test("UI Round: History search, single-entry remove, time labels, and day grouping (Today/Yesterday/date/Earlier)", () => {
  // Reference "now": 2026-11-26 15:30:00 UTC
  const nowMs = Date.UTC(2026, 10, 26, 15, 30, 0);
  const todayEarly = Math.floor(Date.UTC(2026, 10, 26, 9, 5, 0) / 1000);
  const todayLate = Math.floor(Date.UTC(2026, 10, 26, 14, 45, 0) / 1000);
  const yesterday = Math.floor(Date.UTC(2026, 10, 25, 18, 20, 0) / 1000);
  const older = Math.floor(Date.UTC(2026, 10, 20, 8, 0, 0) / 1000);

  assert.equal(formatHistoryTime(todayEarly, true), "09:05");
  assert.equal(formatHistoryTime(todayLate, true), "14:45");
  assert.equal(formatHistoryTime(0, true), "");
  assert.equal(formatHistoryTime(undefined, true), "");

  assert.equal(formatHistoryDayLabel(todayLate, nowMs, true), "Today");
  assert.equal(formatHistoryDayLabel(yesterday, nowMs, true), "Yesterday");
  assert.equal(formatHistoryDayLabel(older, nowMs, true), "Fri, Nov 20, 2026");
  assert.equal(formatHistoryDayLabel(0, nowMs, true), "Earlier");

  const entries = [
    { url: "lns://nameswallet", title: "Names Wallet", name: "nameswallet", visited_at: todayEarly },
    { url: "lns://legacy", title: "Legacy Site", name: "legacy" }, // no timestamp -> Earlier
    { url: "lns://helloworld", title: "Hello World", name: "helloworld", visited_at: todayLate },
    { url: "lns://vest", title: "Vest", name: "vest", visited_at: yesterday },
    { url: "lns://archive", title: "Archive", name: "archive", visited_at: older },
  ];

  const groups = groupHistoryByDay(entries, nowMs, true);
  assert.deepEqual(
    groups.map((g) => g.label),
    ["Today", "Yesterday", "Fri, Nov 20, 2026", "Earlier"],
  );
  // Newest first within Today
  assert.deepEqual(
    groups[0].items.map((i) => i.url),
    ["lns://helloworld", "lns://nameswallet"],
  );
  assert.deepEqual(
    groups[0].items.map((i) => i.timeLabel),
    ["14:45", "09:05"],
  );
  assert.equal(groups[3].items[0].url, "lns://legacy");
  assert.equal(groups[3].items[0].timeLabel, "");

  // Search filters by title, URL, or name (case-insensitive)
  const searchRes = filterHistoryEntries(entries, "WALLET");
  assert.deepEqual(searchRes.map((e) => e.url), ["lns://nameswallet"]);
  assert.equal(filterHistoryEntries(entries, "").length, entries.length);

  // Single-entry remove leaves others intact
  const afterRm = removeHistoryEntry(entries, "lns://vest");
  assert.equal(afterRm.length, 4);
  assert.equal(afterRm.some((e) => e.url === "lns://vest"), false);
});

test("UI Round: Back/Forward tab navigation lists (most recent first, capped at 15, internal pages)", () => {
  let tab = createTab(1, {});
  // Push 20 pages into this tab's stack
  for (let i = 1; i <= 20; i++) {
    const url = `lns://site${i}`;
    const pushed = pushTabHistory(tab, url, `Site ${i}`, `site${i}`);
    tab = Object.assign({}, tab, pushed);
  }
  // Update current entry title (simulating <title> loaded)
  tab = Object.assign({}, tab, { historyMeta: updateTabHistoryMeta(tab, "Site 20 Loaded", "site20") });

  const backList = getTabBackList(tab, 15);
  assert.equal(backList.length, MAX_NAV_DROPDOWN_ITEMS);
  assert.equal(backList[0].url, "lns://site19");
  assert.equal(backList[0].title, "Site 19");
  assert.equal(backList[0].index, 18);
  assert.equal(backList[14].url, "lns://site5");
  assert.equal(backList[14].index, 4);
  assert.equal(getTabForwardList(tab, 15).length, 0);

  // Move back to index 2 (site3) -> 2 pages behind, 15 (capped from 17) ahead
  tab.historyIdx = 2;
  const back2 = getTabBackList(tab, 15);
  assert.deepEqual(back2.map((x) => x.url), ["lns://site2", "lns://site1"]);
  const fwd2 = getTabForwardList(tab, 15);
  assert.equal(fwd2.length, 15);
  assert.equal(fwd2[0].url, "lns://site4");
  assert.equal(fwd2[0].index, 3);
  assert.equal(fwd2[14].url, "lns://site18");

  // Internal History page does not show verified/unverified badge and formats title cleanly
  const histTab = createTab(2, { kind: "internal", internalPage: "history", title: "History", url: "" });
  assert.equal(formatTabTitle(histTab), "History");
  assert.deepEqual(formatBadgeState(histTab, true), { visible: false, verified: false, label: "" });

  const internalPush = pushTabHistory(createTab(3, {}), INTERNAL_HOME_URL, "Favorites", "");
  const t3 = Object.assign(createTab(3, {}), internalPush);
  const t3b = Object.assign({}, t3, pushTabHistory(t3, INTERNAL_HISTORY_URL, "History", ""));
  const b3 = getTabBackList(t3b, 15);
  assert.equal(b3.length, 1);
  assert.equal(b3[0].title, "Favorites");
  assert.equal(b3[0].isInternal, true);
});

test("UI Round: Avatar extraction/lookup strictly validates data:image/* <= 12 KiB and only serves file:// URLs", () => {
  const validPngB64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
  assert.equal(isCandidateAvatarDataUrl(validPngB64), true);
  assert.equal(isCandidateAvatarDataUrl("data:image/jpeg;base64,/9j/4AAQ"), true);
  assert.equal(isCandidateAvatarDataUrl("data:image/gif;base64,R0lGODlh"), true);
  assert.equal(isCandidateAvatarDataUrl("data:image/webp;base64,UklGRhAA"), true);

  // Reject wrong type, network URLs, cid://, SVG, and oversize > 12 KiB
  assert.equal(isCandidateAvatarDataUrl("data:image/svg+xml;base64,PHN2Zz4="), false);
  assert.equal(isCandidateAvatarDataUrl("https://evil.example/avatar.png"), false);
  assert.equal(isCandidateAvatarDataUrl("cid://z4W2jAvatar00000000000000000000"), false);
  assert.equal(isCandidateAvatarDataUrl("data:image/png;base64," + "A".repeat(MAX_AVATAR_DATA_URL_BYTES + 4)), false);

  const infoOk = extractSiteInfo({ name: "nameswallet", texts: { avatar: validPngB64 } });
  assert.equal(infoOk.avatar, validPngB64);
  const infoBad = extractSiteInfo({ name: "evil", texts: { avatar: "https://evil.example/a.png" } });
  assert.equal(infoBad.avatar, "");

  // getAvatarUrlForName only returns file:// URLs, never data: or https:
  const avMap = createSafeMap();
  safeMapSet(avMap, "nameswallet", "file:///cache/abc123.png");
  safeMapSet(avMap, "spoofdata", validPngB64);
  safeMapSet(avMap, "spoofnet", "https://evil.example/a.png");
  assert.equal(getAvatarUrlForName(avMap, "lns://nameswallet/browser/"), "file:///cache/abc123.png");
  assert.equal(getAvatarUrlForName(avMap, "nameswallet"), "file:///cache/abc123.png");
  assert.equal(getAvatarUrlForName(avMap, "nevervisited"), "");
  assert.equal(getAvatarUrlForName(avMap, "spoofdata"), "");
  assert.equal(getAvatarUrlForName(avMap, "spoofnet"), "");
});

test("UI Round: Main.qml chrome structure matches browser spec (no old cards, no Go button, ⋯ menu, History page)", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  // Old cards & tagline removed
  assert.ok(!mainQml.includes("Recently Opened Sites"), "Old Recently Opened Sites section must be removed");
  assert.ok(!mainQml.includes("Quick Open"), "Old Quick Open section must be removed");
  assert.ok(!mainQml.includes('"Bookmarks ("'), "Old Bookmarks (n) card must be removed");
  assert.ok(!mainQml.includes('"History ("'), "Old History (n) card must be removed");
  assert.ok(!mainQml.includes('text: "Go"'), "Old Go toolbar button must be removed");
  // New UI elements present
  assert.ok(mainQml.includes('text: "Favorites"'), "Home page must have Favorites heading");
  assert.ok(mainQml.includes('text: "History"'), "Dedicated History page must exist");
  assert.ok(mainQml.includes('text: "Clear history"'), "History page must have Clear history with confirm");
  assert.ok(mainQml.includes('sequences: ["Ctrl+Y"]'), "⌘Y / Ctrl+Y shortcut must open History");
  assert.ok(mainQml.includes("cache_avatar_data_url"), "Main.qml must cache avatars through Rust core");
  assert.ok(mainQml.includes("pressAndHoldInterval"), "Back/Forward buttons must support press-and-hold");
});

// ── Storage Reliability Round Regression Suite ────────────────────────────

test("Storage Round: stale version shown with bar and 'older version' badge, swaps on verified update, never swaps unverified", () => {
  const oldCid = "z4W2jOldRootCid000000000000000000000000000000000";
  const newCid = "z4W2jNewRootCid000000000000000000000000000000000";
  const oldSha = "1".repeat(64);
  const newSha = "2".repeat(64);
  const nowMs = Date.UTC(2026, 10, 26, 15, 30, 0);
  const savedTs = Math.floor(Date.UTC(2026, 10, 26, 14, 15, 0) / 1000);

  // 1. Remember last verified root per name (rejecting unpinned records)
  let sites = createSafeMap();
  sites = recordLastVerifiedSite(sites, {
    name: "nameswallet",
    root_cid: oldCid,
    root_sha256: oldSha.toUpperCase(),
    mode: "links",
    site_type: "links",
    verified_at: savedTs,
  });
  sites = recordLastVerifiedSite(sites, {
    name: "unpinned",
    root_cid: oldCid,
    root_sha256: "",
    mode: "links",
    verified_at: savedTs,
  });
  assert.equal(getLastVerifiedSiteForName(sites, "unpinned"), null);
  const saved = getLastVerifiedSiteForName(sites, "nameswallet");
  assert.ok(saved);
  assert.equal(saved.root_cid, oldCid);
  assert.equal(saved.root_sha256, oldSha);
  assert.equal(normalizeVerifiedSiteRecord({ name: "-bad", root_cid: oldCid, root_sha256: oldSha }), null);
  assert.equal(hasDifferentVerifiedRoot(saved, oldSha), false);
  assert.equal(hasDifferentVerifiedRoot(saved, newSha), true);

  // 2. Render cached stale version for sub-page (nameswallet/browser) with plain bar & "older version" badge
  const oldDoc = { version: 1, title: "Names Browser (Old)", root: { kind: "box", children: [] } };
  const baseTab = beginTabNavigationState(
    createTab(1, {}),
    parseUrl("lns://nameswallet/browser"),
    2,
    { history: ["lns://nameswallet/browser"], historyIdx: 0 },
  );
  const staleTab = staleVersionTabState(
    baseTab,
    {
      savedAt: savedTs,
      savedRootCid: oldCid,
      savedRootSha256: oldSha,
      targetRootCid: newCid,
      targetRootSha256: newSha,
      status: "loading",
    },
    {
      staticDoc: oldDoc,
      title: "Names Browser (Old)",
      rootCid: oldCid,
      rootSha256: oldSha,
      mode: "links",
    },
  );
  assert.equal(staleTab.loading, false);
  assert.equal(staleTab.verified, false);
  assert.equal(staleTab.staticDoc, oldDoc);
  assert.ok(staleTab.staleVersion);

  // Badge MUST show "older version", NEVER "VERIFIED" (collapsed or expanded)
  const badgeCollapsed = formatBadgeState(staleTab, false);
  const badgeExpanded = formatBadgeState(staleTab, true);
  assert.deepEqual(badgeCollapsed, { visible: true, verified: false, stale: true, label: "older version" });
  assert.deepEqual(badgeExpanded, { visible: true, verified: false, stale: true, label: "older version" });
  assert.equal(badgeExpanded.label.toUpperCase().includes("VERIFIED"), false);

  // Plain bar wording matches spec
  assert.equal(formatVersionTime(savedTs, nowMs, true), "14:15");
  const loadingBar = formatStaleVersionBanner(staleTab.staleVersion, nowMs, true);
  assert.equal(
    loadingBar,
    "Showing the version from 14:15 — this name now points to a newer version that is still loading.",
  );

  // 3. New root that FAILS verification is NEVER shown and the old verified version stays
  const evilDoc = { version: 1, title: "Tampered", root: { kind: "box", children: [] } };
  const afterBadVerify = swapVerifiedUpdateTabState(staleTab, {
    verified: false,
    rootCid: newCid,
    rootSha256: newSha,
    staticDoc: evilDoc,
    error: "SHA-256 mismatch",
  });
  assert.equal(afterBadVerify.staticDoc, oldDoc, "old verified doc must stay displayed on failed verification");
  assert.notEqual(afterBadVerify.staticDoc, evilDoc);
  assert.equal(afterBadVerify.verified, false);
  assert.equal(afterBadVerify.staleVersion.status, "verification_failed");
  assert.equal(formatBadgeState(afterBadVerify, true).label, "older version");
  assert.match(formatStaleVersionBanner(afterBadVerify.staleVersion, nowMs, true), /failed verification/i);

  // Missing valid 64-hex SHA-256 also refuses swap even if verified flag were true
  const afterMissingSha = swapVerifiedUpdateTabState(staleTab, {
    verified: true,
    rootCid: newCid,
    rootSha256: "",
    staticDoc: evilDoc,
  });
  assert.equal(afterMissingSha.staticDoc, oldDoc);
  assert.equal(afterMissingSha.verified, false);

  // Exhausted retries keep the old version displayed
  const afterNetworkExhausted = keepStaleOnUpdateFailureTabState(staleTab, "failed", "timed out");
  assert.equal(afterNetworkExhausted.staticDoc, oldDoc);
  assert.equal(afterNetworkExhausted.verified, false);
  assert.equal(formatBadgeState(afterNetworkExhausted, true).label, "older version");

  // 4. When the new root arrives AND verifies, swap it in, drop the bar, and restore verified badge
  const newDoc = { version: 1, title: "Names Browser (New)", root: { kind: "box", children: [] } };
  const swapped = swapVerifiedUpdateTabState(staleTab, {
    verified: true,
    rootCid: newCid,
    rootSha256: newSha,
    staticDoc: newDoc,
    title: "Names Browser (New)",
    mode: "links",
  });
  assert.equal(swapped.staticDoc, newDoc);
  assert.equal(swapped.staleVersion, null);
  assert.equal(swapped.verified, true);
  assert.equal(swapped.rootSha256, newSha);
  assert.deepEqual(formatBadgeState(swapped, false), { visible: true, verified: true, label: "✓" });
  assert.deepEqual(formatBadgeState(swapped, true), { visible: true, verified: true, label: "✓ VERIFIED" });
});

test("Storage Round: built-in seed peer used only when setting is empty; user list replaces it", () => {
  assert.equal(DEFAULT_STORAGE_SEED_PEERS.length, 1);
  assert.equal(
    DEFAULT_STORAGE_SEED_PEERS[0],
    "16Uiu2HAmV94WU11PJqTHQJ5zaMmo4phh8M6ZQkEnBmSE2xE2uJio /dns4/seed.lnsweb.online/tcp/8173",
  );
  assert.ok(!/\/ip[46]\//.test(DEFAULT_STORAGE_SEED_PEERS.join(" ")), "the seed peer is named by host, never by IP");

  // Empty or comments-only setting -> uses default seed peer
  for (const emptyInput of ["", "   \n\n  ", "# just a comment\n"]) {
    const res = resolveEffectiveStoragePeers(emptyInput);
    assert.equal(res.ok, true);
    assert.equal(res.usingDefault, true);
    assert.equal(res.peers.length, 1);
    assert.equal(res.peers[0].peerId, "16Uiu2HAmV94WU11PJqTHQJ5zaMmo4phh8M6ZQkEnBmSE2xE2uJio");
    assert.deepEqual(res.peers[0].addrs, ["/dns4/seed.lnsweb.online/tcp/8173"]);
  }

  // Custom peer list completely replaces the default seed peer
  const customLine = "16Uiu2HAmCustomPeer000000000000000000000000000000000 /ip4/10.0.0.2/tcp/8070";
  const custom = resolveEffectiveStoragePeers(customLine);
  assert.equal(custom.ok, true);
  assert.equal(custom.usingDefault, false);
  assert.equal(custom.peers.length, 1);
  assert.equal(custom.peers[0].peerId, "16Uiu2HAmCustomPeer000000000000000000000000000000000");

  // Invalid user input reports errors instead of silently falling back
  const invalid = resolveEffectiveStoragePeers("bad-peer-line");
  assert.equal(invalid.ok, false);
  assert.equal(invalid.usingDefault, false);
});

test("Storage Round: 60s first root wait, exponential retry backoff, non-retryable security errors, and plain exhausted error", () => {
  assert.equal(STORAGE_FIRST_ROOT_TIMEOUT_MS, 60000);
  assert.equal(STORAGE_RETRY_TIMEOUT_MS, 30000);
  assert.equal(STORAGE_ASSET_TIMEOUT_MS, 25000);
  assert.ok(STORAGE_MAX_RETRIES >= 4);

  // First root fetch waits up to 60s; retries wait 30s; assets wait 25s
  assert.equal(getStorageDownloadTimeoutMs("links_dir", 0), 60000);
  assert.equal(getStorageDownloadTimeoutMs("page", 0), 60000);
  assert.equal(getStorageDownloadTimeoutMs("links_dir", 1), 30000);
  assert.equal(getStorageDownloadTimeoutMs("page", 2), 30000);
  assert.equal(getStorageDownloadTimeoutMs("asset", 0), 25000);
  assert.equal(getStorageDownloadTimeoutMs("asset_dir", 0), 25000);

  // Backoff schedule doubles and caps at 30s
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map((n) => getStorageRetryDelayMs(n)),
    [2000, 4000, 8000, 16000, 30000, 30000],
  );
  assert.match(formatStorageRetryNotice(1, 6, 2000), /retrying \(1\/6\)/i);

  // Verification/security errors are never retried; transient timeouts/not-found are retried
  assert.equal(isNonRetryableStorageError("SHA-256 mismatch: expected aaaa, got bbbb"), true);
  assert.equal(isNonRetryableStorageError("Unverified file skipped — missing hash"), true);
  assert.equal(isNonRetryableStorageError("invalid lns-links/1 list"), true);
  assert.equal(isNonRetryableStorageError("Download exceeds limit of 524288 bytes"), true);
  assert.equal(isNonRetryableStorageError("timed out waiting for Logos Storage peers"), false);
  assert.equal(isNonRetryableStorageError("downloadChunks timed out after 60000ms"), false);

  // Exhausted error message explains peers connected and attempts in plain words
  const msgConnected = formatExhaustedStorageError({
    cid: "z4W2jRoot000000000000000000000000000000000000000",
    path: "/browser",
    attempts: 7,
    peersConnected: 1,
    peersTotal: 1,
    usingDefaultSeed: true,
    lastError: "timed out waiting for Logos Storage peers",
  });
  assert.match(msgConnected, /\/browser/);
  assert.match(msgConnected, /7 attempts/);
  assert.match(msgConnected, /Connected to 1 of 1 storage peer \(built-in seed peer\)/);
  assert.match(msgConnected, /timed out/);

  const msgNone = formatExhaustedStorageError({
    cid: "z4W2jRoot000000000000000000000000000000000000000",
    path: "/",
    attempts: 7,
    peersConnected: 0,
    peersTotal: 1,
    usingDefaultSeed: true,
    lastError: "not found on network",
  });
  assert.match(msgNone, /0 of 1 connected/);
});

test("Storage Round: 'Names is busy — retrying' bar is hidden once the page renders, and Main.qml wires all safeguards", () => {
  const busyNotice = "Names is busy — retrying (2/20)...";
  const storageRetryNotice = "Storage is still looking for this site — retrying (1/6) in 2s...";
  const normalNotice = "Copied to clipboard.";

  assert.equal(isTransientBusyNotice(busyNotice), true);
  assert.equal(isTransientBusyNotice(storageRetryNotice), true);
  assert.equal(isTransientBusyNotice(normalNotice), false);

  const loadingTab = createTab(1, { url: "lns://helloworld", loading: true, staticDoc: null });
  const renderedTab = createTab(1, {
    url: "lns://helloworld",
    loading: false,
    verified: true,
    onChainVerified: true,
    mode: "onchain-page",
    staticDoc: { version: 1, root: { kind: "box", children: [] } },
  });

  // Busy bar shows while loading, hides immediately once page is drawn
  assert.equal(shouldShowNoticeBanner(busyNotice, loadingTab), true);
  assert.equal(shouldShowNoticeBanner(busyNotice, renderedTab), false);
  assert.equal(shouldShowNoticeBanner(storageRetryNotice, renderedTab), false);
  // Non-busy user notices still show over a rendered page
  assert.equal(shouldShowNoticeBanner(normalNotice, renderedTab), true);

  // Main.qml integrates all Storage Round hooks
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes("Logic.resolveEffectiveStoragePeers"), "Main.qml must resolve built-in seed peer");
  assert.ok(mainQml.includes("Built-in default seed peer is in use"), "Settings must say when default seed peer is in use");
  assert.ok(mainQml.includes("Logic.formatStaleVersionBanner"), "Main.qml must display the stale version bar");
  assert.ok(mainQml.includes("Logic.shouldShowNoticeBanner"), "Main.qml must hide busy bar once page renders");
  assert.ok(mainQml.includes("Logic.getStorageDownloadTimeoutMs"), "Main.qml must use 60s first root wait");
  assert.ok(mainQml.includes("Logic.formatExhaustedStorageError"), "Main.qml must show plain attempts/peers summary after retries");
});


// ── Round 3 security fixes (RECHECK3 section 2) ─────────────────────────
const round3MainQml = () => fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
const round3Fn = (src, name) => {
  const start = src.indexOf("function " + name + "(");
  assert.ok(start !== -1, "Main.qml must define " + name);
  const next = src.indexOf("\n    function ", start + 10);
  return src.slice(start, next === -1 ? undefined : next);
};
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const CID_OLD = "z4W2jOldRoot000000000000000000000000000000000000";

test("Round 3 Finding 1: the older-version cache is keyed by the name the user asked for, never record.name", () => {
  // Hostile RPC answers lns://target with record.name = "other"
  const record = { name: "other", texts: { cid: "z4W2jUnreachable0000000000000000000000000000000", "cid.sha256": SHA_B } };
  const info = extractSiteInfo(record, "target");
  assert.equal(info.name, "target");
  assert.equal(info.display, "target", "display falls back to the requested name, not record.name");
  // Invalid requested name binds to nothing
  assert.equal(extractSiteInfo(record, "Not A Name!").name, "");
  // Old one-argument form is unchanged for other callers
  assert.equal(extractSiteInfo(record).name, "other");

  let sites = createSafeMap();
  sites = recordLastVerifiedSite(sites, { name: "other", root_cid: CID_OLD, root_sha256: SHA_A, verified_at: 1 });
  assert.equal(getLastVerifiedSiteForName(sites, info.name), null, "lns://target must not find other's cached site");
  assert.equal(hasDifferentVerifiedRoot(getLastVerifiedSiteForName(sites, info.name), SHA_B), false);

  const src = round3MainQml();
  assert.ok(src.includes("Logic.extractSiteInfo(record, parsed.name)"));
  assert.ok(src.includes("info.siteType, info, parsed.name)"), "fetchCidPageNative gets parsed.name");
  const fetchFn = round3Fn(src, "fetchCidPageNative");
  assert.ok(fetchFn.includes("Logic.getLastVerifiedSiteForName(lastVerifiedSites, requestedName)"));
  assert.ok(!/siteInfoObj\.name|siteInfo\.name/.test(src), "no lookup may use the RPC-supplied name");
});

test("Round 3 Finding 2: stale render is cache-only and the verified swap starts a fresh navSeq", () => {
  const cacheOnly = { tabId: 3, navSeq: 7 };
  assert.equal(isNetworkFetchBlockedForStale(cacheOnly, { tabId: 3, navSeq: 7, purpose: "asset" }), true);
  assert.equal(isNetworkFetchBlockedForStale(cacheOnly, { tabId: 3, navSeq: 7, purpose: "asset_dir" }), true);
  assert.equal(isNetworkFetchBlockedForStale(cacheOnly, { tabId: 3, navSeq: 7, purpose: "page", bgUpdate: {} }), false, "the new version's own fetch is allowed");
  assert.equal(isNetworkFetchBlockedForStale(cacheOnly, { tabId: 3, navSeq: 8, purpose: "asset" }), false);
  assert.equal(isNetworkFetchBlockedForStale(null, { tabId: 3, navSeq: 7, purpose: "asset" }), false);

  const staleTab = createTab(3, {
    url: "lns://site", kind: "lns", host: "site", navSeq: 7,
    staticDoc: { version: 1, root: { kind: "box", children: [] } },
    staleVersion: { status: "loading" }, rawHtml: "<p>old</p>",
    imageDataMap: { "/logo.png": { file_url: "file:///old.png" } },
    fontUrlMap: { "/f.ttf": { file_url: "file:///old.ttf" } },
    stylesheetsMap: { "/style.css": "body{color:red}" },
  });
  const fresh = advanceTabNavSeq(staleTab, { rawHtml: "" });
  assert.equal(fresh.navSeq, 8);
  assert.equal(fresh.rawHtml, "");
  assert.equal(Object.keys(fresh.imageDataMap).length, 0, "old images never patch the new page");
  assert.equal(Object.keys(fresh.fontUrlMap).length, 0);
  assert.equal(Object.keys(fresh.stylesheetsMap).length, 0);
  // A late old-version render (old navSeq) can no longer attach
  assert.equal(canAttachPageToTab(fresh, 7, { staleVersion: { status: "loading" } }), false);
  assert.equal(canAttachPageToTab(fresh, 8, { verified: true }), true);
  // Even on the same navSeq, an older version never replaces a verified current page
  const verifiedTab = createTab(3, { url: "lns://site", kind: "lns", navSeq: 8, verified: true, staticDoc: { version: 1, root: {} } });
  assert.equal(canAttachPageToTab(verifiedTab, 8, { staleVersion: { status: "loading" } }), false);

  const src = round3MainQml();
  const swap = round3Fn(src, "swapInVerifiedBackgroundUpdate");
  assert.ok(swap.includes("startFreshNavSeqForTab(bg.tabId"), "swap must bump navSeq");
  assert.ok(swap.includes("beginHtmlRenderWithParallelAssets(bg.tabId, freshSeq"), "new page renders under the fresh seq");
  const fresher = round3Fn(src, "startFreshNavSeqForTab");
  assert.ok(fresher.includes("Logic.advanceTabNavSeq") && fresher.includes("resetActiveNavigationState()") && fresher.includes("activeNavSeq = updated.navSeq"));
  const reset = round3Fn(src, "resetActiveNavigationState");
  assert.ok(reset.includes("activeDownloads = Logic.createDownloadRegistry()") && reset.includes("staleCacheOnlyNav = null"));
  const stale = round3Fn(src, "tryRenderCachedStaleVersion");
  assert.ok(stale.includes("staleCacheOnlyNav = { tabId: tabId, navSeq: navSeq }"));
  const dl = round3Fn(src, "startBasecampDownload");
  assert.ok(dl.includes("Logic.isNetworkFetchBlockedForStale(staleCacheOnlyNav, dl)"), "network fetches are gated");
  const fetchFn = round3Fn(src, "fetchCidPageNative");
  assert.ok(fetchFn.includes("outSeq = startFreshNavSeqForTab(tabId"), "HTTP backend swaps under a fresh seq too");
  assert.ok(fetchFn.includes("attachNativeStaticPage(tabId, outSeq, data.render_tree"));
  assert.ok(round3Fn(src, "attachNativeStaticPage").includes("Logic.canAttachPageToTab(t, navSeq, meta)"));
});

test("Round 3 Finding 3: Clear history forgets last-verified sites and non-favorite avatars in memory", () => {
  const bookmarks = [{ url: "lns://nameswallet", title: "NW", name: "nameswallet" }, { url: "lns://fav/page", title: "F", name: "" }];
  const favs = favoriteNameSet(bookmarks);
  assert.equal(safeMapGet(favs, "nameswallet"), true);
  assert.equal(safeMapGet(favs, "fav"), true);
  const avatars = { nameswallet: "file:///c/a.png", visited: "file:///c/b.png", fav: "https://evil/x.png" };
  const cleared = clearHistoryMemoryState(avatars, bookmarks);
  assert.equal(Object.keys(cleared.lastVerifiedSites).length, 0);
  assert.deepEqual(Object.keys(cleared.avatarMap), ["nameswallet"]);

  let sites = createSafeMap();
  sites = recordLastVerifiedSite(sites, { name: "visited", root_cid: CID_OLD, root_sha256: SHA_A, verified_at: 1 });
  sites = recordLastVerifiedSite(sites, { name: "nameswallet", root_cid: CID_OLD, root_sha256: SHA_A, verified_at: 1 });
  // Another History entry for "visited" remains -> keep its record
  const keep = forgetSiteAfterHistoryRemove(sites, avatars, [{ url: "lns://visited/about" }], bookmarks, "lns://visited");
  assert.equal(keep.forget, false);
  assert.ok(getLastVerifiedSiteForName(keep.lastVerifiedSites, "visited"));
  // Last entry gone -> forget record + avatar
  const gone = forgetSiteAfterHistoryRemove(sites, avatars, [], bookmarks, "lns://visited");
  assert.equal(gone.forget, true);
  assert.equal(getLastVerifiedSiteForName(gone.lastVerifiedSites, "visited"), null);
  assert.equal(gone.avatarMap.visited, undefined);
  // A Favorite keeps its avatar but still loses its last-verified record
  const fav = forgetSiteAfterHistoryRemove(sites, avatars, [], bookmarks, "lns://nameswallet");
  assert.equal(fav.forget, true);
  assert.equal(getLastVerifiedSiteForName(fav.lastVerifiedSites, "nameswallet"), null);
  assert.equal(fav.avatarMap.nameswallet, "file:///c/a.png");

  const src = round3MainQml();
  const clr = round3Fn(src, "clearBrowsingHistory");
  assert.ok(clr.includes("Logic.clearHistoryMemoryState(avatarMap, bookmarks)") && clr.includes("lastVerifiedSites = cleared.lastVerifiedSites"));
  assert.ok(clr.includes("\"history_clear\""));
  assert.ok(round3Fn(src, "removeHistoryEntry").includes("Logic.forgetSiteAfterHistoryRemove("));
  assert.ok(src.includes("This also forgets saved older versions, cached site files, and avatars of sites that aren't Favorites."), "confirm text says what is cleared");
});

test("Round 3 Finding 4: built-in seed peer can be turned off and is not redialed every navigation", () => {
  const on = resolveEffectiveStoragePeers("", true);
  assert.equal(on.usingDefault, true);
  assert.equal(on.peers.length, 1);
  const dflt = resolveEffectiveStoragePeers("");
  assert.equal(dflt.usingDefault, true, "on by default");
  const off = resolveEffectiveStoragePeers("# none\n", false);
  assert.equal(off.ok, true);
  assert.equal(off.usingDefault, false);
  assert.equal(off.seedDisabled, true);
  assert.equal(off.peers.length, 0, "no peer is dialed when the seed is off");
  const custom = resolveEffectiveStoragePeers("16Uiu2HAmCustomPeer000000000000000000000000000000000 /ip4/10.0.0.5/tcp/8070", false);
  assert.equal(custom.peers.length, 1);
  assert.equal(custom.seedDisabled, false);

  const keyOn = storagePeersKey(on);
  const keyOff = storagePeersKey(off);
  assert.notEqual(keyOn, keyOff, "toggling the seed forces a redial");
  assert.equal(shouldDialStoragePeers("basecamp", null, keyOn), true, "first navigation dials");
  assert.equal(shouldDialStoragePeers("basecamp", keyOn, keyOn), false, "later navigations reuse the connection");
  assert.equal(shouldDialStoragePeers("basecamp", keyOn, keyOff), true);
  assert.equal(shouldDialStoragePeers("http", null, keyOn), false);
  assert.equal(shouldDialStoragePeers("basecamp", keyOn, keyOn, 1000, 1000 + 60000), false, "recent dial reused");
  assert.equal(shouldDialStoragePeers("basecamp", keyOn, keyOn, 1000, 1000 + STORAGE_PEER_REDIAL_MS + 1), true, "old dial refreshed after a few minutes");

  const src = round3MainQml();
  assert.ok(!src.includes("peersConnectedForNavSeq"), "the per-navigation redial is gone");
  const nav = round3Fn(src, "loadNativeStaticNavigation");
  assert.ok(!nav.includes("forceStoragePeerRedial"), "navigation alone never forces a redial");
  assert.ok(round3Fn(src, "ensurePeersThen").includes("Logic.shouldDialStoragePeers("));
  assert.ok(src.includes("Logic.resolveEffectiveStoragePeers(storagePeersInput, useDefaultSeedPeer)"));
  assert.ok(src.includes("use_default_seed_peer: useDefaultSeedPeer"), "Settings saves the toggle");
  assert.ok(src.includes("that node sees your IP address and which files you fetch from Logos Storage"), "Settings says what the seed peer sees");
});

test("Round 3 Finding 5: BiDi/control characters never reach tabs, Favorites, History, or Back/Forward", () => {
  const evil = "Bank ‮gnp.exe⁦x⁩‏\u0007 Login";
  const clean = sanitizeDisplayText(evil, 200);
  assert.ok(!hasBidiOrControlChars(clean));
  assert.equal(clean, "Bank gnp.exex Login");
  assert.equal(sanitizeDisplayText("a".repeat(300), 200).length, 200);

  assert.equal(sanitizeStoredUrl("lns://NamesWallet/About"), "lns://nameswallet/About");
  assert.equal(sanitizeStoredUrl("lns://site/‮exe"), "");
  assert.equal(parseUrl("lns://site/\u202Ex").ok, false, "navigation refuses BiDi in URLs");
  assert.equal(parseUrl("lns://site/\u2066x\u2069").ok, false);
  // Same canonical expectations as the Rust test (Favorites star / history_remove parity)
  for (const [input, want] of [
    ["lns://Site/About/", "lns://site/About/"],
    ["lns://site/A%20b", "lns://site/A%20b"],
    ["lns://site.lez/x", "lns://site/x"],
    ["lns://site/p?q=1", "lns://site/p"],
    ["lns://site/a/../b", "lns://site/b"],
    ["lns://Blog.Alice/Page.html?v=1#top", "lns://blog.alice/Page.html"],
    ["lns://blog.alice", "lns://blog.alice"],
    ["lns://Docs.Jef.lez/about.html", "lns://docs.jef/about.html"],
    ["lns://Jef.lez/about.html", "lns://jef/about.html"],
    ["cid://zAbcdef12345678/x/", "cid://zAbcdef12345678/x/"],
  ]) assert.equal(sanitizeStoredUrl(input), want, input);
  for (const bad of [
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
  ]) assert.equal(sanitizeStoredUrl(bad), "", "must reject stored url " + bad);
  assert.equal(sanitizeStoredUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeStoredUrl("https://example.com"), "");
  assert.equal(sanitizeStoredUrl("site"), "", "a scheme is required");

  const bm = toggleBookmark([], { url: "lns://site", title: evil, name: "site‮" });
  assert.equal(bm.bookmarks[0].title, clean);
  assert.equal(bm.bookmarks[0].name, "site", "BiDi stripped from the stored name too");
  assert.equal(toggleBookmark([], { url: "javascript:x", title: "x" }).bookmarks.length, 0);
  const hist = recordHistoryEntry([], { url: "lns://site", title: evil, name: "site" }, 10);
  assert.equal(hist[0].title, clean);
  assert.equal(recordHistoryEntry([], { url: "file:///etc/passwd", title: "x" }, 10).length, 0);

  const fromDisk = [
    { url: "lns://site", title: evil, name: "site", added_at: 5 },
    { url: "lns://site", title: "dup" },
    { url: "file:///etc/passwd", title: "x" },
    { url: "lns://ok‮", title: "x" },
    "junk",
  ];
  const bms = sanitizeBookmarkList(fromDisk);
  assert.equal(bms.length, 1);
  assert.equal(bms[0].title, clean);
  assert.equal(bms[0].added_at, 5);
  const hs = sanitizeHistoryList([{ url: "lns://site", title: evil, visited_at: 9 }, { url: "cid://bad bad" }]);
  assert.equal(hs.length, 1);
  assert.equal(hs[0].title, clean);

  const tab = createTab(1, { title: evil });
  assert.equal(formatTabTitle(tab), clean);
  assert.ok(!hasBidiOrControlChars(formatWindowTitle(tab)));
  const pushed = pushTabHistory(createTab(1, {}), "lns://site", evil, "site");
  assert.equal(pushed.historyMeta[0].title, clean);
  const withMeta = Object.assign(createTab(1, {}), { history: ["lns://a", "lns://b"], historyIdx: 1, historyMeta: [{ url: "lns://a", title: evil }, { url: "lns://b", title: "B" }] });
  assert.equal(getTabBackList(withMeta, 5)[0].title, clean);
  assert.equal(updateTabHistoryMeta(withMeta, evil, "")[1].title, clean);
  const groups = groupHistoryByDay([{ url: "lns://site", title: evil, visited_at: 1700000000 }], 1700000000000, true);
  assert.equal(groups[0].items[0].title, clean);

  const src = round3MainQml();
  assert.ok(src.includes("bookmarks = Logic.sanitizeBookmarkList(list)"));
  assert.ok(src.includes("browsingHistory = Logic.sanitizeHistoryList(list)"));
  assert.ok(round3Fn(src, "attachNativeStaticPage").includes("Logic.sanitizeDisplayText((patchedDoc && patchedDoc.title)"));
});

test("Round 3 Finding 6: Home and History bump navSeq so a late page cannot attach to them", () => {
  const home = createTab(2, { url: "", kind: "", navSeq: 5 });
  assert.equal(canAttachPageToTab(home, 5, { verified: true }), false, "Home has no URL");
  const historyTab = createTab(2, { url: "", kind: "internal", internalPage: "history", navSeq: 5 });
  assert.equal(canAttachPageToTab(historyTab, 5, { verified: true }), false);
  const site = createTab(2, { url: "lns://site", kind: "lns", navSeq: 5 });
  assert.equal(canAttachPageToTab(site, 4, { verified: true }), false, "an older navSeq is refused");
  assert.equal(canAttachPageToTab(site, 5, { verified: true }), true);

  const src = round3MainQml();
  const helper = round3Fn(src, "beginInternalPageNavSeq");
  assert.ok(helper.includes("resetActiveNavigationState()") && helper.includes("activeNavSeq = nextSeq"));
  const homeFn = round3Fn(src, "showHomeInActiveTab");
  assert.ok(homeFn.includes("beginInternalPageNavSeq(t)") && homeFn.includes("navSeq: homeSeq"));
  const histFn = round3Fn(src, "showInternalPageInActiveTab"); // History and the Map tab
  assert.ok(histFn.includes("beginInternalPageNavSeq(t)") && histFn.includes("navSeq: histSeq"));
  assert.ok(round3Fn(src, "showHistoryPageInActiveTab").includes('showInternalPageInActiveTab("history"'));
  const sp = src.slice(src.indexOf("StaticPage {"), src.indexOf("StaticPage {") + 400);
  assert.ok(sp.includes("!root.activeTabIsHistory") && sp.includes("!root.activeTabIsMap"), "the page view never paints over History or the Map");
});

test("Round 3 Finding 7: stale edge cases — waiting for Storage, bg conflicts, save timeout", () => {
  const banner = formatStaleVersionBanner({ savedAt: 0, status: "waiting_storage" }, Date.now(), true);
  assert.match(banner, /once Basecamp's Storage node has started/);

  assert.equal(conflictActionForDownload({ purpose: "page", bgUpdate: {} }), "bg_retry");
  assert.equal(conflictActionForDownload({ purpose: "links_dir", bgUpdate: {} }), "bg_retry");
  assert.equal(conflictActionForDownload({ purpose: "page" }), "error");
  assert.equal(conflictActionForDownload({ purpose: "asset", bgUpdate: {} }), "fail_asset");

  assert.ok(STAGED_SAVE_TIMEOUT_MS >= 65000, "QML waits at least as long as the core's 60 s storage call");
  const reg = createSaveRegistry();
  registerActiveSave(reg, { saveId: "s1", sessionId: "c1", cid: "c1", startedAt: 1000 });
  assert.equal(sweepExpiredSaves(reg, 1000 + 45000).length, 0, "default timeout no longer 30 s");
  assert.equal(sweepExpiredSaves(reg, 1000 + STAGED_SAVE_TIMEOUT_MS).length, 1);

  const src = round3MainQml();
  assert.ok(src.includes("}, \"when_ready\", siteType || \"\")"), "Storage-starting path queues the background fetch");
  assert.ok(round3Fn(src, "verifyBasecampStorageReadyAndConnect").includes("runPendingBgStart()"));
  assert.ok(round3Fn(src, "startBasecampDownload").includes("Logic.conflictActionForDownload(dl) === \"bg_retry\""));
  assert.ok(src.includes("Logic.sweepExpiredSaves(root.activeSaves, Date.now(), Logic.STAGED_SAVE_TIMEOUT_MS)"));
});

test("Round 3 (section 1 follow-ups): inline data: image pixels seed the page budget; bad avatar forgets the old one", () => {
  const budget = createPageAssetBudget(0, 0);
  seedInlineImagePixels(budget, { inline_image_pixels: MAX_PAGE_IMAGE_PIXELS - 100 });
  assert.equal(budget.imagePixels, MAX_PAGE_IMAGE_PIXELS - 100);
  assert.equal(consumeImagePixelBudget(budget, 64, 64), false, "inline + fetched images share one 64 MP cap");
  assert.equal(consumeImagePixelBudget(budget, 10, 10), true);
  const b2 = createPageAssetBudget(0, 0);
  seedInlineImagePixels(b2, { inline_image_pixels: "junk" });
  assert.equal(b2.imagePixels, 0);
  const b3 = createPageAssetBudget(0, 0);
  seedInlineImagePixels(b3, { inline_image_pixels: 1e12 });
  assert.equal(b3.imagePixels, MAX_PAGE_IMAGE_PIXELS);

  const src = round3MainQml();
  assert.ok(round3Fn(src, "attachNativeStaticPage").includes("Logic.seedInlineImagePixels(nextBudget, patchedDoc)"));
  const av = round3Fn(src, "cacheRecordAvatarIfPresent");
  assert.ok((av.match(/forgetCachedAvatar\(cleanName\)/g) || []).length === 2, "invalid or missing avatar forgets the cached one");
});

test("RECHECK-FIXES3 N1: inline data: pixels ADD to images already counted (one 64 MP page budget)", () => {
  const budget = createPageAssetBudget(0, 0);
  // A memory-cached image applied before the page attaches
  assert.equal(consumeImagePixelBudget(budget, 4096, 4096), true);
  const before = budget.imagePixels;
  seedInlineImagePixels(budget, { inline_image_pixels: 40 * 1024 * 1024 });
  assert.equal(budget.imagePixels, before + 40 * 1024 * 1024, "sum, not max");
  // Seeding twice (re-attach) does not double count
  seedInlineImagePixels(budget, { inline_image_pixels: 40 * 1024 * 1024 });
  assert.equal(budget.imagePixels, before + 40 * 1024 * 1024);
  // 16 + 40 = 56 MP used: a further 16 MP image no longer fits
  assert.equal(consumeImagePixelBudget(budget, 4096, 4096), false);
  const full = createPageAssetBudget(0, 0);
  seedInlineImagePixels(full, { inline_image_pixels: 1e12 });
  assert.equal(full.imagePixels, MAX_PAGE_IMAGE_PIXELS);
});

test("RECHECK-FIXES3 N2: seed peer setting fails closed before/without readable settings", () => {
  assert.equal(seedPeerSettingFromConfig(null, false), false, "unreadable settings -> seed off");
  assert.equal(seedPeerSettingFromConfig({ use_default_seed_peer: true }, false), false);
  assert.equal(seedPeerSettingFromConfig({ use_default_seed_peer: false }, true), false);
  assert.equal(seedPeerSettingFromConfig({ use_default_seed_peer: true }, true), true);
  assert.equal(seedPeerSettingFromConfig({}, true), true, "older core without the field: default on");
  const src = round3MainQml();
  assert.ok(src.includes("property bool useDefaultSeedPeer: false"), "off until settings are read");
  const conn = round3Fn(src, "connectStoragePeers");
  assert.ok(conn.indexOf("if (!storageConfigLoaded)") !== -1 && conn.indexOf("if (!storageConfigLoaded)") < conn.indexOf("resolveEffectiveStoragePeers"), "no dial before settings load");
  const init = round3Fn(src, "initStorage");
  assert.ok(init.includes("Logic.seedPeerSettingFromConfig(null, false)"), "read failure keeps the seed off");
});

test("RECHECK-FIXES3 N3: the name record's bio is stripped of BiDi/control characters", () => {
  const info = extractSiteInfo({ name: "x", texts: { bio: "Hi ‮evil⁦\u0007 there\n" + "b".repeat(600) } }, "x");
  assert.ok(!hasBidiOrControlChars(info.bio));
  assert.ok(info.bio.startsWith("Hi evil there"));
  assert.ok(info.bio.length <= 500);
  assert.equal(extractSiteInfo({ texts: { bio: 42 } }, "x").bio, "");
});

// ── Accessibility Steps 1 & 2 (Keyboard Access + Screen Readers) ────────

test("A11y: focus ring colors, html lang extraction, and Qt locale normalization", () => {
  assert.equal(focusRingColor(true), "#ffd166");
  assert.equal(focusRingColor(false), "#0055ff");
  assert.equal(focusRingInnerColor(true), "#0f172a");
  assert.equal(focusRingInnerColor(false), "#ffffff");

  assert.equal(extractHtmlLang('<!doctype html><html lang="en-US"><body></body></html>'), "en-US");
  assert.equal(extractHtmlLang("<HTML dir='rtl' LANG='fr'><body></body></html>"), "fr");
  assert.equal(extractHtmlLang("<html><body>no lang</body></html>"), "");
  assert.equal(extractHtmlLang('<html lang="en;drop table"><body></body></html>'), "");

  assert.equal(normalizeQtLocaleName("en"), "en");
  assert.equal(normalizeQtLocaleName("fr-CA"), "fr_CA");
  assert.equal(normalizeQtLocaleName("zh-Hans-CN"), "zh_Hans_CN");
  assert.equal(normalizeQtLocaleName(""), "");
  assert.equal(normalizeQtLocaleName("not valid!"), "");
  assert.equal(normalizeQtLocaleName("a".repeat(40)), "");

  // Fallback static tree carries lang
  const fb = buildFallbackStaticTree('<!doctype html><html lang="de"><body><p>Hallo</p></body></html>', "lns://demo", "/", "light");
  assert.equal(fb.lang, "de");
});

test("A11y: heading levels, plain text extraction, and inline links + focused link highlight", () => {
  assert.equal(headingLevelForTag("h1"), 1);
  assert.equal(headingLevelForTag("H6"), 6);
  assert.equal(headingLevelForTag("h7"), 0);
  assert.equal(headingLevelForTag("p"), 0);

  const mixedNode = {
    kind: "text",
    tag: "p",
    href: null,
    runs: [
      { text: "Visit ", href: null },
      { text: "Logos ", href: "lns://logos" },
      { text: "Home", href: "lns://logos" },
      { text: " or ", href: null },
      { text: "→", href: "lns://next", aria_label: "Next page" },
      { text: ".", href: null },
    ],
    rich_html:
      'Visit <a href="lns://logos" style="color:#2563eb;text-decoration:underline">Logos </a><a href="lns://logos" style="color:#2563eb;font-weight:700">Home</a> or <a href="lns://next" style="color:#2563eb">→</a>.',
  };

  assert.equal(extractNodePlainText(mixedNode), "Visit Logos Home or →.");
  const links = extractInlineLinks(mixedNode);
  assert.equal(links.length, 2);
  assert.equal(links[0].href, "lns://logos");
  assert.equal(links[0].label, "Logos Home");
  assert.equal(links[1].href, "lns://next");
  assert.equal(links[1].label, "Next page");

  // Single-link text node returns no separate inline links (handled on the node itself)
  const singleLinkNode = {
    kind: "text",
    tag: "a",
    href: "lns://jef",
    runs: [{ text: "Jef", href: "lns://jef" }],
    rich_html: "Jef",
  };
  assert.deepEqual(extractInlineLinks(singleLinkNode), []);

  // Focusing link 0 highlights BOTH adjacent <a> fragments for lns://logos, leaving lns://next untouched
  const hl0Light = highlightFocusedRichLink(mixedNode, 0, false);
  assert.equal((hl0Light.match(/background-color:#0055ff;color:#ffffff/g) || []).length, 2);
  assert.ok(hl0Light.includes('<a href="lns://next" style="color:#2563eb">→</a>'));

  // Focusing link 1 highlights only lns://next in dark mode colors
  const hl1Dark = highlightFocusedRichLink(mixedNode, 1, true);
  assert.equal((hl1Dark.match(/background-color:#ffd166;color:#0f172a/g) || []).length, 1);
  assert.ok(hl1Dark.includes('<a href="lns://logos" style="color:#2563eb;text-decoration:underline">Logos </a>'));

  // Negative index returns original rich_html unchanged
  assert.equal(highlightFocusedRichLink(mixedNode, -1, false), mixedNode.rich_html);
});

test("A11y: computeNodeAccessibleInfo covers headings, links, images, SVGs, lists, details, and tables with headers", () => {
  // Headings h1..h6
  const h2 = computeNodeAccessibleInfo({ kind: "text", tag: "h2", runs: [{ text: "3.1 Goals" }] });
  assert.equal(h2.roleKey, "heading");
  assert.equal(h2.name, "3.1 Goals");
  assert.equal(h2.description, "Heading level 2");
  assert.equal(h2.headingLevel, 2);

  // Links: link text vs aria-label vs inherited parentHref deduplication
  const linkByText = computeNodeAccessibleInfo({ kind: "box", tag: "a", href: "lns://demo/about", children: [{ kind: "text", runs: [{ text: "About us" }] }] });
  assert.equal(linkByText.roleKey, "link");
  assert.equal(linkByText.name, "About us");
  assert.equal(linkByText.isLink, true);

  const linkByAria = computeNodeAccessibleInfo({ kind: "box", tag: "a", href: "lns://demo/", aria_label: "Home page", children: [{ kind: "svg", ops: [] }] });
  assert.equal(linkByAria.roleKey, "link");
  assert.equal(linkByAria.name, "Home page");

  const childTextInLinkBox = computeNodeAccessibleInfo(
    { kind: "text", tag: "a", href: "lns://demo/about", runs: [{ text: "About us", href: "lns://demo/about" }] },
    { parentHref: "lns://demo/about" },
  );
  assert.equal(childTextInLinkBox.isLink, false);
  assert.equal(childTextInLinkBox.ignored, true);

  // Images: alt text, missing alt -> "image", explicit empty alt="" -> decorative ignored
  const imgAlt = computeNodeAccessibleInfo({ kind: "image", tag: "img", alt: "Sunset over harbor" });
  assert.equal(imgAlt.roleKey, "graphic");
  assert.equal(imgAlt.name, "Sunset over harbor");
  assert.equal(imgAlt.ignored, false);

  const imgMissingAlt = computeNodeAccessibleInfo({ kind: "image", tag: "img", alt: null });
  assert.equal(imgMissingAlt.roleKey, "graphic");
  assert.equal(imgMissingAlt.name, "image");
  assert.equal(imgMissingAlt.ignored, false);

  const imgDecorative = computeNodeAccessibleInfo({ kind: "image", tag: "img", alt: "" });
  assert.equal(imgDecorative.roleKey, "graphic");
  assert.equal(imgDecorative.ignored, true);

  // SVG keeps aria-label (via alt or aria_label) and falls back to "image" when missing
  const svgLabel = computeNodeAccessibleInfo({ kind: "svg", tag: "svg", alt: "HELLO WORLD" });
  assert.equal(svgLabel.roleKey, "graphic");
  assert.equal(svgLabel.name, "HELLO WORLD");
  assert.equal(svgLabel.ignored, false);

  const svgUnlabeled = computeNodeAccessibleInfo({ kind: "svg", tag: "svg", alt: null });
  assert.equal(svgUnlabeled.roleKey, "graphic");
  assert.equal(svgUnlabeled.name, "image");

  // Standalone SVG patched via patchStaticTreeImages preserves aria-label/alt
  const patchedSvgDoc = patchStaticDocAssets(
    { root: { kind: "image", tag: "img", src_path: "/logo.svg", alt: null, children: [] }, fonts: [] },
    { "/logo.svg": { kind: "svg", alt: "Brand Mark", ops: [{ op: "rect", fill: "#000" }] } },
    null,
  );
  assert.equal(patchedSvgDoc.root.kind, "svg");
  assert.equal(patchedSvgDoc.root.alt, "Brand Mark");
  assert.equal(patchedSvgDoc.root.aria_label, "Brand Mark");

  // Paragraphs, lists, list items, details
  assert.equal(computeNodeAccessibleInfo({ kind: "text", tag: "p", runs: [{ text: "Hello" }] }).roleKey, "paragraph");
  assert.equal(computeNodeAccessibleInfo({ kind: "box", tag: "ul", children: [] }).roleKey, "list");
  assert.equal(computeNodeAccessibleInfo({ kind: "box", tag: "ol", children: [] }).name, "Ordered list");
  const li = computeNodeAccessibleInfo({ kind: "box", tag: "li", children: [{ kind: "text", runs: [{ text: "Item A" }] }] });
  assert.equal(li.roleKey, "listItem");
  assert.equal(li.name, "Item A");

  const detCollapsed = computeNodeAccessibleInfo(
    { kind: "details", tag: "details", summary: { kind: "text", tag: "summary", runs: [{ text: "FAQ" }] }, children: [] },
    { detailsExpanded: false },
  );
  assert.equal(detCollapsed.roleKey, "button");
  assert.equal(detCollapsed.name, "FAQ");
  assert.match(detCollapsed.description, /Collapsed/);

  const detExpanded = computeNodeAccessibleInfo(
    { kind: "details", tag: "details", summary: { kind: "text", tag: "summary", runs: [{ text: "FAQ" }] }, children: [] },
    { detailsExpanded: true },
  );
  assert.match(detExpanded.description, /Expanded/);

  // Tables: column and row headers associated with td cells
  const tableNode = {
    kind: "table",
    tag: "table",
    children: [
      {
        kind: "box",
        tag: "tr",
        children: [
          { kind: "box", tag: "th", children: [{ kind: "text", runs: [{ text: "Feature" }] }] },
          { kind: "box", tag: "th", children: [{ kind: "text", runs: [{ text: "Status" }] }] },
        ],
      },
      {
        kind: "box",
        tag: "tr",
        children: [
          { kind: "box", tag: "td", children: [{ kind: "text", runs: [{ text: "Keyboard" }] }] },
          { kind: "box", tag: "td", children: [{ kind: "text", runs: [{ text: "Done" }] }] },
        ],
      },
    ],
  };
  const headers = computeTableCellHeaders(tableNode);
  assert.deepEqual(headers.colHeaders, ["Feature", "Status"]);
  assert.equal(headers.rows[0][0].isHeader, true);
  assert.equal(headers.rows[0][0].isRowHeader, false);
  assert.equal(headers.rows[1][0].headerText, "Feature");
  assert.equal(headers.rows[1][1].headerText, "Status");

  const tdCellInfo = computeNodeAccessibleInfo(tableNode.children[1].children[0], {
    tableHeaderText: headers.rows[1][0].headerText,
  });
  assert.equal(tdCellInfo.roleKey, "cell");
  assert.equal(tdCellInfo.name, "Feature: Keyboard");
  assert.equal(tdCellInfo.description, "Column: Feature");
});

test("A11y: verified/unverified badge descriptions and keyboard scroll math", () => {
  const verified = formatBadgeAccessibleInfo({ visible: true, verified: true, label: "✓" }, { mode: "links", onChainVerified: false });
  assert.equal(verified.name, "Verified");
  assert.equal(verified.isAlert, false);

  const onChain = formatBadgeAccessibleInfo({ visible: true, verified: true, label: "✓ ON CHAIN" }, { mode: "onchain-page", onChainVerified: true });
  assert.equal(onChain.name, "Verified on chain");

  const unverified = formatBadgeAccessibleInfo({ visible: true, verified: false, label: "UNVERIFIED" }, { loading: false });
  assert.equal(unverified.name, "Unverified");
  assert.equal(unverified.isAlert, true);

  const stale = formatBadgeAccessibleInfo({ visible: true, verified: false, stale: true, label: "older version" }, {});
  assert.equal(stale.name, "Older cached version");
  assert.equal(stale.isAlert, true);

  // Scroll actions clamp to [0, maxY]
  assert.equal(computeScrollTargetY(100, 2000, 600, "lineDown"), 148);
  assert.equal(computeScrollTargetY(100, 2000, 600, "lineUp"), 52);
  assert.equal(computeScrollTargetY(20, 2000, 600, "lineUp"), 0);
  assert.equal(computeScrollTargetY(0, 2000, 600, "pageDown"), 510);
  assert.equal(computeScrollTargetY(600, 2000, 600, "pageUp"), 90);
  assert.equal(computeScrollTargetY(500, 2000, 600, "home"), 0);
  assert.equal(computeScrollTargetY(500, 2000, 600, "end"), 1400);
  assert.equal(computeScrollTargetY(0, 400, 600, "end"), 0);

  // Ensure-visible keeps already-visible items still and scrolls minimally otherwise
  assert.equal(computeEnsureVisibleY(200, 300, 40, 2000, 600, 24), 200);
  assert.equal(computeEnsureVisibleY(200, 100, 40, 2000, 600, 24), 76);
  assert.equal(computeEnsureVisibleY(200, 900, 40, 2000, 600, 24), 364);
  assert.equal(computeEnsureVisibleX(0, 500, 140, 1200, 400, 12), 252);
});

test("A11y: QML views wire activeFocusOnTab, focus rings, keyboard scrolling, Escape from address bar, and Accessible roles", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  const nodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");

  assert.ok(mainQml.includes("function leaveAddressBar()"), "Main.qml must support Escape leaving the address bar");
  assert.ok(mainQml.includes("activeFocusOnTab:"), "Main.qml chrome controls must participate in Tab order");
  assert.ok(mainQml.includes("Accessible.AlertMessage"), "Main.qml error cards/banners must use alert role");
  assert.ok(mainQml.includes("Logic.formatBadgeAccessibleInfo"), "Main.qml verified/unverified badge must compute accessible label");
  assert.ok(mainQml.includes("FocusScope"), "Main.qml dialogs must scope keyboard focus");

  assert.ok(pageQml.includes("Qt.Key_PageDown") && pageQml.includes("Qt.Key_Home") && pageQml.includes("Qt.Key_End"), "StaticPage.qml must handle keyboard scrolling keys");
  assert.ok(pageQml.includes("locale:") && pageQml.includes("Qt.locale("), "StaticPage.qml must honour page lang via Control.locale");
  assert.ok(pageQml.includes("Accessible.Document"), "StaticPage.qml must expose Document role");

  assert.ok(nodeQml.includes("Logic.computeNodeAccessibleInfo"), "StaticNode.qml must compute Accessible roles/names from render tree");
  assert.ok(nodeQml.includes("Logic.extractInlineLinks"), "StaticNode.qml must expose inline links for keyboard Tab and screen readers");
  assert.ok(nodeQml.includes("Logic.computeTableCellHeaders"), "StaticNode.qml must pass table header text to td cells");
  assert.ok(nodeQml.includes("Accessible.Heading") && nodeQml.includes("Accessible.Link") && nodeQml.includes("Accessible.Graphic"), "StaticNode.qml must map semantic roles");
});

test("A11y fixes: long page text is not cut short for screen readers; closed panels hand focus back", () => {
  const long = "word ".repeat(400).trim(); // 1999 characters
  const p = { kind: "text", tag: "p", runs: [{ text: long }] };
  assert.equal(computeNodeAccessibleInfo(p, {}).name.length, long.length, "paragraph name is the whole text");
  const li = { kind: "box", tag: "li", children: [p] };
  assert.equal(computeNodeAccessibleInfo(li, {}).name.length, long.length, "list item name is the whole text");
  const huge = { kind: "text", tag: "p", runs: [{ text: "x".repeat(A11Y_TEXT_NAME_MAX + 500) }] };
  assert.equal(computeNodeAccessibleInfo(huge, {}).name.length, A11Y_TEXT_NAME_MAX, "still capped");
  const link = { kind: "text", tag: "p", href: "lns://demo/a.html", runs: [{ text: long, href: "lns://demo/a.html" }] };
  assert.ok(computeNodeAccessibleInfo(link, {}).name.length <= 300, "link names keep the short cap");

  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  const nodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  assert.ok(mainQml.includes("function rescueFocus()"), "Main.qml moves focus off hidden panels");
  for (const flag of ["addFavoriteOpen", "renameFavoriteTarget", "menuOpen", "settingsOpen", "publishOpen", "findOpen"]) {
    const h = "on" + flag.charAt(0).toUpperCase() + flag.slice(1) + "Changed:";
    assert.ok(mainQml.includes(h) && mainQml.split(h)[1].split("\n")[0].includes("rescueFocus"), h + " rescues focus");
  }
  // activeFocusOnTab must not be gated on panel state (Qt warns and keeps focus on the hidden item);
  // hidden panels are already left out of the Tab chain.
  const gated = mainQml.split("\n").filter((l) => /activeFocusOnTab:\s*root\./.test(l));
  assert.deepEqual(gated, [], "no activeFocusOnTab bound to root state");
  assert.ok(pageQml.includes("function activateLinkFromKeyboard(") && pageQml.includes("refocusOnNextDoc"), "keyboard link activation refocuses the next page");
  const mouseCalls = nodeQml.split("\n").filter((l) => l.includes("pageController.activateLink("));
  assert.equal(mouseCalls.length, 4, "only the 4 mouse handlers use activateLink; keys and screen readers use activateLinkFromKeyboard");
});

test("Selectable text: reading-order keys, overlay rich text, copied text", () => {
  const k1 = childOrderKey(childOrderKey("", orderKeySegment(2)), orderKeySegment(10));
  const k2 = childOrderKey(childOrderKey("", orderKeySegment(2)), orderKeySegment(9));
  const k3 = childOrderKey("", orderKeySegment(11));
  assert.deepEqual([k1, k3, k2].sort(), [k2, k1, k3], "string order of padded keys is reading order");
  // details: summary ("00000") before body ("00001.*"); tables: caption before rows
  assert.ok(childOrderKey("00003", "00000") < childOrderKey(childOrderKey("00003", "00001"), orderKeySegment(0)));

  assert.equal(
    richHtmlForSelectableText('See <a href="lns://x/">x</a>', 24),
    '<div style="line-height:24px;-qt-line-height-type:fixed">See <a href="lns://x/">x</a></div>'
  );
  assert.equal(richHtmlForSelectableText("plain", 0), "plain");

  assert.equal(normalizeSelectedText("a\u2028b\u2029c\u00a0d"), "a\nb\nc d");
  const node = { kind: "text", runs: [{ text: "lns://demo/" }, { is_br: true }, { text: "next", href: "lns://demo/n" }, { text: " hidden", sr_only: true }] };
  assert.equal(visibleTextOfNode(node), "lns://demo/\nnext", "copied text: <br> as newline, hidden runs left out");
  assert.equal(visibleTextOfNode({ kind: "text", rich_html: "a&nbsp;&amp;<br>b" }), "a &\nb");
  assert.equal(visibleTextOfNode({ kind: "box" }), "");
});

test("Selectable text: drag targets and per-block selection plan", () => {
  const rects = [{ x: 0, y: 0, w: 100, h: 20 }, { x: 0, y: 40, w: 100, h: 20 }, { x: 0, y: 80, w: 50, h: 20 }];
  assert.deepEqual(pickSelectionTarget(rects, 10, 45), { index: 1, where: "inside" });
  assert.deepEqual(pickSelectionTarget(rects, 10, 75), { index: 2, where: "before" }, "gap above a block starts it");
  assert.deepEqual(pickSelectionTarget(rects, 10, 30), { index: 0, where: "after" }, "nearest block wins ties in reading order");
  assert.deepEqual(pickSelectionTarget(rects, 90, 85), { index: 2, where: "inside" }, "right of a short block still selects into it");
  assert.deepEqual(pickSelectionTarget(rects, 10, 500), { index: 2, where: "after" });
  assert.deepEqual(pickSelectionTarget([], 1, 1), { index: -1, where: "inside" });

  // forward over three blocks: tail of the first, all of the middle, head of the last
  assert.deepEqual(computeSelectionPlan(0, 3, 2, 4), [
    { index: 0, mode: "range", start: 3, end: SELECTION_END },
    { index: 1, mode: "full", start: 0, end: SELECTION_END },
    { index: 2, mode: "range", start: 0, end: 4 },
  ]);
  // backward drag gives the same blocks
  assert.deepEqual(computeSelectionPlan(2, 4, 0, 3), computeSelectionPlan(0, 3, 2, 4));
  // inside one block, either direction; empty when anchor == focus
  assert.deepEqual(computeSelectionPlan(1, 7, 1, 2), [{ index: 1, mode: "range", start: 2, end: 7 }]);
  assert.deepEqual(computeSelectionPlan(1, 5, 1, 5), []);
  assert.deepEqual(computeSelectionPlan(1, 0, 1, SELECTION_END), [{ index: 1, mode: "full", start: 0, end: SELECTION_END }]);
  // ending at the very start of a block, or starting at the very end, leaves that block out
  assert.deepEqual(computeSelectionPlan(0, 2, 1, 0).map((p) => p.index), [0]);
  assert.deepEqual(computeSelectionPlan(0, SELECTION_END, 1, 3).map((p) => p.index), [1]);

  assert.ok(isContextMenuKey(0x01000055, 0), "Menu key");
  assert.ok(isContextMenuKey(0x01000039, 0x02000000), "Shift+F10");
  assert.ok(!isContextMenuKey(0x01000039, 0), "plain F10 is not");
});

test("Selectable text: QML wiring keeps drawing on Text and never makes page text editable", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  const nodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  // every TextEdit in the page renderer is read-only
  for (const [name, src] of [["StaticNode", nodeQml], ["StaticPage", pageQml]]) {
    const blocks = src.split("TextEdit {").slice(1);
    assert.ok(blocks.length > 0, name + " has TextEdits");
    for (const b of blocks) assert.ok(b.slice(0, 400).includes("readOnly: true"), name + ": TextEdit must be read-only");
  }
  assert.ok(nodeQml.includes("id: textItem") && nodeQml.includes("visible: !nodeItem.selEditReady"), "Text draws unless a selection overlay is active");
  assert.ok(nodeQml.includes("active: nodeItem.kind === \"text\" && nodeItem.selOverlayOn"), "overlay only while selected");
  assert.ok(nodeQml.includes("Logic.richHtmlForSelectableText(textItem.text, textItem.lineHeight)"), "overlay uses the same fixed line height");
  assert.ok(nodeQml.includes("preventStealing: true") && nodeQml.includes("textItem.linkAt("), "drag selects instead of flicking; clicks still follow links");
  assert.ok(pageQml.includes("StandardKey.Copy") && pageQml.includes("StandardKey.SelectAll") && pageQml.includes("Keys.onShortcutOverride"), "Cmd+C / Cmd+A in the page");
  assert.ok(pageQml.includes("id: selProxy") && pageQml.includes("Accessible.StaticText"), "focused proxy exposes the selected text to accessibility");
  assert.ok(pageQml.includes("Copy link address"), "context menu has Copy link address");
  assert.ok(!/\bPopup\s*\{|\bMenu\s*\{/.test(pageQml), "no Controls Popup/Menu in the page (same as the browser's own menus)");
  assert.ok(mainQml.includes("onTextCopied:"), "copy gives feedback in the browser notice");
  assert.ok(/id: urlEdit[\s\S]{0,1600}onActiveFocusChanged: if \(activeFocus\) Qt\.callLater\(function\(\) \{ if \(urlEdit\.activeFocus\) urlEdit\.selectAll\(\)/.test(mainQml), "address bar selects all on focus");
});

test("A11y gaps: refused-image alt, table caption names, plain boxes", () => {
  const blocked = computeNodeAccessibleInfo({ kind: "image", alt: "Harbor at dawn", blocked: true }, {});
  assert.equal(blocked.roleKey, "graphic");
  assert.equal(blocked.name, "Harbor at dawn");
  assert.match(blocked.description, /not shown/);
  const blockedLink = computeNodeAccessibleInfo({ kind: "image", alt: "Map", blocked: true, href: "lns://demo/map" }, {});
  assert.equal(blockedLink.roleKey, "link");
  assert.match(blockedLink.description, /image not shown/);
  assert.equal(computeNodeAccessibleInfo({ kind: "image", alt: "ok" }, {}).description, "", "loaded images unchanged");

  const caption = { kind: "box", tag: "caption", children: [{ kind: "text", runs: [{ text: "Opening hours" }] }] };
  const table = {
    kind: "table",
    caption: caption,
    children: [
      { kind: "box", tag: "tr", children: [{ kind: "text", tag: "th", runs: [{ text: "Day" }] }, { kind: "text", tag: "th", runs: [{ text: "Time" }] }] },
      { kind: "box", tag: "tr", children: [{ kind: "text", tag: "td", runs: [{ text: "Mon" }] }, { kind: "text", tag: "td", runs: [{ text: "9-5" }] }] },
    ],
  };
  assert.equal(computeNodeAccessibleInfo(table, {}).name, "Opening hours", "a table is named by its caption");
  assert.equal(computeNodeAccessibleInfo({ ...table, aria_label: "Hours table" }, {}).name, "Hours table", "aria-label wins");
  const meta = computeTableCellHeaders(table);
  assert.equal(meta.rows.length, 2, "the caption is not a row");
  assert.equal(meta.rows[1][1].headerText, "Time");
  const cell = computeNodeAccessibleInfo(table.children[1].children[1], { tableHeaderText: meta.rows[1][1].headerText });
  assert.equal(cell.roleKey, "cell");
  assert.ok(cell.name.startsWith("Time") && cell.name.includes("9-5"), "cell name includes its column header: " + cell.name);

  const div = computeNodeAccessibleInfo({ kind: "box", tag: "div" }, {});
  assert.equal(div.roleKey, "none", "a plain box has no role");
});

test("A11y gaps: visually hidden nodes and skip links", () => {
  const skip = { kind: "text", tag: "a", sr_only: true, href: "#main", runs: [{ text: "Skip to content", href: "#main", sr_only: true }] };
  const hiddenHeading = { kind: "box", tag: "h2", sr_only: true, children: [{ kind: "text", tag: "h2", runs: [{ text: "Navigation" }] }] };
  const shown = { kind: "text", tag: "p", runs: [{ text: "Hello" }] };
  const body = { kind: "box", tag: "body", children: [skip, shown, hiddenHeading] };
  assert.deepEqual(layoutChildNodes(body), [shown], "hidden nodes take no part in layout");
  assert.deepEqual(srOnlyChildNodes(body), [skip, hiddenHeading]);
  const plain = { kind: "box", children: [shown] };
  assert.equal(layoutChildNodes(plain), plain.children, "no copy when nothing is hidden");

  const s = srOnlyAccessibleInfo(skip, "");
  assert.equal(s.roleKey, "link");
  assert.equal(s.name, "Skip to content");
  assert.ok(s.isLink && s.href === "#main");
  const h = srOnlyAccessibleInfo(hiddenHeading, "");
  assert.equal(h.roleKey, "heading");
  assert.equal(h.name, "Navigation");
  assert.ok(!h.isLink);
  const t = srOnlyAccessibleInfo({ kind: "text", tag: "span", sr_only: true, runs: [{ text: "opens in a new tab" }] }, "");
  assert.equal(t.roleKey, "staticText");
  assert.equal(t.name, "opens in a new tab");

  // hidden words stay in a paragraph's accessible name
  const p = { kind: "text", tag: "p", runs: [{ text: "Price " }, { text: "in dollars", sr_only: true }, { text: " 5" }] };
  assert.equal(computeNodeAccessibleInfo(p, {}).name, "Price in dollars 5");

  assert.equal(sameFragmentId("#main"), "main");
  assert.equal(sameFragmentId("#a.b:c-d_e"), "a.b:c-d_e");
  assert.equal(sameFragmentId("#bad id"), "");
  assert.equal(sameFragmentId("lns://demo/#main"), "");
  assert.equal(sameFragmentId("#"), "");
});

test("A11y gaps: media preference parameter and page text size", () => {
  assert.equal(mediaPrefsParam("dark", {}), "dark", "no preference keeps the old parameter");
  assert.equal(mediaPrefsParam("light", { contrastMore: true }), "light;contrast=more");
  assert.equal(mediaPrefsParam("dark", { contrastMore: true, forcedColors: true, reducedMotion: true }), "dark;contrast=more;forced-colors=active;reduced-motion=reduce");
  assert.equal(mediaPrefsParam("weird", {}), "light");
  assert.ok(contrastMoreFrom(1, ""), "Qt.HighContrast");
  assert.ok(!contrastMoreFrom(0, "dark"));
  assert.ok(contrastMoreFrom(undefined, "high-contrast"), "Basecamp high-contrast theme");
  assert.ok(!contrastMoreFrom(undefined, undefined), "older Qt / Basecamp: no preference");

  assert.equal(clampPageTextPercent(137), 140);
  assert.equal(clampPageTextPercent(10), PAGE_TEXT_PERCENT_MIN);
  assert.equal(clampPageTextPercent(999), PAGE_TEXT_PERCENT_MAX);
  assert.equal(clampPageTextPercent("abc"), 100);
  assert.equal(pageTextScale(100, undefined), 1, "default: unchanged");
  assert.equal(pageTextScale(150, 1), 1.5);
  assert.equal(pageTextScale(120, 1.25), 1.5, "times Basecamp's text size");
  assert.equal(scaleRichFontSizes('a <span style="font-size:14px">b</span>', 1), 'a <span style="font-size:14px">b</span>');
  assert.equal(scaleRichFontSizes('<span style="color:#111;font-size:14px">b</span> <a style="font-size:12px">c</a>', 1.5),
    '<span style="color:#111;font-size:21px">b</span> <a style="font-size:18px">c</a>');
});

test("A11y gaps: QML wiring for skip links, captions, media preferences and text size", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const pageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  const nodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  assert.ok(nodeQml.includes("readonly property var childNodes: Logic.layoutChildNodes(node)"), "hidden nodes are out of layout");
  assert.ok(nodeQml.includes("model: nodeItem.srOnlyChildNodes"), "hidden nodes are rendered as 1x1 accessible items");
  assert.ok(nodeQml.includes("nodeItem.node.caption") && nodeQml.includes("function focusAsFragmentTarget()"));
  assert.ok(pageQml.includes("jumpToFragment(Logic.sameFragmentId(s))"), "#id links stay on the page");
  assert.ok(pageQml.includes("property real textScale: 1.0"), "renders default to 100% text");
  assert.ok(nodeQml.includes("Logic.scaleRichFontSizes(") && nodeQml.includes("readonly property real textZoom:"));
  assert.ok(!/font\.pixelSize:[^\n]*font_size[^\n]*nodeItem\.zoom\)/.test(nodeQml), "page font sizes use textZoom");
  assert.equal((mainQml.match(/mediaSchemeParam\]/g) || []).length, 3, "every render call sends the media preferences (one site path for Storage and ChunkTech CIDs)");
  assert.ok(mainQml.includes("Qt.styleHints.accessibility") && mainQml.includes("onMediaSchemeParamChanged:"), "system contrast is read and re-renders");
  assert.ok(mainQml.includes("textScale: root.pageTextScale") && mainQml.includes("function setPageTextPercent("));
  assert.ok(mainQml.includes('Accessible.name: "Larger page text"') && mainQml.includes('Accessible.name: "Smaller page text"'));
  assert.ok(!/Theme\.set(TextScale|Theme)\(/.test(mainQml), "never writes Basecamp's shared theme settings");
});

test("A11y gaps: new render-tree fields survive the app's asset patching", () => {
  const doc = {
    root: {
      kind: "box", tag: "body", children: [
        { kind: "text", tag: "a", sr_only: true, href: "#main", runs: [{ text: "Skip", href: "#main", sr_only: true }] },
        { kind: "image", tag: "img", blocked: true, alt: "Harbor" },
        { kind: "image", tag: "img", src_path: "/a.png", alt: "A" },
        { kind: "table", tag: "table", caption: { kind: "box", tag: "caption", children: [{ kind: "text", runs: [{ text: "Hours" }] }] }, children: [] },
        { kind: "box", tag: "main", anchor_id: "main", children: [{ kind: "text", tag: "p", runs: [{ text: "x " }, { text: "hidden", sr_only: true }] }] },
      ],
    },
    fonts: [],
  };
  const out = patchStaticDocAssets(doc, { "/a.png": "file:///cache/a.png" }, null);
  assert.notEqual(out, doc, "the loaded image was patched");
  const kids = out.root.children;
  assert.equal(kids[0].sr_only, true);
  assert.equal(kids[0].runs[0].sr_only, true);
  assert.equal(kids[1].blocked, true);
  assert.equal(kids[1].file_url, undefined, "a refused image is never given a file");
  assert.equal(kids[2].file_url, "file:///cache/a.png");
  assert.equal(kids[3].caption.tag, "caption");
  assert.equal(kids[4].anchor_id, "main");
  assert.equal(kids[4].children[0].runs[1].sr_only, true);
});

test("No site shows nothing: unregistered, registered without a site, and disabled states render one identical minimal view", () => {
  const prevTab = createTab(1, {
    url: "lns://nameswallet",
    siteBase: "lns://nameswallet",
    host: "nameswallet",
    kind: "lns",
    title: "Names Wallet",
    mode: "links",
    rootCid: CID_OLD,
    rootSha256: SHA_A,
    verified: true,
    staticDoc: { version: 1, root: { kind: "box", children: [] } },
    siteInfo: { name: "nameswallet", display: "Names Wallet", bio: "Old bio", hasSite: true },
  });
  const navTab = beginTabNavigationState(
    prevTab,
    parseUrl("lns://jef"),
    2,
    { history: ["lns://nameswallet", "lns://jef"], historyIdx: 1 },
  );

  // 1. Unregistered name (bare requested name string)
  const unregistered = noSiteTabState(navTab, "jef");
  // 2. Registered name without a site (record carried display, bio, avatar, texts)
  const registeredNoSite = noSiteTabState(navTab, {
    name: "jef",
    display: "Jef",
    bio: "Private bio that must never show",
    avatar: "data:image/png;base64,iVBORw0KGgo=",
    hasSite: false,
    texts: { display: "Jef", bio: "Private bio that must never show" },
  });
  // 3. Disabled / gateway=off-style state
  const disabledState = noSiteTabState(navTab, {
    name: "jef",
    display: "Jef",
    bio: "Hidden",
    hasSite: false,
    texts: { gateway: "off" },
  });

  // All three produce the exact same tab state, with nothing from the record
  assert.deepEqual(registeredNoSite, unregistered);
  assert.deepEqual(disabledState, unregistered);
  assert.equal(unregistered.siteInfo, null);
  assert.equal(unregistered.pageData, null);
  assert.equal(unregistered.staticDoc, null);
  assert.equal(unregistered.notFoundState, null);
  assert.equal(unregistered.storageError, null);
  assert.equal(unregistered.verified, false);
  assert.equal(unregistered.onChainVerified, false);
  assert.deepEqual(unregistered.noSiteState, { name: "jef" });

  // Minimal message and neutral tab/window titles
  assert.equal(formatNoSiteMessage(unregistered), "There's no site at lns://jef.");
  assert.equal(formatNoSiteMessage(registeredNoSite), "There's no site at lns://jef.");
  assert.equal(formatNoSiteMessage(disabledState), "There's no site at lns://jef.");
  assert.equal(formatNoSiteMessage(null), "There's no site here.");
  assert.equal(formatNoSiteMessage("not valid!"), "There's no site here.");
  assert.equal(unregistered.title, "jef");
  assert.equal(formatTabTitle(unregistered), "jef");
  assert.equal(formatWindowTitle(unregistered), "jef — LNS Browser");
  assert.equal(formatBadgeState(unregistered, true).verified, false);
  assert.equal(formatBadgeState(unregistered, true).visible, false, "no badge on a no-site view");

  // Name not-found error classifier distinguishes missing names/pages from RPC/bridge failures
  assert.equal(isNameNotFoundError("alice is not registered"), true);
  assert.equal(isNameNotFoundError("Name not registered"), true);
  assert.equal(isNameNotFoundError("name not found: alice"), true);
  assert.equal(isNameNotFoundError("not found"), false, "a bare not-found (RPC method, file) is a real error");
  assert.equal(isNameNotFoundError("account does not exist"), false);
  assert.equal(isNameNotFoundError("Method not found"), false);
  assert.equal(isNameNotFoundError("connection refused"), false);
  assert.equal(isNameNotFoundError("timed out"), false);
  assert.equal(isNameNotFoundError("empty reply from core module"), false);
  assert.equal(isNameNotFoundError("Run inside Basecamp with `names` loaded."), false);
  assert.equal(isNameNotFoundError("Names module stayed busy after 20 retries (resolve)."), false);

  // Main.qml renders the single minimal view and never reveals registration or profile fields
  const src = round3MainQml();
  assert.ok(src.includes("Logic.formatNoSiteMessage(root.activeTab)"), "Block E must use formatNoSiteMessage");
  assert.ok(!src.includes("siteInfo.display"), "no-site view must not render siteInfo.display");
  assert.ok(!src.includes("siteInfo.bio"), "no-site view must not render siteInfo.bio");
  assert.ok(!src.includes("This LNS name has no website published yet."), "old no-site copy must be gone");
  assert.ok(!src.includes("LNS name not registered on LEZ"), "unregistered error copy must be gone");
  assert.ok(src.includes("!!activeTab.noSiteState"), "activeTabNoSite must key on noSiteState");
  assert.ok(src.includes("!modelData.noSiteState"), "tab strip must not show cached avatar on no-site tabs");
  const nav = round3Fn(src, "loadNativeStaticNavigation");
  assert.ok(nav.includes("dispatchNoSite(tabId, navSeq, parsed.name)"), "no-site paths pass only parsed.name");
  assert.ok(!nav.includes("dispatchNoSite(tabId, navSeq, info)"), "no-site path must never pass record info");
  assert.ok(nav.includes("Logic.isNameNotFoundError(err)"), "resolve/page not-found errors collapse into no-site");
  assert.ok(nav.indexOf("if (info.hasSite)") < nav.indexOf("cacheRecordAvatarIfPresent"), "avatar is cached only when a site exists");
});

// ── Reading View (Settings, Themes, Main Content Selection, Flattening) ──

test("Reading View: settings normalization, 14-40px clamping, themes, fonts, spacing, width, and serialization", () => {
  assert.equal(READING_FONT_SIZE_MIN, 14);
  assert.equal(READING_FONT_SIZE_MAX, 40);
  assert.equal(READING_FONT_SIZE_STEP, 2);

  // Font size clamping covers full 14..40 px range
  assert.equal(clampReadingFontSize(8), 14);
  assert.equal(clampReadingFontSize(14), 14);
  assert.equal(clampReadingFontSize(26), 26);
  assert.equal(clampReadingFontSize(40), 40);
  assert.equal(clampReadingFontSize(99), 40);
  assert.equal(clampReadingFontSize("bad"), DEFAULT_READING_SETTINGS.fontSize);

  // Normalization accepts both camelCase and snake_case (from Rust state.json) and defaults bad inputs
  const fromSnake = normalizeReadingSettings({
    font: "serif",
    font_size: 32,
    line_spacing: "extraWide",
    column_width: "wide",
    theme: "hc_yellow_on_black",
    image_mode: "show",
  });
  assert.deepEqual(fromSnake, {
    font: "serif",
    fontSize: 32,
    lineSpacing: "extraWide",
    columnWidth: "wide",
    theme: "hc_yellow_on_black",
    imageMode: "show",
  });
  assert.deepEqual(serializeReadingSettingsForCore(fromSnake), {
    font: "serif",
    font_size: 32,
    line_spacing: "extraWide",
    column_width: "wide",
    theme: "hc_yellow_on_black",
    image_mode: "show",
  });

  const bogus = normalizeReadingSettings({
    font: "papyrus",
    fontSize: -5,
    lineSpacing: "tiny",
    columnWidth: "infinite",
    theme: "rainbow",
    imageMode: "bogus",
  });
  assert.deepEqual(bogus, DEFAULT_READING_SETTINGS);

  // All 5 required colour themes exist with distinct high-contrast palettes
  assert.deepEqual(
    READING_THEMES.map((t) => t.key),
    ["light", "sepia", "dark", "hc_black_on_yellow", "hc_yellow_on_black"],
  );
  const by = getReadingTheme("hc_black_on_yellow");
  assert.equal(by.fg, "#000000");
  assert.equal(by.bg, "#fff200");
  const yb = getReadingTheme("hc_yellow_on_black");
  assert.equal(yb.bg, "#000000");
  assert.equal(yb.fg, "#ffe600");
  assert.equal(getReadingTheme("unknown").key, "light");

  // Font resolution maps sans/serif/mono cleanly
  assert.equal(resolveReadingFontFamily("sans", "Avenir Next", "Menlo"), "Avenir Next");
  assert.equal(resolveReadingFontFamily("serif", "Avenir Next", "Menlo"), "Georgia");
  assert.equal(resolveReadingFontFamily("mono", "Avenir Next", "Menlo"), "Menlo");
  assert.equal(READING_FONT_PRESETS.length, 3);

  // Line spacing & column width presets and cycling
  assert.equal(getReadingLineSpacing("standard").percent, 160);
  assert.equal(getReadingLineSpacing("extraWide").percent, 220);
  assert.equal(nextReadingPresetKey(READING_LINE_SPACING_PRESETS, "compact"), "standard");
  assert.equal(nextReadingPresetKey(READING_LINE_SPACING_PRESETS, "extraWide"), "compact");
  assert.equal(getReadingWidthPreset("narrow").maxPx, 540);
  assert.equal(getReadingColumnWidthPx("narrow", 1000), 540);
  assert.equal(getReadingColumnWidthPx("wide", 600), 552);
  assert.equal(getReadingColumnWidthPx("full", 1000), 952);
  assert.equal(nextReadingPresetKey(READING_WIDTH_PRESETS, "full"), "narrow");

  // Headings scale cleanly relative to reader font size
  assert.ok(computeReadingHeadingFontSize(20, 1) > computeReadingHeadingFontSize(20, 2));
  assert.ok(computeReadingHeadingFontSize(20, 2) > computeReadingHeadingFontSize(20, 3));
  assert.equal(computeReadingHeadingFontSize(20, 6), 20);
});

test("Reading View: selectReadingRootNode prefers <main>, then single <article>, then <body> stripping chrome", () => {
  // 1. Page with <header>, <nav>, <main>, <footer> (like spec-accessibility.html) picks <main>
  const specLikeDoc = {
    title: "3. Accessibility",
    root: {
      kind: "box",
      tag: "body",
      children: [
        { kind: "box", tag: "header", children: [{ kind: "text", tag: "a", href: "lns://web/", runs: [{ text: "LNS web", href: "lns://web/" }] }] },
        { kind: "box", tag: "nav", children: [{ kind: "text", tag: "a", href: "lns://web/privacy", runs: [{ text: "2. Privacy", href: "lns://web/privacy" }] }] },
        {
          kind: "details",
          tag: "details",
          summary: { kind: "text", tag: "summary", runs: [{ text: "Sections" }] },
          children: [{ kind: "box", tag: "nav", children: [{ kind: "text", tag: "a", href: "lns://web/", runs: [{ text: "Overview", href: "lns://web/" }] }] }],
        },
        {
          kind: "box",
          tag: "main",
          children: [
            { kind: "text", tag: "h1", runs: [{ text: "3. Accessibility" }] },
            { kind: "text", tag: "p", runs: [{ text: "LNS sites are for everyone, including people who use a reading mode." }] },
          ],
        },
        { kind: "box", tag: "footer", children: [{ kind: "text", tag: "p", runs: [{ text: "Footer text" }] }] },
      ],
    },
  };
  const pickedMain = selectReadingRootNode(specLikeDoc);
  assert.equal(pickedMain.source, "main");
  assert.equal(pickedMain.node.tag, "main");

  const blocks = buildReadingBlocks(specLikeDoc);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[0].level, 1);
  assert.equal(blocks[0].text, "3. Accessibility");
  assert.equal(blocks[1].type, "paragraph");
  assert.match(blocks[1].text, /LNS sites are for everyone/);

  // 2. Single <article> without <main> picks <article>
  const articleDoc = {
    title: "Essay",
    root: {
      kind: "box",
      tag: "body",
      children: [
        { kind: "box", tag: "nav", children: [{ kind: "text", tag: "a", href: "lns://blog/", runs: [{ text: "Home", href: "lns://blog/" }] }] },
        {
          kind: "box",
          tag: "article",
          children: [
            { kind: "text", tag: "p", runs: [{ text: "A single long article body that easily clears the content threshold for reading view." }] },
          ],
        },
      ],
    },
  };
  const pickedArt = selectReadingRootNode(articleDoc);
  assert.equal(pickedArt.source, "article");
  // No H1 inside article -> synthetic H1 prepended from doc.title
  const artBlocks = buildReadingBlocks(articleDoc);
  assert.equal(artBlocks[0].type, "heading");
  assert.equal(artBlocks[0].syntheticTitle, true);
  assert.equal(artBlocks[0].text, "Essay");
  assert.equal(artBlocks[1].type, "paragraph");

  // 3. Multiple <article>s (feed) falls back to <body> and strips <nav>/<footer>/<aside>/mobile nav details
  const feedDoc = {
    title: "Blog",
    root: {
      kind: "box",
      tag: "body",
      children: [
        { kind: "box", tag: "nav", children: [{ kind: "text", tag: "a", href: "lns://b/", runs: [{ text: "Nav item", href: "lns://b/" }] }] },
        { kind: "box", tag: "aside", children: [{ kind: "text", tag: "p", runs: [{ text: "Sidebar promo" }] }] },
        { kind: "box", tag: "article", children: [{ kind: "text", tag: "p", runs: [{ text: "First post with plenty of words so it counts as an article." }] }] },
        { kind: "box", tag: "article", children: [{ kind: "text", tag: "p", runs: [{ text: "Second post with plenty of words so it also counts." }] }] },
        { kind: "box", tag: "footer", children: [{ kind: "text", tag: "p", runs: [{ text: "Copyright" }] }] },
      ],
    },
  };
  const pickedFeed = selectReadingRootNode(feedDoc);
  assert.equal(pickedFeed.source, "body");
  assert.equal(pickedFeed.stripChrome, true);
  const feedText = extractReadingBlocksPlainText(buildReadingBlocks(feedDoc));
  assert.ok(feedText.includes("First post") && feedText.includes("Second post"));
  assert.ok(!feedText.includes("Nav item") && !feedText.includes("Sidebar promo") && !feedText.includes("Copyright"));

  // 4. Chrome-only page never becomes blank (falls back to full body)
  const navOnlyDoc = {
    root: {
      kind: "box",
      tag: "body",
      children: [
        { kind: "box", tag: "nav", children: [{ kind: "text", tag: "a", href: "lns://dir/a", runs: [{ text: "Directory Entry A", href: "lns://dir/a" }] }] },
      ],
    },
  };
  const fallbackBlocks = buildReadingBlocks(navOnlyDoc);
  assert.equal(fallbackBlocks.length, 1);
  assert.equal(fallbackBlocks[0].text, "Directory Entry A");
  assert.equal(fallbackBlocks[0].href, "lns://dir/a");
});

test("Reading View: flattens headings, paragraphs, lists, quotes, code, tables to rows, images, details, and links", () => {
  const richDoc = {
    title: "Full Page",
    root: {
      kind: "box",
      tag: "main",
      children: [
        { kind: "text", tag: "h1", runs: [{ text: "Main Title" }] },
        {
          kind: "text",
          tag: "p",
          runs: [
            { text: "Read ", href: null, color: "#ff00ff", font_family: "Comic" },
            { text: "the ", href: "lns://site/guide", font_weight: 700 },
            { text: "guide", href: "lns://site/guide" },
            { text: " with ", href: null },
            { text: "code()", href: null, is_code: true },
            { text: ".", href: null },
          ],
        },
        {
          kind: "box",
          tag: "blockquote",
          children: [{ kind: "text", tag: "p", runs: [{ text: "A memorable quote." }] }],
        },
        {
          kind: "box",
          tag: "ul",
          children: [
            { kind: "box", tag: "li", list_marker: "•", children: [{ kind: "text", tag: "li", runs: [{ text: "First bullet" }] }] },
            {
              kind: "box",
              tag: "li",
              list_marker: "•",
              children: [
                { kind: "text", tag: "p", runs: [{ text: "Parent bullet" }] },
                {
                  kind: "box",
                  tag: "ol",
                  children: [
                    { kind: "box", tag: "li", list_marker: "1.", children: [{ kind: "text", tag: "li", runs: [{ text: "Nested numbered" }] }] },
                  ],
                },
              ],
            },
          ],
        },
        {
          kind: "box",
          tag: "pre",
          children: [{ kind: "text", tag: "pre", runs: [{ text: "fn main() {\n  println!(\"hi\");\n}", is_code: true }] }],
        },
        {
          kind: "table",
          tag: "table",
          aria_label: "Browser Matrix",
          children: [
            {
              kind: "box",
              tag: "tr",
              children: [
                { kind: "box", tag: "th", children: [{ kind: "text", runs: [{ text: "Feature" }] }] },
                { kind: "box", tag: "th", children: [{ kind: "text", runs: [{ text: "Link" }] }] },
              ],
            },
            {
              kind: "box",
              tag: "tr",
              children: [
                { kind: "box", tag: "td", children: [{ kind: "text", runs: [{ text: "Reader" }] }] },
                { kind: "box", tag: "td", children: [{ kind: "text", runs: [{ text: "Docs", href: "lns://site/docs" }] }] },
              ],
            },
          ],
        },
        { kind: "image", tag: "img", alt: "Harbor at dusk", file_url: "file:///cache/harbor.png", natural_width: 640, natural_height: 400 },
        { kind: "image", tag: "img", alt: "" }, // decorative
        { kind: "svg", tag: "svg", alt: null, ops: [{ op: "rect", fill: "#000" }] }, // unlabeled decorative SVG
        { kind: "hr", tag: "hr" },
        {
          kind: "details",
          tag: "details",
          open: false,
          summary: { kind: "text", tag: "summary", runs: [{ text: "More info" }] },
          children: [{ kind: "text", tag: "p", runs: [{ text: "Hidden detail text." }] }],
        },
      ],
    },
  };

  const blocks = buildReadingBlocks(richDoc);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["heading", "paragraph", "quote", "listItem", "listItem", "listItem", "code", "tableRow", "image", "image", "image", "hr", "details"],
  );

  // Paragraph preserves inline links and exposes Accessible.Paragraph
  const para = blocks[1];
  assert.equal(para.links.length, 1);
  assert.equal(para.links[0].href, "lns://site/guide");
  assert.equal(para.links[0].label, "the guide");
  assert.equal(para.a11y.roleKey, "paragraph");

  // Quote block
  assert.equal(blocks[2].type, "quote");
  assert.equal(blocks[2].inQuote, true);
  assert.equal(blocks[2].text, "A memorable quote.");

  // Nested list depths & markers
  assert.equal(blocks[3].marker, "•");
  assert.equal(blocks[3].depth, 0);
  assert.equal(blocks[3].a11y.roleKey, "listItem");
  assert.equal(blocks[4].text, "Parent bullet");
  assert.equal(blocks[4].depth, 0);
  assert.equal(blocks[5].marker, "1.");
  assert.equal(blocks[5].depth, 1);

  // Code preserves newlines & indentation
  assert.equal(blocks[6].text, 'fn main() {\n  println!("hi");\n}');
  assert.equal(blocks[6].a11y.description, "Code block");

  // Table simplified to data row with column headers and working cell link
  const row = blocks[7];
  assert.equal(row.tableName, "Browser Matrix");
  assert.equal(row.cells.length, 2);
  assert.equal(row.cells[0].headerLabel, "Feature");
  assert.equal(row.cells[0].text, "Reader");
  assert.equal(row.cells[0].a11y.name, "Feature: Reader");
  assert.equal(row.cells[1].headerLabel, "Link");
  assert.equal(row.cells[1].href, "lns://site/docs");

  // Images: alt preserved, decorative alt="" and unlabeled svg marked decorative
  assert.equal(blocks[8].displayAlt, "Harbor at dusk");
  assert.equal(blocks[8].decorative, false);
  assert.equal(blocks[8].fileUrl, "file:///cache/harbor.png");
  assert.equal(blocks[8].a11y.roleKey, "graphic");
  assert.equal(blocks[9].decorative, true);
  assert.equal(blocks[10].decorative, true);

  // Details block flattens child blocks
  const det = blocks[12];
  assert.equal(det.summaryText, "More info");
  assert.equal(det.blocks.length, 1);
  assert.equal(det.blocks[0].text, "Hidden detail text.");

  // Plain text extraction & Find in Page count
  const plain = extractReadingBlocksPlainText(blocks);
  assert.ok(plain.includes("Main Title"));
  assert.ok(plain.includes("> A memorable quote."));
  assert.ok(plain.includes("Feature: Reader · Link: Docs"));
  assert.ok(plain.includes("[Image: Harbor at dusk]"));
  assert.equal(countReadingBlocksMatches(blocks, "harbor"), 1);

  // Rich HTML formatting drops page CSS colours (#ff00ff / Comic) and uses reader theme + link highlight
  const hcTheme = getReadingTheme("hc_black_on_yellow");
  const htmlUnfocused = formatReadingRunsHtml(para.runs, {
    theme: hcTheme,
    monoFamily: "Menlo",
    lineHeightPercent: 190,
    focusedLinkIndex: -1,
  });
  assert.ok(!htmlUnfocused.includes("#ff00ff") && !htmlUnfocused.includes("Comic"), "page CSS colors/fonts must be dropped");
  assert.ok(htmlUnfocused.includes("line-height:190%"));
  const htmlFixed = formatReadingRunsHtml(para.runs, { theme: hcTheme, lineHeightPercent: 160, fontSizePx: 20 });
  assert.ok(htmlFixed.includes("line-height:32px;-qt-line-height-type:fixed"), "line spacing is a multiple of the font size, as in CSS");
  assert.ok(htmlUnfocused.includes("color:" + hcTheme.link + ";text-decoration:underline"));

  const htmlFocused = formatReadingRunsHtml(para.runs, {
    theme: hcTheme,
    monoFamily: "Menlo",
    lineHeightPercent: 190,
    focusedLinkIndex: 0,
  });
  assert.equal((htmlFocused.match(/background-color:#000000;color:#ffffff/g) || []).length, 2, "both fragments of grouped link highlighted");

  // extractReadingRunsLinks returns [] when singleHref owns the whole block
  assert.deepEqual(extractReadingRunsLinks([{ text: "Solo", href: "lns://a" }], "lns://a"), []);
});

test("Reading View: deep render trees flatten iteratively and per-tab readingMode persists across tab navigation", () => {
  // 72-level nested render tree does not overflow call stack
  let cur = { kind: "text", tag: "p", runs: [{ text: "Deep reading paragraph" }] };
  for (let d = 0; d < 72; d++) {
    cur = { kind: "box", tag: "div", children: [cur] };
  }
  const deepBlocks = buildReadingBlocks({ root: cur });
  assert.equal(deepBlocks.length, 1);
  assert.equal(deepBlocks[0].text, "Deep reading paragraph");

  // Per-tab readingMode state
  const tabA = createTab(1, { readingMode: true });
  const tabB = createTab(2, {});
  assert.equal(tabA.readingMode, true);
  assert.equal(tabB.readingMode, false);

  const navA = beginTabNavigationState(tabA, parseUrl("lns://site/next"), 2, { history: ["lns://site/next"], historyIdx: 0 });
  assert.equal(navA.readingMode, true, "navigating to a link in a reading-view tab keeps reading view enabled");
});

test("Reading View: Main.qml and ReadingPage.qml wire shortcuts, persistence, selectable text, keyboard focus, and Accessible roles", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const readerQml = fs.readFileSync(path.join(__dirname, "qml/ReadingPage.qml"), "utf8");

  assert.ok(mainQml.includes('sequences: ["Ctrl+Shift+R"]'), "Main.qml must bind Ctrl+Shift+R shortcut");
  assert.ok(mainQml.includes("function toggleReadingMode()"), "Main.qml must define toggleReadingMode");
  assert.ok(mainQml.includes("ReadingPage {"), "Main.qml must instantiate ReadingPage");
  assert.ok(mainQml.includes("reading_view:"), "Main.qml must persist reading_view settings via browser_state_set");
  assert.ok(mainQml.includes("st.reading_view"), "Main.qml must restore reading_view settings from browser_state_get");

  assert.ok(readerQml.includes("TextEdit") && readerQml.includes("readOnly: true") && readerQml.includes("selectByMouse: true"), "ReadingPage.qml must use read-only selectable TextEdit items");
  assert.ok(readerQml.includes("onLinkActivated"), "ReadingPage.qml links must be clickable");
  assert.ok(readerQml.includes("Logic.buildReadingBlocks") && readerQml.includes("Logic.formatReadingRunsHtml"), "ReadingPage.qml must use pure reading view helpers from logic.mjs");
  assert.ok(readerQml.includes("Accessible.Document") && readerQml.includes("Accessible.ToolBar") && readerQml.includes("Accessible.Link") && readerQml.includes("Accessible.Row"), "ReadingPage.qml must expose Accessible roles");
  assert.ok(readerQml.includes("Qt.Key_PageDown") && readerQml.includes("Qt.Key_Home") && readerQml.includes("Qt.Key_End"), "ReadingPage.qml must support keyboard scrolling");
});

test("Reading view leaves visually hidden (sr_only) nodes and runs out, like the main view", () => {
  const doc = {
    title: "T",
    root: {
      kind: "box", tag: "body", children: [
        { kind: "box", tag: "main", children: [
          { kind: "text", tag: "p", sr_only: true, runs: [{ text: "Skip me entirely" }] },
          { kind: "text", tag: "p", runs: [{ text: "Visible " }, { text: "(hidden note)", sr_only: true }, { text: "text" }] },
        ] },
      ],
    },
  };
  const blocks = buildReadingBlocks(doc, {});
  const plain = extractReadingBlocksPlainText(blocks);
  assert.ok(!plain.includes("Skip me entirely"));
  assert.ok(!plain.includes("hidden note"));
  assert.ok(plain.includes("Visible text"));
  const html = formatReadingRunsHtml([{ text: "a" }, { text: "zzhidden", sr_only: true }], {});
  assert.ok(!html.includes("zzhidden"));
});

test("Storage: a refused start (node busy) does not leave the browser waiting forever; it polls until ready", () => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "qml", "Main.qml"), "utf8");
  assert.ok(src.includes("id: storageReadyPollTimer"), "readiness poll timer exists");
  assert.ok(/running: root\.bridgeReady && root\.basecampStorageInstalled && root\.storageBackend === "basecamp" && !root\.basecampStorageReady/.test(src), "poll runs only while Basecamp storage is not ready");
  assert.ok(/if \(accepted === false\) \{\s*basecampStorageStarting = false/.test(src), "start() answering false clears the starting flag");
  assert.ok(src.includes('callCore("storage_module", "start", [], onStartReply, onStartError, 15000)'), "both start paths use the reply handler");
  assert.ok(src.includes("retryActiveTabAfterStorageReady()"), "the still-starting tab reloads once storage is ready");
});

// ── 0.4.9 accessibility: element lang, table column widths, Reduce motion / More contrast ──
test("a11y 0.4.9: text in another language says so in its accessible description", async () => {
  const L = await import("./qml/logic.mjs");
  const fr = L.computeNodeAccessibleInfo({ kind: "text", tag: "p", lang: "fr-CA", runs: [{ text: "Bonjour" }] }, {});
  assert.equal(fr.roleKey, "paragraph");
  assert.equal(fr.name, "Bonjour");
  assert.equal(fr.lang, "fr-CA");
  assert.equal(fr.description, "Language: fr-CA");
  const h = L.computeNodeAccessibleInfo({ kind: "text", tag: "h2", lang: "de", runs: [{ text: "Hallo" }] }, {});
  assert.equal(h.description, "Heading level 2 · Language: de");
  const link = L.computeNodeAccessibleInfo({ kind: "box", tag: "a", href: "lns://x/", lang: "es", aria_label: "Inicio", children: [] }, {});
  assert.equal(link.name, "Inicio", "aria-label names the link");
  assert.ok(link.description.endsWith("Language: es"));
  // Page language (no lang on the node): unchanged description
  const en = L.computeNodeAccessibleInfo({ kind: "text", tag: "p", runs: [{ text: "Hello" }] }, {});
  assert.equal(en.description, "");
  assert.equal(en.lang, "");
  // Unsafe tag or an ignored / role-less node: no language text
  assert.equal(L.nodeLangTag({ lang: "fr\"><img>" }), "");
  assert.equal(L.computeNodeAccessibleInfo({ kind: "box", tag: "div", lang: "fr", children: [] }, {}).description, "");
  assert.equal(L.computeNodeAccessibleInfo({ kind: "image", alt: "", lang: "fr" }, {}).description, "", "decorative image stays silent");
});

test("a11y 0.4.9: aria-label names links, images, disclosures, tables and regions", async () => {
  const L = await import("./qml/logic.mjs");
  assert.equal(L.computeNodeAccessibleInfo({ kind: "text", tag: "a", href: "lns://a/", aria_label: "Home", runs: [{ text: "⌂", href: "lns://a/" }] }, {}).name, "Home");
  assert.equal(L.computeNodeAccessibleInfo({ kind: "image", alt: "x", aria_label: "Logo" }, {}).name, "Logo");
  const det = L.computeNodeAccessibleInfo({ kind: "details", aria_label: "More", summary: { kind: "text", runs: [{ text: "Open" }] } }, {});
  assert.equal(det.roleKey, "button");
  assert.equal(det.name, "More");
  assert.equal(L.computeNodeAccessibleInfo({ kind: "table", aria_label: "Prices", children: [] }, {}).name, "Prices");
  const region = L.computeNodeAccessibleInfo({ kind: "box", tag: "section", aria_label: "Contact", children: [] }, {});
  assert.equal(region.roleKey, "grouping");
  assert.equal(region.name, "Contact");
  assert.equal(L.computeNodeAccessibleInfo({ kind: "box", tag: "nav", aria_label: "Sections", children: [] }, {}).name, "Sections");
});

function tableOf(rows) {
  return {
    kind: "table",
    children: rows.map((r) => ({ kind: "box", tag: "tr", children: r.map(([tag, text]) => ({ kind: "text", tag, runs: [{ text }] })) })),
  };
}

test("a11y 0.4.9: table column widths follow the content, not equal shares", async () => {
  const L = await import("./qml/logic.mjs");
  const t = tableOf([
    [["th", "Day"], ["th", "Notes"]],
    [["td", "Mon"], ["td", "Open from nine to five, closed for lunch between twelve and one, ring the bell"]],
  ]);
  const w = L.computeTableColumnWidths(t, 600, { charPx: 8.8 });
  assert.equal(w.length, 2);
  assert.equal(w[0] + w[1], 600, "fills the table width exactly");
  assert.ok(w[0] >= 3 * 8.8 && w[0] < 100, `short column stays narrow (${w[0]})`);
  assert.ok(w[1] > 450, `long column gets the rest (${w[1]})`);
  // Everything fits on one line: spare width shared in proportion to each column's width
  const wide = L.computeTableColumnWidths(tableOf([[["td", "abcd"], ["td", "abcdefghijklmnop"]]]), 1000, { charPx: 10 });
  assert.equal(wide[0] + wide[1], 1000);
  assert.ok(Math.abs(wide[1] / wide[0] - 4) < 0.1, `ratio follows content (${wide})`);
  // Narrow table: each column keeps at least its longest word when possible
  const narrow = L.computeTableColumnWidths(tableOf([[["td", "Supercalifragilistic"], ["td", "a b c d e f g h i j k l m n o p"]]]), 300, { charPx: 8 });
  assert.ok(narrow[0] >= Math.min(20 * 8, 300 * 0.6) - 1, `longest word kept (${narrow})`);
  assert.equal(narrow[0] + narrow[1], 300);
  // Rows with fewer cells, images, empty tables
  const ragged = L.computeTableColumnWidths({ kind: "table", children: [
    { children: [{ kind: "text", tag: "td", runs: [{ text: "x" }] }] },
    { children: [{ kind: "text", tag: "td", runs: [{ text: "y" }] }, { kind: "box", tag: "td", children: [{ kind: "image", natural_width: 200 }] }] },
  ] }, 500, { charPx: 8 });
  assert.equal(ragged.length, 2);
  assert.ok(ragged[1] >= 200, `image column at least the image width (${ragged})`);
  assert.deepEqual(L.computeTableColumnWidths({ kind: "table", children: [] }, 500, {}), []);
  assert.deepEqual(L.computeTableColumnWidths(null, 500, {}), []);
  assert.deepEqual(L.computeTableColumnWidths(t, 0, {}), []);
  for (const v of L.computeTableColumnWidths(t, 37, { charPx: 9 })) assert.ok(v >= 1 && Number.isInteger(v));
  // The QML table uses the shared widths for every row
  const node = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  assert.ok(node.includes("Logic.computeTableColumnWidths(nodeItem.node, tableCol.width"), "StaticNode computes one width set per table");
  assert.ok(/width: colW\b/.test(node) && node.includes("item.availableWidth = Qt.binding(function() { return colW })"));
});

test("a11y 0.4.9: Reduce motion and More contrast settings reach the page and stop chrome animations", async () => {
  const L = await import("./qml/logic.mjs");
  assert.deepEqual(L.a11yPrefsFromConfig(null), { reduceMotion: false, moreContrast: false }, "off by default");
  assert.deepEqual(L.a11yPrefsFromConfig({ reduce_motion: true, more_contrast: "yes" }), { reduceMotion: true, moreContrast: false });
  assert.equal(L.mediaPrefsParam("light", { reducedMotion: true }), "light;reduced-motion=reduce");
  assert.equal(L.mediaPrefsParam("dark", { contrastMore: true, reducedMotion: true }), "dark;contrast=more;reduced-motion=reduce");
  assert.equal(L.mediaPrefsParam("dark", {}), "dark", "default: no-preference");
  const src = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(src.includes("Logic.mediaPrefsParam(colorSchemeName, { contrastMore: prefersMoreContrast, reducedMotion: reduceMotion })"));
  assert.ok(src.includes("readonly property bool prefersMoreContrast: moreContrastSetting ||"));
  const behaviors = src.match(/Behavior on [A-Za-z]+ \{[^\n]*/g) || [];
  assert.ok(behaviors.length >= 2, "the chrome's animations were found");
  for (const b of behaviors) assert.ok(b.includes("enabled: !root.reduceMotion"), `animation stops with Reduce motion: ${b}`);
  for (const f of ["StaticPage.qml", "StaticNode.qml", "ReadingPage.qml"]) {
    assert.ok(!/Behavior on|Animation \{/.test(fs.readFileSync(path.join(__dirname, "qml", f), "utf8")), `${f} has no animations`);
  }
  assert.ok(src.includes('config_set", [JSON.stringify({ reduce_motion: reduceMotion })]'));
  assert.ok(src.includes('config_set", [JSON.stringify({ more_contrast: moreContrastSetting })]'));
  assert.ok(src.includes("Accessible.name: \"Reduce motion\"") && src.includes("Accessible.name: \"More contrast\""));
});

test("media: size cap clamping, config parsing, formatting, and same-site path enforcement", async () => {
  const L = await import("./qml/logic.mjs");
  assert.equal(L.DEFAULT_MAX_MEDIA_MB, 50);
  assert.equal(L.clampMaxMediaMb(undefined), 50);
  assert.equal(L.clampMaxMediaMb(0), 50);
  assert.equal(L.clampMaxMediaMb(-10), 50);
  assert.equal(L.clampMaxMediaMb(1), 1);
  assert.equal(L.clampMaxMediaMb(250), 250);
  assert.equal(L.clampMaxMediaMb(999), 500);
  assert.equal(L.maxMediaBytesFromMb(50), 50 * 1024 * 1024);
  assert.equal(L.maxMediaMbFromConfig(null), 50);
  assert.equal(L.maxMediaMbFromConfig({ max_media_mb: 120 }), 120);
  assert.equal(L.formatMediaSize(0), "0 B");
  assert.equal(L.formatMediaSize(512), "512 B");
  assert.equal(L.formatMediaSize(1536), "1.5 KB");
  assert.equal(L.formatMediaSize(12.4 * 1024 * 1024), "12.4 MB");
  assert.equal(L.formatMediaTime(0), "0:00");
  assert.equal(L.formatMediaTime(65000), "1:05");
  assert.equal(L.formatMediaTime(3661000), "1:01:01");

  // Same-site path rules: reject external URLs, protocol-relative, cid://, data:, traversal, BiDi
  assert.equal(L.isSameSiteMediaPath("/media/clip.mp4"), true);
  assert.equal(L.isSameSiteMediaPath("/audio/track-01.ogg"), true);
  assert.equal(L.isSameSiteMediaPath("https://example.com/v.mp4"), false);
  assert.equal(L.isSameSiteMediaPath("http://example.com/v.mp4"), false);
  assert.equal(L.isSameSiteMediaPath("//cdn.example.com/v.mp4"), false);
  assert.equal(L.isSameSiteMediaPath("cid://zDvZRwzm123"), false);
  assert.equal(L.isSameSiteMediaPath("data:video/mp4;base64,AAAA"), false);
  assert.equal(L.isSameSiteMediaPath("javascript:alert(1)"), false);
  assert.equal(L.isSameSiteMediaPath("/media/../secret.mp4"), false);
  assert.equal(L.isSameSiteMediaPath("/media/\u202eclip.mp4"), false);
  assert.equal(L.isSameSiteMediaPath("/media/clip.mp4?token=1"), false);

  const okCap = L.checkMediaSizeCap(12 * 1024 * 1024, 50);
  assert.equal(okCap.allowed, true);
  assert.equal(okCap.known, true);
  const overCap = L.checkMediaSizeCap(60 * 1024 * 1024, 50);
  assert.equal(overCap.allowed, false);
  assert.ok(overCap.message.includes("50 MB"));
  const raisedCap = L.checkMediaSizeCap(60 * 1024 * 1024, 100);
  assert.equal(raisedCap.allowed, true);
});

test("media: placeholder metadata, accessibility labels, and caption track selection", async () => {
  const L = await import("./qml/logic.mjs");
  const videoNode = {
    kind: "media",
    tag: "video",
    src_path: "/media/demo.mp4",
    aria_label: "Demo Video",
    alt: "Your browser does not play this video.",
    file_size: 12 * 1024 * 1024,
    media_tracks: [
      { src_path: "/media/fr.vtt", kind: "captions", srclang: "fr", label: "French", default: false },
      { src_path: "/media/en.vtt", kind: "captions", srclang: "en", label: "English", default: true }
    ]
  };
  const defTrack = L.selectDefaultCaptionTrack(videoNode.media_tracks);
  assert.equal(defTrack.src_path, "/media/en.vtt");
  assert.equal(L.selectDefaultCaptionTrack(videoNode).src_path, "/media/en.vtt");
  // Qt hands arrays from a node over as array-like sequences, not real arrays
  const seq = { length: 1, 0: { src_path: "/captions.vtt", kind: "captions", label: "English" } };
  assert.equal(L.selectDefaultCaptionTrack({ media_tracks: seq }).src_path, "/captions.vtt");
  assert.equal(L.selectDefaultCaptionTrack(seq).src_path, "/captions.vtt");

  const idleMeta = L.formatMediaPlaceholderA11y(videoNode, null, 50);
  assert.equal(idleMeta.label, "Demo Video");
  assert.equal(idleMeta.sizeText, "12.0 MB");
  assert.equal(idleMeta.factsText, "12.0 MB");
  assert.equal(idleMeta.canPlay, true);
  assert.equal(idleMeta.blocked, false);
  assert.equal(idleMeta.overCap, false);
  assert.equal(idleMeta.playButtonName, "Play video Demo Video in your computer's player, 12.0 MB");
  assert.equal(idleMeta.playButtonText, "▶ Play video");
  assert.equal(idleMeta.statusDescription, "Play opens the verified file in your computer's player.");

  // The fallback text inside <video> is not a title; the file name is.
  const unnamed = L.formatMediaPlaceholderA11y({ kind: "media", tag: "video", src_path: "/app.mp4", alt: "Your browser does not play this video." }, null, 50);
  assert.equal(unnamed.label, "app.mp4");
  assert.equal(unnamed.factsText, "Size checked when you press Play (limit 50 MB)");

  // States after Play: checking (button says so at once), opening, opened (with duration), error
  const loading = L.formatMediaPlaceholderA11y(videoNode, { status: "loading" }, 50);
  assert.equal(loading.playButtonText, "Checking…");
  assert.ok(loading.statusDescription.includes("SHA-256"));
  const opened = L.formatMediaPlaceholderA11y(videoNode, { status: "opened", size: 1195446, durationMs: 44000 }, 50);
  assert.equal(opened.factsText, "0:44 · 1.1 MB");
  assert.equal(opened.playButtonText, "▶ Play again");
  assert.equal(opened.statusDescription, "Opened in your computer's player. The file matched its SHA-256 hash.");
  const failed = L.formatMediaPlaceholderA11y(videoNode, { status: "error", error: "SHA-256 mismatch\u202e" }, 50);
  assert.equal(failed.playButtonText, "Try again");
  assert.ok(!failed.statusDescription.includes("\u202e"), "error text is cleaned");

  const overMeta = L.formatMediaPlaceholderA11y(
    Object.assign({}, videoNode, { file_size: 75 * 1024 * 1024 }),
    null,
    50
  );
  assert.equal(overMeta.overCap, true);
  assert.equal(overMeta.canPlay, false);

  const blockedMeta = L.formatMediaPlaceholderA11y({
    kind: "media",
    tag: "video",
    src_path: "",
    media_refusal_reason: "External URL refused"
  }, null, 50);
  assert.equal(blockedMeta.blocked, true);
  assert.equal(blockedMeta.canPlay, false);
  assert.equal(blockedMeta.statusDescription, "External URL refused");
});

test("media: WebVTT caption parsing, sanitization, and active cue lookup", async () => {
  const L = await import("./qml/logic.mjs");
  assert.equal(L.parseWebVttTimestamp("00:01:02.500"), 62500);
  assert.equal(L.parseWebVttTimestamp("02:15.250"), 135250);
  assert.equal(L.parseWebVttTimestamp("00:75.000"), -1);

  const sampleVtt = "\uFEFFWEBVTT - Demo\r\n\r\n" +
    "NOTE ignored comment\r\n\r\n" +
    "STYLE\r\n::cue { color: red; }\r\n\r\n" +
    "1\r\n00:00.500 --> 00:03.000 align:center\r\n<v Alice>Hello &amp; <b>welcome</b>!\r\n\r\n" +
    "00:00:04.000 --> 00:00:07.500\r\nLine 1\u202e\r\nLine 2\r\n";

  const parsed = L.parseWebVtt(sampleVtt);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.cues.length, 2);
  assert.equal(parsed.cues[0].startMs, 500);
  assert.equal(parsed.cues[0].endMs, 3000);
  assert.equal(parsed.cues[0].text, "Hello & welcome!");
  assert.equal(parsed.cues[1].text, "Line 1\nLine 2");

  const asText = L.captionsAsText(sampleVtt);
  assert.equal(asText.ok, true);
  assert.equal(asText.cueCount, 2);
  assert.equal(asText.text, "0:00 – 0:03  Hello & welcome!\n0:04 – 0:07  Line 1 Line 2");
  assert.equal(L.captionsAsText("<html>not captions</html>").ok, false);

  assert.equal(L.parseWebVtt("not a vtt file").ok, false);
  assert.equal(L.parseWebVtt("WEBVTT\n\n" + "a".repeat(L.MAX_VTT_BYTES + 10)).ok, false);
});

test("media: static doc poster patching, manifest size enrichment, reading view, and fetch registry", async () => {
  const L = await import("./qml/logic.mjs");
  const doc = {
    root: {
      kind: "box",
      tag: "main",
      children: [
        {
          kind: "media",
          tag: "video",
          src_path: "/media/clip.mp4",
          poster_path: "/media/poster.jpg",
          aria_label: "Clip Title",
          style: {}
        }
      ]
    }
  };
  const enriched = L.enrichStaticDocMediaSizes(doc, {
    files: {
      "/media/clip.mp4": { cid: "z1", sha256: "a".repeat(64), size: 5242880 }
    }
  });
  assert.equal(enriched.root.children[0].file_size, 5242880);

  const patched = L.patchStaticDocAssets(enriched, { "/media/poster.jpg": { file_url: "file:///tmp/poster.jpg" } }, {});
  assert.equal(patched.root.children[0].poster_file_url, "file:///tmp/poster.jpg");
  assert.ok(L.extractNodePlainText(patched.root.children[0], 200).includes("Clip Title"));

  const reg = L.createMediaFetchRegistry();
  L.registerActiveMediaFetch(reg, { mediaId: "m1", sessionId: "s1", cid: "cid1", startedAt: 1000 });
  assert.equal(L.hasActiveMediaFetches(reg), true);
  const hit = L.takeMatchingActiveMediaFetch(reg, "s1");
  assert.equal(hit.mediaId, "m1");
  assert.equal(L.hasActiveMediaFetches(reg), false);

  L.registerActiveMediaFetch(reg, { mediaId: "m2", sessionId: "s2", cid: "cid2", startedAt: 1000 });
  const expired = L.sweepExpiredMediaFetches(reg, 1000 + L.STAGED_MEDIA_TIMEOUT_MS + 1, L.STAGED_MEDIA_TIMEOUT_MS);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].mediaId, "m2");
});

test("media QML invariants: system player only, no autoplay, no animations, accessible controls, cleanup on exit", () => {
  const qmlDir = path.join(__dirname, "qml");
  const blockSrc = fs.readFileSync(path.join(qmlDir, "MediaBlock.qml"), "utf8");
  const nodeSrc = fs.readFileSync(path.join(qmlDir, "StaticNode.qml"), "utf8");
  const pageSrc = fs.readFileSync(path.join(qmlDir, "StaticPage.qml"), "utf8");
  const mainSrc = fs.readFileSync(path.join(qmlDir, "Main.qml"), "utf8");

  // Basecamp ships no Qt Multimedia: no QML file may use it; the system player plays the file.
  assert.ok(!fs.existsSync(path.join(qmlDir, "MediaPlayerView.qml")), "no in-page player");
  for (const f of fs.readdirSync(qmlDir)) {
    if (!/\.(qml|mjs)$/.test(f)) continue;
    const src = fs.readFileSync(path.join(qmlDir, f), "utf8");
    assert.ok(!/QtMultimedia|MediaPlayer \{|VideoOutput|AudioOutput/.test(src), f + " uses no Qt Multimedia");
    assert.ok(!src.includes("Qt.openUrlExternally"), f + " never opens URLs itself (the core does)");
  }
  assert.ok(mainSrc.includes('"open_verified_media", [token]'), "QML opens by token through the core");
  assert.ok(!/(^|[^_])file_url|fileUrl/.test(blockSrc), "the card never sees a media file path (only the poster image)");

  // Never starts by itself, no animations (Reduce motion), accessible buttons
  assert.ok(!/Behavior on|Animation \{|autoplay|autoPlay/i.test(blockSrc.replace(/`autoplay` is\s+\/\/ ignored|`autoplay` is ignored/g, "")), "MediaBlock.qml: no autoplay, no animations");
  assert.ok(blockSrc.includes("Accessible.name: mediaCard.meta.playButtonName"));
  assert.ok(blockSrc.includes('Accessible.name: "Captions for " + mediaCard.meta.label'));
  assert.ok(/Text \{[\s\S]*?textFormat: Text\.PlainText/.test(blockSrc));
  assert.ok(!blockSrc.includes("Text.RichText") && !blockSrc.includes("Text.StyledText"), "site text is plain text only");

  // Wiring; copies are deleted on exit, not on navigation (the player may still have one open)
  assert.ok(nodeSrc.includes('nodeItem.kind === "media"') && nodeSrc.includes("MediaBlock.qml"));
  assert.ok(pageSrc.includes("signal mediaPlayRequested(") && pageSrc.includes("signal mediaCaptionsRequested(") && pageSrc.includes("property int maxMediaMb"));
  const destruction = mainSrc.slice(mainSrc.indexOf("Component.onDestruction: {"), mainSrc.indexOf("Component.onDestruction: {") + 200);
  assert.ok(destruction.includes("cleanupMediaTempFiles()"), "Main.qml deletes checked copies when the browser closes");
  const resetFn = mainSrc.slice(mainSrc.indexOf("function resetActiveNavigationState("), mainSrc.indexOf("function abortAllPendingSaves("));
  assert.ok(!resetFn.includes("cleanupMediaTempFiles"), "navigation does not delete a copy the player may have open");
  assert.ok(mainSrc.includes('text: "Media size limit"') && mainSrc.includes("max_media_mb"), "Settings exposes configurable media size cap");
  assert.ok(mainSrc.includes("TextEdit {") && mainSrc.includes("textFormat: TextEdit.PlainText"), "captions are shown as plain text");
});

test("gateway https links to LNS sites open inside as lns:// (Jef, 2026-11-28)", () => {
  const cases = {
    "https://vest.lnsweb.online/": "lns://vest",
    "https://vest.lnsweb.online": "lns://vest",
    "https://Vest.nameswallet.app/docs/start.html#top": "lns://vest/docs/start.html#top",
    "https://tokens.nameswallet.app/browser/?ref=x": "lns://tokens/browser/",
  };
  for (const [url, lns] of Object.entries(cases)) {
    assert.equal(gatewayLinkToLns(url), lns, url);
    assert.equal(addressInput(url), lns, url);
  }
  for (const url of [
    "https://lez.nameswallet.app/",
    "https://www.nameswallet.app/",
    "https://abuse.lnsweb.online/",
    "https://nameswallet.app/apps/",
    "https://lnsweb.online/",
    "https://a.b.lnsweb.online/",
    "https://evil-lnsweb.online/",
    "https://vest.lnsweb.online.evil.com/",
    "https://vest.lnsweb.online:8443/",
    "https://user@vest.lnsweb.online/",
    "https://vest.lnsweb.online/.lns/raw/zDvZRwzkxAgm61SbYoYUPYc2MdbqKWMQVjiyftVC8aCeTVGrN4mr",
    "https://xn--80ak6aa92e.lnsweb.online/",
    "https://blog--alice.lnsweb.online/",
    "https://bad_name.lnsweb.online/",
    "http://vest.lnsweb.online/",
    "https://github.com/jefdiesel",
    "lns://vest",
  ]) {
    assert.equal(gatewayLinkToLns(url), "", url);
    assert.equal(addressInput(url), url, url);
  }
  assert.equal(addressInput("alice"), "alice");
});


test("0.4.11 fetch route: private (Mix) first, labelled direct fallback, Only fetch privately", () => {
  const now = 1_000_000;
  // Unknown Mix state: probe. Known down: direct, or refuse when private only. HTTP backend: always direct.
  assert.equal(decideFetchRoute({ downUntil: 0 }, now, false, "basecamp"), "probe");
  assert.equal(decideFetchRoute({ downUntil: 0 }, now, true, "basecamp"), "probe");
  assert.equal(decideFetchRoute({ downUntil: now + 1 }, now, false, "basecamp"), "direct");
  assert.equal(decideFetchRoute({ downUntil: now + 1 }, now, true, "basecamp"), "refuse");
  assert.equal(decideFetchRoute({ downUntil: now - 1 }, now, false, "basecamp"), "probe", "re-probe after the memory expires");
  assert.equal(decideFetchRoute(null, now, false, "http"), "direct");
  assert.equal(decideFetchRoute(null, now, true, "http"), "refuse");

  assert.equal(routeAfterProbe(true, false), "private");
  assert.equal(routeAfterProbe(true, true), "private");
  assert.equal(routeAfterProbe(false, false), "direct");
  assert.equal(routeAfterProbe(false, true), "refuse");

  const down = nextMixState({ downUntil: 0, lastOkAt: 5 }, false, now);
  assert.equal(down.downUntil, now + MIX_DOWN_REMEMBER_MS);
  assert.equal(nextMixState(down, true, now + 10).downUntil, 0);
  assert.ok(MIX_PROBE_TIMEOUT_MS >= 3000 && MIX_PROBE_TIMEOUT_MS <= 15000, "a short probe");
  assert.ok(DIRECT_MANIFEST_TIMEOUT_MS >= 200000, "long enough for stock Storage's ~3 min direct lookup");

  // Sticky per navigation: one direct file makes the page direct.
  assert.equal(mergeFetchRoute("", "private"), "private");
  assert.equal(mergeFetchRoute("private", "direct"), "direct");
  assert.equal(mergeFetchRoute("direct", "private"), "direct");
  assert.equal(mergeFetchRoute("", ""), "");
  assert.equal(mergeFetchRoute("private", undefined), "private");

  // The exact label (badge, accessible name, inspector).
  assert.equal(FETCHED_DIRECTLY_TEXT, "Fetched directly: connected peers can see which site you opened");
  const directTab = { url: "lns://web", kind: "lns", verified: true, staticDoc: {}, fetchRoute: "direct", mode: "manifest" };
  assert.deepEqual(formatBadgeState(directTab, false), { visible: true, verified: true, direct: true, label: "✓ DIRECT" });
  assert.deepEqual(formatBadgeState(directTab, true), { visible: true, verified: true, direct: true, label: "✓ VERIFIED · DIRECT" });
  const a11y = formatBadgeAccessibleInfo(formatBadgeState(directTab, false), directTab);
  assert.equal(a11y.name, "Verified, fetched directly");
  assert.ok(a11y.description.includes(FETCHED_DIRECTLY_TEXT));
  const det = formatFetchRouteDetails(directTab);
  assert.equal(det.visible, true);
  assert.equal(det.text, FETCHED_DIRECTLY_TEXT);
  assert.ok(det.detail.includes("Only fetch privately (Mix)"));
  const privTab = Object.assign({}, directTab, { fetchRoute: "private" });
  assert.deepEqual(formatBadgeState(privTab, false), { visible: true, verified: true, label: "✓" });
  assert.equal(formatFetchRouteDetails(privTab).text, "Fetched privately: through Mix, or from this computer's own Storage node");
  // Nothing fetched (cache only) or an on-chain page: no route line, no DIRECT badge.
  assert.equal(formatFetchRouteDetails(Object.assign({}, directTab, { fetchRoute: "" })).visible, false);
  const onChain = Object.assign({}, directTab, { mode: "onchain-page", onChainVerified: true });
  assert.equal(formatBadgeState(onChain, true).label, "✓ ON CHAIN");

  // A new navigation resets the route.
  const nav = beginTabNavigationState(directTab, parseUrl("lns://other"), 2, { history: [], historyIdx: -1 });
  assert.equal(nav.fetchRoute, "");

  // "Private route unavailable" is final (no retry ladder) and never a route failure to fall back from.
  const refusal = formatPrivateRouteUnavailable();
  assert.ok(refusal.startsWith("Private route unavailable"));
  assert.equal(isNonRetryableStorageError(refusal), true);
  assert.equal(isNonRetryableStorageError("storage_module.downloadChunks refused: Private route unavailable: x"), true);
  assert.equal(isRouteFailureDetail(refusal), false);
  assert.equal(isRouteFailureDetail("SHA-256 mismatch on staged download"), false);
  assert.equal(isRouteFailureDetail("storage_module.downloadToUrl refused: Failed to start download."), true);
  assert.equal(isRouteFailureDetail("timed out waiting for Logos Storage peers"), true);

  assert.equal(privateOnlyFromConfig({ private_only: true }), true);
  assert.equal(privateOnlyFromConfig({ private_only: "true" }), false);
  assert.equal(privateOnlyFromConfig(null), false, "off by default");
});

test("0.4.11 fetch route wiring in Main.qml", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  // The probe is the asynchronous private manifest fetch, answered by storageDownloadManifestDone.
  assert.ok(mainQml.includes('"storage_download_manifest", [key, "true", "false"]'));
  assert.ok(mainQml.includes('logos.onModuleEvent("storage_module", "storageDownloadManifestDone")'));
  assert.ok(mainQml.includes('if (eventName === "storageDownloadManifestDone")'));
  // Every Storage path goes through the route decision and passes its isPrivate explicitly.
  assert.equal((mainQml.match(/withStorageRoute\(/g) || []).length, 5, "definition + page/asset + media + captions + saves");
  assert.ok(mainQml.includes('"fetch_verified_media", [entry.cid, entry.sha256, kind, String(knownSize), route === "private" ? "true" : "false"]'));
  assert.ok(mainQml.includes('"fetch_verified_media", [entry.cid, entry.sha256, "captions", String(entry.size || 0), route === "private" ? "true" : "false"]'));
  assert.ok(mainQml.includes('"download_verified_file", [String(cid || ""), String(pinnedSha256 || ""), String(filename || ""), route === "private" ? "true" : "false"]'));
  // Fallback never happens with Only fetch privately on.
  assert.ok(mainQml.includes('if (!dl || dl.route !== "private" || privateOnlyFetch) return false'));
  // A cancelled private attempt's late failure can't end the direct fetch that replaced it.
  assert.ok(mainQml.includes('if (!payload.success && sid && root.takeIgnoredDoneFailure(sid)) return'));
  // The setting, saved through the core, with an accessible checkbox.
  assert.ok(mainQml.includes('JSON.stringify({ private_only: privateOnlyFetch })'));
  assert.ok(mainQml.includes('Accessible.name: "Only fetch privately (Mix)"'));
  assert.ok(mainQml.includes("privateOnlyFetch = Logic.privateOnlyFromConfig(cfg)"));
  // The inspector line and the badge width for the DIRECT label.
  assert.ok(mainQml.includes("text: root.activeFetchRoute.text"));
  assert.ok(mainQml.includes("!big && !root.activeBadge.direct && (root.narrowToolbar || !root.activeBadge.lezChunk)"), "DIRECT keeps its label, even in a narrow window");
  assert.ok(mainQml.includes("implicitWidth: small ? px(20) : verTxt.implicitWidth + px(14)"));
  // Direct: an asynchronous direct manifest lookup first (stock Storage takes ~3 min), coalesced per CID,
  // and a late failure of an abandoned private probe is not taken for the direct answer.
  assert.ok(mainQml.includes('"storage_download_manifest", [key, "false", "false"]'));
  assert.ok(mainQml.includes("var a = Logic.attributeManifestEvent(manifestLedger, cid, ok, detail)"));
  assert.ok(mainQml.includes("fetchDirectManifest(cid, function(ok, detail) {"));
  // A background update carries its route into the fresh navigation.
  assert.ok(mainQml.includes('fetchRoute: String(bg.fetchRoute || "")'));
});


test("0.4.13 manifest answers are matched to their request (replay of Jef's 0.4.12 log)", () => {
  const MIXFAIL = "Failed to fetch manifest: Failed to fetch manifest zDvZRwzm1g8Zx5mUnQXiE7qqtDceEbJBdw4ECXwZNNS4B6gFX6eK after 10 attempts: All Mix lookup proxies failed (candidates=4)";
  assert.equal(isMixRouteDetail(MIXFAIL), true);
  assert.equal(isMixRouteDetail("MixProtocol is not ready, multiAddr=/ip4/0.0.0.0/tcp/0"), true);
  assert.equal(isMixRouteDetail("Mix transport is not enabled"), true);
  assert.equal(isMixRouteDetail("Error finding providers for block zDvMixab: Timeout exceeded!"), false, "'Mix' inside a CID is not the Mix route");
  assert.equal(isMixRouteDetail("Failed to fetch manifest zDv after 10 attempts: Block not found"), false);

  // Lines 305-422: probe for B (gFX6eK) cascaded down at 8 s; direct lookup of B started; then
  // Storage's own Mix request for B failed (16:37:00), then the direct one succeeded.
  const L = createManifestLedger();
  const B = "zDvZRwzm1g8Zx5mUnQXiE7qqtDceEbJBdw4ECXwZNNS4B6gFX6eK";
  noteManifestRequest(L, B, true);   // private probe
  noteManifestRequest(L, B, false);  // direct lookup after the probe gave up
  const late = attributeManifestEvent(L, B, false, MIXFAIL);
  assert.equal(late.target, "private", "0.4.12 took this for the direct answer ('direct manifest not found ... All Mix lookup proxies failed')");
  assert.equal(late.mixDown, true);
  const found = attributeManifestEvent(L, B, true, "");
  assert.equal(found.target, "direct");
  assert.equal(found.mixUp, false, "0.4.12 took this for 'private route (Mix) answered' and paid the 8 s probe again");
  assert.equal(attributeManifestEvent(L, B, true, "").target, "none", "nothing left open");

  // A success while both are open is the direct answer; the probe is then inconclusive.
  const L2 = createManifestLedger();
  noteManifestRequest(L2, "zC", true);
  noteManifestRequest(L2, "zC", false);
  const both = attributeManifestEvent(L2, "zC", true, "");
  assert.equal(both.target, "direct");
  assert.equal(both.settleProbeInconclusive, true);
  // The probe's own later answer: never "Mix answered" for a CID that was asked for directly.
  const after = attributeManifestEvent(L2, "zC", true, "");
  assert.equal(after.target, "private");
  assert.equal(after.mixUp, false);
  assert.equal(after.settleProbeInconclusive, true);

  // A clean private answer (nothing asked directly) does count as Mix working.
  const L3 = createManifestLedger();
  noteManifestRequest(L3, "zD", true);
  const ans = attributeManifestEvent(L3, "zD", true, "");
  assert.equal(ans.target, "private");
  assert.equal(ans.mixUp, true);
  // A direct failure that is not about Mix ends the direct lookup.
  noteManifestRequest(L3, "zE", false);
  const dfail = attributeManifestEvent(L3, "zE", false, "Error finding providers for block zE: Timeout exceeded!");
  assert.equal(dfail.target, "direct");
  assert.equal(dfail.mixDown, false);
  // A request Storage refused to start is taken back.
  noteManifestRequest(L3, "zF", true);
  dropManifestRequest(L3, "zF", true);
  assert.equal(attributeManifestEvent(L3, "zF", false, MIXFAIL).target, "none");

  // Background check verdicts.
  assert.equal(backgroundProbeVerdict(false, MIXFAIL), "down");
  assert.equal(backgroundProbeVerdict(false, "Failed to fetch manifest zX after 10 attempts: Block not found"), "up");
  assert.equal(backgroundProbeVerdict(true, ""), "up");

  // Mix down is remembered for the session and re-checked in the background.
  const now = 5_000_000;
  const down = nextMixState({ downUntil: 0, lastOkAt: 0 }, false, now);
  assert.equal(decideFetchRoute(down, now + 60 * 60 * 1000, false, "basecamp"), "direct", "still direct an hour later");
  assert.ok(MIX_REPROBE_MS >= 60000 && MIX_REPROBE_MS <= 15 * 60000);
  assert.ok(MIX_BG_PROBE_MAX_MS >= 90 * 60000, "a check stays open until Storage answers (~1 h when the relays time out)");
  const mq = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mq.includes("if (bgMixProbe && Date.now() - bgMixProbe.startedAt < Logic.MIX_BG_PROBE_MAX_MS) return"));
});

test("0.4.13 background Mix check uses a made-up manifest CID (base58 without BigInt)", () => {
  const raw = base58Decode(PROBE_CID_TEMPLATE.slice(1));
  assert.ok(raw && raw.length === 38);
  assert.equal("z" + base58Encode(raw), PROBE_CID_TEMPLATE, "round trip");
  assert.equal(base58Encode([0, 0, 1]), "112");
  assert.deepEqual(base58Decode("112"), [0, 0, 1]);
  assert.equal(base58Decode("0OIl"), null, "not base58");
  const rnd = Array.from({ length: 32 }, (_, i) => (i * 97 + 13) & 255);
  const cid = makeProbeCid(rnd);
  assert.ok(/^zDv[1-9A-HJ-NP-Za-km-z]+$/.test(cid), cid);
  assert.notEqual(cid, PROBE_CID_TEMPLATE);
  const dec = base58Decode(cid.slice(1));
  assert.deepEqual(dec.slice(0, 6), raw.slice(0, 6), "same CID header (version, manifest codec, hash type)");
  assert.deepEqual(dec.slice(6), rnd, "random digest");
  assert.equal(makeProbeCid([1, 2, 3]), "", "needs 32 random bytes");
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes("var cid = Logic.makeProbeCid(rnd)"));
  assert.ok(mainQml.includes("running: root.basecampStorageReady && root.storageBackend === \"basecamp\" && root.mixRouteState.downUntil > 0"));
});

test("0.4.13 live loading stages: which step, which file, how long, how many bytes", () => {
  assert.equal(formatLoadStage({ step: "resolve", name: "lns://web", startedAt: 1000 }, 3400), "Looking up lns://web on the chain… (2 s)");
  assert.equal(formatLoadStage({ step: "mix", file: "privacy/index.html", startedAt: 1000 }, 9000), "Trying the private route (Mix) for privacy/index.html… (8 s)");
  assert.equal(formatLoadStage({ step: "find", file: "privacy/index.html", startedAt: 1000 }, 13000), "Finding privacy/index.html directly… (12 s)");
  assert.equal(formatLoadStage({ step: "find", file: "x", startedAt: 1000 }, 1000 + 125000), "Finding x directly… (2 min 5 s)");
  assert.equal(formatLoadStage({ step: "download", file: "the video", bytes: 400 * 1024, total: 1200 * 1024 }), "Downloading the video: 0.4 of 1.2 MB");
  assert.equal(formatLoadStage({ step: "download", file: "index.html", bytes: 12 * 1024, total: 40 * 1024 }), "Downloading index.html: 12 of 40 KB");
  assert.equal(formatLoadStage({ step: "download", file: "index.html", startedAt: 1000 }, 2000), "Downloading index.html… (1 s)");
  assert.equal(formatLoadStage({ step: "check", file: "the video" }), "Checking the video (SHA-256)…");
  assert.equal(formatLoadStage(null), "");
  assert.equal(formatByteProgress(0, 0), "0 B");
  assert.equal(formatByteProgress(50, 50), "50 of 50 B");
  assert.equal(loadStageFileLabel("/privacy/index.html", "page"), "privacy/index.html");
  assert.equal(loadStageFileLabel("/privacy", "links_dir"), "the privacy/ folder list");
  assert.equal(loadStageFileLabel("/", "links_dir"), "the site's folder list");
  assert.equal(loadStageFileLabel("/", "page"), "index.html");
  assert.equal(loadStageFileLabel("/a‮.html", "page"), "a.html", "BiDi stripped");
  assert.equal(formatNotFoundOnNetwork(180000), "Couldn't find this file on the network after 3 min.");
  assert.equal(formatNotFoundOnNetwork(45000), "Couldn't find this file on the network after 45 s.");

  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes("text: Logic.formatLoadStage(root.activeTab ? root.activeTab.loadStage : null, root.fetchClock)"));
  assert.ok(mainQml.includes('setLoadStage(tabId, navSeq, { step: "resolve", name: "lns://" + parsed.name })'));
  assert.ok(mainQml.includes('if (dl.stageFile) setLoadStage(tabId, navSeq, { step: step, file: dl.stageFile })'));
  assert.ok(mainQml.includes("Logic.formatNotFoundOnNetwork(now - w.startedAt)"));
});

test("0.4.13 media card: stages, real byte progress, Cancel stops the attempt", async () => {
  const L = await import("./qml/logic.mjs");
  const node = { kind: "media", tag: "video", src_path: "/app.mp4", file_size: 1195446 };
  const mix = L.formatMediaPlaceholderA11y(node, { status: "loading", stage: "mix", stageStartedAt: 1000 }, 50, 4000);
  assert.equal(mix.playButtonText, "Trying Mix…");
  assert.equal(mix.statusDescription, "Trying the private route (Mix) for the video… (3 s)");
  const find = L.formatMediaPlaceholderA11y(node, { status: "loading", stage: "find", stageStartedAt: 1000 }, 50, 9000);
  assert.equal(find.playButtonText, "Finding…");
  assert.equal(find.statusDescription, "Finding the video directly… (8 s)");
  const dl = L.formatMediaPlaceholderA11y(node, { status: "loading", stage: "download", bytes: 400 * 1024, total: 1200 * 1024 }, 50, 0);
  assert.equal(dl.playButtonText, "Downloading 33%");
  assert.equal(dl.statusDescription, "Downloading the video: 0.4 of 1.2 MB");
  assert.ok(Math.abs(dl.progress - 1 / 3) < 1e-9);
  const chk = L.formatMediaPlaceholderA11y(node, { status: "loading", stage: "check" }, 50, 0);
  assert.equal(chk.playButtonText, "Checking…");
  assert.equal(chk.statusDescription, "Checking the video (SHA-256)…");
  assert.equal(chk.progress, -1);
  assert.equal(mediaProgressFraction({ bytes: 5, total: 0 }), -1);
  assert.equal(mediaProgressFraction({ bytes: 50, total: 10 }), 1);
  assert.equal(anyMediaStateLoading({ "/a": { status: "opened" } }), false);
  assert.equal(anyMediaStateLoading({ "/a": { status: "loading" } }), true);
  const reg = { byId: Object.create(null) };
  reg.byId.m1 = { mediaId: "m1", sessionId: "s1" };
  assert.equal(findActiveMediaFetchBySession(reg, "s1").mediaId, "m1");
  assert.equal(findActiveMediaFetchBySession(reg, "s2"), null);

  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(mainQml.includes('if (progSid && payload.bytes !== undefined && root.noteMediaProgress(progSid, Number(payload.bytes || 0), Number(payload.total || 0))) return'));
  assert.ok(mainQml.includes("mediaAttempts[srcPath] = Number(mediaAttempts[srcPath] || 0) + 1"));
  const block = fs.readFileSync(path.join(__dirname, "qml/MediaBlock.qml"), "utf8");
  assert.ok(block.includes("Accessible.role: Accessible.ProgressBar"));
  assert.ok(!/NumberAnimation|Behavior on|SequentialAnimation/.test(block), "no animation in the media card");
});

test("0.4.13 prewarm: only while fetching directly, pages + stylesheets + media manifests + folder lists", () => {
  const now = 1000;
  const down = { downUntil: now + 10, lastOkAt: 0 };
  assert.equal(shouldPrewarm(down, now, false, "basecamp"), true);
  assert.equal(shouldPrewarm(down, now, true, "basecamp"), false, "never with Only fetch privately");
  assert.equal(shouldPrewarm({ downUntil: 0 }, now, false, "basecamp"), false, "never while Mix may work");
  assert.equal(shouldPrewarm(down, now, false, "http"), false);
  const sha = "a".repeat(64);
  const sel = selectPrewarmEntries({ entries: [
    { name: "index.html", kind: "file", cid: "z1", sha256: sha },
    { name: "style.css", kind: "file", cid: "z2", sha256: sha },
    { name: "clip.mp4", kind: "file", cid: "z3", sha256: sha },
    { name: "privacy", kind: "dir", cid: "z4", sha256: sha },
    { name: "nosha.html", kind: "file", cid: "z5", sha256: "" },
  ] });
  assert.deepEqual(sel.files.map(e => e.cid), ["z1", "z2", "z3"], "pages, stylesheets, media manifests");
  assert.deepEqual(sel.dirs.map(e => e.cid), ["z4"]);
});

test("0.5.2 lez-chunk: unified CID record parsing, badge, page info, image patching, downloads, and Main.qml wiring", async () => {
  const L = await import("./qml/logic.mjs");
  const handle = "5ea980077776c210f5678c42457751b8c3a1e9543d37c67d843736fbded38155";
  const expectedCid = L.cidFromLezChunkHash(handle);
  assert.ok(expectedCid.startsWith("z"));
  assert.equal(L.lezChunkHashFromCid(expectedCid), handle);
  const rootHex = "9f0a7ea74c76e07fb3fb55f549aa82c23d0b1b31fff7d608f64f105979ce6ea3";
  const prog = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";

  // 1. extractSiteInfo maps legacy `chunk` and `lezchunk:` into canonical `cid` (no hasChunk/chunkHandle special path)
  const infoOk = L.extractSiteInfo({ texts: { chunk: handle.toUpperCase(), "chunk.program": prog } }, "demo");
  assert.equal(infoOk.hasSite, true);
  assert.equal(infoOk.cid, expectedCid);
  assert.equal(infoOk.chunkProgram, prog);
  assert.equal(infoOk.chunkError, "");
  assert.equal("hasChunk" in infoOk, false);
  assert.equal("chunkHandle" in infoOk, false);

  const infoScheme = L.extractSiteInfo({ texts: { cid: "lezchunk:" + handle } }, "demo");
  assert.equal(infoScheme.hasSite, true);
  assert.equal(infoScheme.cid, expectedCid);

  const infoBadHandle = L.extractSiteInfo({ texts: { chunk: "not-hex" } }, "demo");
  assert.equal(infoBadHandle.hasSite, false);
  assert.equal(infoBadHandle.cid, "");
  assert.ok(infoBadHandle.chunkError.length > 0);

  const infoBadProg = L.extractSiteInfo({ texts: { chunk: handle, "chunk.program": "bad!prog" } }, "demo");
  assert.equal(infoBadProg.hasSite, false);
  assert.equal(infoBadProg.cid, "");
  assert.ok(infoBadProg.chunkError.length > 0);

  const infoBadPin = L.extractSiteInfo({ texts: { cid: expectedCid, "cid.sha256": "not-a-sha" } }, "demo");
  assert.equal(infoBadPin.hasSite, false);
  assert.equal(infoBadPin.cid, "");
  assert.ok(infoBadPin.chunkError.length > 0);

  // 2. Badge, accessible info, load stage, and Page info drawer text work for any mode when source is "LEZ"
  const tab = L.createTab(1, {
    url: "lns://demo",
    siteBase: "lns://demo",
    host: "demo",
    kind: "lns",
    mode: "links",
    source: "LEZ",
    verified: true,
    staticDoc: { root: { kind: "box", children: [] } },
  });
  const badge = L.formatBadgeState(tab, false);
  assert.equal(badge.visible, true);
  assert.equal(badge.verified, true);
  assert.equal(badge.lezChunk, true);
  assert.equal(badge.source, "LEZ");
  assert.equal(badge.label, "✓ on LEZ (lez-chunk)");
  const a11y = L.formatBadgeAccessibleInfo(badge, tab);
  assert.equal(a11y.name, "Verified, on LEZ (lez-chunk)");
  assert.equal(a11y.isAlert, false);

  assert.equal(
    L.formatLoadStage({ step: "lez_chunk", file: "demo", startedAt: 1000 }, 3000),
    "Fetching & verifying demo on LEZ (lez-chunk)… (2 s)"
  );

  const pageInfo = L.formatLezChunkPageInfo({
    handle,
    root: rootHex,
    file_sha256: rootHex,
    size: 65536,
    pieces: 1,
    mime: "application/octet-stream",
    filename: "sample.bin",
    program_id: prog,
    from_cache: true,
  });
  assert.ok(pageInfo.includes("Handle: " + handle));
  assert.ok(pageInfo.includes("Root: " + rootHex));
  assert.ok(pageInfo.includes("Size: 64.0 KiB (65536 bytes)"));
  assert.ok(pageInfo.includes("Pieces: 1"));
  assert.ok(pageInfo.includes("MIME: application/octet-stream"));
  assert.ok(!pageInfo.includes("Stored:"), "a raw (format 1) file has no Stored line");
  // Format 2, zstd: Size is the file, Stored is what LEZ holds.
  const pageInfoV2 = L.formatLezChunkPageInfo({
    handle, root: rootHex, file_sha256: rootHex, size: 2480, stored_size: 104, version: 2, encoding: "zstd",
    pieces: 2, mime: "text/html", filename: "index.html", program_id: prog,
  });
  assert.ok(pageInfoV2.includes("Size: 2.4 KiB (2480 bytes)"), pageInfoV2);
  assert.ok(pageInfoV2.includes("Stored: 104 bytes, zstd (format 2)"), pageInfoV2);

  // 3. assetRefKey & patchStaticTreeImages support `src_chunk` and blocked fallback
  assert.equal(L.assetRefKey({ src_chunk: handle.toUpperCase() }), "lezchunk:" + handle);
  const tree = {
    kind: "box",
    children: [
      { kind: "image", src_chunk: handle, file_url: null, alt: "Good" },
      { kind: "image", src_chunk: "a".repeat(64), file_url: null, alt: "Bad" },
    ],
  };
  const imgMap = L.createSafeMap();
  L.safeMapSet(imgMap, "lezchunk:" + handle, { file_url: "file:///cache/img.png", natural_width: 32, natural_height: 32 });
  L.safeMapSet(imgMap, "lezchunk:" + "a".repeat(64), { blocked: true });
  const patched = L.patchStaticTreeImages(tree, imgMap);
  assert.equal(patched.children[0].file_url, "file:///cache/img.png");
  assert.equal(patched.children[1].blocked, true);

  // 4. Unified verified downloads & confirmation (lez-chunk CIDs require no sha256 pin; source is "LEZ")
  const dlItem = {
    href: "cid://" + expectedCid,
    cid: expectedCid,
    sha256: "",
    filename: "sample.bin",
    label: "sample.bin",
  };
  const bar = L.filterVerifiedBarDownloads([dlItem], null, null, null, null);
  assert.equal(bar.length, 1);
  assert.equal(bar[0].cid, expectedCid);
  assert.equal(bar[0].source, "LEZ");
  const prep = L.prepareDownloadConfirmation(bar[0], "/home/u/Downloads");
  assert.equal(prep.ok, true);
  assert.equal(prep.cid, expectedCid);
  assert.equal(prep.source, "LEZ");
  assert.equal(prep.path, "/home/u/Downloads/sample.bin");

  // 5. Error state carries isLezChunk and non-retryable check
  const errTab = L.errorTabState(tab, expectedCid, "/", "This file failed its check on LEZ: root mismatch", {
    isLezChunk: true,
  });
  assert.equal(errTab.verified, false);
  assert.equal(errTab.staticDoc, null);
  assert.equal(errTab.storageError.isLezChunk, true);
  assert.equal(errTab.storageError.cid, expectedCid);
  assert.equal(L.isNonRetryableStorageError("This file failed its check on LEZ: tampered"), true);

  // 6. Main.qml wiring checks (no BigInt, unified CID path with fetch_cid_blob & download_verified_file; no legacy special path)
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const logicSrc = fs.readFileSync(path.join(__dirname, "qml/logic.mjs"), "utf8");
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(stripComments(mainQml), /\bBigInt\b/, "Main.qml must not use BigInt");
  assert.doesNotMatch(stripComments(logicSrc), /\bBigInt\b/, "logic.mjs must not use BigInt");
  assert.ok(!mainQml.includes('"fetch_lez_chunk_page"'), "legacy fetch_lez_chunk_page path removed");
  assert.ok(!mainQml.includes('"download_lez_chunk_file"'), "legacy download_lez_chunk_file path removed");
  assert.ok(!mainQml.includes("info.hasChunk"), "legacy hasChunk branch removed");
  assert.ok(!mainQml.includes("chunkHandle"), "legacy chunkHandle special path removed");
  assert.ok(mainQml.includes('"fetch_cid_blob_pdf_ref"'), "the browser's own pages use the PDF-ref fetch");
  assert.ok(mainQml.includes('"download_verified_file"'));
  assert.ok(mainQml.includes("This file failed its check on LEZ"));
  assert.ok(mainQml.includes("on LEZ (lez-chunk)"));
  assert.ok(mainQml.includes("Logic.formatLezChunkPageInfo(root.activeTab.lezChunkInfo)"));
});

test("0.5.3: a lez-chunk CID in the cid record stays in cid (no special path), never prewarmed on Storage, and self-verifies in folders", () => {
  const lezCid = "zz3MgqSM51NLftJAXR78DJxXHjVKvugoDyb1fcqPqWemgNZVEAxNp";
  const lezHash = "582c077edf5fa6cef0ae8fcb53d6784d45f26560fff9a1d2003dfb6b802509e5";
  const storCid = "zDvZRwzm4VddExampleNotLezChunkAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const sha = "a".repeat(64);

  assert.equal(Logic.lezChunkHashFromCid(lezCid), lezHash);
  assert.equal(Logic.cidFromLezChunkHash(lezHash), lezCid);
  assert.equal(Logic.lezChunkHashFromCid(storCid), "");
  assert.equal(Logic.lezChunkHashFromCid("bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi"), "");
  assert.equal(Logic.lezChunkHashFromCid("z111"), "");

  // Unified extractSiteInfo keeps lez-chunk CID right in `cid` with `hasSite: true` and no `cid.sha256` needed
  const site = Logic.extractSiteInfo({ texts: { cid: lezCid } }, "chunktech");
  assert.equal(site.cid, lezCid);
  assert.equal(site.hasSite, true);
  assert.equal(site.sha256, "");
  assert.equal(Logic.isEntryPinOk(site.cid, site.sha256), true);

  // Storage CID still requires a pinned 64-hex sha256
  const storage = Logic.extractSiteInfo({ texts: { cid: storCid, "cid.sha256": sha } }, "site");
  assert.equal(storage.cid, storCid);
  assert.equal(storage.hasSite, true);
  assert.equal(Logic.isEntryPinOk(storCid, sha), true);
  assert.equal(Logic.isEntryPinOk(storCid, ""), false);
  assert.equal(Logic.isEntryPinOk(lezCid, sha), true);
  assert.equal(Logic.isEntryPinOk(lezCid, "bad"), false);

  // Prewarm never includes lez-chunk CIDs (even when a pinned sha256 is present)
  const prewarm = selectPrewarmEntries({
    entries: [
      { name: "index.html", kind: "file", cid: lezCid, sha256: sha },
      { name: "sub", kind: "dir", cid: lezCid, sha256: sha },
      { name: "about.html", kind: "file", cid: storCid, sha256: sha },
    ],
  });
  assert.deepEqual(prewarm.files.map((e) => e.cid), [storCid]);
  assert.deepEqual(prewarm.dirs, []);

  // resolveLinksSync treats an unpinned lez-chunk subfolder as self-verified (`foldersVerified: true`)
  const rootList = Logic.parseLinksList(`# lns-links/1\ndocs/ ${lezCid}\n`);
  assert.equal(rootList.ok, true);
  const subList = Logic.parseLinksList(`# lns-links/1\nindex.html ${lezCid}\n`);
  assert.equal(subList.ok, true);
  const resolved = Logic.resolveLinksSync(rootList, "/docs/", (dirCid) => {
    assert.equal(dirCid, lezCid);
    return { ok: true, list: subList, sha256: sha };
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.foldersVerified, true);
  assert.equal(resolved.entry.cid, lezCid);

  // canCoalesceDownload allows matching unpinned lez-chunk CIDs but still refuses unpinned Storage CIDs
  assert.equal(
    canCoalesceDownload(
      { tabId: 1, navSeq: 1, cid: lezCid, purpose: "page", expectedSha256: "" },
      { tabId: 1, navSeq: 1, cid: lezCid, purpose: "page", expectedSha256: "" }
    ),
    true
  );
  assert.equal(
    canCoalesceDownload(
      { tabId: 1, navSeq: 1, cid: storCid, purpose: "page", expectedSha256: "" },
      { tabId: 1, navSeq: 1, cid: storCid, purpose: "page", expectedSha256: "" }
    ),
    false
  );
});

test("0.5.4: a pasted lez-chunk CID (bare or cid://, with or without subpath) opens through the unified CID path", () => {
  const cid = "zz3MgqSM51NLftJAXR78DJxXHjVKvugoDyb1fcqPqWemgNZVEAxNp";
  const bare = parseUrl(cid);
  assert.equal(bare.ok, true);
  assert.equal(bare.kind, "cid");
  assert.equal(bare.cid, cid);
  assert.equal(bare.path, "/");
  assert.equal(bare.siteBase, "cid://" + cid);
  assert.equal(parseUrl("  " + cid + "  ").kind, "cid");
  assert.equal(parseUrl("cid://" + cid).kind, "cid");
  // Subpaths on a bare or cid:// lez-chunk CID preserve path & siteBase for folder lists and relative links
  const sub = parseUrl(cid + "/docs/page.html");
  assert.equal(sub.ok, true);
  assert.equal(sub.kind, "cid");
  assert.equal(sub.cid, cid);
  assert.equal(sub.path, "/docs/page.html");
  assert.equal(sub.siteBase, "cid://" + cid);
  assert.equal(Logic.lezChunkHashFromCid(bare.cid), "582c077edf5fa6cef0ae8fcb53d6784d45f26560fff9a1d2003dfb6b802509e5");
  // Names and Storage CIDs keep their old routes.
  assert.equal(parseUrl("zebra").kind, "lns");
  assert.equal(parseUrl("lns://chunktech").kind, "lns");
  assert.equal(parseUrl("zDvZRwzm4VddExampleNotLezChunkAAAAAAAAAAAAAAAAAAAAAAAAAA").ok, false);
  const mainQml = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "qml", "Main.qml"), "utf8");
  assert.ok(mainQml.includes("fetchCidPageNative(tabId, navSeq, parsed.cid"));
});

test("0.5.7: Main.qml never writes cache files inside the plugin install folder", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  assert.ok(!mainQml.includes("../cache"), "Main.qml must not resolve ../cache inside the plugin install directory");
  assert.ok(!mainQml.includes('"cache_set_dir"'), "Main.qml must not override core's cache root with a plugin path");
});

test("0.5.8: SandboxImages raster image plan uses async module lookup on 0.4.1 and keeps file:// on older Basecamp", () => {
  const sha = "a".repeat(64);
  for (const ext of ["png", "jpg", "webp", "gif"]) {
    const fileUrl = `file:///Users/alice/Library/Application%20Support/Logos/module_data/lns_browser_core/inst1/cache/${sha}.${ext}`;
    // Basecamp 0.4.1+ (SandboxImages defined): resolve asynchronously via module using 64-hex cache key
    const plan041 = Logic.decideRasterImagePlan(fileUrl, true);
    assert.equal(plan041.mode, "sandbox_async");
    assert.equal(plan041.cacheKey, sha);
    assert.equal(plan041.source, "");

    // Older Basecamp (SandboxImages undefined): keep file:// behaviour unchanged
    const planLegacy = Logic.decideRasterImagePlan(fileUrl, false);
    assert.equal(planLegacy.mode, "direct");
    assert.equal(planLegacy.source, fileUrl);
    assert.equal(planLegacy.cacheKey, "");
  }

  // Non-SHA or traversal file:// URLs are refused on Basecamp 0.4.1
  assert.equal(Logic.decideRasterImagePlan("file:///etc/passwd", true).mode, "unavailable");
  assert.equal(Logic.decideRasterImagePlan(`file:///tmp/../${sha}.png`, true).mode, "unavailable");
  assert.equal(Logic.extractCachedImageSha256(sha.toUpperCase()), sha);
  assert.equal(Logic.extractCachedImageSha256("https://example.com/pic.png"), "");

  // Empty or non-file URLs return empty plan
  assert.equal(Logic.decideRasterImagePlan("", true).mode, "empty");
  assert.equal(Logic.decideRasterImagePlan("", false).mode, "empty");
  assert.equal(Logic.decideRasterImagePlan("https://example.com/pic.png", false).mode, "empty");
});

test("0.5.8: resolveSandboxImageReply handles PNG/JPEG, converted WebP/GIF, limits, unsupported, corrupt, and empty sourceFor", () => {
  const sandboxUrl = "image://sandbox-media/0123456789abcdef01234567";
  let sourceForCalls = 0;
  const acceptSourceFor = (dataUrl) => {
    sourceForCalls += 1;
    assert.ok(
      dataUrl.startsWith("data:image/png;base64,") || dataUrl.startsWith("data:image/jpeg;base64,"),
      "only PNG/JPEG data URLs may be passed to SandboxImages.sourceFor"
    );
    return sandboxUrl;
  };

  // PNG pass-through
  const pngRes = Logic.resolveSandboxImageReply(
    { status: "ok", data_url: "data:image/png;base64,iVBORw0KGgo=", mime: "image/png", width: 64, height: 64, bytes: 128, converted: false },
    acceptSourceFor
  );
  assert.deepEqual(pngRes, { ok: true, source: sandboxUrl, code: "ok", reason: "" });

  // JPEG pass-through
  const jpgRes = Logic.resolveSandboxImageReply(
    { status: "ok", data_url: "data:image/jpeg;base64,/9j/4AAQ", mime: "image/jpeg", width: 64, height: 64, bytes: 256, converted: false },
    acceptSourceFor
  );
  assert.deepEqual(jpgRes, { ok: true, source: sandboxUrl, code: "ok", reason: "" });

  // Converted WebP/GIF -> PNG
  const webpRes = Logic.resolveSandboxImageReply(
    { status: "ok", data_url: "data:image/png;base64,iVBORw0KGgo=", mime: "image/png", width: 32, height: 32, bytes: 200, converted: true },
    acceptSourceFor
  );
  assert.deepEqual(webpRes, { ok: true, source: sandboxUrl, code: "ok", reason: "" });
  assert.equal(sourceForCalls, 3);

  // Module refusals never invoke SandboxImages.sourceFor and return plain reasons
  const neverCalled = () => {
    throw new Error("sourceFor must not be called for refused images");
  };
  assert.equal(Logic.resolveSandboxImageReply({ status: "unsupported", data_url: null, reason: "unsupported" }, neverCalled).reason, "unsupported format");
  assert.equal(Logic.resolveSandboxImageReply({ status: "too_large", data_url: null, reason: "too large" }, neverCalled).reason, "image too large");
  assert.equal(Logic.resolveSandboxImageReply({ status: "corrupt", data_url: null, reason: "hash mismatch" }, neverCalled).reason, "image failed verification");
  assert.equal(Logic.resolveSandboxImageReply({ status: "not_found", data_url: null, reason: "not found" }, neverCalled).reason, "image not in cache");

  // Defense in depth: non-PNG/JPEG data URL or over-limit metadata refused before sourceFor
  assert.equal(
    Logic.resolveSandboxImageReply({ status: "ok", data_url: "data:image/webp;base64,UklGRg==", width: 10, height: 10, bytes: 10 }, neverCalled).code,
    "unsupported"
  );
  assert.equal(
    Logic.resolveSandboxImageReply({ status: "ok", data_url: "data:image/png;base64,iVBORw0KGgo=", width: 10, height: 10, bytes: Logic.SANDBOX_IMAGE_MAX_BYTES + 1 }, neverCalled).code,
    "too_large"
  );
  assert.equal(
    Logic.resolveSandboxImageReply({ status: "ok", data_url: "data:image/png;base64,iVBORw0KGgo=", width: 4097, height: 10, bytes: 100 }, neverCalled).code,
    "too_large"
  );

  // SandboxImages.sourceFor returning "" (over budget or rejected by Basecamp) produces plain reason
  const emptyRes = Logic.resolveSandboxImageReply(
    { status: "ok", data_url: "data:image/png;base64,iVBORw0KGgo=", width: 64, height: 64, bytes: 128 },
    () => ""
  );
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.source, "");
  assert.equal(emptyRes.code, "limit_or_budget");
  assert.equal(emptyRes.reason, "image exceeds display limit");

  // Placeholder text: alt only while waiting; alt + short plain reason on refusal
  assert.equal(Logic.formatImagePlaceholderText("Gallery photo", ""), "Gallery photo");
  assert.equal(Logic.formatImagePlaceholderText("", ""), "");
  assert.equal(Logic.formatImagePlaceholderText("Gallery photo", "image too large"), "Gallery photo (image too large)");
  assert.equal(Logic.formatImagePlaceholderText("", "unsupported format"), "Image not shown (unsupported format)");
});

test("0.5.8: SandboxImages refcount registry releases only when last item goes away or changes", () => {
  const reg = Logic.createSandboxImageRegistry();
  const urlA = "image://sandbox-media/0123456789abcdef01234567";
  const urlB = "image://sandbox-media/fedcba9876543210fedcba98";
  const freed = [];
  const releaseFn = (u) => freed.push(u);

  assert.equal(Logic.retainSandboxImage(reg, urlA), 1);
  assert.equal(Logic.retainSandboxImage(reg, urlA), 2);
  assert.equal(Logic.retainSandboxImage(reg, urlB), 1);

  // First consumer of urlA leaves: still retained by second consumer
  assert.equal(Logic.releaseSandboxImage(reg, urlA, releaseFn), false);
  assert.deepEqual(freed, []);

  // Second consumer of urlA leaves: now released
  assert.equal(Logic.releaseSandboxImage(reg, urlA, releaseFn), true);
  assert.deepEqual(freed, [urlA]);

  // file:// URLs (older Basecamp) are ignored by release
  assert.equal(Logic.releaseSandboxImage(reg, "file:///tmp/cache/x.png", releaseFn), false);
  assert.deepEqual(freed, [urlA]);

  // Shutdown releases any remaining retained URLs
  assert.equal(Logic.releaseAllSandboxImages(reg, releaseFn), 1);
  assert.deepEqual(freed, [urlA, urlB]);
});

test("0.5.8: QML routes all raster Images through SandboxImages with release lifecycle and test objectNames", () => {
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const staticPageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");
  const staticNodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  const mediaBlockQml = fs.readFileSync(path.join(__dirname, "qml/MediaBlock.qml"), "utf8");
  const readingPageQml = fs.readFileSync(path.join(__dirname, "qml/ReadingPage.qml"), "utf8");

  // Main.qml: SandboxImages integration, module call, host wiring, and objectNames
  assert.ok(mainQml.includes('typeof SandboxImages !== "undefined"'));
  assert.ok(mainQml.includes("SandboxImages.sourceFor("));
  assert.ok(mainQml.includes("SandboxImages.release("));
  assert.ok(mainQml.includes('"cache_get_image_data_url"'));
  assert.ok(mainQml.includes('objectName: "lnsb.address"'));
  assert.ok(mainQml.includes('objectName: "lnsb.favorite." + index'));
  assert.ok(mainQml.includes("imageHost: root"));
  assert.ok(!mainQml.includes("source: tabAvatarUrl"));
  assert.ok(!mainQml.includes("source: favTile.favAvatarUrl"));
  assert.ok(!mainQml.includes("source: histRow.rowAvatarUrl"));
  assert.ok(!mainQml.includes("source: navEntryRow.navAvatarUrl"));

  // StaticPage.qml forwards image resolution/release
  assert.ok(staticPageQml.includes("function resolveRasterImage("));
  assert.ok(staticPageQml.includes("function releaseRasterImage("));

  // StaticNode.qml: raster images go through resolveRasterImage/releaseRasterImage, SVG keeps Canvas
  assert.ok(staticNodeQml.includes("resolveRasterImage("));
  assert.ok(staticNodeQml.includes("releaseRasterImage("));
  assert.ok(staticNodeQml.includes("Component.onDestruction:"));
  assert.ok(staticNodeQml.includes("formatImagePlaceholderText("));
  assert.ok(!staticNodeQml.includes("source: imageFrame.imgFileUrl"));
  assert.ok(staticNodeQml.includes("id: svgCanvas"));
  assert.ok(staticNodeQml.includes("Logic.drawSvgToCanvas("));

  // MediaBlock.qml & ReadingPage.qml: poster and reader raster images also route through SandboxImages
  assert.ok(mediaBlockQml.includes("resolveRasterImage("));
  assert.ok(mediaBlockQml.includes("releaseRasterImage("));
  assert.ok(mediaBlockQml.includes("Component.onDestruction:"));
  assert.ok(!mediaBlockQml.includes("source: mediaCard.posterUrl"));

  assert.ok(readingPageQml.includes("resolveRasterImage("));
  assert.ok(readingPageQml.includes("releaseRasterImage("));
  assert.ok(readingPageQml.includes("Component.onDestruction:"));
  assert.ok(!readingPageQml.includes("source: imageBlockCol.imgUrl"));
});

test("PDF viewer: host-page iframe allow/drop rules (absolute, //, .., query, non-pdf, not in tree, 5th iframe, extra attrs, embed/object)", () => {
  const lezCid = "zz3MgqSM57Y167qWgdmpmtomg2zAiBd3uhVXBfaiUNC3NKHyZLjC2";
  const storageCid = "z4W2jPdfEntry000000000000000000000000000000000000";
  const sha = "a".repeat(64);
  const tree = {
    "/farewell.pdf": { cid: lezCid, sha256: "", filename: "farewell.pdf", size: 2276462 },
    "/sub/two.PDF": { cid: storageCid, sha256: sha, filename: "two.PDF", size: 512000 },
    "/three.pdf": { cid: lezCid, sha256: "", filename: "three.pdf", size: 1000 },
    "/four.pdf": { cid: lezCid, sha256: "", filename: "four.pdf", size: 1000 },
    "/five.pdf": { cid: lezCid, sha256: "", filename: "five.pdf", size: 1000 },
  };
  const resolveEntry = (p) => tree[p] || null;

  // validatePdfIframeSrc unit cases
  assert.equal(Logic.validatePdfIframeSrc("farewell.pdf", "/index.html").ok, true);
  assert.equal(Logic.validatePdfIframeSrc("farewell.pdf", "/index.html").path, "/farewell.pdf");
  assert.equal(Logic.validatePdfIframeSrc("sub/two.PDF", "/index.html").path, "/sub/two.PDF");
  assert.equal(Logic.validatePdfIframeSrc("https://evil.example/a.pdf", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("http://evil.example/a.pdf", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("cid://" + storageCid, "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("data:application/pdf;base64,JVBERi0=", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("//evil.example/a.pdf", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("sub//a.pdf", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("../secret.pdf", "/sub/index.html").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("a/../farewell.pdf", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("farewell.pdf?dl=1", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("farewell.pdf#page=2", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc("page.html", "/").ok, false);
  assert.equal(Logic.validatePdfIframeSrc(".pdf", "/").ok, false);

  // Full host page evaluation matching gateway-job.md
  const hostHtml = `<!doctype html>
    <html lang="en"><head><meta charset="utf-8"><title>Farewell to Westphalia</title></head><body>
      <iframe class="lns-pdf" src="farewell.pdf" title="Farewell to Westphalia (PDF)" width="800" height="1040" loading="lazy" srcdoc="<script>alert(1)</script>" sandbox="allow-scripts" allow="camera" onclick="evil()"></iframe>
      <iframe src="https://evil.example/a.pdf"></iframe>
      <iframe src="//evil.example/a.pdf"></iframe>
      <iframe src="../farewell.pdf"></iframe>
      <iframe src="farewell.pdf?y=1"></iframe>
      <iframe src="farewell.pdf#page=3"></iframe>
      <iframe src="about.html"></iframe>
      <iframe src="missing-not-in-tree.pdf"></iframe>
      <embed src="farewell.pdf" type="application/pdf">
      <object data="farewell.pdf" type="application/pdf"></object>
      <iframe src="sub/two.PDF" title="Two"></iframe>
      <iframe src="three.pdf"></iframe>
      <iframe src="four.pdf"></iframe>
      <iframe src="five.pdf"></iframe>
    </body></html>`;

  const res = Logic.evaluateHostPagePdfIframes(hostHtml, resolveEntry, "/index.html");
  assert.equal(res.isPdfHost, true);
  assert.equal(res.kept.length, 4, "keeps at most 4 valid same-site PDF iframes");
  assert.deepEqual(res.kept.map((k) => k.path), ["/farewell.pdf", "/sub/two.PDF", "/three.pdf", "/four.pdf"]);

  // Extra attributes dropped; only src, title, class, width, height, loading survive
  const first = res.kept[0];
  assert.equal(first.cid, lezCid);
  assert.equal(first.source, "LEZ");
  assert.deepEqual(first.attrs, {
    class: "lns-pdf",
    src: "/farewell.pdf",
    title: "Farewell to Westphalia (PDF)",
    width: 800,
    height: 1040,
    loading: "lazy",
  });
  assert.ok(first.droppedAttrs.includes("srcdoc"));
  assert.ok(first.droppedAttrs.includes("sandbox"));
  assert.ok(first.droppedAttrs.includes("allow"));
  assert.ok(first.droppedAttrs.includes("onclick"));

  // Dropped reasons include every blocked case + 5th iframe + embed + object
  assert.ok(res.dropped.some((d) => d.src === "https://evil.example/a.pdf"));
  assert.ok(res.dropped.some((d) => d.src === "//evil.example/a.pdf"));
  assert.ok(res.dropped.some((d) => d.src === "../farewell.pdf"));
  assert.ok(res.dropped.some((d) => d.src === "farewell.pdf?y=1"));
  assert.ok(res.dropped.some((d) => d.src === "farewell.pdf#page=3"));
  assert.ok(res.dropped.some((d) => d.src === "about.html"));
  assert.ok(res.dropped.some((d) => d.src === "missing-not-in-tree.pdf" && d.reason === "not in site tree"));
  assert.ok(res.dropped.some((d) => d.src === "five.pdf" && d.reason === "exceeds max 4 pdf iframes"));
  assert.ok(res.dropped.some((d) => d.tag === "embed"));
  assert.ok(res.dropped.some((d) => d.tag === "object"));

  // filterStaticDocPdfIframes filters a StaticDocument tree against the site links list
  const fakeDoc = {
    version: 1,
    pdfs: ["/farewell.pdf", "/missing.pdf", "/sub/two.PDF", "/three.pdf", "/four.pdf", "/five.pdf"],
    is_pdf_host: true,
    root: {
      kind: "box",
      tag: "body",
      children: [
        { kind: "pdf", tag: "iframe", src_path: "/farewell.pdf", aria_label: "Farewell" },
        { kind: "pdf", tag: "iframe", src_path: "/missing.pdf", aria_label: "Missing" },
        { kind: "pdf", tag: "iframe", src_path: "/sub/two.PDF" },
        { kind: "pdf", tag: "iframe", src_path: "/three.pdf" },
        { kind: "pdf", tag: "iframe", src_path: "/four.pdf" },
        { kind: "pdf", tag: "iframe", src_path: "/five.pdf" },
      ],
    },
  };
  const filtered = Logic.filterStaticDocPdfIframes(fakeDoc, resolveEntry, "/index.html");
  assert.equal(filtered.is_pdf_host, true);
  assert.deepEqual(filtered.pdfs, ["/farewell.pdf", "/sub/two.PDF", "/three.pdf", "/four.pdf"]);
  assert.equal(filtered.root.children.length, 4);
  assert.equal(filtered.root.children[0].src_cid, lezCid);
  assert.equal(filtered.root.children[0].pdf_source, "LEZ");
  assert.equal(filtered.root.children[1].src_cid, storageCid);
  assert.equal(filtered.root.children[1].pdf_sha256, sha);
  assert.equal(filtered.root.children[1].pdf_source, "Logos Storage");

  // With no site tree (e.g. single-file or on-chain page), all PDF iframes are dropped
  const noTree = Logic.filterStaticDocPdfIframes(fakeDoc, () => null, "/");
  assert.equal(noTree.is_pdf_host, false);
  assert.deepEqual(noTree.pdfs, []);
  assert.equal(noTree.root.children.length, 0);
});

test("PDF viewer: page navigation logic, lazy +/-1 render plan, zoom sizing, and embedded block dimensions", () => {
  // Page clamping & label formatting
  assert.equal(Logic.clampPdfPage(0, 24), 1);
  assert.equal(Logic.clampPdfPage(-5, 24), 1);
  assert.equal(Logic.clampPdfPage(1, 24), 1);
  assert.equal(Logic.clampPdfPage(24, 24), 24);
  assert.equal(Logic.clampPdfPage(25, 24), 24);
  assert.equal(Logic.formatPdfPageLabel(1, 0), "Loading PDF…");
  assert.equal(Logic.formatPdfPageLabel(3, 24), "Page 3 of 24");

  // Stepping always produces immediate feedback (never silent)
  const sPrevAt1 = Logic.stepPdfPage(1, -1, 24);
  assert.equal(sPrevAt1.page, 1);
  assert.equal(sPrevAt1.changed, false);
  assert.ok(sPrevAt1.feedback.includes("first page"));

  const sNext = Logic.stepPdfPage(2, 1, 24);
  assert.equal(sNext.page, 3);
  assert.equal(sNext.changed, true);
  assert.equal(sNext.feedback, "Rendering page 3…");

  const sPrev = Logic.stepPdfPage(3, -1, 24);
  assert.equal(sPrev.page, 2);
  assert.equal(sPrev.changed, true);
  assert.equal(sPrev.feedback, "Rendering page 2…");

  const sNextAtEnd = Logic.stepPdfPage(24, 1, 24);
  assert.equal(sNextAtEnd.page, 24);
  assert.equal(sNextAtEnd.changed, false);
  assert.ok(sNextAtEnd.feedback.includes("last page"));

  // Lazy rendering plan: strictly current page +/- 1 (never renders all 24 pages eagerly)
  assert.deepEqual(Logic.computePdfLazyRenderPlan(1, 24), [1, 2]);
  assert.deepEqual(Logic.computePdfLazyRenderPlan(3, 24), [3, 4, 2]);
  assert.deepEqual(Logic.computePdfLazyRenderPlan(24, 24), [24, 23]);
  assert.deepEqual(Logic.computePdfLazyRenderPlan(1, 1), [1]);

  // Zoom target width calculation
  assert.equal(Logic.computePdfZoomWidthPx(932, "fit"), 900);
  assert.equal(Logic.computePdfZoomWidthPx(500, "100%"), 1000);
  assert.ok(Logic.computePdfZoomWidthPx(100, "fit") >= 200);
  assert.ok(Logic.computePdfZoomWidthPx(5000, "fit") <= 2400);
  // Rendered at the screen's real pixel density (Retina = 2), capped at the core's 2400 px
  assert.equal(Logic.computePdfZoomWidthPx(932, "fit", 1), 900);
  assert.equal(Logic.computePdfZoomWidthPx(932, "fit", 2), 1800);
  assert.equal(Logic.computePdfZoomWidthPx(500, "100%", 2), 2000);
  assert.equal(Logic.computePdfZoomWidthPx(500, "100%", 1.5), 1500);
  assert.equal(Logic.computePdfZoomWidthPx(1500, "fit", 2), 2400);
  assert.equal(Logic.computePdfZoomWidthPx(932, "fit", 4), 2400);
  assert.equal(Logic.computePdfZoomWidthPx(932, "fit", "junk"), 900);
  assert.equal(Logic.computePdfZoomWidthPx(932, "fit", 0.5), 900);
  assert.equal(Logic.computePdfZoomWidthPx(100, "fit", 2), 400);
  assert.equal(Logic.pdfRenderScale(2), 2);
  assert.equal(Logic.pdfRenderScale(undefined), 1);
  assert.equal(Logic.PDF_ACTUAL_WIDTH, 1000);
  {
    const pdfQml = fs.readFileSync(new URL("./qml/PdfView.qml", import.meta.url), "utf8");
    assert.ok(pdfQml.includes("Screen.devicePixelRatio"), "PdfView.qml must render at the screen's pixel ratio");
    assert.ok(pdfQml.includes("Logic.computePdfZoomWidthPx(vw, zoomMode, screenPixelRatio())"));
    assert.ok(pdfQml.includes('zoomMode === "100%" ? Logic.PDF_ACTUAL_WIDTH : fitWidth'), "100% shows the page at a fixed point width");
  }

  // Embedded PDF sizing: explicit width/height vs page width * 1.3
  assert.deepEqual(
    Logic.computeEmbeddedPdfSize({ natural_width: 700, natural_height: 920 }, 960, 1.0),
    { width: 700, height: 920 }
  );
  assert.deepEqual(
    Logic.computeEmbeddedPdfSize({ natural_width: null, natural_height: null }, 800, 1.0),
    { width: 800, height: Math.round(800 * 1.3) }
  );

  // Fallback card retains existing "not rendered inline" text + Save to Downloads link
  const fbHtml = Logic.formatPdfFallbackCardHtml({
    filename: "lan-03.pdf",
    cid: "zz3MgqSM57Y167qWgdmpmtomg2zAiBd3uhVXBfaiUNC3NKHyZLjC2",
    sha256: "b".repeat(64),
    source: "LEZ",
    size: 26600000,
    reason: "Bundled pdftoppm not found",
  });
  assert.ok(fbHtml.includes("This MIME type (<code>application/pdf</code>) is not rendered inline"));
  assert.ok(fbHtml.includes("Save to Downloads"));
  assert.ok(fbHtml.includes("lan-03.pdf"));
});

test("PDF viewer: 128 MiB LEZ size limit, tab badge/reset state, and Basecamp 0.4.1 QML wiring", () => {
  // Size limit raised to 128 MiB for LEZ CIDs (26.6 MB lan-03 magazine fits comfortably)
  assert.equal(Logic.MAX_LEZ_CHUNK_FILE_BYTES, 128 * 1024 * 1024);
  assert.equal(Logic.getDownloadMaxBytes("page", true, "", "/"), 128 * 1024 * 1024);
  assert.equal(Logic.getDownloadMaxBytes("page", false, "", "/"), 512 * 1024);
  assert.ok(26_600_000 < Logic.MAX_LEZ_CHUNK_FILE_BYTES);

  // PDF content detection
  assert.equal(Logic.isPdfPath("/farewell.pdf"), true);
  assert.equal(Logic.isPdfPath("/docs/LAN-03.PDF"), true);
  assert.equal(Logic.isPdfPath("/index.html"), false);
  assert.equal(Logic.isPdfBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])), true);
  assert.equal(Logic.isPdfBytes(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e])), false);

  // Verified badge works on standalone PDF tabs and clears on navigation/error/404/no-site
  const pdfTab = Logic.createTab(1, {
    url: "lns://lan-03",
    kind: "lns",
    host: "lan-03",
    verified: true,
    source: "LEZ",
    pdfState: { cid: "zz3MgqSM57Y167qWgdmpmtomg2zAiBd3uhVXBfaiUNC3NKHyZLjC2", sha256: "c".repeat(64) },
  });
  const badge = Logic.formatBadgeState(pdfTab, true);
  assert.equal(badge.visible, true);
  assert.equal(badge.verified, true);
  assert.equal(badge.label, "✓ on LEZ (lez-chunk)");

  const errTab = Logic.errorTabState(pdfTab, "cid", "/", "boom");
  assert.equal(errTab.pdfState, null);
  assert.equal(Logic.formatBadgeState(errTab, true).verified, false);

  const nfTab = Logic.notFoundTabState(pdfTab, "/missing", "lns://lan-03", false);
  assert.equal(nfTab.pdfState, null);

  // QML & packaging wiring checks
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const pdfViewQml = fs.readFileSync(path.join(__dirname, "qml/PdfView.qml"), "utf8");
  const staticNodeQml = fs.readFileSync(path.join(__dirname, "qml/StaticNode.qml"), "utf8");
  const staticPageQml = fs.readFileSync(path.join(__dirname, "qml/StaticPage.qml"), "utf8");

  assert.ok(mainQml.includes("128 * 1024 * 1024"), "Main.qml must use 128 MiB cap for LEZ CIDs");
  assert.ok(!mainQml.includes("(8 * 1024 * 1024)"), "Old 8 MiB LEZ CID cap must be replaced");
  assert.ok(mainQml.includes('"render_pdf_page"'), "Main.qml must invoke core render_pdf_page");
  assert.ok(mainQml.includes("id: standalonePdfView"), "Main.qml must mount standalone PdfView");
  assert.ok(mainQml.includes("fallbackPdfToBinaryCard("), "Main.qml must fall back to not-rendered-inline card on PDF render failure");
  assert.ok(mainQml.includes("Logic.filterStaticDocPdfIframes("), "Main.qml must filter host-page PDF iframes against site links list");

  // PdfView.qml: every Text sets Text.PlainText, raster images route through SandboxImages + release
  const pdfTexts = extractQmlTextBlocks(pdfViewQml);
  assert.ok(pdfTexts.length >= 6, "PdfView.qml must contain toolbar and fallback Text items");
  for (const blk of pdfTexts) {
    assert.ok(blk.includes("textFormat: Text.PlainText"), "Every Text in PdfView.qml must set Text.PlainText");
  }
  assert.ok(pdfViewQml.includes("resolveRasterImage("));
  assert.ok(pdfViewQml.includes("releaseRasterImage("));
  assert.ok(pdfViewQml.includes("Component.onDestruction:"));
  assert.ok(pdfViewQml.includes("Keys.onLeftPressed:"));
  assert.ok(pdfViewQml.includes("Keys.onRightPressed:"));
  assert.ok(pdfViewQml.includes("Fit width") && pdfViewQml.includes("100%"));
  assert.ok(pdfViewQml.includes("Save to Downloads"));
  assert.doesNotMatch(pdfViewQml, /\bBigInt\b/);

  // StaticNode.qml & StaticPage.qml wire embedded PDF block
  assert.ok(staticNodeQml.includes('nodeItem.kind === "pdf" ? "PdfView.qml" : ""'));
  assert.ok(staticPageQml.includes("function requestPdfPageRender("));
  assert.ok(staticPageQml.includes("function requestPdfSave("));

  // Core module packaging stages poppler_utils into lib/bin (never beside plugin)
  const coreMeta = JSON.parse(fs.readFileSync(path.join(__dirname, "../basecamp-module/metadata.json"), "utf8"));
  assert.ok(coreMeta.nix.packages.runtime.includes("poppler_utils"));
  const coreFlake = fs.readFileSync(path.join(__dirname, "../basecamp-module/flake.nix"), "utf8");
  assert.ok(coreFlake.includes("stage-pdftoppm.sh"));
  const stageScript = fs.readFileSync(path.join(__dirname, "../basecamp-module/nix/stage-pdftoppm.sh"), "utf8");
  assert.ok(stageScript.includes("stage_poppler_bin pdftoppm") && stageScript.includes("stage_poppler_bin pdfinfo"));
});

test("Save to my shelf: source/title choice (name vs CID, extension stripped, title length)", () => {
  const lezCid = "zz3MgqSM57Y167qWgdmpmtomg2zAiBd3uhVXBfaiUNC3NKHyZLjC2";
  const storageCid = "zDvZRwzkzrrYB6sS1rRpRLt4gBhc1pWoyTSjkfszfmj1seaYYLCZ";

  // Opened by LNS name -> source is lns://<name>, title strips .pdf
  assert.deepEqual(
    Logic.buildShelfIncomingPayload({
      tabKind: "lns",
      tabHost: "lan-03",
      cid: lezCid,
      rootCid: lezCid,
      path: "/",
      filename: "lan-03.pdf",
      embedded: false,
    }),
    { ok: true, source: "lns://lan-03", title: "lan-03", error: "" }
  );

  // Opened by CID -> source is the bare CID (no cid:// prefix)
  assert.deepEqual(
    Logic.buildShelfIncomingPayload({
      tabKind: "cid",
      tabHost: lezCid,
      cid: "cid://" + lezCid,
      rootCid: lezCid,
      path: "/",
      filename: "Farewell to Westphalia.pdf",
      embedded: false,
    }),
    { ok: true, source: lezCid, title: "Farewell to Westphalia", error: "" }
  );

  // Embedded PDF inside an LNS page -> uses the PDF's own CID, not the host page's LNS name
  assert.deepEqual(
    Logic.buildShelfIncomingPayload({
      tabKind: "lns",
      tabHost: "magazine-site",
      cid: storageCid,
      rootCid: lezCid,
      path: "/issues/issue-3.pdf",
      filename: "issue-3.pdf",
      embedded: true,
    }),
    { ok: true, source: storageCid, title: "issue-3", error: "" }
  );

  // Multi-file site subpath (different CID than root) -> uses the file's CID
  assert.deepEqual(
    Logic.buildShelfIncomingPayload({
      tabKind: "lns",
      tabHost: "library-site",
      cid: storageCid,
      rootCid: lezCid,
      path: "/books/my.book.v2.epub",
      filename: "my.book.v2.epub",
      embedded: false,
    }),
    { ok: true, source: storageCid, title: "my.book.v2", error: "" }
  );

  // One-level subname (contains dot, not accepted by Parallel Shelf's LNS name rule) -> falls back to CID
  assert.deepEqual(
    Logic.buildShelfIncomingPayload({
      tabKind: "lns",
      tabHost: "docs.mysite",
      cid: storageCid,
      rootCid: storageCid,
      path: "/",
      filename: "guide.md",
      embedded: false,
    }),
    { ok: true, source: storageCid, title: "guide", error: "" }
  );

  // Extension stripping, whitespace/control cleaning, and 200-char title cap
  assert.equal(Logic.shelfTitleFromFilename("AUDIO.MP3"), "AUDIO");
  assert.equal(Logic.shelfTitleFromFilename("/folder/track.v1.ogg"), "track.v1");
  assert.equal(Logic.shelfTitleFromFilename("README"), "README");
  assert.equal(Logic.shelfTitleFromFilename(".hidden"), ".hidden");
  assert.equal(Logic.shelfTitleFromFilename("  My\u202E  Book\tName.epub  "), "My Book Name");
  const longStem = "A".repeat(260);
  const longTitle = Logic.shelfTitleFromFilename(longStem + ".pdf");
  assert.equal(longTitle.length, 200);
  assert.equal(longTitle, "A".repeat(200));

  // Missing both name and CID -> error
  assert.equal(Logic.buildShelfIncomingPayload({ filename: "x.pdf" }).ok, false);
});

test("Save to my shelf: three result messages and button disabled while in flight", () => {
  // 1. OK (direct object and double-wrapped core JSON string)
  const rOk1 = Logic.interpretShelfQueueReply(true, { queued: 1 });
  assert.equal(rOk1.ok, true);
  assert.equal(rOk1.message, "Sent. Open Parallel Shelf to add it to the shelf.");

  const rOk2 = Logic.interpretShelfQueueReply(true, JSON.stringify({ success: true, value: { queued: 3 }, error: "" }));
  assert.equal(rOk2.ok, true);
  assert.equal(rOk2.queued, 3);
  assert.equal(rOk2.message, "Sent. Open Parallel Shelf to add it to the shelf.");

  // 2. Module missing / no answer
  const missingErrors = [
    "module not loaded",
    "Unknown module: parallel_shelf_core",
    "No such module",
    "timeout waiting for parallel_shelf_core",
    "Request timed out",
    "no answer from module",
    "Run inside Basecamp with `parallel_shelf_core` loaded.",
  ];
  for (const err of missingErrors) {
    const r = Logic.interpretShelfQueueReply(false, err);
    assert.equal(r.ok, false);
    assert.equal(r.missing, true, `expected missing for: ${err}`);
    assert.equal(
      r.message,
      "Parallel Shelf is not installed. Install it from the Package Manager to keep this on a shelf."
    );
  }

  // 3. Any other error -> its text (both direct and core reply envelope)
  const rOther1 = Logic.interpretShelfQueueReply(false, "Could not save to the Parallel Shelf inbox.");
  assert.equal(rOther1.ok, false);
  assert.equal(rOther1.missing, false);
  assert.equal(rOther1.message, "Could not save to the Parallel Shelf inbox.");

  const rOther2 = Logic.interpretShelfQueueReply(
    true,
    JSON.stringify({ success: false, value: null, error: "Invalid source: expected an LNS name (lns://<name>) or CID." })
  );
  assert.equal(rOther2.ok, false);
  assert.equal(rOther2.missing, false);
  assert.equal(rOther2.message, "Invalid source: expected an LNS name (lns://<name>) or CID.");

  // In-flight controller: immediate "Sending to Parallel Shelf…", button disabled while in flight,
  // second click ignored, then enabled again with persistent result message.
  const calls = [];
  const snapshots = [];
  let pendingDone = null;
  const ctrl = Logic.createShelfSendController((source, title, done) => {
    calls.push({ source, title });
    pendingDone = done;
  });

  const payloadOpts = { tabKind: "lns", tabHost: "lan-03", cid: "zz3test", rootCid: "zz3test", path: "/", filename: "lan-03.pdf" };
  assert.equal(ctrl.trigger(payloadOpts, (st) => snapshots.push(st)), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { source: "lns://lan-03", title: "lan-03" });
  assert.deepEqual(ctrl.state(), {
    busy: true,
    disabled: true,
    statusText: "Sending to Parallel Shelf…",
    isError: false,
  });

  // Second press while in flight is ignored
  assert.equal(ctrl.trigger(payloadOpts, (st) => snapshots.push(st)), false);
  assert.equal(calls.length, 1);

  // Resolve ok -> stays on screen, re-enables button
  pendingDone(true, { queued: 1 });
  assert.deepEqual(ctrl.state(), {
    busy: false,
    disabled: false,
    statusText: "Sent. Open Parallel Shelf to add it to the shelf.",
    isError: false,
  });

  // Subsequent missing-module call
  assert.equal(ctrl.trigger(payloadOpts), true);
  pendingDone(false, "module not found");
  assert.deepEqual(ctrl.state(), {
    busy: false,
    disabled: false,
    statusText: "Parallel Shelf is not installed. Install it from the Package Manager to keep this on a shelf.",
    isError: true,
  });

  // Reset while in flight drops stale reply
  assert.equal(ctrl.trigger(payloadOpts), true);
  const staleDone = pendingDone;
  ctrl.reset();
  staleDone(true, { queued: 2 });
  assert.deepEqual(ctrl.state(), { busy: false, disabled: false, statusText: "", isError: false });
});

test("Save to my shelf: button shown only for supported Parallel Shelf file types and QML/metadata wiring", () => {
  // Supported extensions (txt, md, pdf, epub, mp3, m4a, ogg)
  for (const name of ["book.txt", "notes.md", "lan-03.pdf", "novel.epub", "track.mp3", "talk.m4a", "audio.ogg", "ISSUE.PDF", "STORY.EPUB"]) {
    assert.equal(Logic.isParallelShelfSupportedFile(name, "application/octet-stream"), true, `expected supported: ${name}`);
  }
  // Supported MIME types when filename fell back to .bin
  for (const mime of ["application/pdf", "application/epub+zip", "text/plain", "text/markdown", "audio/mpeg", "audio/mp4", "audio/ogg"]) {
    assert.equal(Logic.isParallelShelfSupportedFile("file-abc123.bin", mime), true, `expected supported MIME: ${mime}`);
  }
  // Unsupported file types -> button hidden
  for (const [name, mime] of [
    ["archive.zip", "application/zip"],
    ["image.png", "image/png"],
    ["clip.mp4", "video/mp4"],
    ["movie.webm", "video/webm"],
    ["index.html", "text/html"],
    ["data.json", "application/json"],
    ["installer.dmg", "application/octet-stream"],
    ["file-abc123.bin", "application/octet-stream"],
    ["", ""],
  ]) {
    assert.equal(Logic.isParallelShelfSupportedFile(name, mime), false, `expected unsupported: ${name} (${mime})`);
  }

  // Verified badge works on fallbackCardState tabs and clears on error/404
  const fbTab = Logic.createTab(2, {
    url: "lns://my-book",
    kind: "lns",
    host: "my-book",
    verified: true,
    source: "LEZ",
    fallbackCardState: { cid: "zz3MgqSM57Y167qWgdmpmtomg2zAiBd3uhVXBfaiUNC3NKHyZLjC2", filename: "my-book.epub", canSaveToShelf: true },
  });
  assert.equal(Logic.formatBadgeState(fbTab, true).verified, true);
  assert.equal(Logic.errorTabState(fbTab, "cid", "/", "boom").fallbackCardState, null);
  assert.equal(Logic.notFoundTabState(fbTab, "/missing", "lns://my-book", false).fallbackCardState, null);

  // QML wiring and optional dependency checks
  const mainQml = fs.readFileSync(path.join(__dirname, "qml/Main.qml"), "utf8");
  const pdfViewQml = fs.readFileSync(path.join(__dirname, "qml/PdfView.qml"), "utf8");
  const meta = JSON.parse(fs.readFileSync(path.join(__dirname, "metadata.json"), "utf8"));

  assert.ok(pdfViewQml.includes('objectName: "lnsb.pdf.saveShelf"'), "PdfView must expose lnsb.pdf.saveShelf");
  assert.ok(pdfViewQml.includes('"Save to my shelf"'), "PdfView must label button Save to my shelf");
  assert.ok(pdfViewQml.includes("enabled: !pdfView.shelfBusy"), "PdfView button must disable while in flight");
  assert.ok(pdfViewQml.includes('objectName: "lnsb.pdf.shelfStatus"'), "PdfView must show persistent shelf status line");
  assert.ok(mainQml.includes('objectName: "lnsb.fallback.saveShelf"'), "Main.qml fallback card must expose lnsb.fallback.saveShelf");
  assert.ok(mainQml.includes('"shelf_inbox_add"'), "Main.qml must call lns_browser_core.shelf_inbox_add");
  assert.ok(mainQml.includes("Logic.isParallelShelfSupportedFile("), "Main.qml must gate fallback shelf button on supported file types");

  // Do not add Parallel Shelf to browser metadata dependencies (it is optional).
  const depNames = (meta.dependencies || []).map((d) => (typeof d === "string" ? d : d.name));
  assert.ok(!depNames.includes("parallel_shelf"), "metadata.json must not depend on parallel_shelf");
  assert.ok(!depNames.includes("parallel_shelf_core"), "metadata.json must not depend on parallel_shelf_core");
});
