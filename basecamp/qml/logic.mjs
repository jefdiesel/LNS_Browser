// Pure JS helpers for the native Basecamp LNS Web Browser QML view (tested under Node).
// Note: Qt QML's QV4 engine does NOT support ES2018 regex lookbehind (`(?<!...)`), TextDecoder,
// or atob, so everything here is self-contained ES5/ES6-safe JS.

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
export const MAX_SUBNAME_LEN = 62;
const CID_RE = /^[A-Za-z0-9]{8,128}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const PROGRAM_ID_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const CTRL_RE = /[\x00-\x1f\x7f-\x9f]/;
const BIDI_OR_CTRL_RE = /[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;
const BIDI_OR_CTRL_GLOBAL_RE = /[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
const PRIVATE_SITE_FONT_RE = /^lns-[0-9a-f]{12}$/i;
const B64_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export const LINKS_HEADER = "# lns-links/1";
export const LINKS_CONTENT_TYPE = "text/vnd.logos.lns-links";
export const MAX_ONCHAIN_LINKS_BYTES = 10 * 1024;
export const MAX_LINKS_DEPTH = 32;
export const MAX_LINKS_LIST_BYTES = 2 * 1024 * 1024;
export const MAX_LINKS_ENTRIES = 10000;
/** A links list with no index page but this file opens it (a game published as a folder). */
export const FOLDER_GAME_FILE = "game.hpk";
/** A folder with no index page lists at most this many of its entries. */
export const MAX_FOLDER_LISTING = 500;
export const MAX_URL_BYTES = 2048;
export const DEFAULT_MAX_CONCURRENT_PREFETCH = 6;
export const MAX_SVG_OPS = 256;
export const MAX_SVG_USE_EXPANSIONS = 64;
export const MAX_SVG_TOTAL_PATH_BYTES = 64 * 1024;
export const MAX_SVG_CANVAS_DIM = 2048;
export const MAX_SVG_VIEWBOX_RATIO = 100;
export const MAX_SVG_POLYGON_TOKENS = 4096;
export const MAX_SVG_DEFS = 128;
export const MAX_PAGE_SVG_OPS = 1024;
export const MAX_PAGE_SVG_PATH_BYTES = 128 * 1024;
export const MAX_IMAGE_DIM = 4096;
export const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
export const MAX_DECODED_IMAGE_DIM = 2048;
export const MAX_PAGE_IMAGE_PIXELS = 64 * 1024 * 1024;
export const MAX_DOWNLOADS_BAR_ITEMS = 16;
export const MAX_DOWNLOAD_LABEL_LEN = 48;
export const MAX_FALLBACK_BLOCKS = 256;
export const MAX_FALLBACK_IMAGES = 64;
export const MAX_TREE_WALK_NODES = 8192;
export const MAX_TREE_WALK_DEPTH = 128;
export const MAX_MEM_CACHE_ENTRIES = 128;
export const MAX_AVATAR_DATA_URL_BYTES = 12 * 1024;
export const MAX_NAV_DROPDOWN_ITEMS = 15;
export const INTERNAL_HISTORY_URL = "internal:history";
export const INTERNAL_HOME_URL = "internal:home";
export const INTERNAL_MAP_URL = "internal:map";

export const DEFAULT_FAVORITES = [
  { url: "lns://nameswallet", title: "Names Wallet", name: "nameswallet" },
  { url: "lns://helloworld", title: "Hello World", name: "helloworld" },
];

// The built-in seed peer is named by host (a DNS-only record), never by IP. Logos Storage can't
// dial /dns4/ addresses itself, so the core (storage_connect_peer) resolves the host at each dial.
export const DEFAULT_STORAGE_SEED_PEERS = [
  "16Uiu2HAmV94WU11PJqTHQJ5zaMmo4phh8M6ZQkEnBmSE2xE2uJio /dns4/seed.lnsweb.online/tcp/8173",
];

export const STORAGE_FIRST_ROOT_TIMEOUT_MS = 60000;
export const STORAGE_RETRY_TIMEOUT_MS = 30000;
export const STORAGE_ASSET_TIMEOUT_MS = 25000;
export const STORAGE_MAX_RETRIES = 6;
export const STORAGE_RETRY_BASE_MS = 2000;
export const STORAGE_RETRY_MAX_MS = 30000;
// Round 3 Finding 7: the core's storage download call may run up to 60 s, so QML must not
// abort a staged save before that (plus slack), or the `.part` file outlives its owner.
export const STAGED_SAVE_TIMEOUT_MS = 70000;
// Round 3 Finding 4: a successful peer dial is reused for this long before it is refreshed.
export const STORAGE_PEER_REDIAL_MS = 5 * 60 * 1000;
// Round 3 Finding 7: the core reaps orphaned `.part` staging files older than this.
export const STALE_PART_MAX_AGE_SECS = 15 * 60;

export function hasBidiOrControlChars(raw) {
  return BIDI_OR_CTRL_RE.test(String(raw === undefined || raw === null ? "" : raw));
}

export function sanitizeFilenameDisplay(raw) {
  return String(raw === undefined || raw === null ? "" : raw)
    .replace(BIDI_OR_CTRL_GLOBAL_RE, "")
    .trim();
}

export function isValidSha256(raw) {
  return typeof raw === "string" && SHA256_RE.test(raw.trim());
}

export function isArrayLike(x) {
  if (Array.isArray(x)) return true;
  if (!x || typeof x !== "object") return false;
  if (typeof x.length !== "number" || x.length < 0 || !isFinite(x.length) || Math.floor(x.length) !== x.length) {
    return false;
  }
  if (x.length === 0) {
    for (const k in x) {
      if (Object.prototype.hasOwnProperty.call(x, k) && k !== "length") return false;
    }
    return true;
  }
  return 0 in x || x[0] !== undefined;
}

export function toArray(x) {
  if (Array.isArray(x)) return x;
  if (!isArrayLike(x)) return [];
  const out = [];
  for (let i = 0; i < x.length; i++) out.push(x[i]);
  return out;
}

export function normalizeModuleValue(val, depth) {
  const d = depth || 0;
  if (val === null || val === undefined || typeof val !== "object" || d > 12) return val;
  if (isArrayLike(val)) {
    const arr = [];
    for (let i = 0; i < val.length; i++) {
      arr.push(normalizeModuleValue(val[i], d + 1));
    }
    return arr;
  }
  const out = {};
  const keys = Object.keys(val);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    out[k] = normalizeModuleValue(val[k], d + 1);
  }
  return out;
}

export function answer(reply) {
  let cur = reply;
  for (let depth = 0; depth < 3 && typeof cur === "string"; depth++) {
    try {
      cur = JSON.parse(cur);
    } catch (e) {
      break;
    }
  }
  if (cur === undefined || cur === null || cur === "") {
    return { ok: false, error: "empty reply from core module" };
  }
  if (typeof cur === "boolean") {
    return { ok: true, value: cur };
  }
  if (typeof cur !== "object") {
    return { ok: false, error: "unexpected reply from core module: " + String(cur) };
  }
  cur = normalizeModuleValue(cur);
  if (cur.success === true) return { ok: true, value: cur.value };
  if (cur.success === false) {
    return {
      ok: false,
      error: String(cur.error || cur.message || JSON.stringify(cur)),
    };
  }
  if (cur.error || (cur.code && cur.message)) {
    return {
      ok: false,
      error: String(cur.error || cur.message || JSON.stringify(cur)),
    };
  }
  return { ok: true, value: cur };
}

export function parseStorageEventPayload(data) {
  let raw = data;
  // Unwrap Qt QVariantList (array-like object where Array.isArray can be false in QV4),
  // real JS Arrays, and single/double-encoded JSON strings, e.g. ["{\"message\":\"\",\"success\":true}"].
  for (let depth = 0; depth < 4; depth++) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
        continue;
      } catch (e) {
        return null;
      }
    }
    if (isArrayLike(raw)) {
      if (raw.length === 0) return null;
      raw = raw[0];
      continue;
    }
    break;
  }
  return raw && typeof raw === "object" && !isArrayLike(raw) ? normalizeModuleValue(raw) : null;
}

export function isPort8080Url(url) {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost):8080(?:\/|$)/i.test(String(url || "").trim());
}

/**
 * Parses a multiline "Storage peers" string (one per line: `peerId /ip4/…/tcp/…`).
 * Blank lines and `#` comments are skipped.
 */
export function parseStoragePeers(rawText) {
  const lines = String(rawText || "").split(/\r?\n/);
  const peers = [];
  const errors = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.charAt(0) === "#") continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) {
      errors.push("Line " + (i + 1) + ": expected `peerId /ip4/…/tcp/…`");
      continue;
    }
    const peerId = parts[0];
    if (!/^[A-Za-z0-9]{16,128}$/.test(peerId)) {
      errors.push("Line " + (i + 1) + ": invalid peerId `" + peerId + "`");
      continue;
    }
    const addrs = [];
    let badAddr = "";
    for (let j = 1; j < parts.length; j++) {
      const a = parts[j];
      if (a.charAt(0) !== "/" || a.length < 4) {
        badAddr = a;
        break;
      }
      addrs.push(a);
    }
    if (badAddr) {
      errors.push("Line " + (i + 1) + ": invalid address `" + badAddr + "` (expected /ip4/…/tcp/…)");
      continue;
    }
    peers.push({ peerId: peerId, addrs: addrs, line: parts.join(" ") });
  }
  return { ok: errors.length === 0, peers: peers, errors: errors };
}

/**
 * Resolves the effective Logos Storage peer list.
 * When the user's setting is empty (or comments/whitespace only), falls back to
 * `DEFAULT_STORAGE_SEED_PEERS`. Any non-empty user list completely replaces the default.
 */
export function resolveEffectiveStoragePeers(rawText, useDefaultSeed) {
  const parsed = parseStoragePeers(rawText);
  if (!parsed.ok) {
    return { ok: false, peers: [], errors: parsed.errors, usingDefault: false, seedDisabled: false };
  }
  if (parsed.peers.length > 0) {
    return { ok: true, peers: parsed.peers, errors: [], usingDefault: false, seedDisabled: false };
  }
  // Round 3 Finding 4: the built-in seed peer can be switched off in Settings (on by default).
  if (useDefaultSeed === false) {
    return { ok: true, peers: [], errors: [], usingDefault: false, seedDisabled: true };
  }
  const defParsed = parseStoragePeers(DEFAULT_STORAGE_SEED_PEERS.join("\n"));
  return {
    ok: defParsed.ok,
    peers: defParsed.peers,
    errors: defParsed.errors,
    usingDefault: true,
    seedDisabled: false,
  };
}

// ── Fetch route: private (Mix) first, direct fallback (0.4.11) ──────────────────────────────
// Logos declined letting a private fetch ask directly connected peers (Storage PR #1602, closed
// 2026-11-28 as by design), and the Mix relays are down (Storage issue #1603). So each Storage
// fetch first probes the private route with an asynchronous private manifest fetch (Mix only:
// a failed probe reveals nothing to connected peers). If Mix answers, the file is fetched
// privately; if not, the browser fetches directly and labels the page, unless Settings >
// Only fetch privately (Mix) is on, in which case it shows "Private route unavailable".
export const MIX_PROBE_TIMEOUT_MS = 8000;
// 0.4.13: once Mix is found down it stays "down" for the session (pages don't each pay the 8 s
// probe); a background probe re-checks it every MIX_REPROBE_MS without touching any real file.
export const MIX_DOWN_REMEMBER_MS = 12 * 60 * 60 * 1000;
export const MIX_REPROBE_MS = 5 * 60 * 1000;
// One background check at a time: when the Mix relays time out (90 s per relay, 10 attempts),
// Storage takes about an hour to answer, so a new check waits for the old one's answer.
export const MIX_BG_PROBE_MAX_MS = 2 * 60 * 60 * 1000;
// A direct fetch first asks Storage for the file's manifest asynchronously and waits for it. With
// Basecamp's stock Storage library a direct lookup takes about 3 minutes (Storage issue #1556:
// the provider lookup waits for 20 providers and drops the ones it found), far longer than the
// 30 s a synchronous download start allows or the 20 s Basecamp's QML bridge allows a call.
export const DIRECT_MANIFEST_TIMEOUT_MS = 240000;
export const FETCHED_DIRECTLY_TEXT = "Fetched directly: connected peers can see which site you opened";
export const FETCHED_PRIVATELY_TEXT = "Fetched privately: through Mix, or from this computer's own Storage node";
export const PRIVATE_ROUTE_UNAVAILABLE_TEXT = "Private route unavailable";
export const PRIVATE_ONLY_SETTING_LABEL = "Only fetch privately (Mix)";

export function formatPrivateRouteUnavailable() {
  return PRIVATE_ROUTE_UNAVAILABLE_TEXT + ": Mix could not be reached, so nothing was fetched. Settings > "
    + PRIVATE_ONLY_SETTING_LABEL + " is on, so the browser does not fall back to a direct fetch.";
}

/** "probe" (try Mix), "direct" (Mix known down, fallback allowed) or "refuse" (Mix down, private only). */
export function decideFetchRoute(mixState, nowMs, privateOnly, backend) {
  if (backend === "http") return privateOnly ? "refuse" : "direct";
  const downUntil = Number((mixState && mixState.downUntil) || 0);
  if (downUntil > Number(nowMs || 0)) return privateOnly ? "refuse" : "direct";
  return "probe";
}

/** Route after a private probe answered (or timed out). */
export function routeAfterProbe(probeOk, privateOnly) {
  if (probeOk) return "private";
  return privateOnly ? "refuse" : "direct";
}

/** Mix state after a probe: a failure is remembered for MIX_DOWN_REMEMBER_MS so assets don't each wait. */
export function nextMixState(mixState, probeOk, nowMs) {
  if (probeOk) return { downUntil: 0, lastOkAt: Number(nowMs || 0) };
  return { downUntil: Number(nowMs || 0) + MIX_DOWN_REMEMBER_MS, lastOkAt: Number((mixState && mixState.lastOkAt) || 0) };
}

/** A page load's route is "direct" as soon as any of its files came directly; else "private". */
export function mergeFetchRoute(prev, next) {
  const p = String(prev || "");
  const n = String(next || "");
  if (p === "direct" || n === "direct") return "direct";
  if (p === "private" || n === "private") return "private";
  return "";
}

/** The fetch-route line of the Verified Site Inspector. */
export function formatFetchRouteDetails(tab) {
  const route = String((tab && tab.fetchRoute) || "");
  if (!tab || !tab.url || tab.kind === "internal" || tab.internalPage) return { visible: false, text: "", detail: "" };
  if (route === "direct") {
    return {
      visible: true,
      direct: true,
      text: FETCHED_DIRECTLY_TEXT,
      detail: "The private route (Mix) was not available, so the browser asked the Storage network directly. "
        + "While it does, it also asks for this site's other pages, stylesheets and media (their small manifests only), "
        + "so the next click is fast. To never do this, turn on Settings > " + PRIVATE_ONLY_SETTING_LABEL + ".",
    };
  }
  if (route === "private") {
    return { visible: true, direct: false, text: FETCHED_PRIVATELY_TEXT, detail: "" };
  }
  return { visible: false, text: "", detail: "" };
}

/**
 * Whether a failed private (Mix) fetch should fall back to a direct one: yes for Storage/route
 * problems (lookups that time out, "failed to start", nothing found), no for integrity or input
 * errors that a different route cannot fix.
 */
export function isRouteFailureDetail(detail) {
  const lower = String(detail || "").toLowerCase();
  const notRoute = ["sha-256", "integrity", "unverified", "exceeds", "invalid", "unsupported",
    "refused media", "refused captions", "private route unavailable", "too many concurrent", "not a valid"];
  for (let i = 0; i < notRoute.length; i++) {
    if (lower.indexOf(notRoute[i]) !== -1) return false;
  }
  return true;
}

// ── 0.4.13: manifest answers matched to the request that caused them ──────────────────────
// storage_module's storageDownloadManifestDone event carries only the CID, so a private (Mix)
// probe and a direct lookup of the same CID can't be told apart by the event alone. Storage's
// own Mix failures name Mix ("All Mix lookup proxies failed", "MixProtocol is not ready", ...).
// The ledger counts the requests Storage still has open per CID and per route.

/** True when a Storage error comes from the Mix route itself (so never from a direct lookup). */
export function isMixRouteDetail(detail) {
  return /\bmix(?:protocol)?\b/i.test(String(detail || ""));
}

export function createManifestLedger() {
  return { priv: createSafeMap(), direct: createSafeMap(), directEver: createSafeMap() };
}

export function noteManifestRequest(ledger, cid, isPrivate) {
  if (!ledger) return;
  const key = String(cid || "");
  const m = isPrivate ? ledger.priv : ledger.direct;
  m[key] = Number(m[key] || 0) + 1;
  if (!isPrivate) ledger.directEver[key] = true;
}

/** Takes back a request Storage refused to start. */
export function dropManifestRequest(ledger, cid, isPrivate) {
  if (!ledger) return;
  takeLedger(isPrivate ? ledger.priv : ledger.direct, String(cid || ""));
}

export function openManifestRequests(ledger, cid, isPrivate) {
  if (!ledger) return 0;
  const m = isPrivate ? ledger.priv : ledger.direct;
  return Number(m[String(cid || "")] || 0);
}

function takeLedger(map, key) {
  const n = Number(map[key] || 0);
  if (n <= 1) delete map[key];
  else map[key] = n - 1;
}

/**
 * Which request a storageDownloadManifestDone event answers.
 * Returns { target: "private" | "direct" | "none", ok, mixDown, mixUp, settleProbeInconclusive }.
 * - A failure that names Mix belongs to a private request, never to a direct one.
 * - A success while a direct lookup of that CID is open is the direct answer; a waiting private
 *   probe is then inconclusive (the file is local now, but Mix did not prove anything).
 * - A success counts as "Mix answered" only if this CID was never asked for directly.
 */
export function attributeManifestEvent(ledger, cid, ok, detail) {
  const key = String(cid || "");
  const out = { target: "none", ok: Boolean(ok), mixDown: false, mixUp: false, settleProbeInconclusive: false };
  if (!ledger) return out;
  const p = Number(ledger.priv[key] || 0);
  const d = Number(ledger.direct[key] || 0);
  if (!ok) {
    if (isMixRouteDetail(detail)) {
      out.mixDown = true;
      if (p > 0) { takeLedger(ledger.priv, key); out.target = "private"; }
      return out;
    }
    if (d > 0) { takeLedger(ledger.direct, key); out.target = "direct"; return out; }
    if (p > 0) { takeLedger(ledger.priv, key); out.target = "private"; }
    return out;
  }
  if (d > 0) {
    takeLedger(ledger.direct, key);
    out.target = "direct";
    out.settleProbeInconclusive = p > 0;
    return out;
  }
  if (p > 0) {
    takeLedger(ledger.priv, key);
    out.target = "private";
    if (ledger.directEver[key]) out.settleProbeInconclusive = true;
    else out.mixUp = true;
  }
  return out;
}

/** Outcome of the background Mix check (a made-up CID, so no real file is ever asked for). */
export function backgroundProbeVerdict(ok, detail) {
  if (ok) return "up";
  return isMixRouteDetail(detail) ? "down" : "up";
}

// Base58 (Bitcoin alphabet) without BigInt: QML's JavaScript has no BigInt.
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Decode(str) {
  const s = String(str || "");
  if (!s) return null;
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const v = B58.indexOf(s[i]);
    if (v < 0) return null;
    let carry = v;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (let k = 0; k < s.length && s[k] === "1"; k++) bytes.push(0);
  return bytes.reverse();
}

export function base58Encode(bytes) {
  const src = toArray(bytes);
  const digits = [];
  for (let i = 0; i < src.length; i++) {
    let carry = Number(src[i]) & 0xff;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] * 256;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) { digits.push(carry % 58); carry = Math.floor(carry / 58); }
  }
  let out = "";
  for (let k = 0; k < src.length && Number(src[k]) === 0; k++) out += "1";
  for (let q = digits.length - 1; q >= 0; q--) out += B58[digits[q]];
  return out;
}

// A real (public) lns://web manifest CID, used only for its CID header (version, codec, hash type).
export const PROBE_CID_TEMPLATE = "zDvZRwzkwy8U9G8BuXwVDnG1vaJ364vacKKWR1BScb6EYBs1gc3K";

/** A made-up manifest CID: the template's header with a random 32-byte digest. */
export function makeProbeCid(randomBytes, template) {
  const t = String(template || PROBE_CID_TEMPLATE);
  if (t[0] !== "z") return "";
  const raw = base58Decode(t.slice(1));
  const rnd = toArray(randomBytes);
  if (!raw || raw.length < 34 || rnd.length < 32) return "";
  const out = raw.slice(0, raw.length - 32);
  for (let i = 0; i < 32; i++) out.push(Number(rnd[i]) & 0xff);
  return "z" + base58Encode(out);
}

// ── 0.4.13: live loading stages (page loads and the media card) ───────────────────────────
// Steps: "resolve" (name lookup), "mix" (private route probe), "find" (direct manifest lookup),
// "download" (bytes arriving), "check" (SHA-256), "open" (handing the file to the player).

export function formatElapsed(startedAt, nowMs) {
  const s = Math.max(0, Math.floor((Number(nowMs || 0) - Number(startedAt || 0)) / 1000));
  if (!Number(startedAt)) return "";
  if (s < 60) return s + " s";
  return Math.floor(s / 60) + " min " + (s % 60) + " s";
}

export function formatByteProgress(bytes, total) {
  const b = Math.max(0, Number(bytes || 0));
  const t = Math.max(0, Number(total || 0));
  if (t > 0) {
    if (t >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + " of " + (t / (1024 * 1024)).toFixed(1) + " MB";
    if (t < 1024) return Math.round(b) + " of " + Math.round(t) + " B";
    return Math.round(b / 1024) + " of " + Math.max(1, Math.round(t / 1024)) + " KB";
  }
  return formatMediaSize(b);
}

/** Short file label for status lines: "privacy/index.html", "the privacy/ folder list". */
export function loadStageFileLabel(path, purpose) {
  let p = sanitizeDisplayText(String(path || "/"), 120).replace(/^\/+/, "");
  if (purpose === "links_dir" || purpose === "asset_dir") {
    p = p.replace(/\/+$/, "");
    return p ? ("the " + p + "/ folder list") : "the site's folder list";
  }
  return p || "index.html";
}

/** One status line for a loading stage, e.g. "Finding privacy/index.html directly… 12 s". */
export function formatLoadStage(stage, nowMs) {
  if (!stage || !stage.step) return "";
  const file = String(stage.file || "the page");
  const el = formatElapsed(stage.startedAt, nowMs);
  const tail = el ? (" (" + el + ")") : "";
  switch (String(stage.step)) {
    case "resolve": return "Looking up " + String(stage.name || "the name") + " on the chain…" + tail;
    case "mix": return "Trying the private route (Mix) for " + file + "…" + tail;
    case "find": return "Finding " + file + " directly…" + tail;
    case "download":
      if (Number(stage.bytes || 0) > 0 || Number(stage.total || 0) > 0) return "Downloading " + file + ": " + formatByteProgress(stage.bytes, stage.total);
      return "Downloading " + file + "…" + tail;
    case "check": return "Checking " + file + " (SHA-256)…";
    case "lez_chunk": return "Fetching & verifying " + file + " on LEZ (lez-chunk)…" + tail;
    case "open": return "Opening " + file + " in your player…";
    case "cache": return "Opening " + file + " from this computer's cache…";
    default: return "";
  }
}

/** A plain failure line for a file Storage could not find. */
export function formatNotFoundOnNetwork(waitedMs) {
  const s = Math.max(0, Math.round(Number(waitedMs || 0) / 1000));
  const when = s >= 120 ? (Math.round(s / 60) + " min") : (s + " s");
  return "Couldn't find this file on the network after " + when + ".";
}

/** Whether to warm up a folder's files while pages are fetched directly (never when private). */
export function shouldPrewarm(mixState, nowMs, privateOnly, backend) {
  if (backend !== "basecamp" || privateOnly) return false;
  return decideFetchRoute(mixState, nowMs, privateOnly, backend) === "direct";
}

export const PREWARM_MAX_FILES = 48;
export const PREWARM_MAX_DIRS = 12;
export const PREWARM_CONCURRENCY = 8;

/**
 * Entries of a verified folder list worth warming: pages, stylesheets, media and captions (only
 * their manifests, a few hundred bytes each; Play then starts downloading at once) and subfolder lists.
 */
export function selectPrewarmEntries(list) {
  const entries = toArray(list && list.entries);
  const files = [];
  const dirs = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e || !e.cid || !isValidSha256(e.sha256)) continue;
    // Never send lez-chunk CIDs to Logos Storage prewarm.
    if (lezChunkHashFromCid(e.cid)) continue;
    if (e.kind === "dir") { dirs.push(e); continue; }
    if (/\.(html?|css|mp4|m4v|mov|webm|mp3|m4a|ogg|oga|wav|flac|vtt)$/i.test(String(e.name || ""))) files.push(e);
  }
  return { files: files, dirs: dirs };
}

export function privateOnlyFromConfig(cfg) {
  return Boolean(cfg && cfg.private_only === true);
}

export function getStorageDownloadTimeoutMs(purpose, attempt) {
  const p = String(purpose || "page");
  if (p === "asset" || p === "asset_dir") {
    return STORAGE_ASSET_TIMEOUT_MS;
  }
  const a = Number(attempt) || 0;
  return a <= 0 ? STORAGE_FIRST_ROOT_TIMEOUT_MS : STORAGE_RETRY_TIMEOUT_MS;
}

export function getStorageRetryDelayMs(retryNumber) {
  const n = Math.max(1, Math.floor(Number(retryNumber) || 1));
  const delay = STORAGE_RETRY_BASE_MS * Math.pow(2, n - 1);
  return Math.min(STORAGE_RETRY_MAX_MS, delay);
}

export function isNonRetryableStorageError(detail) {
  const lower = String(detail || "").trim().toLowerCase();
  if (!lower) return false;
  return (
    lower.indexOf("sha-256 mismatch") !== -1 ||
    lower.indexOf("integrity mismatch") !== -1 ||
    lower.indexOf("unverified file skipped") !== -1 ||
    lower.indexOf("invalid lns-links/1") !== -1 ||
    lower.indexOf("invalid utf-8") !== -1 ||
    lower.indexOf("exceeds limit") !== -1 ||
    lower.indexOf("conflicting concurrent download") !== -1 ||
    lower.indexOf("call refused") !== -1 ||
    lower.indexOf("expected integer") !== -1 ||
    lower.indexOf("invalid_args") !== -1 ||
    lower.indexOf("invalid arg") !== -1 ||
    lower.indexOf("unknown method") !== -1 ||
    lower.indexOf("unauthorized") !== -1 ||
    lower.indexOf("refused:") !== -1 ||
    lower.indexOf("folder nesting exceeds") !== -1 ||
    lower.indexOf("private route unavailable") !== -1 ||
    lower.indexOf("failed its check on lez") !== -1
  );
}

export function formatStorageRetryNotice(attempt, maxRetries, delayMs) {
  const a = Math.max(1, Math.floor(Number(attempt) || 1));
  const max = Math.max(1, Math.floor(Number(maxRetries) || STORAGE_MAX_RETRIES));
  const sec = Math.max(1, Math.round((Number(delayMs) || 0) / 1000));
  return "Storage is still looking for this site — retrying (" + a + "/" + max + ") in " + sec + "s...";
}

export function formatExhaustedStorageError(opts) {
  const o = opts || {};
  const cleanPath = String(o.path || "/");
  const attempts = Math.max(1, Math.floor(Number(o.attempts) || 1));
  const peersConnected = Math.max(0, Math.floor(Number(o.peersConnected) || 0));
  const peersTotal = Math.max(0, Math.floor(Number(o.peersTotal) || 0));
  const usingDefault = Boolean(o.usingDefaultSeed);
  const lastErr = String(o.lastError || "").trim();

  const parts = [];
  parts.push(
    "Could not load " +
      cleanPath +
      " from Logos Storage after " +
      attempts +
      (attempts === 1 ? " attempt" : " attempts") +
      "."
  );
  if (peersTotal > 0) {
    const seedNote = usingDefault ? " (built-in seed peer)" : "";
    if (peersConnected > 0) {
      parts.push(
        "Connected to " +
          peersConnected +
          " of " +
          peersTotal +
          " storage " +
          (peersTotal === 1 ? "peer" : "peers") +
          seedNote +
          "."
      );
    } else {
      parts.push(
        "Could not reach any storage peers (0 of " +
          peersTotal +
          " connected" +
          (usingDefault ? ", built-in seed peer" : "") +
          ")."
      );
    }
  } else {
    parts.push("No storage peers were connected.");
  }
  if (lastErr) {
    parts.push("Last error: " + lastErr);
  }
  return parts.join(" ");
}

export function isTransientBusyNotice(rawNotice) {
  const s = String(rawNotice || "").trim().toLowerCase();
  if (!s) return false;
  return (
    s.indexOf("names is busy") === 0 ||
    s.indexOf("storage is still looking") === 0 ||
    s.indexOf("retrying (") !== -1
  );
}

export function shouldShowNoticeBanner(rawNotice, activeTab) {
  const s = String(rawNotice || "").trim();
  if (!s) return false;
  if (isTransientBusyNotice(s) && activeTab && (activeTab.staticDoc || activeTab.pdfState || activeTab.fallbackCardState) && !activeTab.loading) {
    return false;
  }
  return true;
}

/**
 * A Names read answered from what it last read while a newer read is under way (Names served.rs: stale-while-revalidate,
 * `{success: true, value, read_at, updating: true}`). The value can be old: a name re-pointed since then still shows its
 * old record. The Browser asks again for a moment so a visit opens the record as it is now.
 */
export function isUpdatingReply(reply) {
  let cur = reply;
  for (let depth = 0; depth < 3 && typeof cur === "string"; depth++) {
    try {
      cur = JSON.parse(cur);
    } catch (e) {
      break;
    }
  }
  return !!(cur && typeof cur === "object" && cur.success === true && cur.updating === true);
}

/** How many times, 500 ms apart, a name lookup asks again while Names says a newer read is under way (about 4 s). */
export const FRESH_READ_TRIES = 8;

export function isBusyReply(reply, errText) {
  let cur = reply;
  for (let depth = 0; depth < 3 && typeof cur === "string"; depth++) {
    try {
      cur = JSON.parse(cur);
    } catch (e) {
      break;
    }
  }
  if (cur && typeof cur === "object") {
    if (cur.busy === true) return true;
    if (cur.value && typeof cur.value === "object" && cur.value.busy === true) return true;
    if (String(cur.code || "").toLowerCase() === "busy") return true;
  }
  const low = String(errText || (cur && (cur.error || cur.message)) || "").toLowerCase();
  return low === "busy" || low.indexOf("module is busy") !== -1 || low.indexOf("currently busy") !== -1;
}

export function isNameNotFoundError(errText) {
  const low = String(errText || "").trim().toLowerCase();
  if (!low) return false;
  if (low.indexOf("core module") !== -1 || low.indexOf("run inside basecamp") !== -1) return false;
  // The names module answers null for an unregistered name or a missing page, so this
  // only catches the module's own "not registered" wording. Generic "not found" /
  // "does not exist" text (RPC method, account, file) is a real failure and stays an error.
  return (
    low.indexOf("is not registered") !== -1 ||
    low.indexOf("name not registered") !== -1 ||
    low.indexOf("no such name") !== -1 ||
    low.indexOf("name not found") !== -1
  );
}

export function formatUnreachableCidError(cid, detail) {
  const short = shortHash(cid, 12, 8);
  const raw = String(detail || "").trim();
  const lower = raw.toLowerCase();
  // Never rewrite bridge/SDK/argument refusals or integrity mismatches as "CID not reachable".
  if (
    lower.indexOf("call refused") !== -1 ||
    lower.indexOf("expected integer") !== -1 ||
    lower.indexOf("invalid_args") !== -1 ||
    lower.indexOf("invalid arg") !== -1 ||
    lower.indexOf("unknown method") !== -1 ||
    lower.indexOf("unauthorized") !== -1 ||
    lower.indexOf("sdk error") !== -1 ||
    lower.indexOf("refused:") !== -1 ||
    lower.indexOf("sha-256 mismatch") !== -1 ||
    lower.indexOf("integrity mismatch") !== -1
  ) {
    return raw;
  }
  if (
    lower.indexOf("404") !== -1 ||
    lower.indexOf("not found") !== -1 ||
    lower.indexOf("not available") !== -1 ||
    lower.indexOf("timed out") !== -1 ||
    lower.indexOf("timeout") !== -1 ||
    lower.indexOf("no peer") !== -1 ||
    lower.indexOf("manifest") !== -1
  ) {
    return (
      "CID " +
      short +
      " is not on any Logos Storage node this browser can reach. It may only exist on a private local node, or no peer is currently seeding it."
    );
  }
  return (
    "Could not fetch CID " +
    short +
    " from any reachable Logos Storage node" +
    (raw ? " (" + raw + ")" : "") +
    "."
  );
}

export function normalizeName(raw) {
  let host = String(raw || "").trim().replace(/[A-Z]/g, function (c) {
    return c.toLowerCase();
  });
  if (host.indexOf("lns://") === 0) host = host.slice(6);
  else if (host.indexOf("lns:") === 0) host = host.slice(4);
  if (host.charAt(0) === "@") host = host.slice(1);
  const sep = host.search(/[/?#]/);
  if (sep !== -1) host = host.slice(0, sep);
  // Legacy `.lez` suffix rule: strip a single trailing `.lez` before subname splitting so
  // `Jef.lez/about.html` means the top-level name `jef` (NOT a subname `jef` of parent `lez`),
  // and `Docs.Jef.lez` means the subname `docs.jef`.
  if (host.length > 4 && host.slice(-4) === ".lez") host = host.slice(0, -4);
  return host;
}

export function isValidLabel(label) {
  if (typeof label !== "string") return false;
  return LABEL_RE.test(label) && label.indexOf("--") === -1;
}

export function splitSubname(name) {
  if (typeof name !== "string" || name.length > MAX_SUBNAME_LEN) return null;
  const dot = name.indexOf(".");
  if (dot < 0 || name.indexOf(".", dot + 1) >= 0) return null;
  const label = name.slice(0, dot);
  const parent = name.slice(dot + 1);
  return isValidLabel(label) && isValidLabel(parent) ? { label: label, parent: parent } : null;
}

export function isValidName(name) {
  const s = typeof name === "string" ? name : String(name || "");
  return isValidLabel(s) || splitSubname(s) !== null;
}

// ---------------------------------------------------------------------------
// https gateway links to LNS sites (Jef, 2026-11-28)
// ---------------------------------------------------------------------------

/** Domains the public https gateway serves LNS sites on, as `https://<name>.<domain>/` (nameswallet.app redirects). */
export const GATEWAY_DOMAINS = ["lnsweb.online", "nameswallet.app"];

/** Hosts on those domains that are not LNS sites: lns-gateway's RESERVED_LABELS (reserved.mjs, 2026-11-28). */
export const GATEWAY_RESERVED_LABELS = [
  "www", "mail", "smtp", "imap", "pop", "mx", "ns", "ns1", "ns2", "dns", "ftp", "cdn", "static", "assets",
  "media", "proxy", "gateway", "gw", "tunnel", "origin", "edge", "cache", "api", "rpc", "ws", "status",
  "health", "metrics", "admin", "root", "system", "internal", "localhost", "autoconfig", "autodiscover",
  "wpad", "mta-sts", "bimi", "abuse", "report", "legal", "dmca", "terms", "privacy", "security", "trust",
  "safety", "help", "support", "contact", "billing", "login", "signin", "auth", "oauth", "sso", "account",
  "verify", "official", "claim", "claims", "airdrop", "airdrops", "giveaway", "reward", "rewards", "bonus",
  "refund", "refunds", "download", "downloads", "recovery", "recover", "restore", "backup", "seed",
  "seedphrase", "unlock", "validate", "validation", "verification", "migrate", "migration", "sync",
  "connect", "walletconnect", "kyc", "presale", "whitelist", "allowlist", "update", "updates", "release",
  "releases", "storage", "files", "staging", "docs", "blog", "beta", "lez"
];

/**
 * `https://vest.lnsweb.online/docs/` (or `.nameswallet.app`) as `lns://vest/docs/`, or "" when the link is not one
 * LNS site on a gateway domain: other domains, the bare domain, two labels, reserved hosts (`lez`, `www`, ...),
 * `xn--` and `--` labels (the gateway's subname form, which this browser does not open), a port or user info,
 * plain http, an invalid name, or the gateway's own `/.lns/` paths. The query is dropped; path and fragment are kept.
 */
export function gatewayLinkToLns(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s || s.length > 2048 || !/^[\x21-\x7e]+$/.test(s)) return "";
  const m = /^https:\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(s);
  if (!m) return "";
  const authority = m[1];
  if (!authority || authority.indexOf("@") !== -1 || authority.indexOf(":") !== -1) return "";
  const host = authority.toLowerCase();
  for (let i = 0; i < GATEWAY_DOMAINS.length; i++) {
    const suffix = "." + GATEWAY_DOMAINS[i];
    if (host.length <= suffix.length || host.slice(host.length - suffix.length) !== suffix) continue;
    const label = host.slice(0, host.length - suffix.length);
    if (label.indexOf(".") !== -1 || label.indexOf("--") !== -1) return "";
    if (GATEWAY_RESERVED_LABELS.indexOf(label) !== -1 || !LABEL_RE.test(label)) return "";
    const path = m[2] || "";
    if (path.indexOf("/.lns/") === 0) return "";
    const frag = m[4] || "";
    const out = "lns://" + label + (path === "/" ? "" : path) + frag;
    return parseUrl(out).ok ? out : "";
  }
  return "";
}

/** What the address bar (or a link) opens: a gateway https address becomes its lns:// one; anything else as given. */
export function addressInput(raw) {
  return gatewayLinkToLns(raw) || String(raw == null ? "" : raw);
}

export function isExternalHttpsUrl(raw) {
  const s = String(raw || "").trim();
  if (s.length < 12 || s.length > 1024) return false;
  if (!/^[\x21-\x7e]+$/.test(s)) return false;
  if (!/^https:\/\//i.test(s)) return false;
  const rest = s.slice(8);
  const sep = rest.search(/[/?#]/);
  const authority = sep === -1 ? rest : rest.slice(0, sep);
  const tail = sep === -1 ? "" : rest.slice(sep);
  if (!authority || authority.indexOf("@") !== -1) return false;

  const colonIdx = authority.indexOf(":");
  let host = authority;
  if (colonIdx !== -1) {
    if (authority.indexOf(":", colonIdx + 1) !== -1) return false;
    host = authority.slice(0, colonIdx);
    const portStr = authority.slice(colonIdx + 1);
    if (!/^[0-9]{1,5}$/.test(portStr)) return false;
    const portNum = Number(portStr);
    if (!isFinite(portNum) || portNum < 1 || portNum > 65535) return false;
  }
  if (!host || host.length > 253 || host.charAt(0) === "." || host.charAt(host.length - 1) === "." || host.indexOf(".") === -1) {
    return false;
  }
  const labels = host.split(".");
  if (labels.length < 2) return false;
  for (let i = 0; i < labels.length; i++) {
    const lbl = labels[i];
    if (!lbl || lbl.length > 63) return false;
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(lbl)) return false;
  }
  const tld = labels[labels.length - 1];
  if (tld.length < 2 || !/^[A-Za-z]/.test(tld)) return false;

  // Strict RFC 3986 path/query/fragment allowlist (rejects quotes, backticks, pipes, angle brackets, backslashes, parens, encoded NUL/CR/LF)
  for (let i = 0; i < tail.length; i++) {
    const ch = tail.charAt(i);
    if (ch === "%") {
      if (i + 2 >= tail.length) return false;
      const hex = tail.slice(i + 1, i + 3).toLowerCase();
      if (!/^[0-9a-f]{2}$/.test(hex)) return false;
      if (hex === "00" || hex === "0a" || hex === "0d") return false;
      i += 2;
      continue;
    }
    if (!/^[A-Za-z0-9\-._~/?#:@!$&+,;=]$/.test(ch)) return false;
  }
  return true;
}

export function formatStorageFetchError(cid, path, detail) {
  const short = shortHash(cid, 12, 8);
  const cleanPath = String(path || "/");
  const raw = String(detail || "").trim();
  const base = formatUnreachableCidError(cid, detail);
  if (raw && base === raw) {
    return "Failed to fetch " + cleanPath + " (CID " + short + "): " + raw;
  }
  return "Failed to fetch " + cleanPath + " (CID " + short + "): " + base;
}

export function normalizePath(rawPath) {
  const s = String(rawPath === undefined || rawPath === null ? "/" : rawPath);
  if (CTRL_RE.test(s)) {
    return { ok: false, error: "Path contains control characters" };
  }
  const hashIdx = s.indexOf("#");
  const fragment = hashIdx !== -1 ? s.slice(hashIdx) : "";
  const withoutFrag = hashIdx !== -1 ? s.slice(0, hashIdx) : s;
  const qIdx = withoutFrag.indexOf("?");
  const pathPart = qIdx !== -1 ? withoutFrag.slice(0, qIdx) : withoutFrag;

  const hadTrailingSlash = pathPart === "" || pathPart.charAt(pathPart.length - 1) === "/";
  const rawSegs = pathPart.split("/");
  const segments = [];
  for (let i = 0; i < rawSegs.length; i++) {
    const seg = rawSegs[i];
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (segments.length > 0) segments.pop();
      continue;
    }
    segments.push(seg);
  }
  if (segments.length === 0) {
    return { ok: true, path: "/", segments: [], trailingSlash: true, fragment: fragment };
  }
  const normalized = "/" + segments.join("/") + (hadTrailingSlash ? "/" : "");
  return {
    ok: true,
    path: normalized,
    segments: segments,
    trailingSlash: hadTrailingSlash,
    fragment: fragment,
  };
}

export function resolveRelativeSitePath(href, currentPath) {
  const raw = String(href || "").trim();
  if (!raw || CTRL_RE.test(raw)) return null;
  if (raw.indexOf(":") !== -1 || raw.indexOf("//") === 0 || raw.charAt(0) === "#") return null;
  const cur = String(currentPath || "/");
  let joined;
  if (raw.charAt(0) === "/") {
    joined = raw;
  } else {
    const cleanCur = cur.split(/[?#]/)[0] || "/";
    const lastSlash = cleanCur.lastIndexOf("/");
    const dir = lastSlash >= 0 ? cleanCur.slice(0, lastSlash + 1) : "/";
    joined = dir + raw;
  }
  const norm = normalizePath(joined);
  if (!norm.ok) return null;
  return norm.path + (norm.fragment || "");
}

export function parseUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return { ok: false, error: "Enter an LNS URL (e.g. lns://jef) or CID (cid://...)" };
  if (s.length > MAX_URL_BYTES || utf8ToBytes(s).length > MAX_URL_BYTES) {
    return { ok: false, error: "URL exceeds maximum length of " + MAX_URL_BYTES + " bytes" };
  }
  // Round 3 Finding 5: BiDi overrides/isolates are refused too, so the address bar and Back/Forward
  // menus can never show a visually reversed URL.
  if (BIDI_OR_CTRL_RE.test(s)) return { ok: false, error: "URL contains invalid control or BiDi characters" };

  if (/^cid:\/\//i.test(s)) {
    const rest = s.slice(6);
    const sepMatch = rest.search(/[/?#]/);
    const cid = sepMatch === -1 ? rest : rest.slice(0, sepMatch);
    const tail = sepMatch === -1 ? "/" : rest.slice(sepMatch);
    if (!CID_RE.test(cid)) return { ok: false, error: "Invalid CID format" };
    const norm = normalizePath(tail.charAt(0) === "/" ? tail : "/" + tail);
    if (!norm.ok) return { ok: false, error: norm.error };
    const res = {
      ok: true,
      kind: "cid",
      cid: cid,
      path: norm.path,
      siteBase: "cid://" + cid,
      canonical: "cid://" + cid + (norm.path === "/" ? "" : norm.path),
    };
    if (norm.fragment) res.fragment = norm.fragment;
    return res;
  }

  // A bare lez-chunk CID (as ChunkTech shows it, `z…`) opens that file on LEZ: the CID names the
  // manifest transaction, which pins the Merkle root and the file's SHA-256, so it checks itself.
  {
    const sep = s.search(/[/?#]/);
    const head = sep === -1 ? s : s.slice(0, sep);
    if (lezChunkHashFromCid(head)) return parseUrl("cid://" + s);
  }

  let body = s;
  if (/^lns:\/\//i.test(body)) body = body.slice(6);
  else if (/^lns:/i.test(body)) body = body.slice(4);
  if (body.charAt(0) === "@") body = body.slice(1);

  const sepIdx = body.search(/[/?#]/);
  let host = (sepIdx === -1 ? body : body.slice(0, sepIdx)).replace(/[A-Z]/g, function (c) {
    return c.toLowerCase();
  });
  // Legacy `.lez` suffix rule: strip a single trailing `.lez` before validating as a top-level
  // name or one-level subname, so `Jef.lez/about.html` resolves to the top-level name `jef`
  // (NOT a subname `jef` of parent `lez`), and `Docs.Jef.lez/about.html` resolves to `docs.jef`.
  if (host.length > 4 && host.slice(-4) === ".lez") host = host.slice(0, -4);
  const tail = sepIdx === -1 ? "/" : body.slice(sepIdx);

  if (!isValidName(host)) {
    return { ok: false, error: "Invalid LNS name: " + host };
  }
  const norm = normalizePath(tail.charAt(0) === "/" ? tail : "/" + tail);
  if (!norm.ok) return { ok: false, error: norm.error };
  const res = {
    ok: true,
    kind: "lns",
    name: host,
    path: norm.path,
    siteBase: "lns://" + host,
    canonical: "lns://" + host + (norm.path === "/" ? "" : norm.path),
  };
  if (norm.fragment) res.fragment = norm.fragment;
  return res;
}

export function isCandidateAvatarDataUrl(raw) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (!s || s.length > MAX_AVATAR_DATA_URL_BYTES) return false;
  if (CTRL_RE.test(s)) return false;
  return /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(s);
}

// lez-chunk CIDs: CIDv1, multicodec 0x300c01 (lez-chunk manifest), sha2-256 (0x12, 32 bytes) of the
// manifest transaction (= its LEZ tx hash), base58btc with the prefix "z". No BigInt (QML's engine).
const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const LEZ_CHUNK_CID_PREFIX = [0x01, 0x81, 0x98, 0xc0, 0x01, 0x12, 0x20];

function base58Bytes(text) {
  // Little-endian digits while decoding; starts empty so no byte is ever guessed and dropped
  // (0.6.1 and older started from [0] and then dropped the first byte whenever the LAST byte was 0,
  // which hid about 1 in 256 lez-chunk CIDs: every manifest tx hash ending in 00).
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    let carry = B58_ALPHABET.indexOf(text[i]);
    if (carry < 0) return null;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (let i = 0; i < text.length && text[i] === "1"; i++) bytes.push(0);
  return bytes.reverse();
}

/** The manifest transaction hash (64 hex) inside a lez-chunk CID, or "" for any other CID. */
export function lezChunkHashFromCid(cid) {
  if (typeof cid !== "string" || cid.length < 2 || cid.length > 80 || cid[0] !== "z") return "";
  const raw = base58Bytes(cid.slice(1));
  if (!raw || raw.length !== LEZ_CHUNK_CID_PREFIX.length + 32) return "";
  for (let i = 0; i < LEZ_CHUNK_CID_PREFIX.length; i++) {
    if (raw[i] !== LEZ_CHUNK_CID_PREFIX[i]) return "";
  }
  let hex = "";
  for (let i = LEZ_CHUNK_CID_PREFIX.length; i < raw.length; i++) hex += (raw[i] < 16 ? "0" : "") + raw[i].toString(16);
  return hex;
}

/** Encodes a 64-hex lez-chunk manifest tx hash into its canonical CIDv1 (`z…`) without BigInt. */
export function cidFromLezChunkHash(hex) {
  const h = String(hex || "").trim().toLowerCase();
  if (!SHA256_RE.test(h)) return "";
  const bytes = LEZ_CHUNK_CID_PREFIX.slice();
  for (let i = 0; i < 64; i += 2) {
    bytes.push(parseInt(h.slice(i, i + 2), 16));
  }
  return "z" + base58Encode(bytes);
}

/**
 * Validates the `(cid, sha256)` pair for any blob or site entry:
 * - `lez-chunk` CIDs self-verify, so `sha256` is optional, but a malformed non-empty pin is refused.
 * - Logos Storage CIDs require a pinned 64-hex SHA-256 hash.
 */
export function isEntryPinOk(cid, sha256) {
  const cleanCid = String(cid || "").trim();
  if (!CID_RE.test(cleanCid)) return false;
  const cleanSha = String(sha256 || "").trim();
  if (lezChunkHashFromCid(cleanCid)) {
    return !cleanSha || SHA256_RE.test(cleanSha);
  }
  return SHA256_RE.test(cleanSha);
}

export function extractSiteInfo(record, requestedName) {
  const texts = (record && record.texts) || {};
  const rawCidRaw =
    typeof texts.cid === "string"
      ? texts.cid.trim().replace(/^cid\s*(?:=|:\/\/|:)\s*/i, "")
      : "";
  const rawChunk = typeof texts.chunk === "string" ? texts.chunk.trim() : "";
  const rawChunkProgram = typeof texts["chunk.program"] === "string" ? texts["chunk.program"].trim() : "";
  const rawSha = typeof texts["cid.sha256"] === "string" ? texts["cid.sha256"].trim() : "";

  let cid = "";
  let chunkProgram = "";
  let chunkError = "";

  // Map any `lezchunk:<64-hex>` or `lezchunk://<64-hex>` value in `cid` to its canonical lez-chunk CID.
  const cidLezScheme = /^lezchunk:(?:\/\/)?([0-9a-f]{64})$/i.exec(rawCidRaw);
  if (cidLezScheme) {
    cid = cidFromLezChunkHash(cidLezScheme[1]);
  } else if (CID_RE.test(rawCidRaw)) {
    // Both Storage CIDs and lez-chunk CIDs (`z…`) pass through uniformly as `cid`.
    cid = rawCidRaw;
  }

  // Legacy `chunk` record (64-hex manifest tx hash, `lezchunk:<hex>`, or `lez-chunk` CID):
  // map it into the canonical `lez-chunk` CID so the browser opens it through the same CID path.
  if (!cid && rawChunk) {
    const chunkScheme = /^lezchunk:(?:\/\/)?([0-9a-f]{64})$/i.exec(rawChunk);
    if (lezChunkHashFromCid(rawChunk)) {
      cid = rawChunk;
    } else if (chunkScheme) {
      cid = cidFromLezChunkHash(chunkScheme[1]);
    } else if (SHA256_RE.test(rawChunk)) {
      cid = cidFromLezChunkHash(rawChunk);
    } else {
      chunkError = "The LNS chunk record is not a valid 64-character hex handle.";
    }
  }

  if (rawChunkProgram) {
    if (PROGRAM_ID_RE.test(rawChunkProgram)) {
      chunkProgram = rawChunkProgram;
    } else if (!chunkError) {
      chunkError = "The LNS chunk.program record is not a valid base58 LEZ program id.";
    }
  }

  const sha256 = SHA256_RE.test(rawSha) ? rawSha.toLowerCase() : "";
  if (rawSha && !sha256 && lezChunkHashFromCid(cid) && !chunkError) {
    chunkError = "The LNS cid.sha256 record is not a valid 64-character hex SHA-256 hash.";
  }

  const siteType = typeof texts["cid.type"] === "string" ? texts["cid.type"] : "";
  const rawAvatar =
    typeof texts.avatar === "string"
      ? texts.avatar.trim()
      : (record && typeof record.avatar === "string" ? record.avatar.trim() : "");
  const avatar = isCandidateAvatarDataUrl(rawAvatar) ? rawAvatar : "";
  // Security (Round 3 Finding 1): the name this record is used for is ALWAYS the name the user
  // asked for, never the RPC-supplied `record.name`, so a hostile lookup cannot point one
  // name's "older version" cache (or avatar, or display) at another name.
  const reqName = normalizeName(requestedName || "");
  const boundName = (requestedName !== undefined && requestedName !== null)
    ? (isValidName(reqName) ? reqName : "")
    : String((record && record.name) || "");
  return {
    name: boundName,
    display: sanitizeDisplayText(typeof texts.display === "string" ? texts.display : "", 200) || boundName,
    // RECHECK-FIXES3 N3: the record's bio is shown in chrome; strip BiDi/control like titles.
    bio: sanitizeDisplayText(typeof texts.bio === "string" ? texts.bio : "", 500),
    cid: chunkError ? "" : cid,
    sha256: sha256,
    siteType: siteType,
    chunkProgram: chunkProgram,
    chunkError: chunkError,
    avatar: avatar,
    hasSite: cid.length > 0 && !chunkError,
    texts: texts,
  };
}

export function buildProfileEntries(cid, sha256, siteType) {
  const cleanCid = String(cid || "").trim();
  if (!CID_RE.test(cleanCid)) return { ok: false, error: "CID must be 8-128 alphanumeric characters" };
  const entries = { cid: cleanCid };
  const cleanHash = String(sha256 || "").trim().toLowerCase();
  if (cleanHash) {
    if (!SHA256_RE.test(cleanHash)) return { ok: false, error: "SHA-256 must be 64 hex characters" };
    entries["cid.sha256"] = cleanHash;
  }
  const cleanType = String(siteType || "").trim();
  if (cleanType) entries["cid.type"] = cleanType;
  return { ok: true, entries: entries };
}

export function utf8ToBytes(str) {
  const s = String(str || "");
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        i += 1;
        const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
        continue;
      }
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
}

export function bytesToUtf8Strict(bytes) {
  const b = bytes || [];
  let out = "";
  let i = 0;
  while (i < b.length) {
    const b0 = b[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i >= b.length) return { ok: false, error: "Truncated UTF-8 sequence" };
      const b1 = b[i++];
      if ((b1 & 0xc0) !== 0x80) return { ok: false, error: "Invalid UTF-8 continuation byte" };
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 1 >= b.length) return { ok: false, error: "Truncated UTF-8 sequence" };
      const b1 = b[i++];
      const b2 = b[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) {
        return { ok: false, error: "Invalid UTF-8 continuation byte" };
      }
      if (b0 === 0xe0 && b1 < 0xa0) return { ok: false, error: "Overlong UTF-8 sequence" };
      if (b0 === 0xed && b1 >= 0xa0) return { ok: false, error: "UTF-8 surrogate code point" };
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 2 >= b.length) return { ok: false, error: "Truncated UTF-8 sequence" };
      const b1 = b[i++];
      const b2 = b[i++];
      const b3 = b[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) {
        return { ok: false, error: "Invalid UTF-8 continuation byte" };
      }
      if (b0 === 0xf0 && b1 < 0x90) return { ok: false, error: "Overlong UTF-8 sequence" };
      if (b0 === 0xf4 && b1 > 0x8f) return { ok: false, error: "UTF-8 code point out of range" };
      let cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      return { ok: false, error: "Invalid UTF-8 leading byte" };
    }
  }
  return { ok: true, text: out };
}

export function base64DecodedLength(b64) {
  const s = String(b64 || "").replace(/[^A-Za-z0-9+/=]/g, "");
  if (s.length === 0) return 0;
  let pad = 0;
  if (s.length >= 1 && s.charAt(s.length - 1) === "=") pad += 1;
  if (s.length >= 2 && s.charAt(s.length - 2) === "=") pad += 1;
  return Math.max(0, Math.floor((s.length * 3) / 4) - pad);
}

export function bytesToUtf8(bytes) {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      let cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

export function base64ToBytes(b64) {
  const s = String(b64 || "").replace(/[^A-Za-z0-9+/=]/g, "");
  const out = [];
  for (let i = 0; i < s.length; i += 4) {
    const c0 = B64_ALPHA.indexOf(s.charAt(i));
    const c1 = B64_ALPHA.indexOf(s.charAt(i + 1));
    const c2 = s.charAt(i + 2) === "=" ? -1 : B64_ALPHA.indexOf(s.charAt(i + 2));
    const c3 = s.charAt(i + 3) === "=" ? -1 : B64_ALPHA.indexOf(s.charAt(i + 3));
    if (c0 < 0 || c1 < 0) break;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
  }
  return out;
}

export function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += B64_ALPHA[(n >> 18) & 63];
    out += B64_ALPHA[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64_ALPHA[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64_ALPHA[n & 63] : "=";
  }
  return out;
}

function base64UrlEncodeUtf8(str) {
  return bytesToBase64(utf8ToBytes(str)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Pure JS SHA-256 (FIPS 180-4) for QML QV4 verification of storage_module chunks.
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

export function sha256HexBytes(bytes) {
  const len = bytes.length;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = ((len + 9 + 63) & ~63);
  const buf = new Array(paddedLen);
  for (let i = 0; i < len; i++) buf[i] = bytes[i] & 0xff;
  buf[len] = 0x80;
  for (let i = len + 1; i < paddedLen - 8; i++) buf[i] = 0;
  buf[paddedLen - 8] = (bitLenHi >>> 24) & 0xff;
  buf[paddedLen - 7] = (bitLenHi >>> 16) & 0xff;
  buf[paddedLen - 6] = (bitLenHi >>> 8) & 0xff;
  buf[paddedLen - 5] = bitLenHi & 0xff;
  buf[paddedLen - 4] = (bitLenLo >>> 24) & 0xff;
  buf[paddedLen - 3] = (bitLenLo >>> 16) & 0xff;
  buf[paddedLen - 2] = (bitLenLo >>> 8) & 0xff;
  buf[paddedLen - 1] = bitLenLo & 0xff;

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = ((buf[off + i * 4] << 24) | (buf[off + i * 4 + 1] << 16) | (buf[off + i * 4 + 2] << 8) | buf[off + i * 4 + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += ("00000000" + hs[i].toString(16)).slice(-8);
  }
  return hex;
}

export function sha256HexUtf8(str) {
  return sha256HexBytes(utf8ToBytes(str));
}

export function tryParseManifestJson(text) {
  const s = String(text || "").trim();
  if (!s || s.charAt(0) !== "{") return null;
  try {
    const obj = JSON.parse(s);
    if (obj && obj.kind === "lns-site-manifest" && obj.files && typeof obj.files === "object") {
      return obj;
    }
  } catch (e) {}
  return null;
}

export function isValidSegmentName(name) {
  if (typeof name !== "string" || name.length === 0) return false;
  if (name === "." || name === "..") return false;
  if (BIDI_OR_CTRL_RE.test(name)) return false;
  // Security (Finding 1): Reject HTML metacharacters `< > " '` alongside path/URL separators.
  if (/[\/\\?#\s<>"']/.test(name)) return false;
  if (utf8ToBytes(name).length > 255) return false;
  return true;
}

export function validateSaveFilename(rawName) {
  const raw = String(rawName === undefined || rawName === null ? "" : rawName);
  // Checked before trim(): trim() strips U+FEFF and would let a disguised name through.
  if (BIDI_OR_CTRL_RE.test(raw)) {
    return { ok: false, error: "Download filename contains control or BiDi override characters" };
  }
  const name = raw.trim();
  if (!name) return { ok: false, error: "Download filename must not be empty" };
  if (name === "." || name === "..") {
    return { ok: false, error: "Unsafe download filename: " + name };
  }
  if (name.charAt(0) === ".") {
    return { ok: false, error: "Hidden dotfile download names are not allowed: " + name };
  }
  if (BIDI_OR_CTRL_RE.test(name)) {
    return { ok: false, error: "Download filename contains control or BiDi override characters" };
  }
  if (/[\/\\:*?"<>|]/.test(name)) {
    return { ok: false, error: "Download filename contains forbidden characters" };
  }
  if (utf8ToBytes(name).length > 255) {
    return { ok: false, error: "Download filename exceeds 255 bytes" };
  }
  return { ok: true, filename: name };
}

export function buildSaveTargetPath(downloadsDir, rawName) {
  const cleanDir = String(downloadsDir || "").trim().replace(/\/+$/, "");
  if (!cleanDir) {
    return { ok: false, error: "Downloads folder is unavailable (no /tmp fallback allowed)." };
  }
  if (BIDI_OR_CTRL_RE.test(cleanDir)) {
    return { ok: false, error: "Downloads folder path contains control or BiDi characters." };
  }
  const checked = validateSaveFilename(rawName);
  if (!checked.ok) return checked;
  return { ok: true, filename: checked.filename, path: cleanDir + "/" + checked.filename };
}

export function findPinnedSha256(cid, relPath, pageData) {
  const cleanCid = String(cid || "").trim();
  const cleanPath = String(relPath || "").trim();
  if (!pageData || typeof pageData !== "object") return "";
  if (cleanCid && pageData.cid === cleanCid && typeof pageData.sha256 === "string" && SHA256_RE.test(pageData.sha256)) {
    return pageData.sha256.toLowerCase();
  }
  const files = toArray(pageData.files);
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f || typeof f !== "object") continue;
    const matchCid = cleanCid && f.cid === cleanCid;
    const matchPath = cleanPath && f.path === cleanPath;
    if ((matchCid || matchPath) && typeof f.sha256 === "string" && SHA256_RE.test(f.sha256)) {
      return f.sha256.toLowerCase();
    }
  }
  return "";
}

export function createSafeMap() {
  return Object.create(null);
}

export function safeMapGet(map, key) {
  if (!map || typeof map !== "object") return undefined;
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

export function safeMapSet(map, key, value) {
  if (map && typeof map === "object") {
    map[key] = value;
  }
}

export function boundedCacheSet(map, key, value, maxEntries) {
  if (!map || typeof map !== "object" || !key) return;
  const cap = maxEntries || MAX_MEM_CACHE_ENTRIES;
  if (!Object.prototype.hasOwnProperty.call(map, key)) {
    const keys = Object.keys(map);
    while (keys.length >= cap) {
      const oldest = keys.shift();
      delete map[oldest];
    }
  }
  map[key] = value;
}

// Security (Finding 10): Caches are strictly keyed by verified 64-hex SHA-256 content hash,
// NEVER by CID alone, so one site cannot poison or collide with another site's entries.
export function getCachedLinksEntry(cache, _cid, expectedSha256) {
  const exp = expectedSha256 ? String(expectedSha256).trim().toLowerCase() : "";
  if (!SHA256_RE.test(exp)) {
    return { hit: false, mismatch: false, list: null, sha256: "" };
  }
  const entry = safeMapGet(cache, exp);
  if (!entry || typeof entry !== "object") {
    return { hit: false, mismatch: false, list: null, sha256: "" };
  }
  const list = entry.list && entry.list.ok ? entry.list : (entry.ok ? entry : null);
  const cachedSha = typeof entry.sha256 === "string" ? entry.sha256.toLowerCase() : "";
  if (!list || cachedSha !== exp) {
    if (cache && typeof cache === "object") {
      delete cache[exp];
    }
    return { hit: false, mismatch: false, list: null, sha256: "" };
  }
  return { hit: true, mismatch: false, list: list, sha256: cachedSha };
}

export function getCachedImageEntry(cache, _cid, expectedSha256) {
  const exp = expectedSha256 ? String(expectedSha256).trim().toLowerCase() : "";
  if (!SHA256_RE.test(exp)) {
    return { hit: false, mismatch: false, uri: "", file_url: "", svg: null, sha256: "" };
  }
  const entry = safeMapGet(cache, exp);
  if (!entry || typeof entry !== "object") {
    return { hit: false, mismatch: false, uri: "", file_url: "", svg: null, sha256: "" };
  }
  const uri = typeof entry.uri === "string" ? entry.uri : "";
  const fileUrl = typeof entry.file_url === "string" ? entry.file_url : "";
  const svg = entry.svg && entry.svg.kind === "svg" ? entry.svg : null;
  const cachedSha = typeof entry.sha256 === "string" ? entry.sha256.toLowerCase() : "";
  if ((!uri && !fileUrl && !svg) || cachedSha !== exp) {
    if (cache && typeof cache === "object") {
      delete cache[exp];
    }
    return { hit: false, mismatch: false, uri: "", file_url: "", svg: null, sha256: "" };
  }
  return { hit: true, mismatch: false, uri: uri, file_url: fileUrl, svg: svg, sha256: cachedSha };
}

// Security (Finding 6): Never coalesce concurrent downloads unless tab, navigation, CID,
// purpose, assetKind, AND valid expectedSha256 (optional for self-verifying lez-chunk CIDs)
// all match exactly.
export function canCoalesceDownload(existing, incoming) {
  if (!existing || !incoming) return false;
  if (existing.tabId !== incoming.tabId || existing.navSeq !== incoming.navSeq) return false;
  if (!existing.cid || existing.cid !== incoming.cid) return false;
  if (existing.purpose !== incoming.purpose) return false;
  if ((existing.assetKind || "") !== (incoming.assetKind || "")) return false;
  const expA = String(existing.expectedSha256 || "").trim().toLowerCase();
  const expB = String(incoming.expectedSha256 || "").trim().toLowerCase();
  if (expA !== expB) return false;
  if (lezChunkHashFromCid(existing.cid)) {
    return expA === "" || SHA256_RE.test(expA);
  }
  return SHA256_RE.test(expA);
}

// Security (Round 2 New 8): Key active downloads by unique download ID (NEVER by CID),
// so a conflicting same-CID fetch can never silently overwrite an active slot.
export function createDownloadRegistry() {
  return { nextId: 1, byId: createSafeMap() };
}

export function registerActiveDownload(reg, dl) {
  if (!reg || !reg.byId || !dl) return "";
  const id = "dl-" + (reg.nextId++);
  dl.downloadId = id;
  safeMapSet(reg.byId, id, dl);
  return id;
}

export function findCoalesceableDownload(reg, incoming) {
  if (!reg || !reg.byId || !incoming) return null;
  for (const k in reg.byId) {
    if (!Object.prototype.hasOwnProperty.call(reg.byId, k)) continue;
    const cur = reg.byId[k];
    if (cur && canCoalesceDownload(cur, incoming)) return cur;
  }
  return null;
}

export function hasConflictingActiveDownload(reg, incoming) {
  if (!reg || !reg.byId || !incoming || !incoming.cid) return false;
  for (const k in reg.byId) {
    if (!Object.prototype.hasOwnProperty.call(reg.byId, k)) continue;
    const cur = reg.byId[k];
    if (cur && cur.cid === incoming.cid && !canCoalesceDownload(cur, incoming)) {
      return true;
    }
  }
  return false;
}

export function findActiveDownloadBySession(reg, sessionId) {
  const sid = String(sessionId || "").trim();
  if (!sid || !reg || !reg.byId) return null;
  for (const k in reg.byId) {
    if (!Object.prototype.hasOwnProperty.call(reg.byId, k)) continue;
    const cur = reg.byId[k];
    if (cur && (cur.sessionId === sid || cur.cid === sid)) return cur;
  }
  return null;
}

export function removeActiveDownload(reg, downloadId) {
  if (!reg || !reg.byId || !downloadId) return null;
  if (!Object.prototype.hasOwnProperty.call(reg.byId, downloadId)) return null;
  const cur = reg.byId[downloadId];
  delete reg.byId[downloadId];
  return cur;
}

export function listActiveDownloads(reg) {
  const out = [];
  if (!reg || !reg.byId) return out;
  for (const k in reg.byId) {
    if (Object.prototype.hasOwnProperty.call(reg.byId, k) && reg.byId[k]) {
      out.push(reg.byId[k]);
    }
  }
  return out;
}

export function hasActiveDownloadsInRegistry(reg) {
  if (!reg || !reg.byId) return false;
  for (const k in reg.byId) {
    if (Object.prototype.hasOwnProperty.call(reg.byId, k)) return true;
  }
  return false;
}

// Security (Round 2 New 1): Track concurrent staged saves by unique saveId so starting
// a second download never drops or leaks the first download's staging file or verification.
export function createSaveRegistry() {
  return { nextId: 1, byId: createSafeMap() };
}

export function registerActiveSave(reg, save) {
  if (!reg || !reg.byId || !save) return null;
  const id = save.saveId ? String(save.saveId) : ("save-" + (reg.nextId++));
  const entry = Object.assign({}, save, {
    saveId: id,
    startedAt: save.startedAt || Date.now(),
  });
  safeMapSet(reg.byId, id, entry);
  return entry;
}

export function takeMatchingActiveSave(reg, sessionId) {
  const sid = String(sessionId || "").trim();
  if (!sid || !reg || !reg.byId) return null;
  let bestKey = "";
  let bestAt = Infinity;
  for (const k in reg.byId) {
    if (!Object.prototype.hasOwnProperty.call(reg.byId, k)) continue;
    const sv = reg.byId[k];
    if (!sv) continue;
    if (sv.sessionId === sid || sv.cid === sid) {
      const t = Number(sv.startedAt || 0);
      if (t < bestAt) {
        bestAt = t;
        bestKey = k;
      }
    }
  }
  if (!bestKey) return null;
  const found = reg.byId[bestKey];
  delete reg.byId[bestKey];
  return found;
}

export function removeActiveSave(reg, saveId) {
  if (!reg || !reg.byId || !saveId) return null;
  if (!Object.prototype.hasOwnProperty.call(reg.byId, saveId)) return null;
  const sv = reg.byId[saveId];
  delete reg.byId[saveId];
  return sv;
}

export function sweepExpiredSaves(reg, nowMs, timeoutMs) {
  const expired = [];
  if (!reg || !reg.byId) return expired;
  const now = Number(nowMs || Date.now());
  const limit = Number(timeoutMs || STAGED_SAVE_TIMEOUT_MS);
  for (const k in reg.byId) {
    if (!Object.prototype.hasOwnProperty.call(reg.byId, k)) continue;
    const sv = reg.byId[k];
    if (sv && now - (sv.startedAt || 0) >= limit) {
      expired.push(sv);
      delete reg.byId[k];
    }
  }
  return expired;
}

export function listActiveSaves(reg) {
  const out = [];
  if (!reg || !reg.byId) return out;
  for (const k in reg.byId) {
    if (Object.prototype.hasOwnProperty.call(reg.byId, k) && reg.byId[k]) {
      out.push(reg.byId[k]);
    }
  }
  return out;
}

export function hasActiveSaves(reg) {
  if (!reg || !reg.byId) return false;
  for (const k in reg.byId) {
    if (Object.prototype.hasOwnProperty.call(reg.byId, k)) return true;
  }
  return false;
}

// Security (Round 2 New 5): Only show verified downloads (valid CID + pinned 64-hex SHA-256
// for Storage CIDs, or self-verifying lez-chunk CID with optional pinned SHA-256 + safe filename)
// in the chrome bar, bounded to MAX_DOWNLOADS_BAR_ITEMS and short labels.
export function filterVerifiedBarDownloads(downloads, pageData, rootList, manifest, linksCache) {
  const list = toArray(downloads);
  const out = [];
  const seen = createSafeMap();
  for (let i = 0; i < list.length && out.length < MAX_DOWNLOADS_BAR_ITEMS; i++) {
    const item = list[i];
    if (!item || typeof item !== "object") continue;
    let cid = String(item.cid || "").trim();
    if (!cid) {
      const legacyHandle = String(item.chunk_handle || item.chunkHandle || "").trim().toLowerCase();
      if (SHA256_RE.test(legacyHandle)) {
        cid = cidFromLezChunkHash(legacyHandle);
      }
    }
    const relPath = String(item.path || "").trim();
    let sha = String(item.sha256 || findPinnedSha256(cid, relPath, pageData) || "").trim().toLowerCase();
    if ((!cid || !isEntryPinOk(cid, sha)) && relPath && rootList) {
      const resolved = resolveLinksSync(
        rootList,
        relPath,
        function (dirCid, dirSha) {
          const hit = getCachedLinksEntry(linksCache, dirCid, dirSha || "");
          return hit.hit ? { ok: true, list: hit.list, sha256: hit.sha256 } : { ok: false, error: "not cached" };
        },
        linksCache
      );
      if (resolved.ok && resolved.foldersVerified && resolved.entry) {
        if (!cid) cid = resolved.entry.cid;
        if (!SHA256_RE.test(sha) && resolved.entry.sha256) {
          sha = String(resolved.entry.sha256).trim().toLowerCase();
        }
      }
    } else if ((!cid || !isEntryPinOk(cid, sha)) && relPath && manifest && manifest.files) {
      const mEnt = Object.prototype.hasOwnProperty.call(manifest.files, relPath) ? manifest.files[relPath] : null;
      if (mEnt && mEnt.cid) {
        if (!cid) cid = String(mEnt.cid).trim();
        if (!SHA256_RE.test(sha) && mEnt.sha256) {
          sha = String(mEnt.sha256).trim().toLowerCase();
        }
      }
    }
    if (!isEntryPinOk(cid, sha)) continue;
    const rawName = String(item.filename || item.label || "").trim();
    const checked = validateSaveFilename(rawName);
    if (!checked.ok) continue;
    const dedupeKey = cid + "|" + sha + "|" + checked.filename;
    if (safeMapGet(seen, dedupeKey)) continue;
    safeMapSet(seen, dedupeKey, true);
    const cleanDisplay = sanitizeFilenameDisplay(checked.filename);
    const displayLabel = cleanDisplay.length > MAX_DOWNLOAD_LABEL_LEN
      ? cleanDisplay.slice(0, MAX_DOWNLOAD_LABEL_LEN - 3) + "..."
      : cleanDisplay;
    const source = lezChunkHashFromCid(cid) ? "LEZ" : "Logos Storage";
    out.push({
      href: String(item.href || ""),
      cid: cid,
      sha256: sha,
      source: source,
      path: relPath,
      filename: checked.filename,
      label: displayLabel,
      displayLabel: displayLabel,
    });
  }
  return out;
}

// Security (Finding 13): Every download requires an explicit confirmation step displaying
// the real validated filename, CID, and pinned SHA-256 (or self-verifying lez-chunk CID)
// before writing to disk.
export function prepareDownloadConfirmation(item, downloadsDir, resolvedCid, resolvedSha) {
  const relPath = String((item && item.path) || "").trim();
  const untrimmedName = String((item && (item.filename || item.label)) || "");
  if (BIDI_OR_CTRL_RE.test(untrimmedName)) {
    return { ok: false, error: "Download filename contains control or BiDi override characters" };
  }
  const rawName = untrimmedName.trim();
  let cid = String(resolvedCid || (item && item.cid) || "").trim();
  if (!cid) {
    const legacyHandle = String((item && (item.chunk_handle || item.chunkHandle)) || "").trim().toLowerCase();
    if (SHA256_RE.test(legacyHandle)) {
      cid = cidFromLezChunkHash(legacyHandle);
    }
  }
  const sha = String(resolvedSha || (item && item.sha256) || "").trim().toLowerCase();
  if (!CID_RE.test(cid)) {
    return { ok: false, error: "Cannot download: missing or invalid CID." };
  }
  const isLez = Boolean(lezChunkHashFromCid(cid));
  if (!isEntryPinOk(cid, sha)) {
    return { ok: false, error: "Unverified file skipped: download has no pinned 64-hex SHA-256 hash." };
  }
  const target = buildSaveTargetPath(downloadsDir, rawName);
  if (!target.ok) {
    return { ok: false, error: target.error };
  }
  return {
    ok: true,
    requiresConfirmation: true,
    cid: cid,
    sha256: sha,
    source: isLez ? "LEZ" : "Logos Storage",
    filename: target.filename,
    path: target.path,
    relPath: relPath,
  };
}

export function isStaleDownload(dl, currentNavSeq) {
  if (!dl || typeof dl !== "object") return true;
  if (typeof dl.navSeq !== "number") return false;
  return dl.navSeq !== currentNavSeq;
}

export function isLinksContentType(ct) {
  const bare = String(ct || "").split(";")[0].trim().toLowerCase();
  return bare === LINKS_CONTENT_TYPE;
}

export function isLinksListText(text) {
  const s = String(text || "");
  const nl = s.indexOf("\n");
  const first = (nl === -1 ? s : s.slice(0, nl)).replace(/\r$/, "").trim();
  return first === LINKS_HEADER;
}

export function cmpCodePoint(a, b) {
  const ba = utf8ToBytes(a);
  const bb = utf8ToBytes(b);
  const len = ba.length < bb.length ? ba.length : bb.length;
  for (let i = 0; i < len; i++) {
    if (ba[i] !== bb[i]) return ba[i] < bb[i] ? -1 : 1;
  }
  return ba.length < bb.length ? -1 : (ba.length > bb.length ? 1 : 0);
}

/**
 * Parses a per-folder `lns-links/1` list.
 * - Line 1 must be `# lns-links/1`.
 * - Optional `# index <name>` (default `index.html`) and `# title <text>`.
 * - Files: `<name> <cid>[ <sha256>]`
 * - Subfolders: `<name>/ <cid>[ <sha256>]`
 * - Rejects bad lines, duplicates (including file/folder collision), traversal, and invalid CIDs/hashes.
 */
export function parseLinksList(text) {
  const src = String(text === undefined || text === null ? "" : text);
  if (src.length > MAX_LINKS_LIST_BYTES || (src.length > Math.floor(MAX_LINKS_LIST_BYTES / 3) && utf8ToBytes(src).length > MAX_LINKS_LIST_BYTES)) {
    return { ok: false, error: "Links list exceeds maximum size of " + MAX_LINKS_LIST_BYTES + " bytes" };
  }
  // Reject NUL or control chars (ASCII + C1) other than \t, \r, \n
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(src)) {
    return { ok: false, error: "Links list contains invalid control characters" };
  }
  const lines = src.split("\n");
  const firstLine = (lines[0] || "").replace(/\r$/, "").trim();
  if (firstLine !== LINKS_HEADER) {
    return { ok: false, error: "Links list must start with '" + LINKS_HEADER + "'" };
  }

  let indexName = "index.html";
  let hasIndexDirective = false;
  let title = "";
  const byName = Object.create(null);
  const entries = [];

  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const rawLine = lines[i].replace(/\r$/, "");
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.charAt(0) === "#") {
      const rest = trimmed.slice(1).trim();
      if (rest === "index" || rest.indexOf("index ") === 0 || rest.indexOf("index\t") === 0) {
        const val = rest.slice(5).trim();
        if (!isValidSegmentName(val)) {
          return { ok: false, error: "Line " + lineNo + ": invalid # index name '" + val + "'" };
        }
        if (hasIndexDirective) {
          return { ok: false, error: "Line " + lineNo + ": duplicate # index directive" };
        }
        indexName = val;
        hasIndexDirective = true;
      } else if (rest.indexOf("title ") === 0 || rest.indexOf("title\t") === 0) {
        title = rest.slice(5).replace(/\t/g, " ").trim().slice(0, 200);
      }
      continue;
    }

    if (entries.length >= MAX_LINKS_ENTRIES) {
      return { ok: false, error: "Links list exceeds maximum of " + MAX_LINKS_ENTRIES + " entries" };
    }

    const parts = trimmed.split(/[ \t]+/);
    if (parts.length < 2 || parts.length > 3) {
      return { ok: false, error: "Line " + lineNo + ": expected '<name>[/] <cid>[ <sha256>]'" };
    }

    const rawName = parts[0];
    const cid = parts[1];
    const rawSha = parts.length === 3 ? parts[2] : "";

    const isDir = rawName.charAt(rawName.length - 1) === "/";
    const name = isDir ? rawName.slice(0, -1) : rawName;
    if (!isValidSegmentName(name)) {
      return { ok: false, error: "Line " + lineNo + ": invalid entry name '" + rawName + "'" };
    }
    if (!CID_RE.test(cid)) {
      return { ok: false, error: "Line " + lineNo + ": invalid CID '" + cid + "'" };
    }
    let sha256 = "";
    if (rawSha) {
      if (!SHA256_RE.test(rawSha)) {
        return { ok: false, error: "Line " + lineNo + ": invalid SHA-256 '" + rawSha + "'" };
      }
      sha256 = rawSha.toLowerCase();
    }
    if (Object.prototype.hasOwnProperty.call(byName, name)) {
      return { ok: false, error: "Line " + lineNo + ": duplicate entry '" + name + "'" };
    }

    const entry = {
      name: name,
      kind: isDir ? "dir" : "file",
      cid: cid,
      sha256: sha256,
    };
    byName[name] = entry;
    entries.push(entry);
  }

  entries.sort(function (a, b) {
    return cmpCodePoint(a.name, b.name);
  });

  return {
    ok: true,
    version: 1,
    index: indexName,
    title: title,
    entries: entries,
    byName: byName,
  };
}

/**
 * Formats a per-folder `lns-links/1` list with deterministic sorted lines.
 */
export function formatLinksList(spec) {
  const s = spec || {};
  const lines = [LINKS_HEADER];
  const title = s.title ? String(s.title).replace(/[\r\n\t]/g, " ").trim().slice(0, 200) : "";
  if (title) {
    if (CTRL_RE.test(title)) {
      return { ok: false, error: "Title contains control characters" };
    }
    lines.push("# title " + title);
  }
  if (s.index !== undefined && s.index !== null && String(s.index) !== "") {
    const idx = String(s.index);
    if (!isValidSegmentName(idx)) {
      return { ok: false, error: "Invalid index name '" + idx + "'" };
    }
    lines.push("# index " + idx);
  }

  const rawEntries = toArray(s.entries);
  const seen = Object.create(null);
  const normalized = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const item = rawEntries[i];
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Invalid entry at index " + i };
    }
    const name = String(item.name || "");
    const kind = item.kind === "dir" ? "dir" : "file";
    const cid = String(item.cid || "").trim();
    const sha = item.sha256 ? String(item.sha256).trim().toLowerCase() : "";
    if (!isValidSegmentName(name)) {
      return { ok: false, error: "Invalid entry name '" + name + "'" };
    }
    if (!CID_RE.test(cid)) {
      return { ok: false, error: "Invalid CID for '" + name + "'" };
    }
    if (sha && !SHA256_RE.test(sha)) {
      return { ok: false, error: "Invalid SHA-256 for '" + name + "'" };
    }
    if (Object.prototype.hasOwnProperty.call(seen, name)) {
      return { ok: false, error: "Duplicate entry '" + name + "'" };
    }
    seen[name] = true;
    normalized.push({ name: name, kind: kind, cid: cid, sha256: sha });
  }

  normalized.sort(function (a, b) {
    return cmpCodePoint(a.name, b.name);
  });

  for (let i = 0; i < normalized.length; i++) {
    const e = normalized[i];
    let line = e.name + (e.kind === "dir" ? "/" : "") + " " + e.cid;
    if (e.sha256) line += " " + e.sha256;
    lines.push(line);
  }

  return { ok: true, text: lines.join("\n") + "\n" };
}

/**
 * Single synchronous step of walking a per-folder `lns-links/1` tree.
 * Returns `{ action: "fetch_dir" | "found" | "not_found", ... }`.
 */
export function stepLinksResolve(list, segments, stepIndex, trailingSlash) {
  const segs = toArray(segments);
  const idx = stepIndex || 0;
  const reqPath = segs.length === 0 ? "/" : "/" + segs.join("/") + (trailingSlash ? "/" : "");

  if (!list || !list.byName) {
    return { action: "not_found", requestedPath: reqPath, error: "Missing folder list" };
  }

  // Reached target directory (either root `/` or after descending into final folder segment)
  if (idx >= segs.length) {
    const indexName = list.index || "index.html";
    let indexEntry = Object.prototype.hasOwnProperty.call(list.byName, indexName)
      ? list.byName[indexName]
      : null;
    // A folder with no index page but a game file (a game published as a folder: game.hpk, art/, levels/)
    // opens the game, exactly as `# index game.hpk` would.
    if ((!indexEntry || indexEntry.kind !== "file") && Object.prototype.hasOwnProperty.call(list.byName, FOLDER_GAME_FILE)
      && list.byName[FOLDER_GAME_FILE].kind === "file") {
      indexEntry = list.byName[FOLDER_GAME_FILE];
    }
    const dirPrefix = segs.length === 0 ? "" : "/" + segs.join("/");
    const canonicalDir = dirPrefix + "/";
    if (indexEntry && indexEntry.kind === "file") {
      return {
        action: "found",
        entry: indexEntry,
        resolvedPath: canonicalDir + indexEntry.name,
        canonicalUrlPath: canonicalDir,
        canonicalDir: canonicalDir,
        folderEntries: toArray(list.entries),
        folderTitle: list.title || "",
      };
    }
    return {
      action: "not_found",
      requestedPath: reqPath,
      isDirectory: true,
      canonicalUrlPath: canonicalDir,
      folderEntries: toArray(list.entries),
      folderTitle: list.title || "",
      error: "No index page (" + indexName + ") in " + canonicalDir,
    };
  }

  const seg = segs[idx];
  const isLast = idx === segs.length - 1;
  const entry = Object.prototype.hasOwnProperty.call(list.byName, seg) ? list.byName[seg] : null;
  if (!entry) {
    return {
      action: "not_found",
      requestedPath: reqPath,
      isDirectory: false,
      error: "No such page: " + reqPath,
    };
  }

  if (entry.kind === "dir") {
    return {
      action: "fetch_dir",
      name: entry.name,
      cid: entry.cid,
      sha256: entry.sha256 || "",
      nextIndex: idx + 1,
    };
  }

  // Exact file entry
  if (!isLast || trailingSlash) {
    return {
      action: "not_found",
      requestedPath: reqPath,
      isDirectory: false,
      error: "No such page: " + reqPath,
    };
  }

  const resolvedPath = "/" + segs.join("/");
  const canonicalDir = segs.length <= 1 ? "/" : "/" + segs.slice(0, -1).join("/") + "/";
  return {
    action: "found",
    entry: entry,
    resolvedPath: resolvedPath,
    canonicalUrlPath: resolvedPath,
    canonicalDir: canonicalDir,
    folderEntries: toArray(list.entries),
    folderTitle: list.title || "",
  };
}

/**
 * The page shown for a links-list folder that has no index page (and no game.hpk): its entries as links, each
 * opening `<siteBase><dir><name>` (a folder with a trailing `/`). At most MAX_FOLDER_LISTING entries; the rest are
 * counted. null when the folder lists nothing (then "No such page" is right). Names were checked by parseLinksList
 * (no `< > " '`, no separators) and are escaped anyway.
 */
export function folderListingHtml(siteBase, dir, entries, title) {
  const list = toArray(entries);
  if (!list.length) return null;
  const base = String(siteBase || "").replace(/\/+$/, "");
  let d = String(dir || "/");
  if (d.charAt(0) !== "/") d = "/" + d;
  if (d.charAt(d.length - 1) !== "/") d += "/";
  const heading = sanitizeDisplayText(String(title || ""), 200) || ("Files in " + d);
  const shown = Math.min(list.length, MAX_FOLDER_LISTING);
  let items = "";
  for (let i = 0; i < shown; i++) {
    const e = list[i];
    if (!e || !isValidSegmentName(String(e.name || ""))) continue;
    const label = e.name + (e.kind === "dir" ? "/" : "");
    items += "<li><a href=\"" + escapeHtml(base + d + label) + "\">" + escapeHtml(label) + "</a></li>";
  }
  const more = list.length > shown
    ? "<p>And " + (list.length - shown) + " more not shown.</p>"
    : "";
  return "<!doctype html><html><head><title>" + escapeHtml(heading) + "</title></head><body>"
    + "<h1>" + escapeHtml(heading) + "</h1>"
    + "<p>This folder (" + escapeHtml(d) + ") has no index page. It holds:</p>"
    + "<ul>" + items + "</ul>" + more + "</body></html>";
}

/**
 * What the "No such page" card's button does: "root" opens the site's root, unless that is the page that was not
 * found (its button would only reload it): then "back" in the tab's history, or "home" when there is none.
 * { action, label }.
 */
export function notFoundBackTarget(notFoundState, tabUrl, canGoBack) {
  const nf = notFoundState && typeof notFoundState === "object" ? notFoundState : null;
  const base = nf ? String(nf.siteBase || "").replace(/\/+$/, "") : "";
  const url = String(tabUrl || "").split(/[?#]/)[0].replace(/\/+$/, "");
  const atRoot = !nf || !base || String(nf.requestedPath || "/") === "/" || url === base;
  if (!atRoot) return { action: "root", label: "Back to " + base + "/" };
  if (canGoBack) return { action: "back", label: "Go back" };
  return { action: "home", label: "Go to Favorites" };
}

/**
 * Synchronous tree resolver (QV4-safe) using a `loadFolderFn(cid, sha256)` callback and CID cache.
 */
export function resolveLinksSync(rootList, rawPath, loadFolderFn, cache) {
  const norm = normalizePath(rawPath);
  if (!norm.ok) {
    return { ok: false, status: "invalid", error: norm.error };
  }
  const cidCache = cache || Object.create(null);
  let current = rootList;
  let idx = 0;
  let depth = 0;
  let foldersVerified = true;

  while (depth <= MAX_LINKS_DEPTH) {
    const step = stepLinksResolve(current, norm.segments, idx, norm.trailingSlash);
    if (step.action === "found") {
      return {
        ok: true,
        status: "found",
        entry: step.entry,
        resolvedPath: step.resolvedPath,
        canonicalUrlPath: step.canonicalUrlPath,
        canonicalDir: step.canonicalDir,
        folderEntries: step.folderEntries,
        folderTitle: step.folderTitle,
        fragment: norm.fragment,
        foldersVerified: foldersVerified,
      };
    }
    if (step.action === "not_found") {
      return {
        ok: false,
        status: "not_found",
        requestedPath: step.requestedPath,
        isDirectory: !!step.isDirectory,
        canonicalUrlPath: step.canonicalUrlPath || "",
        folderEntries: step.folderEntries || [],
        error: step.error,
      };
    }
    depth += 1;
    if (depth > MAX_LINKS_DEPTH) {
      return { ok: false, status: "error", error: "Folder nesting exceeds limit (" + MAX_LINKS_DEPTH + ")" };
    }
    const expSha = step.sha256 ? String(step.sha256).trim().toLowerCase() : "";
    const hasPinnedSha = SHA256_RE.test(expSha);
    if (!hasPinnedSha && !lezChunkHashFromCid(step.cid)) {
      foldersVerified = false;
    }
    const cached = hasPinnedSha
      ? getCachedLinksEntry(cidCache, step.cid, expSha)
      : { hit: false, mismatch: false, list: null, sha256: "" };
    let nextList = cached.hit ? cached.list : null;
    if (!nextList) {
      if (typeof loadFolderFn !== "function") {
        return { ok: false, status: "error", cid: step.cid, error: "No folder loader provided for CID " + step.cid };
      }
      const loaded = loadFolderFn(step.cid, expSha);
      const loadedList = loaded && loaded.list && loaded.list.ok ? loaded.list : (loaded && loaded.ok ? loaded : null);
      const loadedSha = loaded && typeof loaded.sha256 === "string" ? loaded.sha256.trim().toLowerCase() : "";
      if (!loadedList) {
        return {
          ok: false,
          status: "error",
          cid: step.cid,
          error: (loaded && loaded.error) || ("Failed to load subfolder CID " + step.cid),
        };
      }
      if (hasPinnedSha && loadedSha && loadedSha !== expSha) {
        return {
          ok: false,
          status: "error",
          cid: step.cid,
          error: "SHA-256 mismatch for subfolder CID " + step.cid,
        };
      }
      nextList = loadedList;
      // Security (Finding 10): Only cache folders with a verified pinned SHA-256, keyed strictly by SHA-256.
      if (hasPinnedSha && (!loadedSha || loadedSha === expSha)) {
        boundedCacheSet(cidCache, expSha, { list: nextList, sha256: expSha }, MAX_MEM_CACHE_ENTRIES);
      }
    }
    current = nextList;
    idx = step.nextIndex;
  }
  return { ok: false, status: "error", error: "Folder nesting exceeds limit" };
}

export function isBinaryDownloadPath(path) {
  const clean = String(path || "").split(/[?#]/)[0].toLowerCase();
  return /\.(?:lgx|wasm|zip|tar|gz|tgz|xz|bz2|bin|dmg|deb|rpm|appimage|exe|msi|apk|pdf)$/.test(clean);
}

export function sniffImageMimeBytes(bytes) {
  const b = bytes || [];
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return "image/png";
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return "image/jpeg";
  }
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
    return "image/gif";
  }
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return "image/webp";
  }
  return "";
}

// Security (Finding 9): Parse raster image dimensions from headers WITHOUT decompressing pixels.
export function parseImageDimensions(bytes) {
  const b = bytes || [];
  // PNG: 8-byte signature + length + "IHDR" + 4-byte BE width + 4-byte BE height
  if (
    b.length >= 24 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a &&
    b[12] === 0x49 && b[13] === 0x48 && b[14] === 0x44 && b[15] === 0x52
  ) {
    const w = ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0;
    const h = ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0;
    return { width: w, height: h };
  }
  // GIF87a / GIF89a
  if (
    b.length >= 10 &&
    b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 &&
    (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61
  ) {
    return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) };
  }
  // JPEG: walk markers to SOF0-SOF15 (excluding DHT 0xC4, JPG 0xC8, DAC 0xCC)
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 1 < b.length) {
      if (b[i] !== 0xff) break;
      while (i < b.length && b[i] === 0xff) i += 1;
      if (i >= b.length) break;
      const marker = b[i++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (i + 1 >= b.length) break;
      const segLen = (b[i] << 8) | b[i + 1];
      if (segLen < 2 || i + segLen > b.length) break;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (segLen < 7) return null;
        const h = (b[i + 3] << 8) | b[i + 4];
        const w = (b[i + 5] << 8) | b[i + 6];
        return { width: w, height: h };
      }
      i += segLen;
    }
    return null;
  }
  // WebP: RIFF....WEBP + VP8X / VP8L / VP8
  if (
    b.length >= 30 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    if (b[12] === 0x56 && b[13] === 0x50 && b[14] === 0x38 && b[15] === 0x58) {
      const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
      const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
      return { width: w, height: h };
    }
    if (b[12] === 0x56 && b[13] === 0x50 && b[14] === 0x38 && b[15] === 0x4c && b[20] === 0x2f) {
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (
      b[12] === 0x56 && b[13] === 0x50 && b[14] === 0x38 && b[15] === 0x20 &&
      b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a
    ) {
      return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
    }
  }
  return null;
}

export function validateImageDimensions(bytes) {
  const dims = parseImageDimensions(bytes);
  if (!dims) {
    return { ok: false, error: "Unrecognized or truncated raster image header" };
  }
  if (
    dims.width < 1 ||
    dims.height < 1 ||
    dims.width > MAX_IMAGE_DIM ||
    dims.height > MAX_IMAGE_DIM ||
    dims.width * dims.height > MAX_IMAGE_PIXELS
  ) {
    return {
      ok: false,
      error: "Image dimensions " + dims.width + "x" + dims.height + " exceed safety cap (4096x4096 / 16 MP)",
    };
  }
  return { ok: true, width: dims.width, height: dims.height };
}

export function clampCanvasDim(val, maxDim) {
  const cap = maxDim || MAX_SVG_CANVAS_DIM;
  const n = Number(val);
  if (!isFinite(n) || n <= 0) return 1;
  return Math.max(1, Math.min(cap, Math.round(n)));
}

// Security (Round 2 New 4): Acyclic decode cap for Qt Quick Image.sourceSize so decoded
// RGBA buffers stay proportional to rendered layout size and never exceed MAX_DECODED_IMAGE_DIM.
export function computeImageSourceSizeCap(resolvedBoxW, style, zoom) {
  const z = Number(zoom) > 0 ? Number(zoom) : 1.0;
  const st = style || {};
  const boxW = Math.max(1, Number(resolvedBoxW) || 320);
  const stW = Number(st.width) > 0 ? Number(st.width) * z : 0;
  const stH = Number(st.height) > 0 ? Number(st.height) * z : 0;
  const targetW = stW > 0 ? Math.min(boxW, stW) : boxW;
  const maxW = Math.max(1, Math.min(MAX_DECODED_IMAGE_DIM, Math.ceil(targetW * 2)));
  const maxH = stH > 0
    ? Math.max(1, Math.min(MAX_DECODED_IMAGE_DIM, Math.ceil(stH * 2)))
    : MAX_DECODED_IMAGE_DIM;
  return { width: maxW, height: maxH };
}

export function createPageAssetBudget(initialSvgOps, initialSvgPathBytes) {
  return {
    imagePixels: 0,
    maxImagePixels: MAX_PAGE_IMAGE_PIXELS,
    svgOps: Math.max(0, Number(initialSvgOps) || 0),
    maxSvgOps: MAX_PAGE_SVG_OPS,
    svgPathBytes: Math.max(0, Number(initialSvgPathBytes) || 0),
    maxSvgPathBytes: MAX_PAGE_SVG_PATH_BYTES,
  };
}

export function consumeImagePixelBudget(budget, width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!budget || !isFinite(w) || !isFinite(h) || w < 1 || h < 1 || w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM) {
    return false;
  }
  const pixels = w * h;
  const maxTotal = budget.maxImagePixels || MAX_PAGE_IMAGE_PIXELS;
  if (pixels > MAX_IMAGE_PIXELS || budget.imagePixels + pixels > maxTotal) {
    return false;
  }
  budget.imagePixels += pixels;
  return true;
}

export function measureSvgPatchWork(svgPatch) {
  const ops = toArray(svgPatch && svgPatch.ops);
  let pathBytes = 0;
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (!o) continue;
    if (typeof o.d === "string") pathBytes += o.d.length;
    if (typeof o.points === "string") pathBytes += o.points.length;
  }
  return { ops: ops.length, pathBytes: pathBytes };
}

export function countStaticTreeSvgWork(rootNode) {
  let ops = 0;
  let pathBytes = 0;
  if (!rootNode || typeof rootNode !== "object") return { ops: 0, pathBytes: 0 };
  const stack = [{ node: rootNode, depth: 0 }];
  let visited = 0;
  while (stack.length > 0 && visited < MAX_TREE_WALK_NODES) {
    const cur = stack.pop();
    const n = cur.node;
    if (!n || typeof n !== "object" || cur.depth > MAX_TREE_WALK_DEPTH) continue;
    visited += 1;
    if (n.kind === "svg") {
      const w = measureSvgPatchWork(n);
      ops += w.ops;
      pathBytes += w.pathBytes;
    }
    const kids = toArray(n.children);
    for (let i = kids.length - 1; i >= 0; i--) {
      if (kids[i]) stack.push({ node: kids[i], depth: cur.depth + 1 });
    }
    if (n.summary) stack.push({ node: n.summary, depth: cur.depth + 1 });
  }
  return { ops: ops, pathBytes: pathBytes };
}

export function consumeSvgWorkBudget(budget, svgPatch) {
  if (!budget || !svgPatch) return false;
  const w = measureSvgPatchWork(svgPatch);
  if (w.ops <= 0) return false;
  const maxOps = budget.maxSvgOps || MAX_PAGE_SVG_OPS;
  const maxBytes = budget.maxSvgPathBytes || MAX_PAGE_SVG_PATH_BYTES;
  if (budget.svgOps + w.ops > maxOps || budget.svgPathBytes + w.pathBytes > maxBytes) {
    return false;
  }
  budget.svgOps += w.ops;
  budget.svgPathBytes += w.pathBytes;
  return true;
}

function isValidSvgViewBox(vbW, vbH) {
  if (!isFinite(vbW) || !isFinite(vbH) || vbW <= 0 || vbH <= 0) return false;
  const ratio = Math.max(vbW / vbH, vbH / vbW);
  return isFinite(ratio) && ratio <= MAX_SVG_VIEWBOX_RATIO;
}

function safeHexColor(val) {
  const tok = String(val || "").trim().split(/\s+/)[0].toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(tok)) return tok;
  if (/^#[0-9a-f]{3}$/.test(tok)) {
    return "#" + tok[1] + tok[1] + tok[2] + tok[2] + tok[3] + tok[3];
  }
  const map = {
    white: "#ffffff",
    black: "#000000",
    blue: "#0055ff",
    red: "#dc2626",
    green: "#16a34a",
    yellow: "#eab308",
    orange: "#ea580c",
    purple: "#9333ea",
    gray: "#6b7280",
    grey: "#6b7280",
    navy: "#1e3a8a",
    teal: "#0d9488",
    cyan: "#06b6d4",
    aqua: "#06b6d4",
    magenta: "#d946ef",
    fuchsia: "#d946ef",
    silver: "#cbd5e1",
    maroon: "#7f1d1d",
  };
  return Object.prototype.hasOwnProperty.call(map, tok) ? map[tok] : "";
}

function decodeHtmlEntities(s) {
  return String(s || "")
    .replace(/&rarr;/g, "→")
    .replace(/&larr;/g, "←")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&middot;/g, "·")
    .replace(/&hellip;/g, "…")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Fallback safe HTML sanitizer for Basecamp when bytes arrive via `storage_module` and the
// installed `lns_browser_core` binary does not yet expose `render_html`.
export function sanitizeHtmlFallback(rawHtml, siteBase, currentPath) {
  const src = String(rawHtml || "").slice(0, 131072);
  const curPath = String(currentPath || "/");
  let title = "";
  const tm = src.match(/<title(?:[\s/][^>]*)?>([\s\S]*?)<\/title[^>]*>/i);
  if (tm) title = decodeHtmlEntities(tm[1].trim()).slice(0, 200);

  let bgColor = "";
  let fgColor = "";
  let linkColor = "";
  let svgFill = "";
  const classFills = Object.create(null);
  const styleRe = /<style(?:[\s/][^>]*)?>([\s\S]*?)<\/style[^>]*>/gi;
  let sm;
  while ((sm = styleRe.exec(src)) !== null) {
    const css = sm[1].replace(/\/\*[\s\S]*?\*\//g, "");
    const bodyM = css.match(/(?:^|[}\s])body\s*\{([^}]*)\}/i);
    if (bodyM) {
      const bgM = bodyM[1].match(/background(?:-color)?\s*:\s*([^;]+)/i);
      if (bgM) bgColor = safeHexColor(bgM[1]) || bgColor;
      const fgM = bodyM[1].match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
      if (fgM) fgColor = safeHexColor(fgM[1]) || fgColor;
    }
    const aM = css.match(/(?:^|[}\s])a\s*\{([^}]*)\}/i);
    if (aM) {
      const lcM = aM[1].match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
      if (lcM) linkColor = safeHexColor(lcM[1]) || linkColor;
    }
    const clsRe = /\.([a-zA-Z0-9_-]+)\s*\{([^}]*)\}/g;
    let cm;
    while ((cm = clsRe.exec(css)) !== null) {
      const fM = cm[2].match(/(?:fill|color)\s*:\s*([^;]+)/i);
      const col = fM ? safeHexColor(fM[1]) : "";
      if (col) {
        classFills[cm[1].toLowerCase()] = col;
        if (cm[1].toLowerCase() === "hero") svgFill = col;
      }
    }
  }

  const blocks = [];
  const downloads = [];
  let body = src
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script(?:[\s/][^>]*)?>[\s\S]*?<\/script[^>]*>/gi, "")
    .replace(/<style(?:[\s/][^>]*)?>[\s\S]*?<\/style[^>]*>/gi, "")
    .replace(/<head(?:[\s/][^>]*)?>[\s\S]*?<\/head[^>]*>/gi, "")
    .replace(/<iframe(?:[\s/][^>]*)?>[\s\S]*?<\/iframe[^>]*>/gi, "")
    .replace(/<textarea(?:[\s/][^>]*)?>[\s\S]*?<\/textarea[^>]*>/gi, "")
    .replace(/<noscript(?:[\s/][^>]*)?>[\s\S]*?<\/noscript[^>]*>/gi, "")
    .replace(/<xmp(?:[\s/][^>]*)?>[\s\S]*?<\/xmp[^>]*>/gi, "")
    .replace(/<img(?:[\s/][^>]*)?src\s*=\s*["']https?:[^"']*["'][^>]*>/gi, "");

  // Extract safe inline <svg> blocks and <img> blocks in document order
  const hasSvg = /<svg(?:[\s/][^>]*)?>[\s\S]*?<\/svg[^>]*>/i.test(body);
  if (hasSvg) {
    body = body.replace(/<h1(?:[\s/][^>]*)?class\s*=\s*["'][^"']*\bsr\b[^"']*["'][^>]*>[\s\S]*?<\/h1[^>]*>/gi, "");
  }

  // Collect <a href="..." download="..."> links for native Save buttons (bounded)
  const dlRe = /<a(?:[\s/]([^>]*))?>([\s\S]*?)<\/a[^>]*>/gi;
  let dm;
  while ((dm = dlRe.exec(body)) !== null && downloads.length < MAX_DOWNLOADS_BAR_ITEMS) {
    const aAttrs = dm[1] || "";
    const dlAttrM = aAttrs.match(/(?:^|[\s/])download(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/i);
    const hm = aAttrs.match(/(?:^|[\s/])href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const href = hm ? decodeHtmlEntities((hm[1] || hm[2] || "").trim()) : "";
    if (!href) continue;
    const isCid = /^cid:\/\/([A-Za-z0-9]{8,128})$/i.exec(href);
    const relResolved = !isCid ? resolveRelativeSitePath(href, curPath) : null;
    const explicitDownload = Boolean(dlAttrM);
    const isBinary = relResolved ? isBinaryDownloadPath(relResolved) : false;
    if (!explicitDownload && !isBinary) continue;
    const rawLabel = sanitizeFilenameDisplay(decodeHtmlEntities(dm[2].replace(/<[^>]*>/g, "").trim()));
    const label = rawLabel.slice(0, 64);
    let filename = dlAttrM ? sanitizeFilenameDisplay(decodeHtmlEntities((dlAttrM[1] || dlAttrM[2] || "").trim())) : "";
    if (!filename && relResolved) {
      const parts = relResolved.split(/[?#]/)[0].split("/");
      filename = sanitizeFilenameDisplay(parts[parts.length - 1] || "");
    }
    if (!filename && isCid) filename = isCid[1].slice(0, 12) + ".bin";
    if (isCid) {
      downloads.push({
        href: "cid://" + isCid[1],
        cid: isCid[1],
        path: "",
        filename: filename,
        label: label || filename,
      });
    } else if (relResolved && siteBase) {
      downloads.push({
        href: siteBase + relResolved,
        cid: "",
        path: relResolved.split(/[?#]/)[0],
        filename: filename,
        label: label || filename,
      });
    }
  }

  const SAFE_TAGS = {
    h1: true, h2: true, h3: true, h4: true, p: true, ul: true, ol: true, li: true,
    b: true, strong: true, i: true, em: true, code: true, pre: true, blockquote: true,
    br: true, hr: true, span: true, div: true,
  };

  function cleanFragment(frag) {
    const s = String(frag || "");
    let out = "";
    let idx = 0;
    while (idx < s.length) {
      const lt = s.indexOf("<", idx);
      if (lt === -1) {
        out += escapeHtml(decodeHtmlEntities(s.slice(idx)));
        break;
      }
      if (lt > idx) {
        out += escapeHtml(decodeHtmlEntities(s.slice(idx, lt)));
      }
      if (s.slice(lt, lt + 4) === "<!--") {
        const cEnd = s.indexOf("-->", lt + 4);
        idx = cEnd === -1 ? s.length : cEnd + 3;
        continue;
      }
      const gt = s.indexOf(">", lt + 1);
      if (gt === -1) {
        out += escapeHtml(s.slice(lt));
        break;
      }
      const inside = s.slice(lt + 1, gt);
      const isClose = inside.charAt(0) === "/";
      const rest = isClose ? inside.slice(1) : inside;
      const nameM = rest.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
      if (!nameM) {
        idx = gt + 1;
        continue;
      }
      const low = nameM[1].toLowerCase();
      const attrPart = rest.slice(nameM[0].length);
      if (attrPart.length > 0 && !/^[\s/]/.test(attrPart)) {
        idx = gt + 1;
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(SAFE_TAGS, low)) {
        out += isClose ? "</" + low + ">" : "<" + low + ">";
      } else if (low === "a") {
        if (isClose) {
          out += "</a>";
        } else {
          const hm = attrPart.match(/(?:^|[\s/])href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/i);
          const rawHref = hm ? (hm[1] !== undefined ? hm[1] : (hm[2] !== undefined ? hm[2] : hm[3])) : "";
          const href = decodeHtmlEntities(String(rawHref || "").trim());
          if (/^(lns|cid):\/\//i.test(href) || isExternalHttpsUrl(href)) {
            out += '<a href="' + escapeHtml(href) + '">';
          } else if (href && siteBase) {
            const cleanPath = resolveRelativeSitePath(href, curPath);
            if (cleanPath) {
              out += '<a href="' + escapeHtml(siteBase + cleanPath) + '">';
            }
          }
        }
      }
      idx = gt + 1;
    }
    return out;
  }

  function parseImgTagToBlock(rawImg) {
    const attrs = rawImg.slice(4, rawImg.length - 1);
    const src = decodeHtmlEntities(getSvgAttr(attrs, "src") || "").trim();
    if (!src || CTRL_RE.test(src)) return null;
    const alt = decodeHtmlEntities(getSvgAttr(attrs, "alt") || "");
    const wRaw = Number(String(getSvgAttr(attrs, "width") || "").replace(/px$/i, ""));
    const hRaw = Number(String(getSvgAttr(attrs, "height") || "").replace(/px$/i, ""));
    const width = wRaw > 0 && wRaw <= 2000 ? Math.round(wRaw) : null;
    const height = hRaw > 0 && hRaw <= 2000 ? Math.round(hRaw) : null;

    if (/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(src) && src.length <= 131072) {
      return { kind: "image", data_uri: src, src_cid: "", src_path: "", alt: alt, width: width, height: height };
    }
    const cidM = /^cid:\/\/([A-Za-z0-9]{8,128})$/i.exec(src);
    if (cidM) {
      return { kind: "image", data_uri: "", src_cid: cidM[1], src_path: "", alt: alt, width: width, height: height };
    }
    if (src.indexOf(":") === -1 && src.indexOf("//") !== 0 && siteBase) {
      const rel = resolveRelativeSitePath(src, curPath);
      if (rel) {
        return {
          kind: "image",
          data_uri: "",
          src_cid: "",
          src_path: rel.split(/[?#]/)[0],
          alt: alt,
          width: width,
          height: height,
        };
      }
    }
    return null;
  }

  const mediaRe = /<svg(?:[\s/][^>]*)?>[\s\S]*?<\/svg[^>]*>|<img(?:[\s/][^>]*)?>/gi;
  let lastIdx = 0;
  let m;
  let pageSvgOps = 0;
  let pageSvgPathBytes = 0;
  let imgCount = 0;
  while ((m = mediaRe.exec(body)) !== null && blocks.length < MAX_FALLBACK_BLOCKS) {
    const before = cleanFragment(body.slice(lastIdx, m.index)).trim();
    if (before && blocks.length < MAX_FALLBACK_BLOCKS) blocks.push({ kind: "html", html: before });
    const rawTag = m[0];
    if (/^<img\b/i.test(rawTag)) {
      if (imgCount < MAX_FALLBACK_IMAGES && blocks.length < MAX_FALLBACK_BLOCKS) {
        const imgBlock = parseImgTagToBlock(rawTag);
        if (imgBlock) {
          blocks.push(imgBlock);
          imgCount += 1;
        }
      }
      lastIdx = m.index + rawTag.length;
      continue;
    }
    const rawSvg = rawTag;
    const lowSvg = stripBenignSvgXmlns(rawSvg.toLowerCase());
    const safeSvg =
      rawSvg.length <= 65536 &&
      lowSvg.indexOf("<script") === -1 &&
      lowSvg.indexOf("<foreignobject") === -1 &&
      lowSvg.indexOf("javascript:") === -1 &&
      lowSvg.indexOf("http://") === -1 &&
      lowSvg.indexOf("https://") === -1 &&
      !/\son[a-z]+\s*=/i.test(lowSvg);
    if (safeSvg && pageSvgOps < MAX_PAGE_SVG_OPS && pageSvgPathBytes < MAX_PAGE_SVG_PATH_BYTES && blocks.length < MAX_FALLBACK_BLOCKS) {
      const vb = rawSvg.match(/viewBox\s*=\s*["']\s*([\d.-]+)[\s,]+([\d.-]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
      const vbX = vb ? Number(vb[1]) : 0;
      const vbY = vb ? Number(vb[2]) : 0;
      const vbW = vb && Number(vb[3]) > 0 ? Number(vb[3]) : 600;
      const vbH = vb && Number(vb[4]) > 0 ? Number(vb[4]) : 120;
      if (isValidSvgViewBox(vbW, vbH)) {
        const w = clampCanvasDim(vbW < 120 ? Math.min(760, Math.ceil(vbW * 10)) : Math.min(760, Math.ceil(vbW)), MAX_SVG_CANVAS_DIM);
        const h = clampCanvasDim(Math.max(24, Math.round((w * vbH) / vbW)), MAX_SVG_CANVAS_DIM);
        const fillMatch = rawSvg.slice(0, rawSvg.indexOf(">")).match(/\bfill\s*=\s*["']([^"']+)["']/i);
        const defaultFill = (fillMatch && safeHexColor(fillMatch[1])) || svgFill || linkColor || fgColor || "#0055ff";
        const altMatch = rawSvg.slice(0, rawSvg.indexOf(">")).match(/aria-label\s*=\s*["']([^"']+)["']/i);
        const alt = altMatch ? decodeHtmlEntities(altMatch[1]) : "";
        const rawOps = extractSvgCanvasOps(rawSvg, defaultFill, classFills);
        const ops = [];
        for (let oi = 0; oi < rawOps.length; oi++) {
          if (pageSvgOps >= MAX_PAGE_SVG_OPS) break;
          const o = rawOps[oi];
          const bLen = (o.d ? o.d.length : 0) + (o.points ? o.points.length : 0);
          if (pageSvgPathBytes + bLen > MAX_PAGE_SVG_PATH_BYTES) break;
          pageSvgOps += 1;
          pageSvgPathBytes += bLen;
          ops.push(o);
        }
        if (ops.length > 0) {
          blocks.push({
            kind: "svg",
            alt: alt,
            vb_x: vbX,
            vb_y: vbY,
            vb_w: vbW,
            vb_h: vbH,
            width: w,
            height: h,
            ops: ops,
          });
        } else if (alt) {
          blocks.push({ kind: "html", html: "<h2>" + escapeHtml(alt) + "</h2>" });
        }
      }
    }
    lastIdx = m.index + rawSvg.length;
  }
  const tail = blocks.length < MAX_FALLBACK_BLOCKS ? cleanFragment(body.slice(lastIdx)).trim() : "";
  if (tail) blocks.push({ kind: "html", html: tail });

  const htmlAll = blocks.filter(function (b) { return b.kind === "html"; }).map(function (b) { return b.html; }).join("");
  return {
    title: title,
    html: htmlAll,
    bg_color: bgColor || null,
    fg_color: fgColor || null,
    link_color: linkColor || null,
    blocks: blocks,
    downloads: downloads,
  };
}

function stripBenignSvgXmlns(lowerSvg) {
  return String(lowerSvg || "")
    .replace(/xmlns\s*=\s*"http:\/\/www\.w3\.org\/2000\/svg"/g, "")
    .replace(/xmlns\s*=\s*'http:\/\/www\.w3\.org\/2000\/svg'/g, "")
    .replace(/xmlns:xlink\s*=\s*"http:\/\/www\.w3\.org\/1999\/xlink"/g, "")
    .replace(/xmlns:xlink\s*=\s*'http:\/\/www\.w3\.org\/1999\/xlink'/g, "");
}

export function isSvgPath(rawPath) {
  const clean = String(rawPath || "").split(/[?#]/)[0].trim().toLowerCase();
  return clean.length >= 4 && clean.slice(-4) === ".svg";
}

export function isSvgBytes(bytes) {
  const b = bytes || [];
  if (b.length === 0 || b.length > 262144) return false;
  const sliceLen = Math.min(b.length, 1024);
  const head = bytesToUtf8(b.slice(0, sliceLen)).replace(/^\uFEFF/, "").trim().toLowerCase();
  if (head.indexOf("<svg") === 0) return true;
  if ((head.indexOf("<?xml") === 0 || head.indexOf("<!--") === 0) && head.indexOf("<svg") !== -1) {
    return true;
  }
  return false;
}

export function parseStandaloneSvgToNodePatch(rawSvg, defaultFill) {
  const src = String(rawSvg || "").replace(/^\uFEFF/, "").trim();
  if (!src || src.length > 65536) return null;
  const lowCheck = stripBenignSvgXmlns(src.toLowerCase());
  if (
    lowCheck.indexOf("<script") !== -1 ||
    lowCheck.indexOf("<foreignobject") !== -1 ||
    lowCheck.indexOf("<!doctype") !== -1 ||
    lowCheck.indexOf("<!entity") !== -1 ||
    lowCheck.indexOf("javascript:") !== -1 ||
    lowCheck.indexOf("http://") !== -1 ||
    lowCheck.indexOf("https://") !== -1 ||
    lowCheck.indexOf("data:") !== -1 ||
    lowCheck.indexOf("file:") !== -1 ||
    /\son[a-z]+\s*=/i.test(lowCheck)
  ) {
    return null;
  }
  const svgStart = src.toLowerCase().indexOf("<svg");
  if (svgStart === -1) return null;
  const sub = src.slice(svgStart);
  const gt = sub.indexOf(">");
  if (gt === -1) return null;
  const openTag = sub.slice(0, gt + 1);
  const vb = openTag.match(/viewBox\s*=\s*["']\s*([\d.-]+)[\s,]+([\d.-]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  const wAttr = Number(String(getSvgAttr(openTag, "width") || "").replace(/px$/i, ""));
  const hAttr = Number(String(getSvgAttr(openTag, "height") || "").replace(/px$/i, ""));
  const vbX = vb ? Number(vb[1]) : 0;
  const vbY = vb ? Number(vb[2]) : 0;
  const vbW = vb && Number(vb[3]) > 0 ? Number(vb[3]) : (wAttr > 0 ? wAttr : 100);
  const vbH = vb && Number(vb[4]) > 0 ? Number(vb[4]) : (hAttr > 0 ? hAttr : 100);
  if (!isValidSvgViewBox(vbW, vbH)) return null;
  const natW = clampCanvasDim(wAttr > 0 && wAttr <= MAX_SVG_CANVAS_DIM ? Math.round(wAttr) : Math.min(760, Math.ceil(vbW)), MAX_SVG_CANVAS_DIM);
  const natH = clampCanvasDim(hAttr > 0 && hAttr <= MAX_SVG_CANVAS_DIM ? Math.round(hAttr) : Math.max(1, Math.round((natW * vbH) / (vbW || 1))), MAX_SVG_CANVAS_DIM);
  const fillAttr = getSvgAttr(openTag, "fill");
  const effFill = (fillAttr && safeHexColor(fillAttr)) || defaultFill || "#1b1a17";
  const ops = extractSvgCanvasOps(sub, effFill, null);
  if (ops.length === 0) return null;
  return {
    kind: "svg",
    alt: decodeHtmlEntities(getSvgAttr(openTag, "aria-label") || ""),
    natural_width: natW,
    natural_height: natH,
    vb_x: vbX,
    vb_y: vbY,
    vb_w: vbW,
    vb_h: vbH,
    ops: ops,
  };
}

function getSvgAttr(attrs, name) {
  const re = new RegExp("(?:^|[\\s/])" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", "i");
  const m = String(attrs || "").match(re);
  return m ? (m[1] !== undefined ? m[1] : m[2]) : "";
}

function parseSvgStyleDecls(attrs) {
  const map = Object.create(null);
  const raw = getSvgAttr(attrs, "style");
  if (!raw) return map;
  const parts = raw.split(";");
  for (let i = 0; i < parts.length; i++) {
    const colon = parts[i].indexOf(":");
    if (colon === -1) continue;
    const k = parts[i].slice(0, colon).trim().toLowerCase();
    const v = parts[i].slice(colon + 1).trim();
    if (k && v) map[k] = v;
  }
  return map;
}

function parseSvgPaintValue(rawVal, currentColor) {
  if (!rawVal) return null;
  const low = String(rawVal).trim().toLowerCase();
  if (low === "none" || low === "transparent") return { mode: "none", color: "" };
  if (low === "currentcolor") return { mode: "color", color: currentColor || "#000000" };
  const c = safeHexColor(rawVal);
  return c ? { mode: "color", color: c } : null;
}

function parseSvgTranslate(transformStr) {
  const m = String(transformStr || "").match(/translate\(\s*([^)]+)\)/i);
  if (!m) return { tx: 0, ty: 0 };
  const nums = m[1].trim().split(/[\s,]+/).map(Number);
  return {
    tx: isFinite(nums[0]) ? nums[0] : 0,
    ty: nums.length > 1 && isFinite(nums[1]) ? nums[1] : 0,
  };
}

function sanitizeSvgLinecap(val) {
  const low = String(val || "").trim().toLowerCase();
  return (low === "butt" || low === "round" || low === "square") ? low : null;
}

function sanitizeSvgLinejoin(val) {
  const low = String(val || "").trim().toLowerCase();
  return (low === "miter" || low === "round" || low === "bevel") ? low : null;
}

function parseSvgStrokeWidth(raw) {
  if (!raw) return null;
  const n = Number(String(raw).trim().replace(/px$/i, ""));
  return isFinite(n) && n > 0 ? Math.max(0.1, Math.min(64, n)) : null;
}

function resolveSvgElemStyle(attrs, styleMap, currentColor, classFills) {
  let fillSpec = null;
  const clsAttr = getSvgAttr(attrs, "class");
  if (clsAttr && classFills) {
    const parts = clsAttr.trim().split(/\s+/);
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i].toLowerCase();
      const c = Object.prototype.hasOwnProperty.call(classFills, key) ? classFills[key] : "";
      if (c) fillSpec = { mode: "color", color: c };
    }
  }
  const attrFill = parseSvgPaintValue(getSvgAttr(attrs, "fill"), currentColor);
  if (attrFill) fillSpec = attrFill;
  const styleFill = parseSvgPaintValue(styleMap["fill"], currentColor);
  if (styleFill) fillSpec = styleFill;

  let strokeSpec = null;
  const attrStroke = parseSvgPaintValue(getSvgAttr(attrs, "stroke"), currentColor);
  if (attrStroke) strokeSpec = attrStroke;
  const styleStroke = parseSvgPaintValue(styleMap["stroke"], currentColor);
  if (styleStroke) strokeSpec = styleStroke;

  const strokeWidth = parseSvgStrokeWidth(styleMap["stroke-width"] || getSvgAttr(attrs, "stroke-width"));
  const strokeLinecap = sanitizeSvgLinecap(styleMap["stroke-linecap"] || getSvgAttr(attrs, "stroke-linecap"));
  const strokeLinejoin = sanitizeSvgLinejoin(styleMap["stroke-linejoin"] || getSvgAttr(attrs, "stroke-linejoin"));

  const opRaw = styleMap["opacity"] || styleMap["fill-opacity"] || styleMap["stroke-opacity"] ||
    getSvgAttr(attrs, "opacity") || getSvgAttr(attrs, "fill-opacity") || getSvgAttr(attrs, "stroke-opacity");
  const opacity = opRaw !== "" && opRaw !== undefined && !isNaN(Number(opRaw))
    ? Math.max(0, Math.min(1, Number(opRaw)))
    : 1;

  return {
    fillSpec: fillSpec,
    strokeSpec: strokeSpec,
    strokeWidth: strokeWidth,
    strokeLinecap: strokeLinecap,
    strokeLinejoin: strokeLinejoin,
    opacity: opacity,
  };
}

function deriveSvgGroupState(parent, attrs, defaultFill, classFills) {
  const styleMap = parseSvgStyleDecls(attrs);
  const resolved = resolveSvgElemStyle(attrs, styleMap, defaultFill, classFills);
  let fill = parent.fill;
  let fillNone = parent.fillNone;
  if (resolved.fillSpec) {
    if (resolved.fillSpec.mode === "none") {
      fill = "";
      fillNone = true;
    } else {
      fill = resolved.fillSpec.color;
      fillNone = false;
    }
  }
  let stroke = parent.stroke;
  if (resolved.strokeSpec) {
    stroke = resolved.strokeSpec.mode === "none" ? "" : resolved.strokeSpec.color;
  }
  const tr = parseSvgTranslate(getSvgAttr(attrs, "transform"));
  return {
    fill: fill,
    fillNone: fillNone,
    stroke: stroke,
    strokeWidth: resolved.strokeWidth !== null ? resolved.strokeWidth : parent.strokeWidth,
    strokeLinecap: resolved.strokeLinecap || parent.strokeLinecap,
    strokeLinejoin: resolved.strokeLinejoin || parent.strokeLinejoin,
    opacity: Math.max(0, Math.min(1, parent.opacity * resolved.opacity)),
    tx: parent.tx + tr.tx,
    ty: parent.ty + tr.ty,
  };
}

export function extractSvgCanvasOps(rawSvg, defaultFill, classFills) {
  const defs = Object.create(null);
  const ops = [];
  let rootState = {
    fill: defaultFill || "#000000",
    fillNone: false,
    stroke: "",
    strokeWidth: null,
    strokeLinecap: null,
    strokeLinejoin: null,
    opacity: 1,
    tx: 0,
    ty: 0,
  };
  const groups = [];
  let inDefs = false;
  let seenRootSvg = false;
  let defCount = 0;
  let useCount = 0;
  let totalPathBytes = 0;
  const tagRe = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(String(rawSvg || ""))) !== null && ops.length < MAX_SVG_OPS) {
    const isClose = m[1] === "/";
    const tag = m[2].toLowerCase();
    const rawAttrs = m[3] || "";
    const isSelfClosing = !isClose && /\/\s*$/.test(rawAttrs);
    const attrs = isSelfClosing ? rawAttrs.replace(/\/\s*$/, "") : rawAttrs;

    if (tag === "svg" && !inDefs && !isClose && !seenRootSvg) {
      seenRootSvg = true;
      rootState = deriveSvgGroupState(rootState, attrs, defaultFill, classFills);
      continue;
    }
    if (tag === "defs") {
      inDefs = !isClose;
      continue;
    }
    if (tag === "g" && !inDefs) {
      if (isClose) {
        groups.pop();
      } else if (!isSelfClosing && groups.length < 32) {
        const parent = groups.length > 0 ? groups[groups.length - 1] : rootState;
        groups.push(deriveSvgGroupState(parent, attrs, defaultFill, classFills));
      }
      continue;
    }
    if (isClose) continue;

    const grp = groups.length > 0 ? groups[groups.length - 1] : rootState;
    const effCurrentColor = grp.fill || defaultFill || "#000000";
    const styleMap = parseSvgStyleDecls(attrs);
    const elemStyle = resolveSvgElemStyle(attrs, styleMap, effCurrentColor, classFills);
    const opacity = Math.max(0, Math.min(1, grp.opacity * elemStyle.opacity));

    const fill = elemStyle.fillSpec
      ? (elemStyle.fillSpec.mode === "none" ? "" : elemStyle.fillSpec.color)
      : (grp.fillNone ? "" : (grp.fill || defaultFill || ""));
    const stroke = elemStyle.strokeSpec
      ? (elemStyle.strokeSpec.mode === "none" ? "" : elemStyle.strokeSpec.color)
      : grp.stroke;
    const strokeWidth = elemStyle.strokeWidth !== null ? elemStyle.strokeWidth : grp.strokeWidth;
    const strokeLinecap = elemStyle.strokeLinecap || grp.strokeLinecap;
    const strokeLinejoin = elemStyle.strokeLinejoin || grp.strokeLinejoin;

    if (tag === "path") {
      const d = getSvgAttr(attrs, "d");
      if (!d) continue;
      const id = getSvgAttr(attrs, "id");
      if (id && d.length <= MAX_SVG_TOTAL_PATH_BYTES) {
        const cleanId = id.trim();
        if (cleanId && (Object.prototype.hasOwnProperty.call(defs, cleanId) || defCount < MAX_SVG_DEFS)) {
          if (!Object.prototype.hasOwnProperty.call(defs, cleanId)) defCount += 1;
          defs[cleanId] = d;
        }
      }
      if (inDefs) continue;
      if (!fill && !stroke) continue;
      if (totalPathBytes + d.length > MAX_SVG_TOTAL_PATH_BYTES) break;
      totalPathBytes += d.length;
      const tr = parseSvgTranslate(getSvgAttr(attrs, "transform"));
      ops.push({
        op: "path",
        d: d,
        x: grp.tx + tr.tx,
        y: grp.ty + tr.ty,
        fill: fill || "",
        stroke: stroke || null,
        stroke_width: strokeWidth,
        stroke_linecap: strokeLinecap,
        stroke_linejoin: strokeLinejoin,
        opacity: opacity,
      });
    } else if (tag === "use" && !inDefs) {
      if (useCount >= MAX_SVG_USE_EXPANSIONS) continue;
      const href = (getSvgAttr(attrs, "href") || getSvgAttr(attrs, "xlink:href") || "").trim().replace(/^#/, "");
      const d = Object.prototype.hasOwnProperty.call(defs, href) ? defs[href] : "";
      if (!d) continue;
      if (!fill && !stroke) continue;
      if (totalPathBytes + d.length > MAX_SVG_TOTAL_PATH_BYTES) break;
      useCount += 1;
      totalPathBytes += d.length;
      const x = Number(getSvgAttr(attrs, "x") || 0) || 0;
      const y = Number(getSvgAttr(attrs, "y") || 0) || 0;
      const tr = parseSvgTranslate(getSvgAttr(attrs, "transform"));
      ops.push({
        op: "path",
        d: d,
        x: x + grp.tx + tr.tx,
        y: y + grp.ty + tr.ty,
        fill: fill || "",
        stroke: stroke || null,
        stroke_width: strokeWidth,
        stroke_linecap: strokeLinecap,
        stroke_linejoin: strokeLinejoin,
        opacity: opacity,
      });
    } else if (tag === "rect" && !inDefs) {
      if (!fill && !stroke) continue;
      const x = Number(getSvgAttr(attrs, "x") || 0) || 0;
      const y = Number(getSvgAttr(attrs, "y") || 0) || 0;
      const w = Number(String(getSvgAttr(attrs, "width") || "").replace(/px$/i, ""));
      const h = Number(String(getSvgAttr(attrs, "height") || "").replace(/px$/i, ""));
      const rx = Number(String(getSvgAttr(attrs, "rx") || getSvgAttr(attrs, "ry") || "").replace(/px$/i, "")) || null;
      if (w > 0 && h > 0) {
        ops.push({
          op: "rect",
          x: x + grp.tx,
          y: y + grp.ty,
          w: w,
          h: h,
          rx: rx,
          fill: fill || "",
          stroke: stroke || null,
          stroke_width: strokeWidth,
          stroke_linecap: strokeLinecap,
          stroke_linejoin: strokeLinejoin,
          opacity: opacity,
        });
      }
    } else if (tag === "circle" && !inDefs) {
      if (!fill && !stroke) continue;
      const cx = Number(getSvgAttr(attrs, "cx") || 0) || 0;
      const cy = Number(getSvgAttr(attrs, "cy") || 0) || 0;
      const r = Number(getSvgAttr(attrs, "r") || 0);
      if (r > 0) {
        ops.push({
          op: "circle",
          x: cx + grp.tx,
          y: cy + grp.ty,
          r: r,
          fill: fill || "",
          stroke: stroke || null,
          stroke_width: strokeWidth,
          stroke_linecap: strokeLinecap,
          stroke_linejoin: strokeLinejoin,
          opacity: opacity,
        });
      }
    } else if (tag === "polygon" && !inDefs) {
      const pts = getSvgAttr(attrs, "points");
      if ((fill || stroke) && pts) {
        if (totalPathBytes + pts.length > MAX_SVG_TOTAL_PATH_BYTES) break;
        totalPathBytes += pts.length;
        ops.push({
          op: "polygon",
          points: pts,
          x: grp.tx,
          y: grp.ty,
          fill: fill || "",
          stroke: stroke || null,
          stroke_width: strokeWidth,
          stroke_linecap: strokeLinecap,
          stroke_linejoin: strokeLinejoin,
          opacity: opacity,
        });
      }
    } else if (tag === "line" && !inDefs) {
      if (!stroke) continue;
      const x1 = Number(getSvgAttr(attrs, "x1") || 0) || 0;
      const y1 = Number(getSvgAttr(attrs, "y1") || 0) || 0;
      const x2 = Number(getSvgAttr(attrs, "x2") || 0) || 0;
      const y2 = Number(getSvgAttr(attrs, "y2") || 0) || 0;
      const d = "M" + x1 + " " + y1 + "L" + x2 + " " + y2;
      if (totalPathBytes + d.length > MAX_SVG_TOTAL_PATH_BYTES) break;
      totalPathBytes += d.length;
      ops.push({
        op: "path",
        d: d,
        x: grp.tx,
        y: grp.ty,
        fill: "",
        stroke: stroke,
        stroke_width: strokeWidth !== null ? strokeWidth : 1,
        stroke_linecap: strokeLinecap,
        stroke_linejoin: strokeLinejoin,
        opacity: opacity,
      });
    } else if (tag === "polyline" && !inDefs) {
      const pts = getSvgAttr(attrs, "points");
      if ((!fill && !stroke) || !pts) continue;
      if (totalPathBytes + pts.length > MAX_SVG_TOTAL_PATH_BYTES) break;
      const nums = (String(pts).match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) || []).slice(0, MAX_SVG_POLYGON_TOKENS);
      if (nums.length >= 4) {
        let d = "M" + nums[0] + " " + nums[1];
        for (let p = 2; p + 1 < nums.length; p += 2) {
          d += " L" + nums[p] + " " + nums[p + 1];
        }
        if (totalPathBytes + d.length > MAX_SVG_TOTAL_PATH_BYTES) break;
        totalPathBytes += d.length;
        ops.push({
          op: "path",
          d: d,
          x: grp.tx,
          y: grp.ty,
          fill: fill || "",
          stroke: stroke || null,
          stroke_width: strokeWidth,
          stroke_linecap: strokeLinecap,
          stroke_linejoin: strokeLinejoin,
          opacity: opacity,
        });
      }
    }
  }
  return ops;
}

// Draws a sanitized `kind: "svg"` block onto a QtQuick Canvas 2D context (zero QtSvg dependency).
// Accepts both JS Arrays and Qt QVariantList array-like objects for `block.ops`.
export function drawSvgToCanvas(ctx, block, canvasW, canvasH) {
  if (!ctx || !block || canvasW <= 0 || canvasH <= 0) return;
  const effW = clampCanvasDim(canvasW, MAX_SVG_CANVAS_DIM);
  const effH = clampCanvasDim(canvasH, MAX_SVG_CANVAS_DIM);
  const ops = toArray(block.ops);
  if (ops.length === 0) return;
  const vbX = Number(block.vb_x || 0) || 0;
  const vbY = Number(block.vb_y || 0) || 0;
  const vbW = Number(block.vb_w || 0) > 0 ? Number(block.vb_w) : 100;
  const vbH = Number(block.vb_h || 0) > 0 ? Number(block.vb_h) : 100;
  if (!isValidSvgViewBox(vbW, vbH)) return;

  ctx.clearRect(0, 0, effW, effH);
  ctx.save();
  ctx.scale(effW / vbW, effH / vbH);
  if (vbX !== 0 || vbY !== 0) ctx.translate(-vbX, -vbY);

  const opLimit = Math.min(ops.length, MAX_SVG_OPS);
  let drawnPathBytes = 0;
  for (let i = 0; i < opLimit; i++) {
    const item = ops[i];
    if (!item || (!item.fill && !item.stroke)) continue;
    ctx.save();
    ctx.globalAlpha = item.opacity !== undefined && item.opacity !== null && !isNaN(Number(item.opacity)) ? Number(item.opacity) : 1;
    if (item.fill) ctx.fillStyle = item.fill;
    if (item.stroke) {
      ctx.strokeStyle = item.stroke;
      ctx.lineWidth = Number(item.stroke_width || 1) || 1;
      ctx.lineCap = item.stroke_linecap || "butt";
      ctx.lineJoin = item.stroke_linejoin || "miter";
    }

    if (item.op === "rect") {
      const rx = Number(item.rx || 0) || 0;
      const x = Number(item.x || 0) || 0;
      const y = Number(item.y || 0) || 0;
      const w = Number(item.w || 0) || 0;
      const h = Number(item.h || 0) || 0;
      if (rx > 0) {
        const r = Math.min(rx, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
        if (item.fill) ctx.fill();
        if (item.stroke && ctx.stroke) ctx.stroke();
      } else {
        if (item.fill) ctx.fillRect(x, y, w, h);
        if (item.stroke) {
          if (ctx.strokeRect) {
            ctx.strokeRect(x, y, w, h);
          } else if (ctx.stroke) {
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + w, y);
            ctx.lineTo(x + w, y + h);
            ctx.lineTo(x, y + h);
            ctx.closePath();
            ctx.stroke();
          }
        }
      }
    } else if (item.op === "circle") {
      ctx.beginPath();
      ctx.arc(Number(item.x || 0) || 0, Number(item.y || 0) || 0, Number(item.r || 0) || 0, 0, Math.PI * 2);
      if (item.fill) ctx.fill();
      if (item.stroke && ctx.stroke) ctx.stroke();
    } else if (item.op === "polygon" && item.points) {
      const ptsStr = String(item.points);
      if (drawnPathBytes + ptsStr.length > MAX_SVG_TOTAL_PATH_BYTES) {
        ctx.restore();
        break;
      }
      drawnPathBytes += ptsStr.length;
      const ox = Number(item.x || 0) || 0;
      const oy = Number(item.y || 0) || 0;
      if (ox || oy) ctx.translate(ox, oy);
      const nums = (ptsStr.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) || []).slice(0, MAX_SVG_POLYGON_TOKENS);
      if (nums.length >= 4) {
        ctx.beginPath();
        ctx.moveTo(Number(nums[0]), Number(nums[1]));
        for (let p = 2; p + 1 < nums.length; p += 2) {
          ctx.lineTo(Number(nums[p]), Number(nums[p + 1]));
        }
        ctx.closePath();
        if (item.fill) ctx.fill();
        if (item.stroke && ctx.stroke) ctx.stroke();
      }
    } else if (item.op === "path" && item.d) {
      const dStr = String(item.d);
      if (drawnPathBytes + dStr.length > MAX_SVG_TOTAL_PATH_BYTES) {
        ctx.restore();
        break;
      }
      drawnPathBytes += dStr.length;
      const ox = Number(item.x || 0) || 0;
      const oy = Number(item.y || 0) || 0;
      if (ox || oy) ctx.translate(ox, oy);
      traceSvgPath(ctx, dStr);
      if (item.fill) ctx.fill();
      if (item.stroke && ctx.stroke) ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

function traceSvgPath(ctx, d) {
  const tokens = (String(d || "").match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) || []).slice(0, 4096);
  let i = 0;
  let cmd = "";
  let prevCmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cpx = 0;
  let cpy = 0;
  ctx.beginPath();

  function isCmd(tok) {
    return tok && tok.length === 1 && /[a-zA-Z]/.test(tok);
  }
  function nextNum() {
    return i < tokens.length ? Number(tokens[i++]) : 0;
  }

  while (i < tokens.length) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i++];
    } else if (!cmd) {
      break;
    }
    if (cmd === "M" || cmd === "m") {
      const nx = nextNum();
      const ny = nextNum();
      cx = cmd === "m" ? cx + nx : nx;
      cy = cmd === "m" ? cy + ny : ny;
      sx = cx;
      sy = cy;
      ctx.moveTo(cx, cy);
      prevCmd = cmd;
      cmd = cmd === "m" ? "l" : "L";
    } else if (cmd === "L" || cmd === "l") {
      const nx = nextNum();
      const ny = nextNum();
      cx = cmd === "l" ? cx + nx : nx;
      cy = cmd === "l" ? cy + ny : ny;
      ctx.lineTo(cx, cy);
      prevCmd = cmd;
    } else if (cmd === "H" || cmd === "h") {
      const nx = nextNum();
      cx = cmd === "h" ? cx + nx : nx;
      ctx.lineTo(cx, cy);
      prevCmd = cmd;
    } else if (cmd === "V" || cmd === "v") {
      const ny = nextNum();
      cy = cmd === "v" ? cy + ny : ny;
      ctx.lineTo(cx, cy);
      prevCmd = cmd;
    } else if (cmd === "C" || cmd === "c") {
      const x1 = nextNum(), y1 = nextNum(), x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
      if (cmd === "c") {
        cpx = cx + x2; cpy = cy + y2;
        ctx.bezierCurveTo(cx + x1, cy + y1, cpx, cpy, cx + x, cy + y);
        cx += x; cy += y;
      } else {
        cpx = x2; cpy = y2;
        ctx.bezierCurveTo(x1, y1, x2, y2, x, y);
        cx = x; cy = y;
      }
      prevCmd = cmd;
    } else if (cmd === "S" || cmd === "s") {
      const x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
      const x1 = (prevCmd === "C" || prevCmd === "c" || prevCmd === "S" || prevCmd === "s") ? (2 * cx - cpx) : cx;
      const y1 = (prevCmd === "C" || prevCmd === "c" || prevCmd === "S" || prevCmd === "s") ? (2 * cy - cpy) : cy;
      if (cmd === "s") {
        cpx = cx + x2; cpy = cy + y2;
        ctx.bezierCurveTo(x1, y1, cpx, cpy, cx + x, cy + y);
        cx += x; cy += y;
      } else {
        cpx = x2; cpy = y2;
        ctx.bezierCurveTo(x1, y1, x2, y2, x, y);
        cx = x; cy = y;
      }
      prevCmd = cmd;
    } else if (cmd === "Q" || cmd === "q") {
      const x1 = nextNum(), y1 = nextNum(), x = nextNum(), y = nextNum();
      if (cmd === "q") {
        cpx = cx + x1; cpy = cy + y1;
        ctx.quadraticCurveTo(cpx, cpy, cx + x, cy + y);
        cx += x; cy += y;
      } else {
        cpx = x1; cpy = y1;
        ctx.quadraticCurveTo(x1, y1, x, y);
        cx = x; cy = y;
      }
      prevCmd = cmd;
    } else if (cmd === "T" || cmd === "t") {
      const x = nextNum(), y = nextNum();
      const x1 = (prevCmd === "Q" || prevCmd === "q" || prevCmd === "T" || prevCmd === "t") ? (2 * cx - cpx) : cx;
      const y1 = (prevCmd === "Q" || prevCmd === "q" || prevCmd === "T" || prevCmd === "t") ? (2 * cy - cpy) : cy;
      cpx = x1; cpy = y1;
      if (cmd === "t") {
        ctx.quadraticCurveTo(x1, y1, cx + x, cy + y);
        cx += x; cy += y;
      } else {
        ctx.quadraticCurveTo(x1, y1, x, y);
        cx = x; cy = y;
      }
      prevCmd = cmd;
    } else if (cmd === "Z" || cmd === "z") {
      ctx.closePath();
      cx = sx;
      cy = sy;
      prevCmd = cmd;
      cmd = "";
    } else {
      // Skip unsupported command token gracefully
      prevCmd = "";
      cmd = "";
    }
  }
}

export function buildPublishDeepLink(params) {
  const payload = {};
  const name = normalizeName(params && params.name);
  if (name) payload.name = name;
  if (params && params.cid) payload.cid = String(params.cid).trim();
  if (params && params.sha256) payload.sha256 = String(params.sha256).trim().toLowerCase();
  if (params && params.site_type) payload.site_type = String(params.site_type).trim();
  if (params && params.html) payload.html = String(params.html);
  if (params && params.return_app) payload.return_app = String(params.return_app).trim();
  return "basecamp://intent/names.publish_site?p=" + base64UrlEncodeUtf8(JSON.stringify(payload));
}

export function shortHash(value, head, tail) {
  const s = String(value || "");
  const h = head || 10;
  const t = tail || 8;
  if (s.length <= h + t + 3) return s;
  return s.slice(0, h) + "..." + s.slice(-t);
}

// ── Tabs, Verified State Transitions, Bookmarks & History ─────────────────

export function createTab(id, opts) {
  const o = opts || {};
  return {
    id: id,
    title: String(o.title || ""),
    url: String(o.url || ""),
    siteBase: String(o.siteBase || ""),
    host: String(o.host || ""),
    kind: String(o.kind || ""),
    path: String(o.path || "/"),
    mode: String(o.mode || ""),
    source: String(o.source || ""),
    rootCid: String(o.rootCid || ""),
    rootSha256: String(o.rootSha256 || ""),
    verified: Boolean(o.verified),
    onChainVerified: Boolean(o.onChainVerified),
    staleVersion: o.staleVersion || null,
    skippedUnverifiedCount: Number(o.skippedUnverifiedCount || 0),
    loading: Boolean(o.loading),
    loadProgress: Number(o.loadProgress || 0),
    zoomPercent: clampZoomPercent(o.zoomPercent !== undefined ? o.zoomPercent : 100),
    readingMode: Boolean(o.readingMode),
    history: toArray(o.history),
    historyIdx: typeof o.historyIdx === "number" ? o.historyIdx : -1,
    historyMeta: toArray(o.historyMeta),
    internalPage: String(o.internalPage || ""),
    pageData: o.pageData || null,
    siteInfo: o.siteInfo || null,
    lezChunkInfo: o.lezChunkInfo || null,
    notFoundState: o.notFoundState || null,
    storageError: o.storageError || null,
    noSiteState: o.noSiteState || null,
    navSeq: Number(o.navSeq || 0),
    rawHtml: String(o.rawHtml || ""),
    stylesheetsMap: o.stylesheetsMap || null,
    staticDoc: o.staticDoc || null,
    pdfState: o.pdfState || null,
    fallbackCardState: o.fallbackCardState || null,
    imageDataMap: o.imageDataMap || null,
    fontUrlMap: o.fontUrlMap || null,
    assetBudget: o.assetBudget || createPageAssetBudget(0, 0),
  };
}

// Security (Finding 7): Always clear verified/onChainVerified and prior page state on navigation,
// Stop, error, 404, or no-site so a stale badge can never persist for a failed or new target.
export function beginTabNavigationState(tab, parsed, nextSeq, histState) {
  return Object.assign({}, tab, {
    url: parsed.canonical,
    siteBase: parsed.siteBase,
    host: parsed.kind === "lns" ? parsed.name : parsed.cid,
    kind: parsed.kind,
    path: parsed.path,
    navSeq: nextSeq,
    history: histState.history,
    historyIdx: histState.historyIdx,
    historyMeta: histState && histState.historyMeta ? histState.historyMeta : toArray(tab && tab.historyMeta),
    internalPage: "",
    loading: true,
    loadProgress: 18,
    verified: false,
    onChainVerified: false,
    staleVersion: null,
    skippedUnverifiedCount: 0,
    fetchRoute: "",
    mode: "",
    source: "",
    rootCid: "",
    rootSha256: "",
    staticDoc: null,
    pdfState: null,
    fallbackCardState: null,
    pageData: null,
    siteInfo: null,
    lezChunkInfo: null,
    notFoundState: null,
    storageError: null,
    noSiteState: null,
    rawHtml: "",
    stylesheetsMap: createSafeMap(),
    imageDataMap: createSafeMap(),
    fontUrlMap: createSafeMap(),
    assetBudget: createPageAssetBudget(0, 0),
  });
}

export function stopTabLoadingState(tab) {
  const hasDoc = Boolean(tab && (tab.staticDoc || tab.pdfState || tab.fallbackCardState));
  const isStale = Boolean(hasDoc && tab && tab.staleVersion);
  return Object.assign({}, tab, {
    loading: false,
    loadProgress: 0,
    verified: hasDoc && !isStale ? Boolean(tab.verified) : false,
    onChainVerified: hasDoc && !isStale ? Boolean(tab.onChainVerified) : false,
  });
}

export function errorTabState(tab, cid, path, message, extra) {
  const ex = extra && typeof extra === "object" ? extra : null;
  const errObj = {
    cid: cid || "",
    path: path || "/",
    message: message || "Storage fetch failed",
  };
  if (ex && ex.isLezChunk) {
    errObj.isLezChunk = true;
    errObj.chunkHandle = String(ex.chunkHandle || "");
  }
  return Object.assign({}, tab, {
    loading: false,
    loadProgress: 0,
    verified: false,
    onChainVerified: false,
    staleVersion: null,
    skippedUnverifiedCount: 0,
    staticDoc: null,
    pdfState: null,
    fallbackCardState: null,
    pageData: null,
    source: "",
    lezChunkInfo: null,
    notFoundState: null,
    noSiteState: null,
    storageError: errObj,
  });
}

export function notFoundTabState(tab, requestedPath, siteBase, singlePage) {
  return Object.assign({}, tab, {
    loading: false,
    loadProgress: 0,
    verified: false,
    onChainVerified: false,
    staleVersion: null,
    skippedUnverifiedCount: 0,
    staticDoc: null,
    pdfState: null,
    fallbackCardState: null,
    lezChunkInfo: null,
    storageError: null,
    noSiteState: null,
    notFoundState: {
      requestedPath: requestedPath || "/",
      siteBase: siteBase || (tab ? tab.siteBase : ""),
      singlePage: Boolean(singlePage),
    },
  });
}

export function formatNoSiteMessage(nameOrTab) {
  let raw = "";
  if (typeof nameOrTab === "string") {
    raw = nameOrTab;
  } else if (nameOrTab && typeof nameOrTab === "object") {
    if (nameOrTab.noSiteState && typeof nameOrTab.noSiteState.name === "string") {
      raw = nameOrTab.noSiteState.name;
    } else if (typeof nameOrTab.name === "string") {
      raw = nameOrTab.name;
    } else if (nameOrTab.kind === "lns" && typeof nameOrTab.host === "string") {
      raw = nameOrTab.host;
    }
  }
  const clean = normalizeName(raw);
  if (clean && isValidName(clean)) {
    return "There's no site at lns://" + clean + ".";
  }
  return "There's no site here.";
}

export function noSiteTabState(tab, nameOrInfo) {
  let rawName = "";
  if (typeof nameOrInfo === "string") {
    rawName = nameOrInfo;
  } else if (nameOrInfo && typeof nameOrInfo === "object" && typeof nameOrInfo.name === "string") {
    rawName = nameOrInfo.name;
  }
  if (!rawName && tab && tab.kind === "lns" && typeof tab.host === "string") {
    rawName = tab.host;
  }
  const norm = normalizeName(rawName);
  const cleanName = isValidName(norm) ? norm : "";
  return Object.assign({}, tab, {
    title: cleanName,
    mode: "",
    source: "",
    rootCid: "",
    rootSha256: "",
    loading: false,
    loadProgress: 0,
    verified: false,
    onChainVerified: false,
    staleVersion: null,
    skippedUnverifiedCount: 0,
    staticDoc: null,
    pdfState: null,
    fallbackCardState: null,
    pageData: null,
    siteInfo: null,
    lezChunkInfo: null,
    rawHtml: "",
    notFoundState: null,
    storageError: null,
    noSiteState: { name: cleanName },
  });
}

export function normalizeVerifiedSiteRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = normalizeName(raw.name || "");
  if (!name || !isValidName(name)) return null;
  const rootCid = String(raw.root_cid || raw.rootCid || "").trim();
  const rootSha = String(raw.root_sha256 || raw.rootSha256 || "").trim().toLowerCase();
  if (!CID_RE.test(rootCid) || !SHA256_RE.test(rootSha)) return null;
  const modeRaw = String(raw.mode || "single").trim().toLowerCase();
  const mode = (modeRaw === "links" || modeRaw === "manifest" || modeRaw === "single") ? modeRaw : "single";
  const siteType = String(raw.site_type || raw.siteType || "").trim().toLowerCase().slice(0, 32);
  const verifiedAt = Math.max(0, Math.floor(Number(raw.verified_at !== undefined ? raw.verified_at : raw.verifiedAt) || 0));
  return {
    name: name,
    root_cid: rootCid,
    root_sha256: rootSha,
    mode: mode,
    site_type: siteType,
    verified_at: verifiedAt,
  };
}

export function getLastVerifiedSiteForName(siteMap, rawName) {
  if (!siteMap || typeof siteMap !== "object") return null;
  const name = normalizeName(rawName || "");
  if (!name || !isValidName(name)) return null;
  return normalizeVerifiedSiteRecord(safeMapGet(siteMap, name));
}

export function recordLastVerifiedSite(siteMap, record) {
  const clean = normalizeVerifiedSiteRecord(record);
  const next = Object.assign(createSafeMap(), siteMap || {});
  if (!clean) return next;
  boundedCacheSet(next, clean.name, clean, 256);
  return next;
}

export function hasDifferentVerifiedRoot(savedRecord, targetRootSha256) {
  const saved = normalizeVerifiedSiteRecord(savedRecord);
  const targetSha = String(targetRootSha256 || "").trim().toLowerCase();
  if (!saved || !SHA256_RE.test(targetSha)) return false;
  return saved.root_sha256 !== targetSha;
}

export function formatVersionTime(rawTs, nowMs, useUtc) {
  const ms = normalizeTimestampMs(rawTs);
  if (ms <= 0) return "an earlier visit";
  const now = normalizeTimestampMs(nowMs !== undefined ? nowMs : Date.now()) || Date.now();
  const dayLabel = formatHistoryDayLabel(ms, now, useUtc);
  const hhmm = formatHistoryTime(ms, useUtc);
  if (dayLabel === "Today") return hhmm || "earlier today";
  if (dayLabel === "Yesterday") return hhmm ? ("yesterday at " + hhmm) : "yesterday";
  if (dayLabel === "Earlier") return "an earlier visit";
  return hhmm ? (dayLabel + " at " + hhmm) : dayLabel;
}

export function formatStaleVersionBanner(staleInfo, nowMs, useUtc) {
  if (!staleInfo || typeof staleInfo !== "object") return "";
  const timeStr = formatVersionTime(staleInfo.savedAt, nowMs, useUtc);
  const status = String(staleInfo.status || "loading");
  if (status === "verification_failed") {
    return "Showing the version from " + timeStr + " — the newer version failed verification and was not loaded.";
  }
  if (status === "failed") {
    return "Showing the version from " + timeStr + " — this name now points to a newer version that could not be fetched yet.";
  }
  if (status === "waiting_storage") {
    return "Showing the version from " + timeStr + " — this name now points to a newer version; it will load once Basecamp's Storage node has started.";
  }
  return "Showing the version from " + timeStr + " — this name now points to a newer version that is still loading.";
}

export function staleVersionTabState(tab, staleInfo, pagePatch) {
  const p = pagePatch || {};
  const s = staleInfo || {};
  return Object.assign({}, tab, p, {
    loading: false,
    loadProgress: 100,
    verified: false,
    onChainVerified: false,
    notFoundState: null,
    storageError: null,
    noSiteState: null,
    staleVersion: {
      savedAt: Math.max(0, Math.floor(Number(s.savedAt || s.verified_at || 0))),
      savedRootCid: String(s.savedRootCid || s.root_cid || ""),
      savedRootSha256: String(s.savedRootSha256 || s.root_sha256 || "").toLowerCase(),
      targetRootCid: String(s.targetRootCid || ""),
      targetRootSha256: String(s.targetRootSha256 || "").toLowerCase(),
      status: String(s.status || "loading"),
      detail: String(s.detail || ""),
      attempt: Number(s.attempt || 0),
      maxRetries: Number(s.maxRetries || STORAGE_MAX_RETRIES),
    },
  });
}

export function keepStaleOnUpdateFailureTabState(tab, status, detail) {
  if (!tab || !tab.staleVersion) return tab;
  return Object.assign({}, tab, {
    loading: false,
    verified: false,
    onChainVerified: false,
    storageError: null,
    staleVersion: Object.assign({}, tab.staleVersion, {
      status: String(status || "failed"),
      detail: String(detail || ""),
    }),
  });
}

export function swapVerifiedUpdateTabState(tab, newPagePatch) {
  const p = newPagePatch || {};
  const validVerified = Boolean(
    p.verified === true &&
    p.staticDoc &&
    isValidSha256(p.rootSha256 || (p.pageData && p.pageData.root_sha256) || "")
  );
  if (!validVerified) {
    return keepStaleOnUpdateFailureTabState(
      tab,
      "verification_failed",
      String(p.error || "Newer version failed SHA-256 verification")
    );
  }
  return Object.assign({}, tab, p, {
    loading: false,
    loadProgress: 100,
    verified: true,
    onChainVerified: false,
    staleVersion: null,
    notFoundState: null,
    storageError: null,
    noSiteState: null,
  });
}

export function isLezSource(tab) {
  if (!tab || typeof tab !== "object") return false;
  if (tab.source === "LEZ" || tab.mode === "lez-chunk") return true;
  if (tab.pageData && tab.pageData.source === "LEZ") return true;
  if (tab.lezChunkInfo && typeof tab.lezChunkInfo === "object") return true;
  return false;
}

export function formatBadgeState(tab, badgeExpanded) {
  if (!tab || !tab.url || tab.kind === "internal" || tab.internalPage) {
    return { visible: false, verified: false, label: "" };
  }
  if (tab.noSiteState) {
    // A name with no site shows only "There's no site at lns://NAME": no badge either.
    return { visible: false, verified: false, label: "" };
  }
  if (tab.staleVersion && tab.staticDoc && !tab.storageError && !tab.notFoundState && !tab.noSiteState) {
    return { visible: true, verified: false, stale: true, label: "older version" };
  }
  if (tab.loading) {
    return { visible: true, verified: false, label: "..." };
  }
  const canVerify = Boolean(tab.verified && (tab.staticDoc || tab.pdfState || tab.fallbackCardState) && !tab.storageError && !tab.notFoundState && !tab.noSiteState);
  if (!canVerify) {
    return { visible: true, verified: false, label: "UNVERIFIED" };
  }
  if (isLezSource(tab)) {
    return { visible: true, verified: true, lezChunk: true, source: "LEZ", label: "✓ on LEZ (lez-chunk)" };
  }
  // 0.4.11: a page whose files were fetched directly (not through Mix) says so in the badge.
  const direct = tab.fetchRoute === "direct" && !(tab.onChainVerified && tab.mode === "onchain-page");
  if (direct) {
    return { visible: true, verified: true, direct: true, label: badgeExpanded ? "✓ VERIFIED · DIRECT" : "✓ DIRECT" };
  }
  if (!badgeExpanded) {
    return { visible: true, verified: true, label: "✓" };
  }
  if (tab.onChainVerified && tab.mode === "onchain-page") {
    return { visible: true, verified: true, label: "✓ ON CHAIN" };
  }
  return { visible: true, verified: true, label: "✓ VERIFIED" };
}

export function formatLezChunkPageInfo(info) {
  if (!info || typeof info !== "object") return "";
  const lines = [];
  const handle = String(info.handle || "").trim();
  const root = String(info.root || "").trim();
  const sha = String(info.file_sha256 || info.sha256 || "").trim();
  const sizeNum = Number(info.size || 0);
  const piecesNum = Number(info.pieces || 0);
  const mime = sanitizeDisplayText(info.mime || "", 128) || "application/octet-stream";
  const filename = sanitizeDisplayText(info.filename || "", 200);
  const programId = String(info.program_id || info.programId || "").trim();
  if (handle) lines.push("Handle: " + handle);
  if (root) lines.push("Root: " + root);
  if (sha) lines.push("SHA-256: " + sha);
  if (isFinite(sizeNum) && sizeNum > 0) {
    let human = sizeNum + " B";
    if (sizeNum >= 1024 * 1024) human = (sizeNum / (1024 * 1024)).toFixed(2) + " MiB (" + sizeNum + " bytes)";
    else if (sizeNum >= 1024) human = (sizeNum / 1024).toFixed(1) + " KiB (" + sizeNum + " bytes)";
    lines.push("Size: " + human);
  }
  if (isFinite(piecesNum) && piecesNum > 0) lines.push("Pieces: " + Math.floor(piecesNum));
  // Format 2 files may be stored zstd-compressed: Size is the file, Stored is what LEZ holds.
  const storedNum = Number(info.stored_size || 0);
  if (info.encoding === "zstd" && isFinite(storedNum) && storedNum > 0) {
    lines.push("Stored: " + Math.floor(storedNum) + " bytes, zstd (format " + (Number(info.version) === 2 ? 2 : "?") + ")");
  }
  lines.push("MIME: " + mime);
  if (filename) lines.push("Filename: " + filename);
  if (programId) lines.push("Program: " + programId);
  if (info.from_cache === true) lines.push("Cache: Verified on disk by Merkle root");
  return lines.join("\n");
}

export function closeTabState(tabs, activeIndex, closeIndex) {
  const list = toArray(tabs).slice();
  if (closeIndex < 0 || closeIndex >= list.length) {
    return { tabs: list, activeIndex: activeIndex, closedTab: null, shouldCloseWindow: list.length === 0 };
  }
  const closedTab = list.splice(closeIndex, 1)[0];
  if (list.length === 0) {
    return { tabs: [], activeIndex: -1, closedTab: closedTab, shouldCloseWindow: true };
  }
  let nextIdx = activeIndex;
  if (closeIndex < activeIndex) {
    nextIdx = activeIndex - 1;
  } else if (closeIndex === activeIndex) {
    nextIdx = Math.min(closeIndex, list.length - 1);
  }
  return { tabs: list, activeIndex: nextIdx, closedTab: closedTab, shouldCloseWindow: false };
}

export function pushTabHistory(tab, canonical, title, name) {
  const hist = toArray(tab && tab.history);
  const rawMeta = toArray(tab && tab.historyMeta);
  const meta = [];
  for (let i = 0; i < hist.length; i++) {
    const existing = rawMeta[i];
    meta.push(
      existing && typeof existing === "object"
        ? { url: String(existing.url || hist[i]), title: String(existing.title || ""), name: String(existing.name || "") }
        : { url: String(hist[i]), title: "", name: "" }
    );
  }
  const idx = tab && typeof tab.historyIdx === "number" ? tab.historyIdx : -1;
  if (idx >= 0 && hist[idx] === canonical) {
    if (title || name) {
      meta[idx] = {
        url: canonical,
        title: sanitizeDisplayText(title || meta[idx].title || "", 200),
        name: sanitizeEntryName(name || meta[idx].name || ""),
      };
    }
    return { history: hist, historyIdx: idx, historyMeta: meta };
  }
  const next = hist.slice(0, idx + 1);
  const nextMeta = meta.slice(0, idx + 1);
  next.push(canonical);
  nextMeta.push({
    url: canonical,
    title: sanitizeDisplayText(title || "", 200),
    name: sanitizeEntryName(name || ""),
  });
  while (next.length > 100) {
    next.shift();
    nextMeta.shift();
  }
  return { history: next, historyIdx: next.length - 1, historyMeta: nextMeta };
}

export function updateTabHistoryMeta(tab, title, name) {
  if (!tab) return [];
  const hist = toArray(tab.history);
  const rawMeta = toArray(tab.historyMeta);
  const idx = typeof tab.historyIdx === "number" ? tab.historyIdx : -1;
  const out = [];
  for (let i = 0; i < hist.length; i++) {
    const m = rawMeta[i];
    out.push(
      m && typeof m === "object"
        ? { url: String(m.url || hist[i]), title: String(m.title || ""), name: String(m.name || "") }
        : { url: String(hist[i]), title: "", name: "" }
    );
  }
  if (idx >= 0 && idx < out.length) {
    out[idx] = {
      url: hist[idx],
      title: sanitizeDisplayText(title || out[idx].title || "", 200),
      name: sanitizeEntryName(name || out[idx].name || ""),
    };
  }
  return out;
}

function buildNavDropdownEntry(url, meta, index) {
  const s = String(url || "");
  if (s === INTERNAL_HISTORY_URL) {
    return { index: index, url: s, title: "History", address: "", name: "", isInternal: true };
  }
  if (s === INTERNAL_HOME_URL) {
    return { index: index, url: s, title: "Favorites", address: "", name: "", isInternal: true };
  }
  if (s === INTERNAL_MAP_URL) {
    return { index: index, url: s, title: "Map", address: "", name: "", isInternal: true };
  }
  const parsed = parseUrl(s);
  const resolvedName = (meta && meta.name) ? String(meta.name) : (parsed.ok && parsed.kind === "lns" ? parsed.name : "");
  const fallbackTitle = resolvedName || (parsed.ok && parsed.kind === "cid" ? shortHash(parsed.cid, 10, 6) : s);
  const cleanMetaTitle = meta && meta.title ? sanitizeDisplayText(meta.title, 200) : "";
  const title = cleanMetaTitle || sanitizeDisplayText(fallbackTitle, 200);
  return {
    index: index,
    url: s,
    title: title,
    address: s,
    name: resolvedName,
    isInternal: false,
  };
}

export function getTabBackList(tab, maxItems) {
  if (!canTabGoBack(tab)) return [];
  const hist = toArray(tab.history);
  const meta = toArray(tab.historyMeta);
  const limit = Math.max(1, Math.min(MAX_NAV_DROPDOWN_ITEMS, Number(maxItems) || MAX_NAV_DROPDOWN_ITEMS));
  const out = [];
  for (let i = tab.historyIdx - 1; i >= 0 && out.length < limit; i--) {
    out.push(buildNavDropdownEntry(hist[i], meta[i], i));
  }
  return out;
}

export function getTabForwardList(tab, maxItems) {
  if (!canTabGoForward(tab)) return [];
  const hist = toArray(tab.history);
  const meta = toArray(tab.historyMeta);
  const limit = Math.max(1, Math.min(MAX_NAV_DROPDOWN_ITEMS, Number(maxItems) || MAX_NAV_DROPDOWN_ITEMS));
  const out = [];
  for (let i = tab.historyIdx + 1; i < hist.length && out.length < limit; i++) {
    out.push(buildNavDropdownEntry(hist[i], meta[i], i));
  }
  return out;
}

export function canTabGoBack(tab) {
  return Boolean(tab && typeof tab.historyIdx === "number" && tab.historyIdx > 0);
}

export function canTabGoForward(tab) {
  return Boolean(tab && typeof tab.historyIdx === "number" && tab.historyIdx >= 0 && tab.historyIdx < toArray(tab.history).length - 1);
}

export function formatWindowTitle(tab) {
  if (!tab) return "LNS Browser";
  if (tab.kind === "lns" && tab.host) {
    return tab.host + " — LNS Browser";
  }
  if (tab.kind === "cid" && tab.host) {
    return shortHash(tab.host, 10, 6) + " — LNS Browser";
  }
  const cleanTitle = sanitizeDisplayText(tab.title || "", 200);
  if (cleanTitle) {
    return cleanTitle + " — LNS Browser";
  }
  return "LNS Browser";
}

export function formatTabTitle(tab) {
  if (!tab) return "New Tab";
  if (tab.host) {
    return tab.kind === "cid" ? shortHash(tab.host, 8, 4) : tab.host;
  }
  const cleanTitle = sanitizeDisplayText(tab.title || "", 200);
  if (cleanTitle) {
    return cleanTitle;
  }
  return "New Tab";
}

export function clampWindowGeometry(geom) {
  const g = geom && typeof geom === "object" ? geom : {};
  const rawW = Number(g.width);
  const rawH = Number(g.height);
  const rawX = Number(g.x);
  const rawY = Number(g.y);
  const width = isFinite(rawW) && rawW > 0 ? Math.max(720, Math.min(4096, Math.round(rawW))) : 1120;
  const height = isFinite(rawH) && rawH > 0 ? Math.max(480, Math.min(2560, Math.round(rawH))) : 760;
  const x = isFinite(rawX) ? Math.max(-200, Math.min(6000, Math.round(rawX))) : 120;
  const y = isFinite(rawY) ? Math.max(0, Math.min(3000, Math.round(rawY))) : 80;
  return { x: x, y: y, width: width, height: height };
}

export function clampZoomPercent(pct) {
  const n = Number(pct);
  if (!isFinite(n) || n <= 0) return 100;
  return Math.max(50, Math.min(200, Math.round(n / 10) * 10));
}

export function isBookmarked(bookmarks, url) {
  const clean = String(url || "").trim();
  if (!clean) return false;
  const list = toArray(bookmarks);
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].url === clean) return true;
  }
  return false;
}

export function toggleBookmark(bookmarks, entry) {
  const list = toArray(bookmarks).slice();
  const url = sanitizeStoredUrl((entry && entry.url) || "");
  if (!url) return { bookmarks: list, bookmarked: false };
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].url === url) {
      list.splice(i, 1);
      return { bookmarks: list, bookmarked: false };
    }
  }
  list.unshift({
    url: url,
    title: sanitizeDisplayText((entry && entry.title) || "", 200) || url,
    name: sanitizeEntryName((entry && entry.name) || ""),
    added_at: Number((entry && (entry.added_at || entry.addedAt)) || Math.floor(Date.now() / 1000)),
  });
  return { bookmarks: list.slice(0, 500), bookmarked: true };
}

export function seedDefaultFavorites(bookmarks, alreadySeeded, nowSec) {
  const list = toArray(bookmarks).slice();
  if (alreadySeeded) {
    return { seeded: false, shouldMarkSeeded: false, bookmarks: list };
  }
  if (list.length > 0) {
    return { seeded: false, shouldMarkSeeded: true, bookmarks: list };
  }
  const ts = Number(nowSec) > 0 ? Math.floor(Number(nowSec)) : Math.floor(Date.now() / 1000);
  const defaults = [];
  for (let i = 0; i < DEFAULT_FAVORITES.length; i++) {
    const d = DEFAULT_FAVORITES[i];
    defaults.push({
      url: d.url,
      title: d.title,
      name: d.name,
      added_at: ts,
    });
  }
  return { seeded: true, shouldMarkSeeded: true, bookmarks: defaults };
}

export function addOrUpdateBookmark(bookmarks, entry) {
  const list = toArray(bookmarks).slice();
  const rawUrl = String((entry && entry.url) || "").trim();
  const parsed = parseUrl(rawUrl);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error, bookmarks: list };
  }
  const canonical = parsed.canonical;
  const resolvedName = parsed.kind === "lns" ? parsed.name : "";
  const rawTitle = sanitizeFilenameDisplay((entry && entry.title) || "").replace(/\s+/g, " ").trim();
  const cleanTitle = (rawTitle || resolvedName || (parsed.kind === "cid" ? shortHash(parsed.cid, 10, 6) : canonical)).slice(0, 200);
  const ts = Number((entry && (entry.added_at || entry.addedAt)) || Math.floor(Date.now() / 1000));
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].url === canonical) {
      list[i] = Object.assign({}, list[i], {
        title: cleanTitle,
        name: resolvedName || list[i].name || "",
      });
      return { ok: true, bookmarks: list, entry: list[i] };
    }
  }
  const item = {
    url: canonical,
    title: cleanTitle,
    name: resolvedName,
    added_at: ts,
  };
  list.push(item);
  return { ok: true, bookmarks: list.slice(0, 500), entry: item };
}

export function renameBookmark(bookmarks, url, newTitle) {
  const cleanUrl = String(url || "").trim();
  const cleanTitle = sanitizeFilenameDisplay(newTitle || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const list = toArray(bookmarks).slice();
  if (!cleanUrl || !cleanTitle) return list;
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].url === cleanUrl) {
      list[i] = Object.assign({}, list[i], { title: cleanTitle });
      break;
    }
  }
  return list;
}

export function removeBookmark(bookmarks, url) {
  const cleanUrl = String(url || "").trim();
  const list = toArray(bookmarks);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].url !== cleanUrl) out.push(list[i]);
  }
  return out;
}

const SITE_ICON_PALETTE = [
  "#2E6F95",
  "#3B7A57",
  "#8C5A2B",
  "#6D4C93",
  "#B3533C",
  "#2C7A7B",
  "#4A5D9E",
  "#8A6B2F",
  "#9B4A6A",
  "#4E6E58",
];

export function siteNameForUrl(url, fallbackName) {
  const fb = normalizeName(fallbackName || "");
  if (fb && isValidName(fb)) return fb;
  const s = String(url || "").trim();
  if (!s || s === INTERNAL_HISTORY_URL || s === INTERNAL_HOME_URL || s === INTERNAL_MAP_URL) return "";
  const parsed = parseUrl(s);
  if (parsed.ok) {
    if (parsed.kind === "lns") return parsed.name;
    if (parsed.kind === "cid") return parsed.cid;
  }
  return "";
}

export function siteInitial(title, name, url) {
  const t = String(title || "").trim();
  let candidate = "";
  if (t && !/^(?:lns|cid):\/\//i.test(t)) {
    candidate = t;
  } else {
    candidate = String(name || "").trim() || siteNameForUrl(url, "") || t;
  }
  for (let i = 0; i < candidate.length; i++) {
    const ch = candidate.charAt(i);
    if (/[A-Za-z0-9]/.test(ch)) return ch.toUpperCase();
  }
  return candidate ? candidate.charAt(0).toUpperCase() : "?";
}

export function siteColorForName(nameOrUrl) {
  const key = siteNameForUrl(nameOrUrl, "") || String(nameOrUrl || "").trim().toLowerCase() || "lns";
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return SITE_ICON_PALETTE[h % SITE_ICON_PALETTE.length];
}

export function getAvatarUrlForName(avatarMap, nameOrUrl) {
  if (!avatarMap || typeof avatarMap !== "object") return "";
  const key = siteNameForUrl(nameOrUrl, "");
  if (!key || !isValidName(key)) return "";
  const val = safeMapGet(avatarMap, key);
  if (typeof val === "string" && val.indexOf("file://") === 0) {
    return val;
  }
  return "";
}

export function removeHistoryEntry(historyList, url) {
  const cleanUrl = String(url || "").trim();
  const list = toArray(historyList);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].url !== cleanUrl) out.push(list[i]);
  }
  return out;
}

export function filterHistoryEntries(historyList, query) {
  const list = toArray(historyList);
  const q = String(query || "").trim().toLowerCase();
  if (!q) return list.slice();
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!it) continue;
    const t = String(it.title || "").toLowerCase();
    const u = String(it.url || "").toLowerCase();
    const n = String(it.name || "").toLowerCase();
    if (t.indexOf(q) !== -1 || u.indexOf(q) !== -1 || n.indexOf(q) !== -1) {
      out.push(it);
    }
  }
  return out;
}

export function normalizeTimestampMs(rawTs) {
  const n = Number(rawTs);
  if (!isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? Math.floor(n * 1000) : Math.floor(n);
}

const HISTORY_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HISTORY_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pad2(n) {
  return n < 10 ? "0" + String(n) : String(n);
}

function dateParts(ms, useUtc) {
  const d = new Date(ms);
  if (useUtc) {
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth(),
      day: d.getUTCDate(),
      dow: d.getUTCDay(),
      hours: d.getUTCHours(),
      minutes: d.getUTCMinutes(),
    };
  }
  return {
    year: d.getFullYear(),
    month: d.getMonth(),
    day: d.getDate(),
    dow: d.getDay(),
    hours: d.getHours(),
    minutes: d.getMinutes(),
  };
}

export function formatHistoryTime(rawTs, useUtc) {
  const ms = normalizeTimestampMs(rawTs);
  if (ms <= 0) return "";
  const p = dateParts(ms, Boolean(useUtc));
  return pad2(p.hours) + ":" + pad2(p.minutes);
}

export function formatHistoryDayLabel(rawTs, nowMs, useUtc) {
  const ms = normalizeTimestampMs(rawTs);
  if (ms <= 0) return "Earlier";
  const now = normalizeTimestampMs(nowMs !== undefined ? nowMs : Date.now()) || Date.now();
  const tp = dateParts(ms, Boolean(useUtc));
  const np = dateParts(now, Boolean(useUtc));
  const tDay = Math.floor(Date.UTC(tp.year, tp.month, tp.day) / 86400000);
  const nDay = Math.floor(Date.UTC(np.year, np.month, np.day) / 86400000);
  const diff = nDay - tDay;
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return HISTORY_WEEKDAYS[tp.dow] + ", " + HISTORY_MONTHS[tp.month] + " " + tp.day + ", " + tp.year;
}

export function groupHistoryByDay(historyList, nowMs, useUtc) {
  const list = toArray(historyList);
  const now = normalizeTimestampMs(nowMs !== undefined ? nowMs : Date.now()) || Date.now();
  const dated = [];
  const earlier = [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!it || !it.url) continue;
    const rawTs = it.visited_at !== undefined ? it.visited_at : it.visitedAt;
    const ms = normalizeTimestampMs(rawTs);
    const enriched = Object.assign({}, it, {
      title: sanitizeDisplayText(it.title || it.name || it.url, 200) || sanitizeDisplayText(it.url, MAX_URL_BYTES),
      name: sanitizeEntryName(it.name || siteNameForUrl(it.url, "")),
      visited_at: ms > 0 ? Math.floor(ms / 1000) : 0,
      timeLabel: formatHistoryTime(ms, useUtc),
      _tsMs: ms,
      _origIdx: i,
    });
    if (ms > 0) {
      dated.push(enriched);
    } else {
      earlier.push(enriched);
    }
  }
  dated.sort(function (a, b) {
    if (b._tsMs !== a._tsMs) return b._tsMs - a._tsMs;
    return a._origIdx - b._origIdx;
  });

  const groups = [];
  const byKey = createSafeMap();
  for (let i = 0; i < dated.length; i++) {
    const item = dated[i];
    const tp = dateParts(item._tsMs, Boolean(useUtc));
    const key = tp.year + "-" + pad2(tp.month + 1) + "-" + pad2(tp.day);
    let grp = safeMapGet(byKey, key);
    if (!grp) {
      grp = {
        key: key,
        label: formatHistoryDayLabel(item._tsMs, now, useUtc),
        items: [],
      };
      safeMapSet(byKey, key, grp);
      groups.push(grp);
    }
    grp.items.push({
      url: item.url,
      title: item.title,
      name: item.name,
      visited_at: item.visited_at,
      timeLabel: item.timeLabel,
    });
  }
  if (earlier.length > 0) {
    const earlierItems = [];
    for (let i = 0; i < earlier.length; i++) {
      const e = earlier[i];
      earlierItems.push({
        url: e.url,
        title: e.title,
        name: e.name,
        visited_at: 0,
        timeLabel: "",
      });
    }
    groups.push({
      key: "earlier",
      label: "Earlier",
      items: earlierItems,
    });
  }
  return groups;
}

export function recordHistoryEntry(historyList, entry, maxEntries) {
  const limit = maxEntries || 200;
  const url = sanitizeStoredUrl((entry && entry.url) || "");
  if (!url) return toArray(historyList);
  const existing = toArray(historyList);
  const out = [{
    url: url,
    title: sanitizeDisplayText((entry && entry.title) || "", 200) || url,
    name: sanitizeEntryName((entry && entry.name) || ""),
    visited_at: Number((entry && (entry.visited_at || entry.visitedAt)) || Math.floor(Date.now() / 1000)),
  }];
  for (let i = 0; i < existing.length && out.length < limit; i++) {
    const item = existing[i];
    if (item && item.url && item.url !== url) {
      out.push(item);
    }
  }
  return out;
}

export function extractRecentSites(historyList, maxSites) {
  const limit = maxSites || 8;
  const list = toArray(historyList);
  const seen = Object.create(null);
  const out = [];
  for (let i = 0; i < list.length && out.length < limit; i++) {
    const item = list[i];
    if (!item || !item.url) continue;
    const parsed = parseUrl(item.url);
    if (!parsed.ok) continue;
    const key = parsed.siteBase;
    if (Object.prototype.hasOwnProperty.call(seen, key)) continue;
    seen[key] = true;
    out.push({
      siteBase: parsed.siteBase,
      url: parsed.siteBase,
      name: parsed.kind === "lns" ? parsed.name : shortHash(parsed.cid, 10, 6),
      title: item.title || (parsed.kind === "lns" ? parsed.name : shortHash(parsed.cid, 10, 6)),
      lastPath: parsed.path,
      visited_at: item.visited_at || 0,
    });
  }
  return out;
}

export function countTextMatches(htmlOrText, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 0;
  const plain = decodeHtmlEntities(String(htmlOrText || "").replace(/<[^>]*>/g, " ")).toLowerCase();
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = plain.indexOf(q, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + q.length;
  }
  return count;
}

// ── Native Static Profile v1 Helpers (Qt Quick Renderer) ──────────────────

function toHex2(n) {
  const clamped = Math.max(0, Math.min(255, Math.round(Number(n) || 0)));
  const h = clamped.toString(16);
  return h.length < 2 ? "0" + h : h;
}

/**
 * Returns true when a CSS color represents full transparency (`transparent` or alpha 0).
 */
export function isTransparentColor(cssColor) {
  if (cssColor === null || cssColor === undefined) return false;
  const s = String(cssColor).trim().toLowerCase();
  if (!s) return false;
  if (s === "transparent" || s === "none") return true;
  if (/^#00[0-9a-f]{6}$/.test(s)) return true; // Qt #aarrggbb with alpha 00
  const rgbaM = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/.exec(s);
  if (rgbaM) {
    const a = Number(rgbaM[4]);
    return isFinite(a) && a <= 0.0005;
  }
  return false;
}

/**
 * Converts CSS colors (`#rrggbb`, `#rgb`, `rgb(...)`, `rgba(...)`, `transparent`)
 * into Qt Quick `color`-compatible strings (`#rrggbb` or `#aarrggbb`).
 * Explicit `transparent` or alpha-0 colors ALWAYS return `"transparent"` (never a visible fallback).
 */
export function qtColor(cssColor, fallback) {
  const fb = fallback !== undefined ? fallback : "transparent";
  if (cssColor === null || cssColor === undefined) return fb;
  const s = String(cssColor).trim();
  if (!s) return fb;
  const low = s.toLowerCase();
  if (low === "transparent") return "transparent";
  if (low === "none") return fb;
  if (/^#[0-9a-f]{6}$/i.test(s)) return low;
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return ("#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
  }
  const rgbaM = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (rgbaM) {
    const r = Number(rgbaM[1]);
    const g = Number(rgbaM[2]);
    const b = Number(rgbaM[3]);
    const a = rgbaM[4] !== undefined ? Math.max(0, Math.min(1, Number(rgbaM[4]))) : 1;
    if (a <= 0.0005) return "transparent";
    const hexRgb = toHex2(r) + toHex2(g) + toHex2(b);
    if (a >= 0.999) return "#" + hexRgb;
    return "#" + toHex2(a * 255) + hexRgb;
  }
  return s;
}

/**
 * Computes CSS line-height in pixels (`unitless line-height * element's own font-size`).
 * Used with Qt Quick `Text.FixedHeight` so unitless `1.5` / `1.2` / `1` matches CSS instead of
 * multiplying the font's built-in leading.
 */
export function computeLineHeightPx(fontSize, lineHeight, zoom) {
  const z = Number(zoom) > 0 ? Number(zoom) : 1.0;
  const fs = Math.max(9, Math.round(Number(fontSize || 16) * z));
  const lh = Number(lineHeight);
  const mult = isFinite(lh) && lh > 0 ? Math.max(0.8, Math.min(4.0, lh)) : 1.45;
  return Math.max(fs, Math.round(fs * mult));
}

/**
 * Converts a local `file://` URL (such as `Qt.resolvedUrl("../cache/")`) into a normalized local
 * filesystem path. Rejects non-`file://` schemes, `..` traversal, and control characters.
 */
export function fileUrlToLocalPath(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s || CTRL_RE.test(s)) return "";
  if (!/^file:\/\//i.test(s)) return "";
  let rest = s.slice(7);
  if (/^localhost\//i.test(rest)) {
    rest = rest.slice(9);
  }
  let decoded = rest;
  try {
    decoded = decodeURIComponent(rest);
  } catch (e) {
    return "";
  }
  if (!decoded || CTRL_RE.test(decoded)) return "";
  // Windows drive URL `file:///C:/...` -> `C:/...`
  if (/^\/[A-Za-z]:\//.test(decoded)) {
    decoded = decoded.slice(1);
  }
  const segs = decoded.split(/[\/\\]/);
  for (let i = 0; i < segs.length; i++) {
    if (segs[i] === "..") return "";
  }
  const cleaned = decoded.length > 1 ? decoded.replace(/\/+$/, "") : decoded;
  return cleaned;
}

const GENERIC_FONT_FAMILIES = {
  "sans-serif": true,
  serif: true,
  monospace: true,
  "system-ui": true,
  "-apple-system": true,
  blinkmacsystemfont: true,
  "ui-sans-serif": true,
  "ui-serif": true,
  "ui-monospace": true,
  "ui-rounded": true,
  cursive: true,
  fantasy: true,
  emoji: true,
  math: true,
  fangsong: true,
};

export function isGenericFontFamily(name) {
  const low = String(name || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(GENERIC_FONT_FAMILIES, low);
}

const RESERVED_CHROME_FONT_FAMILIES = {
  "avenir next": true,
  avenir: true,
  menlo: true,
  "sf pro": true,
  "sf pro text": true,
  "sf pro display": true,
  "sf mono": true,
  helvetica: true,
  "helvetica neue": true,
  arial: true,
  georgia: true,
  times: true,
  "times new roman": true,
  courier: true,
  "courier new": true,
  "segoe ui": true,
  roboto: true,
  ubuntu: true,
  "dejavu sans": true,
  "dejavu sans mono": true,
  "noto sans": true,
  inter: true,
  "liberation sans": true,
  "liberation mono": true,
  cantarell: true,
  "fira sans": true,
  "fira code": true,
  monaco: true,
  consolas: true,
  "lucida grande": true,
};

// Security (Round 2 New 3): Reject browser-chrome and system UI font family names
// so untrusted `@font-face` files cannot hijack or collide with trusted chrome fonts.
export function isReservedChromeFontFamily(name) {
  const norm = String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!norm) return true;
  if (isGenericFontFamily(norm)) return true;
  if (Object.prototype.hasOwnProperty.call(RESERVED_CHROME_FONT_FAMILIES, norm)) return true;
  if (norm.indexOf(".sf") === 0 || norm.indexOf(".apple") === 0 || norm.indexOf("system") === 0 || norm.indexOf("lns-") === 0) {
    return true;
  }
  return false;
}

// Security (Round 2 New 3): Isolated site fonts rewritten by `lns_browser_core` ALWAYS
// carry a deterministic private SFNT family name `lns-<12hex>`.
export function isPrivateSiteFontName(name) {
  return PRIVATE_SITE_FONT_RE.test(String(name || "").trim());
}

/**
 * Maps a CSS `font-family` stack to a Qt Quick font family name, preferring verified
 * site `@font-face` fonts loaded via `FontLoader` while NEVER allowing generic CSS
 * family keywords (`sans-serif`, `monospace`, `serif`, etc.) or browser-chrome font
 * families (`Avenir Next`, `Menlo`, etc.) to be overridden.
 */
export function resolveQtFontFamily(cssFontFamily, loadedFontMap, defaultSans, defaultMono) {
  const sans = defaultSans || "Avenir Next";
  const mono = defaultMono || "Menlo";
  const sansLow = String(sans).trim().toLowerCase();
  const monoLow = String(mono).trim().toLowerCase();
  const raw = String(cssFontFamily || "").trim();
  if (!raw) return sans;
  const parts = raw.split(",");
  for (let i = 0; i < parts.length; i++) {
    let tok = parts[i].trim();
    if ((tok.charAt(0) === '"' && tok.charAt(tok.length - 1) === '"') ||
        (tok.charAt(0) === "'" && tok.charAt(tok.length - 1) === "'")) {
      tok = tok.slice(1, -1).trim();
    }
    if (!tok) continue;
    const low = tok.toLowerCase();
    // Security (Finding 12 & Round 2 New 3): Check generic & chrome families BEFORE loadedFontMap
    // so a malicious page cannot hijack `sans-serif` / `monospace` / `Avenir Next` / `Menlo`.
    if (low === "sans-serif" || low === "system-ui" || low === "-apple-system" || low === "blinkmacsystemfont" || low === "ui-sans-serif" || low === "ui-rounded") {
      return sans;
    }
    if (low === "monospace" || low === "ui-monospace") {
      return mono;
    }
    if (low === "serif" || low === "ui-serif") {
      return "Georgia";
    }
    if (isGenericFontFamily(low)) {
      return sans;
    }
    const isReserved = isReservedChromeFontFamily(low) || low === sansLow || low === monoLow;
    if (!isReserved && loadedFontMap && Object.prototype.hasOwnProperty.call(loadedFontMap, low) && loadedFontMap[low]) {
      const mapped = String(loadedFontMap[low]).trim();
      const mappedLow = mapped.toLowerCase();
      if (mapped && !isGenericFontFamily(mappedLow) && mappedLow !== sansLow && mappedLow !== monoLow && (!isReservedChromeFontFamily(mappedLow) || isPrivateSiteFontName(mapped))) {
        return mapped;
      }
    }
    if (i === parts.length - 1) {
      return tok;
    }
  }
  return sans;
}

/**
 * Computes the available target box width before shrink-to-fit clamping.
 */
export function computeTargetBoxWidth(style, availableWidth, zoom) {
  const st = style || {};
  const z = Number(zoom) > 0 ? Number(zoom) : 1.0;
  const mLeft = Math.max(0, Number(st.margin_left || 0) * z);
  const mRight = Math.max(0, Number(st.margin_right || 0) * z);
  const maxSlotW = Math.max(0, (Number(availableWidth) || 0) - mLeft - mRight);
  let w = maxSlotW;
  if (st.width !== null && st.width !== undefined && Number(st.width) > 0) {
    w = Math.min(maxSlotW, Number(st.width) * z);
  } else if (st.width_pct !== null && st.width_pct !== undefined && Number(st.width_pct) > 0) {
    w = maxSlotW * (Number(st.width_pct) / 100.0);
  }
  if (st.max_width !== null && st.max_width !== undefined && Number(st.max_width) > 0) {
    w = Math.min(w, Number(st.max_width) * z);
  }
  if (st.min_width !== null && st.min_width !== undefined && Number(st.min_width) > 0) {
    w = Math.max(w, Math.min(maxSlotW, Number(st.min_width) * z));
  }
  return Math.max(0, w);
}

/**
 * Resolves final box width from target width and strictly bottom-up natural box width.
 */
export function computeResolvedBoxWidth(targetBoxW, naturalBoxW, shrinkToFit) {
  const target = Math.max(0, Number(targetBoxW) || 0);
  if (shrinkToFit) {
    return Math.min(target, Math.max(0, Number(naturalBoxW) || 0));
  }
  return target;
}

/**
 * Computes unconstrained natural width for a horizontal flex container from its children's natural widths.
 */
export function computeFlexNaturalWidth(items, gap) {
  const list = toArray(items);
  if (list.length === 0) return 0;
  const g = Math.max(0, Number(gap) || 0);
  let sum = 0;
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    sum += Math.max(0, Number(it && it.naturalW) || 0);
  }
  return sum + (list.length > 1 ? g * (list.length - 1) : 0);
}

/**
 * Acyclic horizontal flex-row layout solver (handles flex-grow, shrink-to-fit, overflow shrink,
 * `margin-left: auto` / `margin-right: auto`, and justify-content alignment) using strictly
 * bottom-up `naturalW` values.
 */
export function computeFlexRowLayout(items, containerWidth, gap, justifyContent) {
  const list = toArray(items);
  const n = list.length;
  const cw = Math.max(0, Number(containerWidth) || 0);
  const g = Math.max(0, Number(gap) || 0);
  const jc = String(justifyContent || "flex-start");
  if (n === 0) {
    return {
      growTotal: 0,
      slotWidths: [],
      widths: [],
      positions: [],
      growFlags: [],
      actualSum: 0,
      spacing: g,
      offsetX: 0,
    };
  }

  const gapTotal = n > 1 ? g * (n - 1) : 0;
  const usable = Math.max(0, cw - gapTotal);

  let growTotal = 0;
  let sumNatural = 0;
  let nonGrowNaturalSum = 0;
  let autoMarginCount = 0;
  for (let i = 0; i < n; i++) {
    const it = list[i] || {};
    const nw = Math.max(0, Number(it.naturalW) || 0);
    const gr = Math.max(0, Number(it.grow) || 0);
    sumNatural += nw;
    if (gr > 0) {
      growTotal += gr;
    } else {
      nonGrowNaturalSum += nw;
    }
    if (it.marginLeftAuto) autoMarginCount += 1;
    if (it.marginRightAuto) autoMarginCount += 1;
  }

  const slotWidths = [];
  const widths = [];
  const growFlags = [];
  let actualSum = 0;
  for (let i = 0; i < n; i++) {
    const it = list[i] || {};
    const nw = Math.max(0, Number(it.naturalW) || 0);
    const gr = Math.max(0, Number(it.grow) || 0);
    if (growTotal > 0 && gr > 0) {
      const rem = Math.max(0, usable - Math.min(usable, nonGrowNaturalSum));
      const sw = Math.max(24, Math.floor(rem * (gr / growTotal)));
      slotWidths.push(sw);
      widths.push(sw);
      growFlags.push(true);
      actualSum += sw;
    } else if (growTotal > 0) {
      const sw = nonGrowNaturalSum > usable && nonGrowNaturalSum > 0 && nw > 0
        ? Math.max(24, Math.floor(usable * (nw / nonGrowNaturalSum)))
        : usable;
      const w = Math.min(sw, nw);
      slotWidths.push(sw);
      widths.push(w);
      growFlags.push(false);
      actualSum += w;
    } else if (sumNatural > usable && sumNatural > 0 && nw > 0) {
      const sw = Math.max(24, Math.floor(usable * (nw / sumNatural)));
      const w = Math.min(sw, nw);
      slotWidths.push(sw);
      widths.push(w);
      growFlags.push(false);
      actualSum += w;
    } else {
      const w = Math.min(usable, nw);
      slotWidths.push(usable);
      widths.push(w);
      growFlags.push(false);
      actualSum += w;
    }
  }

  let spacing = g;
  let offsetX = 0;
  const positions = [];

  if (growTotal <= 0 && autoMarginCount > 0) {
    // Per CSS Flexbox, auto margins on flex items consume all remaining free space on the line
    // and take precedence over justify-content.
    const freeForAuto = Math.max(0, cw - actualSum - gapTotal);
    const autoShare = freeForAuto / autoMarginCount;
    let curX = 0;
    for (let i = 0; i < n; i++) {
      const it = list[i] || {};
      if (i > 0) curX += g;
      if (it.marginLeftAuto) curX += autoShare;
      positions.push(curX);
      curX += widths[i];
      if (it.marginRightAuto) curX += autoShare;
    }
    offsetX = positions.length > 0 ? positions[0] : 0;
  } else {
    if (growTotal <= 0) {
      const freeRaw = cw - actualSum;
      if (n > 1 && freeRaw > 0) {
        if (jc === "space-between") {
          spacing = Math.max(g, freeRaw / (n - 1));
        } else if (jc === "space-evenly") {
          spacing = Math.max(g, freeRaw / (n + 1));
        } else if (jc === "space-around") {
          spacing = Math.max(g, freeRaw / n);
        }
      }
      const totalW = actualSum + Math.max(0, n - 1) * spacing;
      const free = Math.max(0, cw - totalW);
      if (jc === "center") {
        offsetX = free / 2;
      } else if (jc === "flex-end") {
        offsetX = free;
      } else if (jc === "space-evenly") {
        offsetX = Math.max(0, freeRaw / (n + 1));
      } else if (jc === "space-around") {
        offsetX = Math.max(0, freeRaw / (n * 2));
      }
    }
    let curX = offsetX;
    for (let i = 0; i < n; i++) {
      positions.push(curX);
      curX += widths[i] + spacing;
    }
  }

  return {
    growTotal: growTotal,
    slotWidths: slotWidths,
    widths: widths,
    positions: positions,
    growFlags: growFlags,
    actualSum: actualSum,
    spacing: spacing,
    offsetX: offsetX,
  };
}

/**
 * Pass 1 of horizontal flex layout (`flex-row` and `flex-wrap`): breaks items into lines when
 * `wrap` is true and computes acyclic `slotWidths`, `xs`, and `growFlags` per child.
 */
export function computeFlexHorizPass(items, containerWidth, colGap, wrap, justifyContent) {
  const list = toArray(items);
  const n = list.length;
  const cw = Math.max(0, Number(containerWidth) || 0);
  const g = Math.max(0, Number(colGap) || 0);
  if (n === 0) {
    return { lines: [], slotWidths: [], xs: [], widths: [], growFlags: [] };
  }

  const lines = [];
  if (!wrap) {
    const single = [];
    for (let i = 0; i < n; i++) single.push(i);
    lines.push(single);
  } else {
    let curLine = [];
    let curW = 0;
    for (let i = 0; i < n; i++) {
      const nw = Math.max(0, Number(list[i] && list[i].naturalW) || 0);
      const itemW = cw > 0 ? Math.min(cw, nw) : nw;
      if (curLine.length > 0 && cw > 0 && curW + g + itemW > cw + 0.5) {
        lines.push(curLine);
        curLine = [i];
        curW = itemW;
      } else {
        if (curLine.length > 0) curW += g;
        curLine.push(i);
        curW += itemW;
      }
    }
    if (curLine.length > 0) lines.push(curLine);
  }

  const slotWidths = new Array(n);
  const xs = new Array(n);
  const widths = new Array(n);
  const growFlags = new Array(n);

  for (let l = 0; l < lines.length; l++) {
    const idxs = lines[l];
    const lineItems = [];
    for (let j = 0; j < idxs.length; j++) {
      lineItems.push(list[idxs[j]]);
    }
    const rl = computeFlexRowLayout(lineItems, cw, g, justifyContent);
    for (let j = 0; j < idxs.length; j++) {
      const idx = idxs[j];
      slotWidths[idx] = rl.slotWidths[j];
      xs[idx] = rl.positions[j];
      widths[idx] = rl.widths[j];
      growFlags[idx] = rl.growFlags[j];
    }
  }

  return {
    lines: lines,
    slotWidths: slotWidths,
    xs: xs,
    widths: widths,
    growFlags: growFlags,
  };
}

/**
 * Pass 2 (bottom-up, never reads container height): computes natural line heights and baseline
 * ascents for a horizontal flex container.
 */
export function computeFlexNaturalLinesHeight(lines, vertItems, rowGap, alignItems) {
  const lineList = toArray(lines);
  const vList = toArray(vertItems);
  const rg = Math.max(0, Number(rowGap) || 0);
  const ai = String(alignItems || "stretch");
  const lineNaturalHeights = [];
  const lineMaxAscents = [];
  let totalNaturalHeight = 0;

  for (let l = 0; l < lineList.length; l++) {
    const idxs = toArray(lineList[l]);
    let maxH = 0;
    let maxAscent = 0;
    let maxDescent = 0;
    let hasBaseline = false;
    for (let j = 0; j < idxs.length; j++) {
      const it = vList[idxs[j]] || {};
      const nh = Math.max(0, Number(it.naturalH) || 0);
      if (nh > maxH) maxH = nh;
      const selfA = String(it.alignSelf || "auto");
      const effA = selfA !== "auto" ? selfA : ai;
      if (effA === "baseline" && !it.marginTopAuto && !it.marginBottomAuto) {
        hasBaseline = true;
        const base = Math.max(0, Math.min(nh, Number(it.baselineOffset !== undefined ? it.baselineOffset : nh) || 0));
        const desc = Math.max(0, nh - base);
        if (base > maxAscent) maxAscent = base;
        if (desc > maxDescent) maxDescent = desc;
      }
    }
    const lineH = hasBaseline ? Math.max(maxH, maxAscent + maxDescent) : maxH;
    lineNaturalHeights.push(lineH);
    lineMaxAscents.push(maxAscent);
    totalNaturalHeight += lineH;
  }
  if (lineList.length > 1) {
    totalNaturalHeight += rg * (lineList.length - 1);
  }

  return {
    lineNaturalHeights: lineNaturalHeights,
    lineMaxAscents: lineMaxAscents,
    totalNaturalHeight: totalNaturalHeight,
  };
}

/**
 * Pass 3 (top-down cross-axis placement): aligns flex lines inside `containerHeight` according to
 * `alignContent` (for wrapped flex containers) and aligns items inside each line according to
 * `alignItems`, `alignSelf`, and vertical auto margins.
 */
export function computeFlexVertPass(lines, vertItems, naturalLines, containerHeight, rowGap, wrap, alignItems, alignContent) {
  const lineList = toArray(lines);
  const vList = toArray(vertItems);
  const n = vList.length;
  const rg = Math.max(0, Number(rowGap) || 0);
  const ch = Math.max(0, Number(containerHeight) || 0);
  const ai = String(alignItems || "stretch");
  const ac = String(alignContent || "stretch");

  const ys = new Array(n);
  const forcedHeights = new Array(n);
  for (let i = 0; i < n; i++) {
    ys[i] = 0;
    forcedHeights[i] = -1;
  }

  const numLines = lineList.length;
  if (numLines === 0) {
    return { ys: ys, forcedHeights: forcedHeights, lineYs: [], lineCrossHeights: [] };
  }

  const natH = naturalLines ? toArray(naturalLines.lineNaturalHeights) : [];
  const natAsc = naturalLines ? toArray(naturalLines.lineMaxAscents) : [];
  const totalNat = naturalLines ? Math.max(0, Number(naturalLines.totalNaturalHeight) || 0) : 0;
  const freeCross = Math.max(0, ch - totalNat);

  const lineYs = [];
  const lineCrossHeights = [];

  if (!wrap) {
    const lh = Math.max(Number(natH[0]) || 0, ch);
    lineYs.push(0);
    lineCrossHeights.push(lh);
  } else {
    let curY = 0;
    let lineSpacing = rg;
    let extraPerLine = 0;
    if (ac === "stretch") {
      extraPerLine = freeCross / numLines;
    } else if (ac === "center") {
      curY = freeCross / 2;
    } else if (ac === "flex-end") {
      curY = freeCross;
    } else if (ac === "space-between") {
      if (numLines > 1) lineSpacing = rg + freeCross / (numLines - 1);
    } else if (ac === "space-around") {
      const per = freeCross / numLines;
      curY = per / 2;
      lineSpacing = rg + per;
    } else if (ac === "space-evenly") {
      const per = freeCross / (numLines + 1);
      curY = per;
      lineSpacing = rg + per;
    }
    for (let l = 0; l < numLines; l++) {
      const lh = (Number(natH[l]) || 0) + extraPerLine;
      lineYs.push(curY);
      lineCrossHeights.push(lh);
      curY += lh + lineSpacing;
    }
  }

  for (let l = 0; l < numLines; l++) {
    const idxs = toArray(lineList[l]);
    const ly = lineYs[l];
    const lch = lineCrossHeights[l];
    const maxAscent = Number(natAsc[l]) || 0;
    for (let j = 0; j < idxs.length; j++) {
      const idx = idxs[j];
      const it = vList[idx] || {};
      const nh = Math.max(0, Number(it.naturalH) || 0);
      if (it.marginTopAuto && it.marginBottomAuto) {
        ys[idx] = ly + Math.max(0, (lch - nh) / 2);
        forcedHeights[idx] = -1;
        continue;
      }
      if (it.marginTopAuto) {
        ys[idx] = ly + Math.max(0, lch - nh);
        forcedHeights[idx] = -1;
        continue;
      }
      if (it.marginBottomAuto) {
        ys[idx] = ly;
        forcedHeights[idx] = -1;
        continue;
      }
      const selfA = String(it.alignSelf || "auto");
      const effA = selfA !== "auto" ? selfA : ai;
      if (effA === "center") {
        ys[idx] = ly + Math.max(0, (lch - nh) / 2);
        forcedHeights[idx] = -1;
      } else if (effA === "flex-end") {
        ys[idx] = ly + Math.max(0, lch - nh);
        forcedHeights[idx] = -1;
      } else if (effA === "baseline") {
        const base = Math.max(0, Math.min(nh, Number(it.baselineOffset !== undefined ? it.baselineOffset : nh) || 0));
        ys[idx] = ly + Math.max(0, maxAscent - base);
        forcedHeights[idx] = -1;
      } else if (effA === "stretch") {
        ys[idx] = ly;
        forcedHeights[idx] = it.hasExplicitHeight ? -1 : lch;
      } else {
        ys[idx] = ly;
        forcedHeights[idx] = -1;
      }
    }
  }

  return {
    ys: ys,
    forcedHeights: forcedHeights,
    lineYs: lineYs,
    lineCrossHeights: lineCrossHeights,
  };
}

/**
 * Pure predicate deciding whether a flex-column child should shrink-to-fit horizontally
 * (independent of child measurements so QML bindings stay strictly acyclic).
 */
export function computeFlexColChildShrink(style, containerAlignItems) {
  const st = style || {};
  if ((st.width !== null && st.width !== undefined && Number(st.width) > 0) ||
      (st.width_pct !== null && st.width_pct !== undefined && Number(st.width_pct) > 0)) {
    return false;
  }
  if (st.margin_left_auto || st.margin_right_auto) {
    return true;
  }
  const selfA = String(st.align_self || "auto");
  const effA = selfA !== "auto" ? selfA : String(containerAlignItems || "stretch");
  return effA !== "stretch";
}

/**
 * Computes horizontal (cross-axis) x-offsets for children of a `flex-direction: column` container.
 */
export function computeFlexColHorizPass(items, containerWidth, alignItems) {
  const list = toArray(items);
  const n = list.length;
  const cw = Math.max(0, Number(containerWidth) || 0);
  const ai = String(alignItems || "stretch");
  const xs = [];
  for (let i = 0; i < n; i++) {
    const it = list[i] || {};
    const selfA = String(it.alignSelf || "auto");
    const effA = selfA !== "auto" ? selfA : ai;
    const hasExplicitW = !!it.hasExplicitWidth;
    const shrink = !!it.shrink;
    let w;
    if (shrink) {
      w = Math.min(cw, Math.max(0, Number(it.naturalW) || 0));
    } else if (hasExplicitW) {
      w = Math.min(cw, Math.max(0, Number(it.targetOuterW) || 0));
    } else {
      w = cw;
    }
    const freeX = Math.max(0, cw - w);
    if (it.marginLeftAuto && it.marginRightAuto) {
      xs.push(freeX / 2);
    } else if (it.marginLeftAuto) {
      xs.push(freeX);
    } else if (it.marginRightAuto) {
      xs.push(0);
    } else if (effA === "center") {
      xs.push(freeX / 2);
    } else if (effA === "flex-end") {
      xs.push(freeX);
    } else {
      xs.push(0);
    }
  }
  return { xs: xs };
}

/**
 * Bottom-up natural height of a `flex-direction: column` container (never reads containerHeight).
 */
export function computeFlexColNaturalHeight(items, rowGap) {
  const list = toArray(items);
  const n = list.length;
  const rg = Math.max(0, Number(rowGap) || 0);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Math.max(0, Number(list[i] && list[i].naturalH) || 0);
  }
  return sum + rg * (n - 1);
}

/**
 * Top-down main-axis layout for `flex-direction: column`: distributes free height to `flex-grow`
 * items first (e.g. `.dcard-body { flex: 1 0 auto }`), then vertical auto margins
 * (e.g. `.dcard .site-on { margin-top: auto }`), then `justify-content`.
 */
export function computeFlexColVertPass(items, containerHeight, rowGap, justifyContent) {
  const list = toArray(items);
  const n = list.length;
  const ch = Math.max(0, Number(containerHeight) || 0);
  const rg = Math.max(0, Number(rowGap) || 0);
  const jc = String(justifyContent || "flex-start");
  if (n === 0) {
    return { ys: [], forcedHeights: [], heights: [] };
  }

  const gapTotal = n > 1 ? rg * (n - 1) : 0;
  let sumNat = 0;
  let growTotal = 0;
  let autoCount = 0;
  for (let i = 0; i < n; i++) {
    const it = list[i] || {};
    sumNat += Math.max(0, Number(it.naturalH) || 0);
    const gr = Math.max(0, Number(it.grow) || 0);
    if (gr > 0) growTotal += gr;
    if (it.marginTopAuto) autoCount += 1;
    if (it.marginBottomAuto) autoCount += 1;
  }

  const totalNat = sumNat + gapTotal;
  const freeY = Math.max(0, ch - totalNat);

  const heights = [];
  const forcedHeights = [];
  let remFreeY = freeY;

  if (growTotal > 0 && freeY > 0) {
    for (let i = 0; i < n; i++) {
      const it = list[i] || {};
      const nh = Math.max(0, Number(it.naturalH) || 0);
      const gr = Math.max(0, Number(it.grow) || 0);
      if (gr > 0) {
        const h = nh + freeY * (gr / growTotal);
        heights.push(h);
        forcedHeights.push(h);
      } else {
        heights.push(nh);
        forcedHeights.push(-1);
      }
    }
    remFreeY = 0;
  } else {
    for (let i = 0; i < n; i++) {
      const nh = Math.max(0, Number(list[i] && list[i].naturalH) || 0);
      heights.push(nh);
      forcedHeights.push(-1);
    }
  }

  const ys = [];
  if (autoCount > 0 && remFreeY > 0) {
    const autoShare = remFreeY / autoCount;
    let curY = 0;
    for (let i = 0; i < n; i++) {
      const it = list[i] || {};
      if (i > 0) curY += rg;
      if (it.marginTopAuto) curY += autoShare;
      ys.push(curY);
      curY += heights[i];
      if (it.marginBottomAuto) curY += autoShare;
    }
  } else {
    let spacing = rg;
    let offsetY = 0;
    if (remFreeY > 0) {
      if (jc === "center") {
        offsetY = remFreeY / 2;
      } else if (jc === "flex-end") {
        offsetY = remFreeY;
      } else if (jc === "space-between" && n > 1) {
        spacing = rg + remFreeY / (n - 1);
      } else if (jc === "space-around") {
        spacing = rg + remFreeY / n;
        offsetY = remFreeY / (n * 2);
      } else if (jc === "space-evenly") {
        spacing = rg + remFreeY / (n + 1);
        offsetY = remFreeY / (n + 1);
      }
    }
    let curY = offsetY;
    for (let i = 0; i < n; i++) {
      ys.push(curY);
      curY += heights[i] + spacing;
    }
  }

  return {
    ys: ys,
    forcedHeights: forcedHeights,
    heights: heights,
  };
}

/**
 * Computes column pixel widths from `grid_cols` tracks (`px`, `fr`, `auto`).
 */
export function computeGridTrackWidths(gridCols, containerWidth, gap) {
  const tracks = toArray(gridCols);
  if (tracks.length === 0) return [];
  const g = Math.max(0, Number(gap) || 0);
  const totalW = Math.max(0, (Number(containerWidth) || 0) - g * Math.max(0, tracks.length - 1));
  let fixedSum = 0;
  let frSum = 0;
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    if (t && t.kind === "px") {
      fixedSum += Math.max(16, Number(t.value) || 0);
    } else {
      frSum += Math.max(0.1, Number(t && t.value) || 1);
    }
  }
  const rem = Math.max(0, totalW - fixedSum);
  const out = [];
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    if (t && t.kind === "px") {
      out.push(Math.max(16, Math.min(totalW, Number(t.value) || 0)));
    } else {
      const frac = Math.max(0.1, Number(t && t.value) || 1);
      out.push(frSum > 0 ? Math.max(24, Math.floor((rem * frac) / frSum)) : Math.max(24, Math.floor(totalW / tracks.length)));
    }
  }
  return out;
}

/**
 * Acyclic CSS Grid layout solver with per-row equal-height stretching (`align-items: stretch`
 * default) as well as `flex-start`, `center`, `flex-end`, and per-item `align-self`.
 */
export function computeGridLayout(gridCols, items, containerWidth, colGap, rowGap, alignItems) {
  const trackWidths = computeGridTrackWidths(gridCols, containerWidth, colGap);
  const cols = Math.max(1, trackWidths.length);
  const cg = Math.max(0, Number(colGap) || 0);
  const rg = Math.max(0, Number(rowGap) || 0);
  const ai = String(alignItems || "stretch");
  const list = toArray(items);
  const n = list.length;

  const colXs = [];
  let curX = 0;
  for (let c = 0; c < cols; c++) {
    colXs.push(curX);
    curX += (trackWidths[c] || 0) + cg;
  }

  const numRows = n > 0 ? Math.ceil(n / cols) : 0;
  const rowHeights = [];
  const rowYs = [];
  let curY = 0;
  for (let r = 0; r < numRows; r++) {
    let rh = 0;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (idx >= n) break;
      const nh = Math.max(0, Number(list[idx] && list[idx].naturalH) || 0);
      if (nh > rh) rh = nh;
    }
    rowHeights.push(rh);
    rowYs.push(curY);
    curY += rh + rg;
  }
  const totalHeight = numRows > 0 ? rowYs[numRows - 1] + rowHeights[numRows - 1] : 0;

  const xs = [];
  const ys = [];
  const forcedHeights = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const it = list[i] || {};
    const nh = Math.max(0, Number(it.naturalH) || 0);
    const rh = rowHeights[r] || 0;
    const ry = rowYs[r] || 0;
    const selfA = String(it.alignSelf || "auto");
    const effA = selfA !== "auto" ? selfA : ai;
    xs.push(colXs[c] || 0);
    if (effA === "stretch" && !it.hasExplicitHeight) {
      ys.push(ry);
      forcedHeights.push(rh);
    } else if (effA === "center") {
      ys.push(ry + Math.max(0, (rh - nh) / 2));
      forcedHeights.push(-1);
    } else if (effA === "flex-end") {
      ys.push(ry + Math.max(0, rh - nh));
      forcedHeights.push(-1);
    } else {
      ys.push(ry);
      forcedHeights.push(-1);
    }
  }

  return {
    trackWidths: trackWidths,
    colXs: colXs,
    rowHeights: rowHeights,
    rowYs: rowYs,
    totalHeight: totalHeight,
    xs: xs,
    ys: ys,
    forcedHeights: forcedHeights,
  };
}

/**
 * Normalizes a resolved `bg_gradient` (`{ angle_deg, stops }`) for Qt Quick `Gradient`.
 */
export function computeGradientMeta(grad) {
  if (!grad || typeof grad !== "object") return null;
  const rawStops = toArray(grad.stops);
  if (rawStops.length < 2) return null;
  const angle = ((Number(grad.angle_deg !== undefined ? grad.angle_deg : 180) % 360) + 360) % 360;
  const horizontal = (angle >= 45 && angle < 135) || (angle >= 225 && angle < 315);
  const reversed = (angle >= 225 && angle < 315) || angle < 45 || angle >= 315;
  const stops = [];
  for (let i = 0; i < rawStops.length; i++) {
    const s = rawStops[i];
    if (!s || !s.color) continue;
    const rawPos = Math.max(0, Math.min(1, Number(s.pos !== undefined ? s.pos : (i / (rawStops.length - 1)))));
    stops.push({
      pos: reversed ? Math.max(0, Math.min(1, 1 - rawPos)) : rawPos,
      color: qtColor(s.color, "#000000"),
    });
  }
  if (stops.length < 2) return null;
  stops.sort(function (a, b) { return a.pos - b.pos; });
  return { horizontal: horizontal, stops: stops };
}

// Security (Round 2 New 6): Iterative pre-order walk with explicit stack + node/depth caps
// so deep render trees can never overflow the JS/QV4 call stack.
export function extractStaticTreeText(node) {
  if (!node || typeof node !== "object") return "";
  const parts = [];
  const stack = [{ node: node, depth: 0 }];
  let visited = 0;
  while (stack.length > 0 && visited < MAX_TREE_WALK_NODES) {
    const cur = stack.pop();
    const n = cur.node;
    if (!n || typeof n !== "object" || cur.depth > MAX_TREE_WALK_DEPTH) continue;
    visited += 1;
    if (n.kind === "text") {
      const runs = toArray(n.runs);
      for (let i = 0; i < runs.length; i++) {
        if (runs[i] && runs[i].text) parts.push(runs[i].text);
      }
    } else if (n.kind === "image" && n.alt) {
      parts.push(String(n.alt));
    }
    const kids = toArray(n.children);
    for (let i = kids.length - 1; i >= 0; i--) {
      if (kids[i]) stack.push({ node: kids[i], depth: cur.depth + 1 });
    }
    if (n.summary) {
      stack.push({ node: n.summary, depth: cur.depth + 1 });
    }
  }
  return parts.join(" ");
}

export function countStaticTreeMatches(doc, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q || !doc || !doc.root) return 0;
  const plain = extractStaticTreeText(doc.root).toLowerCase();
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = plain.indexOf(q, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + q.length;
  }
  return count;
}

export function assetRefKey(ref) {
  if (!ref || typeof ref !== "object") return "";
  if (ref.src_path) return String(ref.src_path);
  if (ref.src_cid) return "cid://" + String(ref.src_cid);
  if (ref.src_chunk) return "lezchunk:" + String(ref.src_chunk).toLowerCase();
  return "";
}

// Security (Round 2 New 6): Iterative post-order tree patcher with structural sharing and
// explicit depth/node caps so deep render trees can never overflow the JS/QV4 call stack.
export function patchStaticTreeImages(node, imageMap) {
  if (!node || typeof node !== "object" || !imageMap) return node;
  const frames = [{
    node: node,
    nextNode: node,
    changed: false,
    phase: 0,
    kids: null,
    nextKids: null,
    nextSummary: null,
    childIdx: 0,
    depth: 0,
    parentIdx: -1,
    slotKind: "",
    slotChildIdx: -1,
  }];
  let visited = 0;
  let rootResult = node;

  while (frames.length > 0) {
    const fIdx = frames.length - 1;
    const f = frames[fIdx];
    if (f.phase === 0) {
      f.phase = 1;
      visited += 1;
      const cur = f.node;
      let nextNode = cur;
      if (cur.kind === "image" && !cur.file_url) {
        const key = assetRefKey(cur);
        const mapped = key ? safeMapGet(imageMap, key) : undefined;
        if (mapped && typeof mapped === "object" && mapped.kind === "svg" && toArray(mapped.ops).length > 0) {
          const curAlt = typeof cur.alt === "string" && cur.alt.trim() !== "" ? cur.alt : null;
          const mappedAlt = typeof mapped.alt === "string" && mapped.alt.trim() !== "" ? mapped.alt : null;
          nextNode = Object.assign({}, cur, {
            kind: "svg",
            file_url: null,
            data_uri: null,
            alt: curAlt !== null ? curAlt : (mappedAlt !== null ? mappedAlt : cur.alt),
            aria_label: cur.aria_label || mapped.aria_label || mappedAlt || null,
            natural_width: cur.natural_width || mapped.natural_width || null,
            natural_height: cur.natural_height || mapped.natural_height || null,
            vb_x: mapped.vb_x !== undefined ? mapped.vb_x : 0,
            vb_y: mapped.vb_y !== undefined ? mapped.vb_y : 0,
            vb_w: mapped.vb_w !== undefined ? mapped.vb_w : 100,
            vb_h: mapped.vb_h !== undefined ? mapped.vb_h : 100,
            ops: toArray(mapped.ops),
          });
          f.changed = true;
        } else if (mapped && typeof mapped === "object" && typeof mapped.file_url === "string" && mapped.file_url.indexOf("file://") === 0) {
          nextNode = Object.assign({}, cur, {
            file_url: mapped.file_url,
            data_uri: null,
            natural_width: cur.natural_width || mapped.natural_width || null,
            natural_height: cur.natural_height || mapped.natural_height || null,
          });
          f.changed = true;
        } else if (mapped && typeof mapped === "object" && mapped.blocked === true) {
          nextNode = Object.assign({}, cur, {
            blocked: true,
            file_url: null,
            data_uri: null,
          });
          f.changed = true;
        } else if (typeof mapped === "string" && mapped.indexOf("file://") === 0) {
          nextNode = Object.assign({}, cur, {
            file_url: mapped,
            data_uri: null,
          });
          f.changed = true;
        }
      } else if (cur.kind === "media" && cur.poster_path && !cur.poster_file_url) {
        const mappedPoster = safeMapGet(imageMap, String(cur.poster_path));
        let posterUrl = "";
        if (mappedPoster && typeof mappedPoster === "object" && typeof mappedPoster.file_url === "string" && mappedPoster.file_url.indexOf("file://") === 0) {
          posterUrl = mappedPoster.file_url;
        } else if (typeof mappedPoster === "string" && mappedPoster.indexOf("file://") === 0) {
          posterUrl = mappedPoster;
        }
        if (posterUrl) {
          nextNode = Object.assign({}, cur, { poster_file_url: posterUrl });
          f.changed = true;
        }
      }
      f.nextNode = nextNode;
      f.nextSummary = nextNode.summary || null;
      f.kids = toArray(nextNode.children);
      f.nextKids = f.kids;
      if (f.depth < MAX_TREE_WALK_DEPTH && visited < MAX_TREE_WALK_NODES && f.nextSummary && typeof f.nextSummary === "object") {
        frames.push({
          node: f.nextSummary,
          nextNode: f.nextSummary,
          changed: false,
          phase: 0,
          kids: null,
          nextKids: null,
          nextSummary: null,
          childIdx: 0,
          depth: f.depth + 1,
          parentIdx: fIdx,
          slotKind: "summary",
          slotChildIdx: -1,
        });
        continue;
      }
    }
    if (f.phase === 1) {
      if (f.depth < MAX_TREE_WALK_DEPTH && visited < MAX_TREE_WALK_NODES && f.childIdx < f.kids.length) {
        const idx = f.childIdx++;
        const ch = f.kids[idx];
        if (ch && typeof ch === "object") {
          frames.push({
            node: ch,
            nextNode: ch,
            changed: false,
            phase: 0,
            kids: null,
            nextKids: null,
            nextSummary: null,
            childIdx: 0,
            depth: f.depth + 1,
            parentIdx: fIdx,
            slotKind: "child",
            slotChildIdx: idx,
          });
        }
        continue;
      }
      const res = f.changed
        ? Object.assign({}, f.nextNode, { summary: f.nextSummary, children: f.nextKids })
        : f.node;
      frames.pop();
      if (f.parentIdx >= 0) {
        const parent = frames[f.parentIdx];
        if (f.slotKind === "summary") {
          if (res !== parent.nextSummary) {
            parent.nextSummary = res;
            parent.changed = true;
          }
        } else if (f.slotKind === "child") {
          if (res !== parent.kids[f.slotChildIdx]) {
            if (parent.nextKids === parent.kids) {
              parent.nextKids = parent.kids.slice();
            }
            parent.nextKids[f.slotChildIdx] = res;
            parent.changed = true;
          }
        }
      } else {
        rootResult = res;
      }
    }
  }
  return rootResult;
}

/**
 * Extracts site-local `<link rel="stylesheet">` references from raw HTML for eager parallel fetch.
 */
export function extractHtmlStylesheetRefs(rawHtml, currentPath) {
  const src = String(rawHtml || "").slice(0, 524288);
  const cur = String(currentPath || "/");
  const out = [];
  const seen = createSafeMap();
  const re = /<link\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(src)) !== null && out.length < 16) {
    const attrs = m[1] || "";
    const rel = String(getSvgAttr(attrs, "rel") || "").toLowerCase();
    if (!/\bstylesheet\b/.test(rel)) continue;
    const href = decodeHtmlEntities(String(getSvgAttr(attrs, "href") || "").trim());
    if (!href || CTRL_RE.test(href)) continue;
    const cidM = /^cid:\/\/([A-Za-z0-9]{8,128})(?:[/?#]|$)/i.exec(href);
    if (cidM) {
      const key = "cid://" + cidM[1];
      if (!safeMapGet(seen, key)) {
        safeMapSet(seen, key, true);
        out.push({ key: key, src_cid: cidM[1], src_path: "" });
      }
      continue;
    }
    if (href.indexOf(":") !== -1 || href.indexOf("//") === 0 || href.charAt(0) === "#") continue;
    const resolved = resolveRelativeSitePath(href, cur);
    if (!resolved) continue;
    const pathOnly = resolved.split(/[?#]/)[0];
    if (pathOnly && !safeMapGet(seen, pathOnly)) {
      safeMapSet(seen, pathOnly, true);
      out.push({ key: pathOnly, src_cid: "", src_path: pathOnly });
    }
  }
  return out;
}

/**
 * Extracts site-local `<img src="...">` references from raw HTML for eager parallel prefetch.
 */
export function extractHtmlImageRefs(rawHtml, currentPath) {
  const src = String(rawHtml || "").slice(0, 524288);
  const cur = String(currentPath || "/");
  const out = [];
  const seen = createSafeMap();
  const re = /<img\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(src)) !== null && out.length < 64) {
    const attrs = m[1] || "";
    const rawSrc = decodeHtmlEntities(String(getSvgAttr(attrs, "src") || "").trim());
    if (!rawSrc || CTRL_RE.test(rawSrc)) continue;
    const cidM = /^cid:\/\/([A-Za-z0-9]{8,128})(?:[/?#]|$)/i.exec(rawSrc);
    if (cidM) {
      const key = "cid://" + cidM[1];
      if (!safeMapGet(seen, key)) {
        safeMapSet(seen, key, true);
        out.push({ key: key, src_cid: cidM[1], src_path: "" });
      }
      continue;
    }
    const chunkM = /^lezchunk:(?:\/\/)?([0-9a-f]{64})$/i.exec(rawSrc);
    if (chunkM) {
      const h = chunkM[1].toLowerCase();
      const key = "lezchunk:" + h;
      if (!safeMapGet(seen, key)) {
        safeMapSet(seen, key, true);
        out.push({ key: key, src_cid: cidFromLezChunkHash(h), src_chunk: h, src_path: "" });
      }
      continue;
    }
    if (rawSrc.indexOf(":") !== -1 || rawSrc.indexOf("//") === 0 || rawSrc.charAt(0) === "#") continue;
    const resolved = resolveRelativeSitePath(rawSrc, cur);
    if (!resolved) continue;
    const pathOnly = resolved.split(/[?#]/)[0];
    if (pathOnly && !safeMapGet(seen, pathOnly)) {
      safeMapSet(seen, pathOnly, true);
      out.push({ key: pathOnly, src_cid: "", src_path: pathOnly });
    }
  }
  return out;
}

/**
 * Bounded parallel prefetch scheduler (default max 6 concurrent fetches).
 * Prioritizes CSS stylesheets ahead of fonts and images and deduplicates by `kind:key`.
 */
export function createPrefetchPool(maxConcurrent) {
  const cap = Math.max(1, Math.min(16, Number(maxConcurrent) || DEFAULT_MAX_CONCURRENT_PREFETCH));
  return {
    maxConcurrent: cap,
    pending: [],
    activeCount: 0,
    maxObserved: 0,
    knownKeys: createSafeMap(),
    activeKeys: createSafeMap(),
  };
}

export function resetPrefetchPool(pool) {
  if (!pool) return;
  pool.pending = [];
  pool.activeCount = 0;
  pool.knownKeys = createSafeMap();
  pool.activeKeys = createSafeMap();
}

export function enqueuePrefetchTask(pool, task) {
  if (!pool || !task || !task.kind || !task.key) return false;
  const id = String(task.kind) + ":" + String(task.key);
  if (safeMapGet(pool.knownKeys, id)) return false;
  safeMapSet(pool.knownKeys, id, true);
  const item = Object.assign({}, task, { taskId: id });
  if (task.kind === "css") {
    // Keep CSS stylesheets ahead of images/fonts so first styled paint is fastest
    let insertAt = 0;
    while (insertAt < pool.pending.length && pool.pending[insertAt].kind === "css") {
      insertAt += 1;
    }
    pool.pending.splice(insertAt, 0, item);
  } else {
    pool.pending.push(item);
  }
  return true;
}

export function takeNextPrefetchBatch(pool) {
  if (!pool) return [];
  const batch = [];
  while (pool.activeCount < pool.maxConcurrent && pool.pending.length > 0) {
    const next = pool.pending.shift();
    pool.activeCount += 1;
    if (pool.activeCount > pool.maxObserved) {
      pool.maxObserved = pool.activeCount;
    }
    safeMapSet(pool.activeKeys, next.taskId, true);
    batch.push(next);
  }
  return batch;
}

export function finishPrefetchTask(pool, taskId) {
  if (!pool || !taskId) return;
  if (safeMapGet(pool.activeKeys, taskId)) {
    delete pool.activeKeys[taskId];
    if (pool.activeCount > 0) pool.activeCount -= 1;
  }
}

export function patchStaticDocAssets(doc, imageMap, fontUrlMap) {
  if (!doc || typeof doc !== "object") return doc;
  const nextRoot = imageMap ? patchStaticTreeImages(doc.root, imageMap) : doc.root;
  const fonts = toArray(doc.fonts);
  let fontsChanged = false;
  const nextFonts = fonts.slice();
  if (fontUrlMap) {
    for (let i = 0; i < nextFonts.length; i++) {
      const f = nextFonts[i];
      if (!f || f.file_url) continue;
      const key = assetRefKey(f);
      const mapped = key ? safeMapGet(fontUrlMap, key) : undefined;
      if (mapped && typeof mapped === "object" && typeof mapped.file_url === "string" && mapped.file_url.indexOf("file://") === 0) {
        nextFonts[i] = Object.assign({}, f, {
          file_url: mapped.file_url,
          private_family: mapped.private_family || f.private_family || null,
        });
        fontsChanged = true;
      } else if (typeof mapped === "string" && mapped.indexOf("file://") === 0) {
        nextFonts[i] = Object.assign({}, f, { file_url: mapped });
        fontsChanged = true;
      }
    }
  }
  if (nextRoot === doc.root && !fontsChanged) return doc;
  return Object.assign({}, doc, {
    root: nextRoot,
    fonts: nextFonts,
  });
}

/**
 * Fallback static render tree builder when `lns_browser_core` does not yet expose `render_static_page`.
 */
export function buildFallbackStaticTree(rawHtml, siteBase, currentPath, colorScheme) {
  const clean = sanitizeHtmlFallback(rawHtml, siteBase, currentPath);
  // White unless the page asks for dark (`<meta name="color-scheme">`), as in the native renderer.
  const readerDark = String(colorScheme || "").toLowerCase() === "dark";
  const meta = /<meta\b[^>]*name\s*=\s*["']?color-scheme["']?[^>]*>/i.exec(String(rawHtml || ""));
  const declared = meta ? ((/content\s*=\s*["']([^"']*)["']/i.exec(meta[0]) || [])[1] || "").toLowerCase().split(/\s+/) : [];
  const dark = declared.includes("dark") && (!declared.includes("light") || readerDark);
  const bg = clean.bg_color || (dark ? "#0f172a" : "#ffffff");
  const fg = clean.fg_color || (dark ? "#e6edf7" : "#18202c");
  const baseStyle = {
    display: "block",
    color: fg,
    bg_color: null,
    bg_gradient: null,
    font_family: "sans-serif",
    font_size: 15,
    font_weight: 400,
    font_style: "normal",
    line_height: 1.5,
    letter_spacing: 0,
    text_align: "left",
    text_decoration: "none",
    text_transform: "none",
    margin_top: 0,
    margin_right: 0,
    margin_bottom: 10,
    margin_left: 0,
    margin_auto_x: false,
    margin_top_auto: false,
    margin_right_auto: false,
    margin_bottom_auto: false,
    margin_left_auto: false,
    align_self: "auto",
    align_content: "stretch",
    padding_top: 0,
    padding_right: 0,
    padding_bottom: 0,
    padding_left: 0,
    border_width: 0,
    border_color: null,
    border_radius: 0,
    opacity: 1,
    object_fit: "contain",
    grid_cols: [],
    gap: 0,
    row_gap: 0,
    column_gap: 0,
  };
  const blocks = toArray(clean.blocks);
  const children = [];
  const images = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === "svg") {
      children.push({
        kind: "svg",
        tag: "svg",
        style: baseStyle,
        alt: b.alt || "",
        natural_width: b.width || null,
        natural_height: b.height || null,
        vb_x: b.vb_x || 0,
        vb_y: b.vb_y || 0,
        vb_w: b.vb_w || 100,
        vb_h: b.vb_h || 100,
        ops: toArray(b.ops),
        children: [],
        runs: [],
      });
    } else if (b.kind === "image") {
      if (b.src_path || b.src_cid) {
        images.push({ src_path: b.src_path || null, src_cid: b.src_cid || null });
      }
      children.push({
        kind: "image",
        tag: "img",
        style: baseStyle,
        file_url: null,
        data_uri: null,
        src_path: b.src_path || null,
        src_cid: b.src_cid || null,
        alt: b.alt || "",
        natural_width: b.width || null,
        natural_height: b.height || null,
        children: [],
        runs: [],
      });
    } else if (b.html) {
      children.push({
        kind: "text",
        tag: "div",
        style: baseStyle,
        rich_html: b.html,
        runs: [{ text: b.html.replace(/<[^>]*>/g, " "), color: fg, font_size: 15, font_weight: 400 }],
        children: [],
      });
    }
  }
  return {
    version: 1,
    title: clean.title || null,
    lang: extractHtmlLang(rawHtml) || null,
    viewport_width: 960,
    color_scheme: readerDark ? "dark" : "light",
    truncated: false,
    page_bg: bg,
    page_bg_gradient: null,
    page_color: fg,
    stylesheets: [],
    fonts: [],
    images: images,
    downloads: toArray(clean.downloads),
    root: {
      kind: "box",
      tag: "body",
      style: Object.assign({}, baseStyle, {
        padding_top: 24,
        padding_right: 24,
        padding_bottom: 24,
        padding_left: 24,
        max_width: 820,
        margin_auto_x: true,
        margin_bottom: 0,
      }),
      children: children,
      runs: [],
    },
  };
}

// ── Round 3 security fixes (RECHECK3 section 2) ─────────────────────────

/**
 * Round 3 Finding 5: text shown in chrome (tab labels, window title, Favorites, History,
 * Back/Forward menus) never carries BiDi overrides, isolates, zero-width marks, or controls.
 * Whitespace runs collapse to one space; the result is trimmed and capped at `maxLen` chars.
 */
export function sanitizeDisplayText(raw, maxLen) {
  const limit = Number(maxLen) > 0 ? Math.floor(Number(maxLen)) : 200;
  const s = String(raw === undefined || raw === null ? "" : raw)
    .replace(BIDI_OR_CTRL_GLOBAL_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > limit ? s.slice(0, limit).trim() : s;
}

/** Round 3 Finding 5: entry `name` fields are LNS names or empty. */
export function sanitizeEntryName(raw) {
  const n = normalizeName(sanitizeDisplayText(raw || "", 128));
  return isValidName(n) ? n : "";
}

/**
 * Round 3 Finding 5: only a well-formed `lns://` or `cid://` URL (no BiDi/control chars) may be
 * stored in Favorites or History. Returns the canonical form, or "" when invalid.
 */
export function sanitizeStoredUrl(raw) {
  const s = String(raw === undefined || raw === null ? "" : raw).trim();
  if (!s || hasBidiOrControlChars(s)) return "";
  if (!/^(?:lns|cid):\/\//i.test(s)) return "";
  const parsed = parseUrl(s);
  if (!parsed.ok) return "";
  return parsed.canonical;
}

function sanitizeStoredEntry(item, tsField) {
  if (!item || typeof item !== "object") return null;
  const url = sanitizeStoredUrl(item.url);
  if (!url) return null;
  const rawTs = Number(item[tsField] !== undefined ? item[tsField] : item[tsField === "added_at" ? "addedAt" : "visitedAt"]);
  const out = {
    url: url,
    title: sanitizeDisplayText(item.title || "", 200) || url,
    name: sanitizeEntryName(item.name || ""),
  };
  out[tsField] = isFinite(rawTs) && rawTs > 0 ? Math.floor(rawTs) : 0;
  return out;
}

/** Round 3 Finding 5: re-validate Favorites loaded from disk (drops bad URLs, strips BiDi). */
export function sanitizeBookmarkList(list) {
  const arr = toArray(list);
  const out = [];
  const seen = createSafeMap();
  for (let i = 0; i < arr.length && out.length < 500; i++) {
    const e = sanitizeStoredEntry(arr[i], "added_at");
    if (!e || safeMapGet(seen, e.url)) continue;
    safeMapSet(seen, e.url, true);
    out.push(e);
  }
  return out;
}

/** Round 3 Finding 5: re-validate History loaded from disk (drops bad URLs, strips BiDi). */
export function sanitizeHistoryList(list) {
  const arr = toArray(list);
  const out = [];
  const seen = createSafeMap();
  for (let i = 0; i < arr.length && out.length < 500; i++) {
    const e = sanitizeStoredEntry(arr[i], "visited_at");
    if (!e || safeMapGet(seen, e.url)) continue;
    safeMapSet(seen, e.url, true);
    out.push(e);
  }
  return out;
}

/** Names that are Favorites (their avatars survive "Clear history"). */
export function favoriteNameSet(bookmarks) {
  const set = createSafeMap();
  const list = toArray(bookmarks);
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b) continue;
    const n = siteNameForUrl(b.url, b.name || "");
    if (n && isValidName(n)) safeMapSet(set, n, true);
  }
  return set;
}

/**
 * Round 3 Finding 3: what "Clear history" leaves in memory. Every last-verified site record is
 * dropped (the stale-version lookup must stop working at once), and only Favorites keep avatars.
 */
export function clearHistoryMemoryState(avatarMap, bookmarks) {
  const favs = favoriteNameSet(bookmarks);
  const keptAvatars = createSafeMap();
  if (avatarMap && typeof avatarMap === "object") {
    for (const k in avatarMap) {
      if (!Object.prototype.hasOwnProperty.call(avatarMap, k)) continue;
      if (safeMapGet(favs, k) && typeof avatarMap[k] === "string" && avatarMap[k].indexOf("file://") === 0) {
        safeMapSet(keptAvatars, k, avatarMap[k]);
      }
    }
  }
  return { lastVerifiedSites: createSafeMap(), avatarMap: keptAvatars };
}

/**
 * Round 3 Finding 3: after one History entry is removed, forget that site's last-verified record
 * (and its avatar unless it is a Favorite) once no History entry for that name remains.
 * Returns { name, forget, lastVerifiedSites, avatarMap } — `name` is "" when nothing applies.
 */
export function forgetSiteAfterHistoryRemove(lastVerifiedSites, avatarMap, historyAfter, bookmarks, removedUrl) {
  const name = siteNameForUrl(removedUrl, "");
  const sites = Object.assign(createSafeMap(), lastVerifiedSites || {});
  const avatars = Object.assign(createSafeMap(), avatarMap || {});
  if (!name || !isValidName(name)) {
    return { name: "", forget: false, lastVerifiedSites: sites, avatarMap: avatars };
  }
  const hist = toArray(historyAfter);
  for (let i = 0; i < hist.length; i++) {
    if (hist[i] && siteNameForUrl(hist[i].url, "") === name) {
      return { name: name, forget: false, lastVerifiedSites: sites, avatarMap: avatars };
    }
  }
  delete sites[name];
  if (!safeMapGet(favoriteNameSet(bookmarks), name)) delete avatars[name];
  return { name: name, forget: true, lastVerifiedSites: sites, avatarMap: avatars };
}

/**
 * Round 3 Finding 4: whether a navigation must (re)dial the Storage peers. Peers are dialed once
 * and reused across navigations; only a Storage failure, a settings change, or a Storage restart
 * clears `connectedKey` and forces a new dial.
 */
export function shouldDialStoragePeers(storageBackend, connectedKey, wantedKey, connectedAtMs, nowMs) {
  if (storageBackend !== "basecamp") return false;
  const want = String(wantedKey === undefined || wantedKey === null ? "" : wantedKey);
  const have = connectedKey === undefined || connectedKey === null ? null : String(connectedKey);
  if (have === null || have !== want) return true;
  // A dial older than STORAGE_PEER_REDIAL_MS is refreshed (the link may have dropped on sleep or a
  // network change); that is still at most one dial per few minutes, never one per navigation.
  const at = Number(connectedAtMs);
  const now = Number(nowMs);
  if (isFinite(at) && at > 0 && isFinite(now) && now - at > STORAGE_PEER_REDIAL_MS) return true;
  return false;
}

/** Stable key for a resolved peer set, so a settings change forces a redial. */
export function storagePeersKey(eff) {
  if (!eff || !eff.ok) return "";
  const lines = [];
  const peers = toArray(eff.peers);
  for (let i = 0; i < peers.length; i++) lines.push(String(peers[i].line || ""));
  return (eff.seedDisabled ? "noseed|" : (eff.usingDefault ? "seed|" : "custom|")) + lines.join("\n");
}

/**
 * Round 3 Finding 2: while a cached older version is drawn, it may only use sub-assets that are
 * already cached and verified locally; any network fetch for that navigation is refused unless it
 * belongs to the background fetch of the NEW version (`dl.bgUpdate`).
 */
export function isNetworkFetchBlockedForStale(cacheOnlyNav, dl) {
  if (!cacheOnlyNav || !dl) return false;
  if (dl.bgUpdate) return false;
  return cacheOnlyNav.tabId === dl.tabId && cacheOnlyNav.navSeq === dl.navSeq;
}

/**
 * Round 3 Findings 2 & 6: start a fresh navigation sequence for a tab that keeps its URL — used when
 * the verified new version replaces the cached older one, and when the tab switches to the Home or
 * History page. Everything keyed to the old sequence (late renders, in-flight downloads, CSS waits,
 * images, fonts) is then dropped, so nothing from the old version can draw into the new page.
 */
export function advanceTabNavSeq(tab, extraPatch) {
  if (!tab) return tab;
  return Object.assign({}, tab, extraPatch || {}, {
    navSeq: Number(tab.navSeq || 0) + 1,
    stylesheetsMap: createSafeMap(),
    imageDataMap: createSafeMap(),
    fontUrlMap: createSafeMap(),
    assetBudget: createPageAssetBudget(0, 0),
  });
}

/**
 * Round 3 Findings 2 & 6: a rendered page may attach to a tab only when the tab is still on the same
 * navigation, is a real site tab (not Home/History), and a cached older version never replaces a
 * verified current version drawn under the same sequence.
 */
export function canAttachPageToTab(tab, navSeq, meta) {
  if (!tab || tab.navSeq !== navSeq) return false;
  if (tab.kind === "internal" || tab.internalPage) return false;
  if (!tab.url) return false;
  const incomingStale = Boolean(meta && meta.staleVersion);
  if (incomingStale && tab.staticDoc && tab.verified && !tab.staleVersion) return false;
  return true;
}

/**
 * Round 3 Finding 7: a background update that hits a same-CID conflict must keep the cached older
 * version on screen (retryable failure), never wipe it with an error page.
 */
export function conflictActionForDownload(dl) {
  if (!dl) return "error";
  if (dl.purpose === "asset") return "fail_asset";
  if (dl.purpose === "asset_dir") return "fail_dir";
  if (dl.bgUpdate) return "bg_retry";
  return "error";
}

/**
 * Recheck-1 New #4 (finished in Round 3): seed the page image budget with the pixels the core
 * already spent on inline `data:` images, so inline + Storage images share one 64 MP cap.
 */
export function seedInlineImagePixels(budget, doc) {
  if (!budget || !doc) return budget;
  // RECHECK-FIXES3 N1: inline pixels are ADDED (once per page) to whatever decoded/cached images
  // already used, never max'ed, so inline + fetched images together stay within one 64 MP cap.
  if (budget.inlineImagePixelsSeeded) return budget;
  const px = Number(doc.inline_image_pixels || 0);
  budget.inlineImagePixelsSeeded = true;
  if (!isFinite(px) || px <= 0) return budget;
  const maxTotal = budget.maxImagePixels || MAX_PAGE_IMAGE_PIXELS;
  budget.imagePixels = Math.min((budget.imagePixels || 0) + Math.floor(px), maxTotal);
  return budget;
}

/**
 * RECHECK-FIXES3 N2: the built-in seed peer setting fails closed. Until settings are read the seed
 * is off, a failed read keeps it off, and only an explicit `use_default_seed_peer: false` from a
 * successful read turns it off (a missing field from an older core means the default, on).
 */
export function seedPeerSettingFromConfig(cfg, readOk) {
  if (!readOk || !cfg || typeof cfg !== "object") return false;
  return cfg.use_default_seed_peer !== false;
}

// ── Accessibility & Keyboard Navigation Helpers (Steps 1 & 2) ───────────

/**
 * Longest accessible name for page text (paragraphs, headings, list items, table cells). Screen
 * readers read Accessible.name in full, so a short cap would cut off long paragraphs. Link names
 * keep their short cap.
 */
export const A11Y_TEXT_NAME_MAX = 4000;

/** High-contrast focus ring color for dark and light themes (>= 3:1 contrast). */
export function focusRingColor(isDark) {
  return isDark ? "#ffd166" : "#0055ff";
}

/** Contrasting inner halo color paired with focusRingColor so rings stay visible on any page bg. */
export function focusRingInnerColor(isDark) {
  return isDark ? "#0f172a" : "#ffffff";
}

/** Validates a BCP-47-like language tag and converts hyphens to underscores for Qt.locale(). */
export function normalizeQtLocaleName(rawLang) {
  const s = String(rawLang === undefined || rawLang === null ? "" : rawLang).trim();
  if (!s || s.length > 35) return "";
  if (!/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(s)) return "";
  return s.replace(/-/g, "_");
}

/** Extracts a sanitized `lang` attribute from `<html lang="...">` in raw HTML (fallback helper). */
export function extractHtmlLang(rawHtml) {
  const src = String(rawHtml || "").slice(0, 8192);
  const m = /<html\b([^>]*)>/i.exec(src);
  if (!m) return "";
  const attrs = m[1] || "";
  const lm = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
  if (!lm) return "";
  const raw = decodeHtmlEntities(String(lm[1] || lm[2] || lm[3] || "").trim());
  if (!raw || raw.length > 35 || !/^[A-Za-z0-9_-]+$/.test(raw)) return "";
  return raw;
}

/** Returns heading level 1..6 for h1..h6 tags, or 0 for non-headings. */
export function headingLevelForTag(tag) {
  const t = String(tag || "").trim().toLowerCase();
  if (t.length === 2 && t.charAt(0) === "h") {
    const n = Number(t.charAt(1));
    if (n >= 1 && n <= 6) return n;
  }
  return 0;
}

/**
 * Iteratively extracts readable plain text from a render-tree node (bounded to avoid deep recursion).
 * Includes text runs, child text, details summary, and falls back to image/SVG alt/aria_label.
 */
export function extractNodePlainText(node, maxLen) {
  if (!node || typeof node !== "object") return "";
  const limit = Number(maxLen) > 0 ? Math.floor(Number(maxLen)) : 400;
  const parts = [];
  let charCount = 0;
  let visited = 0;
  const stack = [{ node: node, depth: 0 }];

  while (stack.length > 0 && visited < MAX_TREE_WALK_NODES && charCount < limit + 64) {
    const cur = stack.pop();
    const n = cur.node;
    if (!n || typeof n !== "object") continue;
    visited += 1;

    if (n.kind === "text") {
      const runs = toArray(n.runs);
      if (runs.length > 0) {
        let runText = "";
        for (let i = 0; i < runs.length; i++) {
          const r = runs[i];
          if (!r) continue;
          if (r.is_br) runText += " ";
          else if (r.text) runText += String(r.text);
        }
        const cleaned = sanitizeDisplayText(runText, limit);
        if (cleaned) {
          parts.push(cleaned);
          charCount += cleaned.length + 1;
        }
      } else if (n.rich_html) {
        const stripped = sanitizeDisplayText(String(n.rich_html).replace(/<[^>]*>/g, " "), limit);
        if (stripped) {
          parts.push(stripped);
          charCount += stripped.length + 1;
        }
      }
      continue;
    }

    if (n.kind === "image" || n.kind === "svg" || n.kind === "media") {
      const label = sanitizeDisplayText(n.aria_label || n.alt || "", limit);
      if (label) {
        parts.push(label);
        charCount += label.length + 1;
      }
      continue;
    }

    if (cur.depth >= MAX_TREE_WALK_DEPTH) continue;

    if (n.kind === "details" && n.summary && typeof n.summary === "object") {
      stack.push({ node: n.summary, depth: cur.depth + 1 });
      continue;
    }

    const kids = toArray(n.children);
    for (let j = kids.length - 1; j >= 0; j--) {
      if (kids[j] && typeof kids[j] === "object") {
        stack.push({ node: kids[j], depth: cur.depth + 1 });
      }
    }
  }

  return sanitizeDisplayText(parts.join(" "), limit);
}

/**
 * Extracts grouped inline links from a mixed-run `text` node so each inline `<a href>` can receive
 * its own Tab stop, focus ring, Enter/Space activation, and Accessible.Link name.
 * Returns `[]` when the whole node is already a single uniform link (`node.href` set).
 */
export function extractInlineLinks(node) {
  if (!node || typeof node !== "object" || node.kind !== "text") return [];
  if (node.href && String(node.href).trim() !== "") return [];
  const runs = toArray(node.runs);
  if (runs.length === 0) return [];

  const links = [];
  let cur = null;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    const href = r && r.href ? String(r.href).trim() : "";
    if (!href) {
      cur = null;
      continue;
    }
    const piece = r.is_br ? " " : String(r.text || "");
    const aria = r.aria_label ? sanitizeDisplayText(r.aria_label, 200) : "";
    if (cur && cur.href === href && cur.ariaLabel === aria) {
      cur.text += piece;
    } else {
      cur = { href: href, text: piece, ariaLabel: aria };
      links.push(cur);
    }
  }

  const out = [];
  for (let j = 0; j < links.length; j++) {
    const item = links[j];
    const cleanText = sanitizeDisplayText(item.text, 200);
    const label = item.ariaLabel || cleanText || sanitizeDisplayText(item.href, 200);
    out.push({
      href: item.href,
      text: cleanText,
      ariaLabel: item.ariaLabel,
      label: label,
    });
  }
  return out;
}

/**
 * Highlights the `focusedLinkIndex`-th grouped inline `<a href="...">` inside a text node's
 * `rich_html` with a high-contrast background/foreground pair so keyboard users see exactly
 * which inline link inside a paragraph has focus.
 */
export function highlightFocusedRichLink(node, focusedLinkIndex, isDark) {
  const html = (node && node.rich_html) ? String(node.rich_html) : "";
  const idx = Number(focusedLinkIndex);
  if (!html || !isFinite(idx) || idx < 0) return html;

  const hlBg = isDark ? "#ffd166" : "#0055ff";
  const hlFg = isDark ? "#0f172a" : "#ffffff";
  const hlCss = "background-color:" + hlBg + ";color:" + hlFg + ";text-decoration:underline";

  // Walk `<a ...>...</a>` spans in document order, grouping adjacent anchors with identical href
  // (matching extractInlineLinks grouping when a link contains styled spans like <strong>).
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let out = "";
  let lastEnd = 0;
  let groupIdx = -1;
  let prevHref = null;
  let prevEnd = -1;
  let m;

  while ((m = anchorRe.exec(html)) !== null) {
    const attrs = m[1] || "";
    const inner = m[2] || "";
    const between = html.slice(lastEnd, m.index);
    const hrefMatch = /\bhref\s*=\s*"([^"]*)"/i.exec(attrs);
    const href = hrefMatch ? decodeHtmlEntities(hrefMatch[1]).trim() : "";

    const adjacentSameHref = prevHref !== null && href === prevHref && prevEnd === m.index;
    if (!adjacentSameHref) {
      groupIdx += 1;
    }
    prevHref = href;
    prevEnd = anchorRe.lastIndex;

    out += between;
    if (groupIdx === idx) {
      let nextAttrs;
      if (/\bstyle\s*=\s*"([^"]*)"/i.test(attrs)) {
        nextAttrs = attrs.replace(/\bstyle\s*=\s*"([^"]*)"/i, function(_all, existing) {
          const cleaned = String(existing || "").replace(/(?:^|;)\s*(?:color|background-color|text-decoration)\s*:[^;]*/gi, "").replace(/^;+|;+$/g, "");
          return 'style="' + (cleaned ? cleaned + ";" : "") + hlCss + '"';
        });
      } else {
        nextAttrs = attrs + ' style="' + hlCss + '"';
      }
      out += "<a" + nextAttrs + ">" + inner + "</a>";
    } else {
      out += m[0];
    }
    lastEnd = anchorRe.lastIndex;
  }

  out += html.slice(lastEnd);
  return out;
}

/**
 * Extracts column header labels (`<th>`) and per-cell header metadata for a `table` render node
 * so screen readers announce column (and row) header context with every `<td>` cell.
 */
export function computeTableCellHeaders(tableNode) {
  const empty = { colHeaders: [], rows: [] };
  if (!tableNode || typeof tableNode !== "object" || tableNode.kind !== "table") return empty;
  const rowNodes = toArray(tableNode.children);
  if (rowNodes.length === 0) return empty;

  const colHeaders = [];
  let collectingHeaderRows = true;

  for (let r = 0; r < rowNodes.length; r++) {
    const cells = toArray(rowNodes[r] && rowNodes[r].children);
    if (cells.length === 0) continue;
    let hasTh = false;
    let allTh = true;
    for (let c = 0; c < cells.length; c++) {
      const tag = String((cells[c] && cells[c].tag) || "").toLowerCase();
      if (tag === "th") hasTh = true;
      else allTh = false;
    }
    if (collectingHeaderRows && (allTh || (r === 0 && hasTh))) {
      for (let c = 0; c < cells.length; c++) {
        const tag = String((cells[c] && cells[c].tag) || "").toLowerCase();
        if (tag === "th") {
          const txt = sanitizeDisplayText((cells[c].aria_label || "") || extractNodePlainText(cells[c], 120), 120);
          if (txt) {
            colHeaders[c] = colHeaders[c] ? (colHeaders[c] + " / " + txt) : txt;
          }
        }
      }
      if (!allTh) collectingHeaderRows = false;
    } else {
      collectingHeaderRows = false;
    }
  }

  const rows = [];
  for (let r = 0; r < rowNodes.length; r++) {
    const cells = toArray(rowNodes[r] && rowNodes[r].children);
    let hasTd = false;
    for (let c = 0; c < cells.length; c++) {
      if (String((cells[c] && cells[c].tag) || "").toLowerCase() === "td") {
        hasTd = true;
        break;
      }
    }
    const firstIsRowHeader =
      hasTd && cells.length > 0 && String((cells[0] && cells[0].tag) || "").toLowerCase() === "th";
    const rowHeaderText = firstIsRowHeader
      ? sanitizeDisplayText((cells[0].aria_label || "") || extractNodePlainText(cells[0], 120), 120)
      : "";

    const rowMeta = [];
    for (let c = 0; c < cells.length; c++) {
      const tag = String((cells[c] && cells[c].tag) || "").toLowerCase();
      const isHeader = tag === "th";
      const isRowHeader = isHeader && c === 0 && firstIsRowHeader;
      let headerText = "";
      if (!isHeader) {
        const colH = c < colHeaders.length && colHeaders[c] ? colHeaders[c] : "";
        if (rowHeaderText && colH) headerText = rowHeaderText + ", " + colH;
        else headerText = colH || rowHeaderText;
      }
      rowMeta.push({
        isHeader: isHeader,
        isRowHeader: isRowHeader,
        headerText: headerText,
      });
    }
    rows.push(rowMeta);
  }

  return { colHeaders: colHeaders, rows: rows };
}

/**
 * Column widths for a `table` render node, from its content, like CSS's automatic table layout:
 * each column's narrowest width is its longest word, its widest is its longest cell on one line.
 * If every cell fits on one line the spare width is shared by those widths; if not, each column
 * gets its narrowest width plus a share of the rest in proportion to how much more it wants.
 * opts: { charPx: average character width in px (default 8.8), zoom: box zoom (default 1) }.
 * Returns one integer width per column summing to totalWidth (or [] for no cells).
 */
export function computeTableColumnWidths(tableNode, totalWidth, opts) {
  const W = Math.max(0, Math.floor(Number(totalWidth) || 0));
  if (!tableNode || typeof tableNode !== "object" || W <= 0) return [];
  const o = opts || {};
  const charPx = Number(o.charPx) > 0 ? Number(o.charPx) : 8.8;
  const zoom = Number(o.zoom) > 0 ? Number(o.zoom) : 1;
  const rows = toArray(tableNode.children);
  let ncols = 0;
  for (let r = 0; r < rows.length; r++) ncols = Math.max(ncols, toArray(rows[r] && rows[r].children).length);
  if (ncols === 0) return [];
  ncols = Math.min(ncols, 64);
  const colMin = new Array(ncols).fill(0);
  const colMax = new Array(ncols).fill(0);
  for (let r = 0; r < rows.length && r < 2000; r++) {
    const cells = toArray(rows[r] && rows[r].children);
    for (let c = 0; c < cells.length && c < ncols; c++) {
      const cell = cells[c];
      if (!cell || typeof cell !== "object") continue;
      const st = cell.style || {};
      const pad = (Math.max(0, Number(st.padding_left) || 0) + Math.max(0, Number(st.padding_right) || 0)) * zoom;
      const bold = String(cell.tag || "").toLowerCase() === "th" ? 1.08 : 1;
      const text = extractNodePlainText(cell, 2000);
      let longest = 0;
      const words = text.split(/\s+/);
      for (let i = 0; i < words.length; i++) longest = Math.max(longest, words[i].length);
      let imgW = 0;
      const stack = [cell];
      let seen = 0;
      while (stack.length > 0 && seen < 200) {
        const n = stack.pop();
        seen += 1;
        if (!n || typeof n !== "object") continue;
        if ((n.kind === "image" || n.kind === "svg") && Number(n.natural_width) > 0) {
          imgW = Math.max(imgW, Math.min(Number(n.natural_width), 640) * zoom);
        }
        const kids = toArray(n.children);
        for (let k = 0; k < kids.length; k++) stack.push(kids[k]);
      }
      const minW = Math.max(longest * charPx * bold, imgW) + pad;
      const maxW = Math.max(text.length * charPx * bold, imgW) + pad;
      colMin[c] = Math.max(colMin[c], minW);
      colMax[c] = Math.max(colMax[c], maxW, minW);
    }
  }
  // A very long word (a URL) must not squeeze every other column to nothing
  const floor = Math.min(3 * charPx, W / ncols);
  for (let c = 0; c < ncols; c++) {
    colMin[c] = Math.min(Math.max(colMin[c], floor), W * 0.6);
    colMax[c] = Math.max(colMax[c], colMin[c]);
  }
  const sumMin = colMin.reduce((a, b) => a + b, 0);
  const sumMax = colMax.reduce((a, b) => a + b, 0);
  let widths;
  if (sumMax <= W) {
    widths = colMax.map((m) => m + (W - sumMax) * (m / sumMax));
  } else if (sumMin >= W) {
    widths = colMin.map((m) => (m / sumMin) * W);
  } else {
    const want = sumMax - sumMin;
    widths = colMin.map((m, c) => m + (W - sumMin) * ((colMax[c] - m) / want));
  }
  const out = widths.map((w) => Math.max(1, Math.floor(w)));
  const used = out.reduce((a, b) => a + b, 0);
  out[ncols - 1] = Math.max(1, out[ncols - 1] + (W - used));
  return out;
}

function firstRunAriaLabel(runs) {
  const arr = toArray(runs);
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] && arr[i].aria_label) {
      const clean = sanitizeDisplayText(arr[i].aria_label, 200);
      if (clean) return clean;
    }
  }
  return "";
}

/**
 * The language of a render-tree node, when the core marked it as different from the page's
 * (`lang` on the node, a BCP 47 tag). "" when it is in the page's language or the tag is unsafe.
 */
export function nodeLangTag(node) {
  const l = node && typeof node === "object" && node.lang ? String(node.lang).trim() : "";
  return /^[A-Za-z0-9_-]{1,35}$/.test(l) ? l : "";
}

/**
 * Computes semantic accessibility metadata (`roleKey`, `name`, `description`, `ignored`,
 * `headingLevel`, `isLink`, `isButton`, `lang`) for a `StaticNode` render-tree node. Qt 6.9 has no
 * per-item language for the accessibility API, so text in another language than the page also
 * says so in its description ("Language: fr").
 */
export function computeNodeAccessibleInfo(node, opts) {
  const info = computeNodeAccessibleInfoBase(node, opts);
  const lang = nodeLangTag(node);
  info.lang = lang;
  if (lang && !info.ignored && info.roleKey !== "none") {
    info.description = info.description ? info.description + " · Language: " + lang : "Language: " + lang;
  }
  return info;
}

function computeNodeAccessibleInfoBase(node, opts) {
  const o = opts || {};
  const fallback = {
    roleKey: "none",
    name: "",
    description: "",
    ignored: false,
    headingLevel: 0,
    isLink: false,
    isButton: false,
  };
  if (!node || typeof node !== "object") return fallback;

  const kind = String(node.kind || "box");
  const tag = String(node.tag || "").toLowerCase();
  const href = node.href ? String(node.href).trim() : "";
  const parentHref = o.parentHref ? String(o.parentHref).trim() : "";
  const ownsLink = href.length > 0 && href !== parentHref;
  const ariaLabel = node.aria_label ? sanitizeDisplayText(node.aria_label, 200) : "";
  const headingLevel = headingLevelForTag(tag);

  // 1. Details / summary disclosure toggle
  if (kind === "details") {
    const sumNode = node.summary || null;
    const sumAria = sumNode && sumNode.aria_label ? sanitizeDisplayText(sumNode.aria_label, 200) : "";
    const sumText = sumNode ? extractNodePlainText(sumNode, 200) : "";
    const label = ariaLabel || sumAria || sumText || "Details";
    const expanded = Boolean(o.detailsExpanded);
    return {
      roleKey: "button",
      name: label,
      description: expanded ? "Expanded disclosure section" : "Collapsed disclosure section",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: true,
    };
  }

  // 2. Table container (named by aria-label, else its <caption>)
  if (kind === "table") {
    const captionText = node.caption ? extractNodePlainText(node.caption, 200) : "";
    return {
      roleKey: "table",
      name: ariaLabel || captionText || "Table",
      description: "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  // 3. Horizontal rule
  if (kind === "hr") {
    return {
      roleKey: "separator",
      name: ariaLabel || "",
      description: "",
      ignored: !ariaLabel,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  // 4. Image and SVG nodes
  if (kind === "image" || kind === "svg") {
    const blockedInfo = imageAccessibleInfo(node, ownsLink, ariaLabel, href);
    if (node.blocked) {
      blockedInfo.description = blockedInfo.description
        ? blockedInfo.description + " · image not shown"
        : "Image not shown (outside this site or not a supported image)";
    }
    return blockedInfo;
  }

  // 4b. Media nodes (<video> / <audio>)
  if (kind === "media") {
    const isAudio = tag === "audio";
    const typeLabel = isAudio ? "Audio" : "Video";
    const label = mediaDisplayLabel(node);
    const descParts = [];
    if (node.blocked) {
      descParts.push(sanitizeDisplayText(node.media_refusal_reason || "Media refused (same-site files only)", 200));
    } else {
      if (Number(node.file_size) > 0) descParts.push(formatMediaSize(Number(node.file_size)));
      descParts.push("Play opens the verified file in your computer's player");
    }
    return {
      roleKey: "grouping",
      name: label || typeLabel,
      description: descParts.join(" · "),
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  // 5. Links (box link or single-link text node whose href is not already handled by parent box)
  return nonImageAccessibleInfo(node, o, kind, tag, href, ownsLink, ariaLabel, headingLevel);
}

function imageAccessibleInfo(node, ownsLink, ariaLabel, href) {
  const kind = String(node.kind || "box");
  {
    const hasAltField = node.alt !== undefined && node.alt !== null;
    const rawAlt = hasAltField ? String(node.alt) : "";
    const cleanAlt = sanitizeDisplayText(rawAlt, 300);
    if (ownsLink) {
      const linkName = ariaLabel || cleanAlt || "image";
      return {
        roleKey: "link",
        name: linkName,
        description: "Image link · " + sanitizeDisplayText(href, 200),
        ignored: false,
        headingLevel: 0,
        isLink: true,
        isButton: false,
      };
    }
    if (ariaLabel) {
      return {
        roleKey: "graphic",
        name: ariaLabel,
        description: "",
        ignored: false,
        headingLevel: 0,
        isLink: false,
        isButton: false,
      };
    }
    if (cleanAlt) {
      return {
        roleKey: "graphic",
        name: cleanAlt,
        description: "",
        ignored: false,
        headingLevel: 0,
        isLink: false,
        isButton: false,
      };
    }
    // Explicit empty alt="" on a non-link <img> marks a decorative image per WCAG / LNS spec 3.4.1
    if (kind === "image" && hasAltField && rawAlt === "") {
      return {
        roleKey: "graphic",
        name: "",
        description: "",
        ignored: true,
        headingLevel: 0,
        isLink: false,
        isButton: false,
      };
    }
    // Missing alt attribute (or unlabeled SVG) falls back to "image"
    return {
      roleKey: "graphic",
      name: "image",
      description: "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }
}

function nonImageAccessibleInfo(node, o, kind, tag, href, ownsLink, ariaLabel, headingLevel) {
  const parentHref = o.parentHref ? String(o.parentHref).trim() : "";
  const fallback = {
    roleKey: "none",
    name: "",
    description: "",
    ignored: false,
    headingLevel: 0,
    isLink: false,
    isButton: false,
  };
  if (ownsLink) {
    const runAria = kind === "text" ? firstRunAriaLabel(node.runs) : "";
    const plain = extractNodePlainText(node, 300);
    const linkName = ariaLabel || runAria || plain || sanitizeDisplayText(href, 200);
    const descParts = [];
    if (headingLevel > 0) descParts.push("Heading level " + headingLevel);
    descParts.push(sanitizeDisplayText(href, 200));
    return {
      roleKey: "link",
      name: linkName,
      description: descParts.join(" · "),
      ignored: false,
      headingLevel: headingLevel,
      isLink: true,
      isButton: false,
    };
  }

  // 6. Headings (h1..h6)
  if (headingLevel > 0) {
    const headingText = ariaLabel || extractNodePlainText(node, A11Y_TEXT_NAME_MAX);
    return {
      roleKey: "heading",
      name: headingText,
      description: "Heading level " + headingLevel,
      ignored: false,
      headingLevel: headingLevel,
      isLink: false,
      isButton: false,
    };
  }

  // 7. Table cells (th / td)
  if (tag === "th") {
    const cellText = ariaLabel || extractNodePlainText(node, A11Y_TEXT_NAME_MAX);
    return {
      roleKey: o.isRowHeader ? "rowHeader" : "columnHeader",
      name: cellText,
      description: "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }
  if (tag === "td") {
    const header = sanitizeDisplayText(o.tableHeaderText || "", 120);
    const cellText = ariaLabel || extractNodePlainText(node, A11Y_TEXT_NAME_MAX);
    const combined = header ? (cellText ? (header + ": " + cellText) : header) : cellText;
    return {
      roleKey: "cell",
      name: combined,
      description: header ? ("Column: " + header) : "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  // 8. Lists and list items
  if (tag === "ul" || tag === "ol" || tag === "dl") {
    const defaultListName = tag === "ol" ? "Ordered list" : (tag === "dl" ? "Description list" : "List");
    return {
      roleKey: "list",
      name: ariaLabel || defaultListName,
      description: "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }
  if (tag === "li") {
    const itemText = ariaLabel || extractNodePlainText(node, A11Y_TEXT_NAME_MAX);
    return {
      roleKey: "listItem",
      name: itemText,
      description: "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  // 9. Paragraphs and text nodes
  if (kind === "text") {
    const txt = ariaLabel || extractNodePlainText(node, A11Y_TEXT_NAME_MAX);
    // When a parent link box owns this exact link, ignore duplicate child text node on AT if empty,
    // or keep StaticText with text when inside non-link container.
    return {
      roleKey: tag === "p" ? "paragraph" : "staticText",
      name: txt,
      description: "",
      ignored: parentHref.length > 0 && href === parentHref,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  if (tag === "p") {
    return {
      roleKey: "paragraph",
      name: ariaLabel || extractNodePlainText(node, A11Y_TEXT_NAME_MAX),
      description: "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  // 10. Semantic landmarks and explicitly labelled containers
  const landmarkNames = {
    nav: "Navigation",
    main: "Main content",
    header: "Banner",
    footer: "Footer",
    aside: "Complementary",
    article: "Article",
    figure: "Figure",
  };
  if (landmarkNames[tag] || ariaLabel) {
    return {
      roleKey: tag === "aside" ? "complementary" : "grouping",
      name: ariaLabel || landmarkNames[tag] || "",
      description: "",
      ignored: false,
      headingLevel: 0,
      isLink: false,
      isButton: false,
    };
  }

  return fallback;
}

/**
 * Computes screen-reader name, description, and alert status for the address-bar verification badge.
 */
export function formatBadgeAccessibleInfo(badgeState, tab) {
  const b = badgeState || { visible: false, verified: false, stale: false, label: "" };
  if (!b.visible) {
    return { name: "", description: "", isAlert: false };
  }
  if (b.stale) {
    return {
      name: "Older cached version",
      description: "Showing a previously verified version while the newer record loads. Activate to open the Verified Site Inspector.",
      isAlert: true,
    };
  }
  if (tab && tab.loading) {
    return {
      name: "Verifying page",
      description: "Checking the LNS record and SHA-256 commitment.",
      isAlert: false,
    };
  }
  if (b.verified && b.lezChunk) {
    return {
      name: "Verified, on LEZ (lez-chunk)",
      description: "File verified on LEZ via lez-chunk Merkle root and SHA-256. Activate to open the Verified Site Inspector.",
      isAlert: false,
    };
  }
  if (b.verified && b.direct) {
    return {
      name: "Verified, fetched directly",
      description: "Page verified against LNS record SHA-256 commitment. " + FETCHED_DIRECTLY_TEXT
        + ". Activate to open the Verified Site Inspector.",
      isAlert: false,
    };
  }
  if (b.verified) {
    const onChain = Boolean(tab && tab.onChainVerified && tab.mode === "onchain-page");
    return {
      name: onChain ? "Verified on chain" : "Verified",
      description: onChain
        ? "On-chain LNS page verified. Activate to open the Verified Site Inspector."
        : "Page verified against LNS record SHA-256 commitment. Activate to open the Verified Site Inspector.",
      isAlert: false,
    };
  }
  return {
    name: "Unverified",
    description: "Warning: no verified SHA-256 commitment loaded. Activate to open the Verified Site Inspector.",
    isAlert: true,
  };
}

/**
 * Computes the target vertical scroll offset for keyboard scrolling (arrows, Page Up/Down, Home/End).
 */
export function computeScrollTargetY(currentY, contentHeight, viewportHeight, action) {
  const cur = isFinite(Number(currentY)) ? Number(currentY) : 0;
  const contentH = Math.max(0, Number(contentHeight) || 0);
  const viewH = Math.max(0, Number(viewportHeight) || 0);
  const maxY = Math.max(0, contentH - viewH);
  const lineStep = 48;
  const pageStep = Math.max(60, Math.round(viewH * 0.85));

  let target = cur;
  if (action === "lineUp") target = cur - lineStep;
  else if (action === "lineDown") target = cur + lineStep;
  else if (action === "pageUp") target = cur - pageStep;
  else if (action === "pageDown") target = cur + pageStep;
  else if (action === "home") target = 0;
  else if (action === "end") target = maxY;

  return Math.max(0, Math.min(maxY, Math.round(target)));
}

/**
 * Computes the minimal vertical scroll offset to bring a focused item (plus focus ring margin)
 * into view inside a Flickable viewport.
 */
export function computeEnsureVisibleY(currentY, itemTop, itemHeight, contentHeight, viewportHeight, margin) {
  const cur = Math.max(0, Number(currentY) || 0);
  const top = Number(itemTop) || 0;
  const h = Math.max(0, Number(itemHeight) || 0);
  const contentH = Math.max(0, Number(contentHeight) || 0);
  const viewH = Math.max(0, Number(viewportHeight) || 0);
  const pad = Math.max(0, Number(margin !== undefined ? margin : 24) || 0);
  const maxY = Math.max(0, contentH - viewH);
  if (maxY <= 0 || viewH <= 0) return 0;

  let target = cur;
  if (top - pad < cur) {
    target = top - pad;
  } else if (top + h + pad > cur + viewH) {
    target = top + h + pad - viewH;
  }
  return Math.max(0, Math.min(maxY, Math.round(target)));
}

/**
 * Computes the minimal horizontal scroll offset to keep a focused tab or download pill visible.
 */
export function computeEnsureVisibleX(currentX, itemLeft, itemWidth, contentWidth, viewportWidth, margin) {
  return computeEnsureVisibleY(currentX, itemLeft, itemWidth, contentWidth, viewportWidth, margin);
}

// ── Page text selection (selectable, copyable page text) ─────────────────────────────────────
// Pure helpers for StaticPage's selection controller. Selection end positions use
// SELECTION_END to mean "to the end of that text block".

export const SELECTION_END = -2;

/** Zero-padded document-order key segment, so keys sort as strings in reading order. */
export function orderKeySegment(index) {
  const n = Math.max(0, Math.floor(Number(index) || 0));
  return String(n).padStart(5, "0");
}

/** Joins a parent order key and a child segment ("" parent means the page root). */
export function childOrderKey(parentKey, segment) {
  const p = String(parentKey || "");
  return p ? p + "." + segment : String(segment);
}

/**
 * Rich text for the selection overlay TextEdit, laid out like the drawing `Text`
 * (`lineHeightMode: Text.FixedHeight` applies a fixed QTextBlockFormat line height to every
 * block; TextEdit has no lineHeight property, so the same block format is set through Qt's
 * own `-qt-line-height-type` CSS extension).
 */
export function richHtmlForSelectableText(richHtml, lineHeightPx) {
  const html = String(richHtml || "");
  const lh = Number(lineHeightPx);
  if (!(lh > 0) || !isFinite(lh)) return html;
  return '<div style="line-height:' + lh + 'px;-qt-line-height-type:fixed">' + html + "</div>";
}

/** Plain text a TextEdit returns (U+2028/U+2029 breaks, no-break spaces) as clipboard text. */
export function normalizeSelectedText(raw) {
  return String(raw || "")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/\uFFFC/g, "");
}

/** The drawn text of a text node, as copied: runs joined, <br> as a newline, hidden runs skipped. */
export function visibleTextOfNode(node) {
  if (!node || typeof node !== "object" || node.kind !== "text") return "";
  const runs = toArray(node.runs);
  if (runs.length === 0) {
    return normalizeSelectedText(String(node.rich_html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"));
  }
  let out = "";
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (!r || r.sr_only) continue;
    if (r.is_br) out += "\n";
    else if (r.text) out += String(r.text);
  }
  return normalizeSelectedText(out);
}

/**
 * Which text block a pointer at (px, py) in content coordinates selects into.
 * `rects` are [{x, y, w, h}] in reading order. Returns { index, where } with where one of
 * "inside" (use the character under the point), "before" (start of block) or "after" (end).
 * Picks the block containing the point; otherwise the nearest block, vertical distance first.
 */
export function pickSelectionTarget(rects, px, py) {
  const list = Array.isArray(rects) ? rects : [];
  const x = Number(px) || 0;
  const y = Number(py) || 0;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || !(r.w > 0) || !(r.h > 0)) continue;
    const dy = y < r.y ? r.y - y : (y > r.y + r.h ? y - (r.y + r.h) : 0);
    const dx = x < r.x ? r.x - x : (x > r.x + r.w ? x - (r.x + r.w) : 0);
    if (dx === 0 && dy === 0) return { index: i, where: "inside" };
    const score = dy * 10000 + dx;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (best < 0) return { index: -1, where: "inside" };
  const r = list[best];
  if (y < r.y) return { index: best, where: "before" };
  if (y > r.y + r.h) return { index: best, where: "after" };
  return { index: best, where: "inside" };
}

/**
 * Per-block selection for an anchor (block ia, position ap) and focus (block fi, position fp).
 * Returns [{ index, mode, start, end }] for every block from the first to the last selected one:
 * mode "full" (the whole block) or "range" (start..end, end may be SELECTION_END).
 */
export function computeSelectionPlan(ia, ap, fi, fp) {
  const a = Math.floor(Number(ia));
  const f = Math.floor(Number(fi));
  if (!isFinite(a) || !isFinite(f) || a < 0 || f < 0) return [];
  const pa = Number(ap);
  const pf = Number(fp);
  const isEnd = (p) => p === SELECTION_END;
  const out = [];
  if (a === f) {
    let s = pa;
    let e = pf;
    if (isEnd(s) || (!isEnd(e) && e < s)) {
      const t = s; s = e; e = t;
    }
    if (s === e) return [];
    if (s <= 0 && isEnd(e)) out.push({ index: a, mode: "full", start: 0, end: SELECTION_END });
    else out.push({ index: a, mode: "range", start: Math.max(0, s), end: e });
    return out;
  }
  const lo = Math.min(a, f);
  const hi = Math.max(a, f);
  const forward = a < f;
  for (let i = lo; i <= hi; i++) {
    let s = 0;
    let e = SELECTION_END;
    if (i === lo) s = forward ? pa : pf;
    if (i === hi) e = forward ? pf : pa;
    if (isEnd(s)) continue;            // starts at the very end of this block: nothing in it
    if (!isEnd(e) && e <= 0) continue;  // ends at the very start of this block
    if (s <= 0 && isEnd(e)) out.push({ index: i, mode: "full", start: 0, end: SELECTION_END });
    else out.push({ index: i, mode: "range", start: Math.max(0, s), end: e });
  }
  return out;
}

/** Text selection highlight colours: strong in both themes, glyphs stay in their own colour. */
export function selectionHighlightColor(isDark) {
  return isDark ? "#805b9bff" : "#663390ff";
}

const QT_KEY_MENU = 0x01000055;
const QT_KEY_F10 = 0x01000039;
const QT_SHIFT_MODIFIER = 0x02000000;

/** Menu key or Shift+F10: open the context menu for the focused link. */
export function isContextMenuKey(key, modifiers) {
  const k = Number(key);
  const m = Number(modifiers) || 0;
  return k === QT_KEY_MENU || (k === QT_KEY_F10 && (m & QT_SHIFT_MODIFIER) !== 0);
}

// ── Visually hidden nodes, skip links, media preferences, page text size ──────────────────

/** Children that take part in layout (visually hidden `sr_only` nodes are left out). */
export function layoutChildNodes(node) {
  const kids = node ? toArray(node.children) : [];
  let any = false;
  for (let i = 0; i < kids.length; i++) if (kids[i] && kids[i].sr_only) { any = true; break; }
  if (!any) return kids;
  return kids.filter((c) => !(c && c.sr_only));
}

/** Visually hidden children: in the accessibility tree only, never drawn. */
export function srOnlyChildNodes(node) {
  const kids = node ? toArray(node.children) : [];
  const out = [];
  for (let i = 0; i < kids.length; i++) if (kids[i] && kids[i].sr_only) out.push(kids[i]);
  return out;
}

/**
 * Accessibility for a visually hidden node: a link (skip link) stays focusable; anything else
 * is read as a heading or static text with its whole text as the name.
 */
export function srOnlyAccessibleInfo(node, parentHref) {
  const info = computeNodeAccessibleInfo(node, { parentHref: parentHref || "" });
  const href = node && node.href ? String(node.href).trim() : "";
  const text = extractNodePlainText(node, A11Y_TEXT_NAME_MAX);
  const isLink = info.isLink && href.length > 0;
  let roleKey = info.roleKey;
  if (!isLink && roleKey !== "heading") roleKey = "staticText";
  return {
    roleKey: roleKey,
    name: info.name || text,
    description: info.description || "",
    isLink: isLink,
    href: isLink ? href : "",
  };
}

/** Same-page fragment link ("#main") -> "main", else "". */
export function sameFragmentId(href) {
  const s = String(href || "").trim();
  if (s.length < 2 || s.charAt(0) !== "#") return "";
  const id = s.slice(1);
  return /^[A-Za-z0-9_.:-]{1,128}$/.test(id) ? id : "";
}

/**
 * The `color_scheme` module parameter with the reader's media preferences appended
 * ("dark;contrast=more;reduced-motion=reduce"); the core reads both parts.
 */
export function mediaPrefsParam(scheme, prefs) {
  const base = String(scheme || "") === "dark" ? "dark" : "light";
  const p = prefs || {};
  let out = base;
  if (p.contrastMore) out += ";contrast=more";
  if (p.forcedColors) out += ";forced-colors=active";
  if (p.reducedMotion) out += ";reduced-motion=reduce";
  return out;
}

/**
 * prefers-contrast: more when the system asks for more contrast (Qt 6.10+
 * `Qt.styleHints.accessibility.contrastPreference`, 1 = Qt.HighContrast, which macOS sets from
 * "Increase contrast") or Basecamp's theme is the high-contrast one.
 */
export function contrastMoreFrom(contrastPreference, themeName) {
  return Number(contrastPreference) === 1 || String(themeName || "") === "high-contrast";
}

/**
 * Settings > Reduce motion and Settings > More contrast, from the core's config (both off by
 * default and when the config cannot be read). Basecamp's Qt 6.9 cannot read the system's
 * reduced-motion or contrast setting, so the browser has its own.
 */
export function a11yPrefsFromConfig(cfg) {
  const c = cfg && typeof cfg === "object" ? cfg : {};
  return { reduceMotion: c.reduce_motion === true, moreContrast: c.more_contrast === true };
}

export const PAGE_TEXT_PERCENT_MIN = 80;
export const PAGE_TEXT_PERCENT_MAX = 200;

/** Page text size setting, in percent, clamped to 80-200 in steps of 10 (default 100). */
export function clampPageTextPercent(p) {
  const n = Number(p);
  if (!isFinite(n) || n <= 0) return 100;
  const r = Math.round(n / 10) * 10;
  return Math.max(PAGE_TEXT_PERCENT_MIN, Math.min(PAGE_TEXT_PERCENT_MAX, r));
}

/** Text scale for page text: the browser's page text size times Basecamp's text size, if any. */
export function pageTextScale(pageTextPercent, basecampScale) {
  const b = Number(basecampScale);
  const base = isFinite(b) && b > 0 ? Math.max(0.5, Math.min(3, b)) : 1;
  return Math.round(clampPageTextPercent(pageTextPercent) * base) / 100;
}

/**
 * Scales the `font-size:Npx` spans the core writes into rich text (code, small, big runs), so
 * they grow with the page text instead of staying at their own pixel size. factor 1 = unchanged.
 */
export function scaleRichFontSizes(html, factor) {
  const s = String(html || "");
  const f = Number(factor);
  if (!isFinite(f) || f <= 0 || Math.abs(f - 1) < 0.001 || s.indexOf("font-size:") < 0) return s;
  return s.replace(/font-size:(\d+(?:\.\d+)?)px/g, (m, n) => "font-size:" + Math.max(6, Math.round(Number(n) * f)) + "px");
}

// ── Reading View Helpers (Content Extraction, Blocks, Themes & Settings) ─

export const READING_FONT_SIZE_MIN = 14;
export const READING_FONT_SIZE_MAX = 40;
export const READING_FONT_SIZE_STEP = 2;
export const MAX_READING_BLOCKS = 2000;

export const READING_FONT_PRESETS = [
  { key: "sans", label: "Sans", description: "Sans-serif font" },
  { key: "serif", label: "Serif", description: "Serif font" },
  { key: "mono", label: "Mono", description: "Monospace font" },
];

export const READING_LINE_SPACING_PRESETS = [
  { key: "compact", label: "Compact", multiplier: 1.35, percent: 135 },
  { key: "standard", label: "Standard", multiplier: 1.6, percent: 160 },
  { key: "wide", label: "Wide", multiplier: 1.9, percent: 190 },
  { key: "extraWide", label: "Extra wide", multiplier: 2.2, percent: 220 },
];

export const READING_WIDTH_PRESETS = [
  { key: "narrow", label: "Narrow", maxPx: 540 },
  { key: "medium", label: "Medium", maxPx: 680 },
  { key: "wide", label: "Wide", maxPx: 860 },
  { key: "full", label: "Full", maxPx: 0 },
];

export const READING_IMAGE_MODES = ["alt", "show"];

export const READING_THEMES = [
  {
    key: "light",
    label: "Light",
    shortLabel: "Light",
    bg: "#ffffff",
    fg: "#111827",
    muted: "#475569",
    link: "#0044cc",
    surface: "#f3f4f6",
    border: "#cbd5e1",
    quoteBar: "#475569",
    selectionBg: "#bfdbfe",
    selectionFg: "#111827",
    focusRing: "#0055ff",
    focusRingHalo: "#ffffff",
    isDark: false,
  },
  {
    key: "sepia",
    label: "Sepia",
    shortLabel: "Sepia",
    bg: "#f6eedb",
    fg: "#2c2218",
    muted: "#5c4a36",
    link: "#0b4ea2",
    surface: "#ece0c6",
    border: "#c9b896",
    quoteBar: "#7a6348",
    selectionBg: "#d4be8d",
    selectionFg: "#2c2218",
    focusRing: "#0044cc",
    focusRingHalo: "#f6eedb",
    isDark: false,
  },
  {
    key: "dark",
    label: "Dark",
    shortLabel: "Dark",
    bg: "#111827",
    fg: "#f1f5f9",
    muted: "#94a3b8",
    link: "#7dd3fc",
    surface: "#1e293b",
    border: "#334155",
    quoteBar: "#64748b",
    selectionBg: "#1d4ed8",
    selectionFg: "#ffffff",
    focusRing: "#ffd166",
    focusRingHalo: "#111827",
    isDark: true,
  },
  {
    key: "hc_black_on_yellow",
    label: "Black on Yellow",
    shortLabel: "B/Y",
    bg: "#fff200",
    fg: "#000000",
    muted: "#1f1f00",
    link: "#0000cc",
    surface: "#f5e400",
    border: "#000000",
    quoteBar: "#000000",
    selectionBg: "#000000",
    selectionFg: "#fff200",
    focusRing: "#000000",
    focusRingHalo: "#ffffff",
    isDark: false,
  },
  {
    key: "hc_yellow_on_black",
    label: "Yellow on Black",
    shortLabel: "Y/B",
    bg: "#000000",
    fg: "#ffe600",
    muted: "#ffd000",
    link: "#66e0ff",
    surface: "#141414",
    border: "#ffe600",
    quoteBar: "#ffe600",
    selectionBg: "#ffe600",
    selectionFg: "#000000",
    focusRing: "#ffffff",
    focusRingHalo: "#000000",
    isDark: true,
  },
];

export const DEFAULT_READING_SETTINGS = {
  font: "sans",
  fontSize: 20,
  lineSpacing: "standard",
  columnWidth: "medium",
  theme: "light",
  imageMode: "alt",
};

/** Clamps reading view text size to 14–40 px (integer). */
export function clampReadingFontSize(raw) {
  const n = Number(raw);
  if (!isFinite(n) || n <= 0) return DEFAULT_READING_SETTINGS.fontSize;
  return Math.max(READING_FONT_SIZE_MIN, Math.min(READING_FONT_SIZE_MAX, Math.round(n)));
}

function findPresetKey(presets, raw, fallbackKey) {
  const s = String(raw === undefined || raw === null ? "" : raw).trim();
  for (let i = 0; i < presets.length; i++) {
    if (presets[i].key === s) return presets[i].key;
  }
  return fallbackKey;
}

/** Validates and normalizes reading view settings (accepts camelCase or snake_case keys). */
export function normalizeReadingSettings(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const rawSize = r.fontSize !== undefined ? r.fontSize : r.font_size;
  const rawSpacing = r.lineSpacing !== undefined ? r.lineSpacing : r.line_spacing;
  const rawWidth = r.columnWidth !== undefined ? r.columnWidth : r.column_width;
  const rawImageMode = r.imageMode !== undefined ? r.imageMode : r.image_mode;
  const imgStr = String(rawImageMode === undefined || rawImageMode === null ? "" : rawImageMode).trim();
  return {
    font: findPresetKey(READING_FONT_PRESETS, r.font, DEFAULT_READING_SETTINGS.font),
    fontSize: clampReadingFontSize(rawSize),
    lineSpacing: findPresetKey(READING_LINE_SPACING_PRESETS, rawSpacing, DEFAULT_READING_SETTINGS.lineSpacing),
    columnWidth: findPresetKey(READING_WIDTH_PRESETS, rawWidth, DEFAULT_READING_SETTINGS.columnWidth),
    theme: findPresetKey(READING_THEMES, r.theme, DEFAULT_READING_SETTINGS.theme),
    imageMode: imgStr === "show" ? "show" : "alt",
  };
}

/** Serializes reading view settings into the snake_case object stored in `~/.config/lns-browser/state.json`. */
export function serializeReadingSettingsForCore(raw) {
  const norm = normalizeReadingSettings(raw);
  return {
    font: norm.font,
    font_size: norm.fontSize,
    line_spacing: norm.lineSpacing,
    column_width: norm.columnWidth,
    theme: norm.theme,
    image_mode: norm.imageMode,
  };
}

/** Returns the resolved colour palette object for a reading theme key. */
export function getReadingTheme(themeKey) {
  const s = String(themeKey || "").trim();
  for (let i = 0; i < READING_THEMES.length; i++) {
    if (READING_THEMES[i].key === s) return READING_THEMES[i];
  }
  return READING_THEMES[0];
}

/** Resolves a reading font key ("sans" | "serif" | "mono") to a Qt font family name. */
export function resolveReadingFontFamily(fontKey, defaultSans, defaultMono) {
  const k = String(fontKey || "sans").trim();
  if (k === "serif") return "Georgia";
  if (k === "mono") return defaultMono || "Menlo";
  return defaultSans || "Avenir Next";
}

/** Returns the line spacing preset object for a key. */
export function getReadingLineSpacing(spacingKey) {
  const s = String(spacingKey || "").trim();
  for (let i = 0; i < READING_LINE_SPACING_PRESETS.length; i++) {
    if (READING_LINE_SPACING_PRESETS[i].key === s) return READING_LINE_SPACING_PRESETS[i];
  }
  return READING_LINE_SPACING_PRESETS[1];
}

/** Cycles to the next preset key in an ordered preset array. */
export function nextReadingPresetKey(presets, currentKey) {
  const list = toArray(presets);
  if (list.length === 0) return "";
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].key === currentKey) {
      return list[(i + 1) % list.length].key;
    }
  }
  return list[0].key;
}

/** Returns the column width preset object for a key. */
export function getReadingWidthPreset(widthKey) {
  const s = String(widthKey || "").trim();
  for (let i = 0; i < READING_WIDTH_PRESETS.length; i++) {
    if (READING_WIDTH_PRESETS[i].key === s) return READING_WIDTH_PRESETS[i];
  }
  return READING_WIDTH_PRESETS[1];
}

/** Computes the effective reading column pixel width inside `viewportWidth`. */
export function getReadingColumnWidthPx(widthKey, viewportWidth) {
  const vp = Math.max(300, Number(viewportWidth) || 800);
  const avail = Math.max(260, Math.round(vp - 48));
  const preset = getReadingWidthPreset(widthKey);
  if (!preset || preset.maxPx <= 0) return avail;
  return Math.max(260, Math.min(avail, preset.maxPx));
}

/** Computes scaled heading font size in px from the reader's base body font size. */
export function computeReadingHeadingFontSize(baseFontSize, level) {
  const fs = clampReadingFontSize(baseFontSize);
  const lv = Number(level) || 1;
  if (lv <= 1) return Math.round(fs * 1.75);
  if (lv === 2) return Math.round(fs * 1.45);
  if (lv === 3) return Math.round(fs * 1.25);
  if (lv === 4) return Math.round(fs * 1.12);
  if (lv === 5) return Math.round(fs * 1.04);
  return fs;
}

function readingNodeTag(node) {
  return node && node.tag ? String(node.tag).toLowerCase() : "";
}

function isReadingNavOnlyDetails(node) {
  if (!node || typeof node !== "object" || node.kind !== "details") return false;
  const kids = toArray(node.children);
  if (kids.length === 0) return false;
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i];
    if (!k || typeof k !== "object") continue;
    const t = readingNodeTag(k);
    if (t !== "nav") return false;
  }
  return true;
}

function inspectReadingSubtreeStats(rootNode, skipChrome) {
  const stats = { textLen: 0, nonLinkTextLen: 0, hasH1: false, hasNav: false, hasMediaOrTable: false };
  if (!rootNode || typeof rootNode !== "object") return stats;
  const stack = [{ node: rootNode, depth: 0 }];
  let visited = 0;
  while (stack.length > 0 && visited < MAX_TREE_WALK_NODES) {
    const cur = stack.pop();
    const n = cur.node;
    if (!n || typeof n !== "object" || cur.depth > MAX_TREE_WALK_DEPTH) continue;
    visited += 1;
    const tag = readingNodeTag(n);
    if (cur.depth > 0 && skipChrome && (tag === "nav" || tag === "aside" || tag === "footer")) {
      if (tag === "nav") stats.hasNav = true;
      continue;
    }
    if (tag === "nav") stats.hasNav = true;
    if (tag === "h1") stats.hasH1 = true;
    if (n.kind === "table" || n.kind === "image" || tag === "pre") {
      stats.hasMediaOrTable = true;
    }
    if (n.kind === "text") {
      const runs = toArray(n.runs);
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i];
        if (!r || r.is_br || !r.text) continue;
        const t = String(r.text).replace(/\s+/g, " ").trim();
        stats.textLen += t.length;
        if (!r.href && !n.href) stats.nonLinkTextLen += t.length;
      }
      continue;
    }
    const kids = toArray(n.children);
    for (let j = kids.length - 1; j >= 0; j--) {
      if (kids[j] && typeof kids[j] === "object") {
        stack.push({ node: kids[j], depth: cur.depth + 1 });
      }
    }
  }
  return stats;
}

function isReadingHeaderChrome(node) {
  if (!node || readingNodeTag(node) !== "header") return false;
  const stats = inspectReadingSubtreeStats(node, false);
  if (stats.hasNav) return true;
  if (stats.hasH1) return false;
  return stats.nonLinkTextLen < 120;
}

/**
 * Picks the main content subtree from a `StaticDocument` render tree:
 * 1. Best `<main>` landmark with meaningful content.
 * 2. Single top-level `<article>` (not inside chrome) with meaningful content.
 * 3. Falls back to `doc.root` (`<body>`) with `stripChrome: true` so site nav/header/aside/footer are omitted.
 */
export function selectReadingRootNode(doc) {
  if (!doc || typeof doc !== "object" || !doc.root || typeof doc.root !== "object") {
    return { node: null, source: "none", stripChrome: false };
  }

  const mains = [];
  const articles = [];
  const stack = [{ node: doc.root, depth: 0, inChrome: false, inArticle: false }];
  let visited = 0;

  while (stack.length > 0 && visited < MAX_TREE_WALK_NODES) {
    const cur = stack.pop();
    const n = cur.node;
    if (!n || typeof n !== "object" || cur.depth > MAX_TREE_WALK_DEPTH) continue;
    visited += 1;
    const tag = readingNodeTag(n);
    const nextInChrome = cur.inChrome || tag === "nav" || tag === "aside" || tag === "footer";

    if (tag === "main" && !cur.inChrome) {
      const st = inspectReadingSubtreeStats(n, true);
      if (st.textLen >= 20 || st.hasMediaOrTable) {
        mains.push({ node: n, score: st.textLen + (st.hasMediaOrTable ? 40 : 0) });
      }
      continue;
    }
    if (tag === "article" && !cur.inChrome && !cur.inArticle) {
      const st = inspectReadingSubtreeStats(n, true);
      if (st.textLen >= 40 || st.hasMediaOrTable) {
        articles.push({ node: n, score: st.textLen + (st.hasMediaOrTable ? 40 : 0) });
      }
      continue;
    }

    const kids = toArray(n.children);
    for (let j = kids.length - 1; j >= 0; j--) {
      if (kids[j] && typeof kids[j] === "object") {
        stack.push({
          node: kids[j],
          depth: cur.depth + 1,
          inChrome: nextInChrome,
          inArticle: cur.inArticle || tag === "article",
        });
      }
    }
  }

  if (mains.length > 0) {
    let best = mains[0];
    for (let i = 1; i < mains.length; i++) {
      if (mains[i].score > best.score) best = mains[i];
    }
    return { node: best.node, source: "main", stripChrome: false };
  }

  if (articles.length === 1) {
    return { node: articles[0].node, source: "article", stripChrome: false };
  }

  return { node: doc.root, source: "body", stripChrome: true };
}

function collectSubtreeInlineRuns(rootNode, inheritedHref, preserveWs) {
  const out = [];
  if (!rootNode || typeof rootNode !== "object") return out;
  const stack = [{ node: rootNode, depth: 0, href: inheritedHref || "" }];
  let visited = 0;

  while (stack.length > 0 && visited < MAX_TREE_WALK_NODES) {
    const cur = stack.pop();
    const n = cur.node;
    if (!n || typeof n !== "object" || cur.depth > MAX_TREE_WALK_DEPTH) continue;
    visited += 1;
    // Visually hidden (sr_only) nodes are not drawn in the main view, so the reader leaves them out too.
    if (n.sr_only) continue;
    const nodeHref = n.href ? String(n.href).trim() : cur.href;
    const nodeTag = readingNodeTag(n);
    const nodeIsCode = nodeTag === "code";

    if (n.kind === "text") {
      const runs = toArray(n.runs);
      if (runs.length > 0) {
        for (let i = 0; i < runs.length; i++) {
          const r = runs[i];
          if (!r || r.sr_only) continue;
          if (r.is_br) {
            out.push({
              text: "\n",
              href: (r.href ? String(r.href).trim() : nodeHref) || null,
              aria_label: r.aria_label || null,
              font_weight: 400,
              font_style: "normal",
              text_decoration: "none",
              is_br: true,
              is_code: false,
            });
            continue;
          }
          const txt = String(r.text || "");
          if (!txt) continue;
          out.push({
            text: txt,
            href: (r.href ? String(r.href).trim() : nodeHref) || null,
            aria_label: r.aria_label || (n.aria_label && nodeHref ? n.aria_label : null),
            font_weight: Number(r.font_weight || (n.style && n.style.font_weight) || 400),
            font_style: String(r.font_style || (n.style && n.style.font_style) || "normal"),
            text_decoration: String(r.text_decoration || (n.style && n.style.text_decoration) || "none"),
            is_br: false,
            is_code: Boolean(r.is_code || nodeIsCode),
          });
        }
      } else if (n.rich_html) {
        const plain = decodeHtmlEntities(String(n.rich_html).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, ""));
        if (plain) {
          out.push({
            text: preserveWs ? plain : plain.replace(/\s+/g, " "),
            href: nodeHref || null,
            aria_label: n.aria_label || null,
            font_weight: Number((n.style && n.style.font_weight) || 400),
            font_style: String((n.style && n.style.font_style) || "normal"),
            text_decoration: String((n.style && n.style.text_decoration) || "none"),
            is_br: false,
            is_code: nodeIsCode,
          });
        }
      }
      continue;
    }

    if (n.kind === "image" || n.kind === "svg") {
      const alt = sanitizeDisplayText(n.aria_label || n.alt || "", 200);
      if (alt) {
        out.push({
          text: alt,
          href: nodeHref || null,
          aria_label: n.aria_label || null,
          font_weight: 400,
          font_style: "italic",
          text_decoration: "none",
          is_br: false,
          is_code: false,
        });
      }
      continue;
    }

    const kids = toArray(n.children);
    for (let j = kids.length - 1; j >= 0; j--) {
      if (kids[j] && typeof kids[j] === "object") {
        stack.push({ node: kids[j], depth: cur.depth + 1, href: nodeHref });
      }
    }
  }
  return out;
}

function extractReadingCodeText(node) {
  const runs = collectSubtreeInlineRuns(node, "", true);
  let out = "";
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (!r) continue;
    out += r.is_br ? "\n" : String(r.text || "");
  }
  // Strip BiDi/control chars except newline & tab
  return out.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/^\n+|\n+$/g, "");
}

function readingPlainTextFromRuns(runs, maxLen) {
  const arr = toArray(runs);
  let raw = "";
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    if (!r) continue;
    raw += r.is_br ? " " : String(r.text || "");
  }
  return sanitizeDisplayText(raw, maxLen || A11Y_TEXT_NAME_MAX);
}

function computeUniformRunsHref(runs) {
  const arr = toArray(runs);
  let foundHref = "";
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    if (!r || r.is_br) continue;
    const t = String(r.text || "").trim();
    if (!t) continue;
    const h = r.href ? String(r.href).trim() : "";
    if (!h) return "";
    if (!foundHref) foundHref = h;
    else if (foundHref !== h) return "";
  }
  return foundHref;
}

/**
 * Extracts grouped inline links from a reading block's `runs` array (reusing `extractInlineLinks`
 * semantics). Returns `[]` when the whole block is a single uniform link (`singleHref` non-empty).
 */
export function extractReadingRunsLinks(runs, singleHref) {
  if (singleHref && String(singleHref).trim() !== "") return [];
  return extractInlineLinks({ kind: "text", href: null, runs: toArray(runs) });
}

function isSimpleInlineContainer(node) {
  if (!node || typeof node !== "object") return false;
  if (node.kind === "text") return true;
  if (node.kind !== "box") return false;
  const kids = toArray(node.children);
  if (kids.length === 0) return false;
  let hasText = false;
  for (let i = 0; i < kids.length; i++) {
    const ch = kids[i];
    if (!ch || typeof ch !== "object") continue;
    const tag = readingNodeTag(ch);
    if (ch.kind === "text") {
      hasText = true;
      continue;
    }
    if (ch.kind === "box" && (tag === "a" || tag === "span" || tag === "strong" || tag === "em" || tag === "code" || tag === "small" || tag === "p" || tag === "div")) {
      const sub = toArray(ch.children);
      if (sub.length === 1 && sub[0] && sub[0].kind === "text") {
        hasText = true;
        continue;
      }
      return false;
    }
    return false;
  }
  return hasText;
}

function buildTextLikeReadingBlock(type, tag, node, runs, inheritedHref, inQuote, extra) {
  const cleanRuns = toArray(runs);
  const plain = readingPlainTextFromRuns(cleanRuns, A11Y_TEXT_NAME_MAX);
  if (!plain) return null;

  const uniformHref = computeUniformRunsHref(cleanRuns);
  const effectiveHref = uniformHref || "";
  const links = extractReadingRunsLinks(cleanRuns, effectiveHref);
  const ariaLabel = node && node.aria_label ? sanitizeDisplayText(node.aria_label, 200) : "";

  const syntheticNode = {
    kind: "text",
    tag: tag || "p",
    href: effectiveHref || null,
    aria_label: ariaLabel || null,
    runs: cleanRuns,
  };
  const a11y = computeNodeAccessibleInfo(syntheticNode, { parentHref: "" });
  if (type === "listItem" && !a11y.isLink) {
    a11y.roleKey = "listItem";
    a11y.name = ariaLabel || plain;
  } else if (type === "quote" && !a11y.isLink) {
    a11y.roleKey = "paragraph";
    a11y.name = ariaLabel || plain;
    a11y.description = a11y.description || "Blockquote";
  }

  return Object.assign({
    type: type,
    tag: tag || "p",
    text: plain,
    runs: cleanRuns,
    href: effectiveHref,
    links: links,
    ariaLabel: ariaLabel,
    inQuote: Boolean(inQuote),
    a11y: a11y,
  }, extra || {});
}

function buildReadingTableRowBlocks(tableNode, inheritedHref, inQuote, budget) {
  const out = [];
  if (!tableNode || tableNode.kind !== "table") return out;
  const rowNodes = toArray(tableNode.children);
  if (rowNodes.length === 0) return out;

  const headerMeta = computeTableCellHeaders(tableNode);
  const tableA11y = computeNodeAccessibleInfo(tableNode, {});
  const tableName = tableA11y.name || "Table";

  // Identify pure column-header rows (all cells are column headers, not row headers)
  const keptRowIndices = [];
  let hasDataRow = false;
  for (let r = 0; r < rowNodes.length; r++) {
    const rMeta = headerMeta.rows[r] || [];
    const allColHeader = rMeta.length > 0 && rMeta.every(function (c) { return c.isHeader && !c.isRowHeader; });
    if (!allColHeader) hasDataRow = true;
  }
  for (let r = 0; r < rowNodes.length; r++) {
    const rMeta = headerMeta.rows[r] || [];
    const allColHeader = rMeta.length > 0 && rMeta.every(function (c) { return c.isHeader && !c.isRowHeader; });
    if (hasDataRow && allColHeader) continue;
    keptRowIndices.push(r);
  }

  const totalRows = keptRowIndices.length;
  for (let ki = 0; ki < keptRowIndices.length && budget.count < MAX_READING_BLOCKS; ki++) {
    const r = keptRowIndices[ki];
    const rowNode = rowNodes[r];
    const cellNodes = toArray(rowNode && rowNode.children);
    const rMeta = headerMeta.rows[r] || [];
    const cells = [];

    for (let c = 0; c < cellNodes.length; c++) {
      const cellNode = cellNodes[c];
      if (!cellNode || typeof cellNode !== "object") continue;
      const meta = rMeta[c] || { isHeader: false, isRowHeader: false, headerText: "" };
      const cellRuns = collectSubtreeInlineRuns(cellNode, inheritedHref, false);
      const cellText = readingPlainTextFromRuns(cellRuns, A11Y_TEXT_NAME_MAX);
      if (!cellText) continue;
      const uniformHref = computeUniformRunsHref(cellRuns);
      const cellLinks = extractReadingRunsLinks(cellRuns, uniformHref);
      const cellA11y = computeNodeAccessibleInfo(cellNode, {
        parentHref: "",
        tableHeaderText: meta.headerText,
        isRowHeader: meta.isRowHeader,
      });
      // For a data cell that also has a column header, keep the concise column header label for visual display
      const colLabel = !meta.isHeader && c < headerMeta.colHeaders.length && headerMeta.colHeaders[c]
        ? headerMeta.colHeaders[c]
        : "";
      cells.push({
        isHeader: Boolean(meta.isHeader),
        isRowHeader: Boolean(meta.isRowHeader),
        headerLabel: colLabel,
        text: cellText,
        runs: cellRuns,
        href: uniformHref,
        links: cellLinks,
        a11y: cellA11y,
      });
    }

    if (cells.length === 0) continue;
    budget.count += 1;
    out.push({
      type: "tableRow",
      tag: "tr",
      tableName: tableName,
      isFirstRow: ki === 0,
      rowIndex: ki,
      totalRows: totalRows,
      cells: cells,
      inQuote: Boolean(inQuote),
      a11y: {
        roleKey: "row",
        name: "Row " + (ki + 1) + " of " + totalRows + (tableName && tableName !== "Table" ? (" — " + tableName) : ""),
        description: "",
        ignored: false,
        headingLevel: 0,
        isLink: false,
        isButton: false,
      },
    });
  }
  return out;
}

function flattenSubtreeToReadingBlocks(rootNode, stripChrome, budget, detailsDepth) {
  const blocks = [];
  if (!rootNode || typeof rootNode !== "object") return blocks;
  const detDepth = Number(detailsDepth || 0);

  const stack = [{
    node: rootNode,
    depth: 0,
    href: "",
    inQuote: false,
    listDepth: 0,
    listOrdered: false,
    listIndex: 0,
  }];
  let visited = 0;

  while (stack.length > 0 && visited < MAX_TREE_WALK_NODES && budget.count < MAX_READING_BLOCKS) {
    const cur = stack.pop();
    const n = cur.node;
    if (!n || typeof n !== "object" || cur.depth > MAX_TREE_WALK_DEPTH) continue;
    visited += 1;
    if (n.sr_only) continue;

    const kind = String(n.kind || "box");
    const tag = readingNodeTag(n);
    const effectiveHref = (n.href && String(n.href).trim() !== "") ? String(n.href).trim() : cur.href;

    // Chrome skipping (only when flattening <body> fallback)
    if (stripChrome && cur.depth > 0) {
      if (tag === "nav" || tag === "aside" || tag === "footer") continue;
      if (tag === "header" && isReadingHeaderChrome(n)) continue;
      if (kind === "details" && isReadingNavOnlyDetails(n)) continue;
    }

    // 1. Horizontal rule
    if (kind === "hr") {
      budget.count += 1;
      blocks.push({
        type: "hr",
        tag: "hr",
        inQuote: cur.inQuote,
        a11y: computeNodeAccessibleInfo(n, {}),
      });
      continue;
    }

    // 2. Image or SVG
    if (kind === "image" || kind === "svg") {
      const hasAltField = n.alt !== undefined && n.alt !== null;
      const rawAlt = hasAltField ? String(n.alt) : "";
      const cleanAlt = sanitizeDisplayText(rawAlt, 300);
      const ariaLabel = n.aria_label ? sanitizeDisplayText(n.aria_label, 200) : "";
      const displayAlt = ariaLabel || cleanAlt;
      const decorative =
        (kind === "image" && hasAltField && rawAlt === "" && !ariaLabel && !effectiveHref) ||
        (kind === "svg" && !cleanAlt && !ariaLabel && !effectiveHref);
      const fileUrl = (n.file_url && String(n.file_url).indexOf("file://") === 0) ? String(n.file_url) : "";
      const nodeForA11y = effectiveHref && !n.href ? Object.assign({}, n, { href: effectiveHref }) : n;
      const a11y = computeNodeAccessibleInfo(nodeForA11y, { parentHref: "" });
      budget.count += 1;
      blocks.push({
        type: "image",
        tag: tag || (kind === "svg" ? "svg" : "img"),
        mediaKind: kind,
        alt: cleanAlt,
        ariaLabel: ariaLabel,
        displayAlt: displayAlt,
        decorative: decorative,
        fileUrl: fileUrl,
        naturalWidth: Number(n.natural_width || 0) || 0,
        naturalHeight: Number(n.natural_height || 0) || 0,
        vbX: n.vb_x !== undefined && n.vb_x !== null ? Number(n.vb_x) : 0,
        vbY: n.vb_y !== undefined && n.vb_y !== null ? Number(n.vb_y) : 0,
        vbW: n.vb_w !== undefined && n.vb_w !== null ? Number(n.vb_w) : 100,
        vbH: n.vb_h !== undefined && n.vb_h !== null ? Number(n.vb_h) : 100,
        ops: kind === "svg" ? toArray(n.ops) : [],
        href: effectiveHref,
        inQuote: cur.inQuote,
        a11y: a11y,
      });
      continue;
    }

    // 2b. Media (<video> / <audio>): summarized cleanly in Reading View
    if (kind === "media") {
      const isAudio = tag === "audio";
      const typeWord = isAudio ? "Audio" : "Video";
      const label = mediaDisplayLabel(n);
      const sizeBit = Number(n.file_size) > 0 ? (" (" + formatMediaSize(Number(n.file_size)) + ")") : "";
      const summaryLine = "[" + typeWord + ": " + label + sizeBit + (n.blocked ? " — not shown" : " — leave Reading View to play it") + "]";
      const runs = [{ text: summaryLine, href: null, aria_label: null, font_weight: 400, font_style: "italic", text_decoration: "none", is_br: false, is_code: false }];
      const mBlock = buildTextLikeReadingBlock("paragraph", "p", n, runs, "", cur.inQuote, {});
      if (mBlock) {
        budget.count += 1;
        blocks.push(mBlock);
      }
      continue;
    }

    // 3. Table simplified to rows
    if (kind === "table") {
      const rowBlocks = buildReadingTableRowBlocks(n, effectiveHref, cur.inQuote, budget);
      for (let ri = 0; ri < rowBlocks.length; ri++) {
        blocks.push(rowBlocks[ri]);
      }
      continue;
    }

    // 4. Collapsible details
    if (kind === "details") {
      const sumNode = n.summary || null;
      const sumRuns = sumNode ? collectSubtreeInlineRuns(sumNode, effectiveHref, false) : [];
      const sumText = readingPlainTextFromRuns(sumRuns, 300) || "Details";
      const sumA11y = computeNodeAccessibleInfo(n, { detailsExpanded: Boolean(n.open) });
      const childContainer = { kind: "box", tag: "div", children: toArray(n.children) };
      const childBlocks = detDepth < 8
        ? flattenSubtreeToReadingBlocks(childContainer, false, budget, detDepth + 1)
        : [];
      budget.count += 1;
      blocks.push({
        type: "details",
        tag: "details",
        open: Boolean(n.open),
        summaryText: sumText,
        summaryRuns: sumRuns,
        blocks: childBlocks,
        inQuote: cur.inQuote,
        a11y: sumA11y,
      });
      continue;
    }

    // 5. Code block (<pre>)
    if (tag === "pre") {
      const codeText = extractReadingCodeText(n);
      if (codeText) {
        budget.count += 1;
        blocks.push({
          type: "code",
          tag: "pre",
          text: codeText,
          inQuote: cur.inQuote,
          a11y: {
            roleKey: "staticText",
            name: codeText.slice(0, A11Y_TEXT_NAME_MAX),
            description: "Code block",
            ignored: false,
            headingLevel: 0,
            isLink: false,
            isButton: false,
          },
        });
      }
      continue;
    }

    // 6. Headings (h1..h6)
    const hLevel = headingLevelForTag(tag);
    if (hLevel > 0) {
      const hRuns = collectSubtreeInlineRuns(n, effectiveHref, false);
      const hBlock = buildTextLikeReadingBlock("heading", tag, n, hRuns, effectiveHref, cur.inQuote, { level: hLevel });
      if (hBlock) {
        budget.count += 1;
        blocks.push(hBlock);
      }
      continue;
    }

    // 7. List items (<li>)
    if (tag === "li") {
      const marker = (n.list_marker && String(n.list_marker).trim() !== "")
        ? String(n.list_marker).trim()
        : (cur.listOrdered ? (String(cur.listIndex + 1) + ".") : "•");
      const itemDepth = Math.min(4, Math.max(0, cur.listDepth - 1));
      if (isSimpleInlineContainer(n)) {
        const liRuns = collectSubtreeInlineRuns(n, effectiveHref, false);
        const liBlock = buildTextLikeReadingBlock("listItem", "li", n, liRuns, effectiveHref, cur.inQuote, {
          marker: marker,
          ordered: cur.listOrdered,
          depth: itemDepth,
        });
        if (liBlock) {
          budget.count += 1;
          blocks.push(liBlock);
        }
        continue;
      }
      // Complex <li> containing nested lists or multiple blocks: emit leading text as listItem, then traverse rest
      const kids = toArray(n.children);
      let markerUsed = false;
      const tailFrames = [];
      for (let i = 0; i < kids.length; i++) {
        const ch = kids[i];
        if (!ch || typeof ch !== "object") continue;
        const chTag = readingNodeTag(ch);
        if (!markerUsed && (ch.kind === "text" || ((chTag === "p" || chTag === "div" || chTag === "a") && isSimpleInlineContainer(ch)))) {
          const liRuns = collectSubtreeInlineRuns(ch, effectiveHref, false);
          const liBlock = buildTextLikeReadingBlock("listItem", "li", n, liRuns, effectiveHref, cur.inQuote, {
            marker: marker,
            ordered: cur.listOrdered,
            depth: itemDepth,
          });
          if (liBlock) {
            budget.count += 1;
            blocks.push(liBlock);
            markerUsed = true;
            continue;
          }
        }
        tailFrames.push({
          node: ch,
          depth: cur.depth + 1,
          href: effectiveHref,
          inQuote: cur.inQuote,
          listDepth: cur.listDepth,
          listOrdered: cur.listOrdered,
          listIndex: 0,
        });
      }
      for (let j = tailFrames.length - 1; j >= 0; j--) {
        stack.push(tailFrames[j]);
      }
      continue;
    }

    // 8. Definition list term/description
    if (tag === "dt" || tag === "dd") {
      if (isSimpleInlineContainer(n)) {
        const dRuns = collectSubtreeInlineRuns(n, effectiveHref, false);
        const dBlock = tag === "dd"
          ? buildTextLikeReadingBlock("listItem", "dd", n, dRuns, effectiveHref, cur.inQuote, {
              marker: "—",
              ordered: false,
              depth: Math.min(4, cur.listDepth),
            })
          : buildTextLikeReadingBlock(cur.inQuote ? "quote" : "paragraph", "dt", n, dRuns, effectiveHref, cur.inQuote, {
              isTerm: true,
              isCaption: false,
            });
        if (dBlock) {
          budget.count += 1;
          blocks.push(dBlock);
        }
        continue;
      }
    }

    // 9. Standalone text node or simple paragraph/figcaption/link-box
    if (kind === "text" || ((tag === "p" || tag === "figcaption") && isSimpleInlineContainer(n))) {
      const pRuns = collectSubtreeInlineRuns(n, effectiveHref, false);
      const pText = readingPlainTextFromRuns(pRuns, 200);
      // Skip common "Skip to content" skip links when flattening body fallback
      if (stripChrome && /^skip\s+to\s+(?:main\s+)?content$/i.test(pText) && (!effectiveHref || effectiveHref.charAt(0) === "#")) {
        continue;
      }
      const bType = cur.inQuote ? "quote" : "paragraph";
      const pBlock = buildTextLikeReadingBlock(bType, tag || "p", n, pRuns, effectiveHref, cur.inQuote, {
        isCaption: tag === "figcaption",
        isTerm: false,
      });
      if (pBlock) {
        budget.count += 1;
        blocks.push(pBlock);
      }
      continue;
    }

    // 10. Generic container box (body, main, article, section, div, blockquote, ul, ol, dl, figure, a...)
    const nextInQuote = cur.inQuote || tag === "blockquote";
    const isListTag = tag === "ul" || tag === "ol" || tag === "dl";
    const nextListDepth = isListTag ? (cur.listDepth + 1) : cur.listDepth;
    const nextListOrdered = isListTag ? (tag === "ol") : cur.listOrdered;
    const kids = toArray(n.children);

    // Track <li> indices in forward order before pushing in reverse for stack pop order
    const childFrames = [];
    let liCounter = 0;
    for (let i = 0; i < kids.length; i++) {
      const ch = kids[i];
      if (!ch || typeof ch !== "object") continue;
      const chTag = readingNodeTag(ch);
      const myIdx = chTag === "li" ? liCounter++ : 0;
      childFrames.push({
        node: ch,
        depth: cur.depth + 1,
        href: effectiveHref,
        inQuote: nextInQuote,
        listDepth: nextListDepth,
        listOrdered: nextListOrdered,
        listIndex: myIdx,
      });
    }
    for (let j = childFrames.length - 1; j >= 0; j--) {
      stack.push(childFrames[j]);
    }
  }

  return blocks;
}

/**
 * Extracts the main content from a `StaticDocument` render tree and flattens it into a
 * single-column array of semantic reading blocks (dropping all page CSS layout/colours/fonts).
 */
export function buildReadingBlocks(doc, opts) {
  if (!doc || typeof doc !== "object" || !doc.root) return [];
  const o = opts || {};
  const picked = selectReadingRootNode(doc);
  if (!picked.node) return [];

  const budget = { count: 0 };
  let blocks = flattenSubtreeToReadingBlocks(picked.node, picked.stripChrome, budget);

  // If chrome stripping produced an empty reading view, fall back to flattening the whole body
  if (blocks.length === 0 && picked.stripChrome) {
    const fallbackBudget = { count: 0 };
    blocks = flattenSubtreeToReadingBlocks(doc.root, false, fallbackBudget);
  }

  // Prepend document <title> as H1 if the extracted content has no level-1 heading
  const cleanTitle = doc.title ? sanitizeDisplayText(doc.title, 200) : "";
  if (cleanTitle && !o.omitSyntheticTitle) {
    let hasH1 = false;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i] && blocks[i].type === "heading" && blocks[i].level === 1) {
        hasH1 = true;
        break;
      }
    }
    if (!hasH1) {
      blocks.unshift({
        type: "heading",
        level: 1,
        tag: "h1",
        text: cleanTitle,
        runs: [{
          text: cleanTitle,
          href: null,
          aria_label: null,
          font_weight: 700,
          font_style: "normal",
          text_decoration: "none",
          is_br: false,
          is_code: false,
        }],
        href: "",
        links: [],
        ariaLabel: "",
        inQuote: false,
        syntheticTitle: true,
        a11y: {
          roleKey: "heading",
          name: cleanTitle,
          description: "Heading level 1",
          ignored: false,
          headingLevel: 1,
          isLink: false,
          isButton: false,
        },
      });
    }
  }

  return blocks;
}

/**
 * Formats a reading block's semantic `runs` into clean Qt RichText HTML using ONLY the reader's
 * own theme colours, font settings, line-height percentage, and high-contrast keyboard link focus.
 */
export function formatReadingRunsHtml(runs, opts) {
  const o = opts || {};
  const theme = getReadingTheme(o.themeKey || (o.theme && o.theme.key) || "light");
  const monoFamily = String(o.monoFamily || "Menlo").replace(/["'<>;&]/g, "");
  const lhPct = Math.max(100, Math.min(300, Math.round(Number(o.lineHeightPercent || 160))));
  const focusIdx = (o.focusedLinkIndex !== undefined && o.focusedLinkIndex !== null) ? Number(o.focusedLinkIndex) : -1;
  const isBoldBlock = Boolean(o.isHeading || o.isTerm);
  const arr = toArray(runs);

  let body = "";
  let linkGroupIdx = -1;
  let prevHref = "";
  let prevAria = "";

  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    if (!r || r.sr_only) continue;
    if (r.is_br) {
      body += "<br>";
      continue;
    }
    const rawText = String(r.text || "");
    if (!rawText) continue;

    const href = r.href ? String(r.href).trim() : "";
    const aria = r.aria_label ? sanitizeDisplayText(r.aria_label, 200) : "";
    let isFocusedLink = false;
    if (href) {
      if (href !== prevHref || aria !== prevAria) {
        linkGroupIdx += 1;
        prevHref = href;
        prevAria = aria;
      }
      isFocusedLink = isFinite(focusIdx) && focusIdx >= 0 && linkGroupIdx === focusIdx;
    } else {
      prevHref = "";
      prevAria = "";
    }

    let inner = escapeHtml(rawText);
    if (r.is_code) {
      inner = '<span style="font-family:\'' + monoFamily + '\';background-color:' + theme.surface + ';">' + inner + "</span>";
    }
    if (!isBoldBlock && Number(r.font_weight || 400) >= 600) {
      inner = "<b>" + inner + "</b>";
    }
    if (r.font_style === "italic" || r.font_style === "oblique") {
      inner = "<i>" + inner + "</i>";
    }
    if (r.text_decoration === "line-through") {
      inner = "<s>" + inner + "</s>";
    }

    if (href) {
      const linkStyle = isFocusedLink
        ? ("background-color:" + theme.focusRing + ";color:" + theme.focusRingHalo + ";text-decoration:underline;font-weight:700;")
        : ("color:" + theme.link + ";text-decoration:underline;");
      body += '<a href="' + escapeHtml(href) + '" style="' + linkStyle + '">' + inner + "</a>";
    } else {
      body += inner;
    }
  }

  // Qt's proportional line-height multiplies the font's natural line spacing (about 1.3x the
  // pixel size), so 160% drew close to double spacing. With the block's pixel size known, use a
  // fixed line height (Qt's -qt-line-height-type) so the presets mean what CSS means.
  const fontPx = Number(o.fontSizePx);
  const lineHeightCss = (fontPx > 0 && isFinite(fontPx))
    ? (Math.round(fontPx * lhPct / 100) + "px;-qt-line-height-type:fixed")
    : (lhPct + "%");
  return '<div style="margin:0;line-height:' + lineHeightCss + ';color:' + theme.fg + ';">' + body + "</div>";
}

/**
 * Extracts clean multi-line plain text from flattened reading blocks (for "Copy text" and Find).
 */
export function extractReadingBlocksPlainText(blocks) {
  const list = toArray(blocks);
  const lines = [];
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b || typeof b !== "object") continue;
    if (b.type === "heading" || b.type === "paragraph" || b.type === "code") {
      if (b.text) lines.push(String(b.text));
    } else if (b.type === "quote") {
      if (b.text) lines.push("> " + String(b.text));
    } else if (b.type === "listItem") {
      if (b.text) lines.push((b.marker ? (b.marker + " ") : "• ") + String(b.text));
    } else if (b.type === "tableRow") {
      const cells = toArray(b.cells);
      const cellParts = [];
      for (let c = 0; c < cells.length; c++) {
        const cell = cells[c];
        if (!cell || !cell.text) continue;
        cellParts.push(cell.headerLabel ? (cell.headerLabel + ": " + cell.text) : cell.text);
      }
      if (cellParts.length > 0) lines.push(cellParts.join(" · "));
    } else if (b.type === "image") {
      if (!b.decorative && b.displayAlt) lines.push("[Image: " + b.displayAlt + "]");
    } else if (b.type === "details") {
      if (b.summaryText) lines.push(String(b.summaryText));
      const nested = extractReadingBlocksPlainText(b.blocks);
      if (nested) lines.push(nested);
    }
  }
  return lines.join("\n\n");
}

/** Counts case-insensitive substring matches across reading view blocks (for Find in Page). */
export function countReadingBlocksMatches(blocks, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 0;
  const plain = extractReadingBlocksPlainText(blocks).toLowerCase();
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = plain.indexOf(q, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + q.length;
  }
  return count;
}

// ── Verified Same-Site Media (<video> / <audio>) & WebVTT Captions ─────────

export const DEFAULT_MAX_MEDIA_MB = 50;
export const MIN_MAX_MEDIA_MB = 1;
export const MAX_MAX_MEDIA_MB = 500;
export const MAX_VTT_BYTES = 512 * 1024;
export const MAX_VTT_CUES = 5000;
export const STAGED_MEDIA_TIMEOUT_MS = 180000;

export function clampMaxMediaMb(mb) {
  const n = Math.round(Number(mb));
  if (!isFinite(n) || n <= 0) return DEFAULT_MAX_MEDIA_MB;
  if (n < MIN_MAX_MEDIA_MB) return MIN_MAX_MEDIA_MB;
  if (n > MAX_MAX_MEDIA_MB) return MAX_MAX_MEDIA_MB;
  return n;
}

export function maxMediaBytesFromMb(mb) {
  return clampMaxMediaMb(mb) * 1024 * 1024;
}

export function maxMediaMbFromConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return DEFAULT_MAX_MEDIA_MB;
  if (cfg.max_media_mb === undefined || cfg.max_media_mb === null) return DEFAULT_MAX_MEDIA_MB;
  return clampMaxMediaMb(cfg.max_media_mb);
}

export function formatMediaSize(bytes) {
  const n = Number(bytes);
  if (!isFinite(n) || n < 0) return "";
  if (n === 0) return "0 B";
  if (n < 1024) return Math.round(n) + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
  return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}

export function formatMediaTime(ms) {
  const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad2 = function(v) { return v < 10 ? ("0" + v) : String(v); };
  if (hours > 0) return hours + ":" + pad2(mins) + ":" + pad2(secs);
  return mins + ":" + pad2(secs);
}

/**
 * Returns true strictly for normalized same-site paths (`/media/clip.mp4`).
 * Rejects external URLs, protocol-relative URLs, `cid://`, `data:`, `file:`,
 * `javascript:`, traversal segments, and BiDi/control characters.
 */
export function isSameSiteMediaPath(rawPath) {
  if (typeof rawPath !== "string") return false;
  const s = rawPath.trim();
  if (!s || s.charAt(0) !== "/" || s.indexOf("//") === 0) return false;
  if (s.indexOf("\\") !== -1 || s.indexOf("://") !== -1) return false;
  if (/[?#]/.test(s)) return false;
  const lower = s.toLowerCase();
  if (lower.indexOf("javascript:") !== -1 || lower.indexOf("data:") !== -1 || lower.indexOf("cid:") !== -1) return false;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
    if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0x200e || code === 0x200f) return false;
  }
  const segs = s.split("/");
  for (let j = 0; j < segs.length; j++) {
    if (segs[j] === "." || segs[j] === "..") return false;
  }
  return s.length > 1;
}

export function checkMediaSizeCap(fileSizeBytes, maxMediaMb) {
  const capMb = clampMaxMediaMb(maxMediaMb);
  const capBytes = capMb * 1024 * 1024;
  const size = Number(fileSizeBytes);
  if (!isFinite(size) || size <= 0) {
    return { allowed: true, known: false, sizeBytes: 0, capBytes: capBytes, capMb: capMb, message: "" };
  }
  if (size > capBytes) {
    return {
      allowed: false,
      known: true,
      sizeBytes: size,
      capBytes: capBytes,
      capMb: capMb,
      message: "Media file (" + formatMediaSize(size) + ") exceeds the " + capMb + " MB size limit. Raise the limit in Settings to play it."
    };
  }
  return { allowed: true, known: true, sizeBytes: size, capBytes: capBytes, capMb: capMb, message: "" };
}

export function mediaDisplayLabel(node) {
  if (!node || typeof node !== "object") return "Media";
  const isAudio = String(node.tag || "").toLowerCase() === "audio";
  // aria-label, then title (the core puts title into aria_label), then the file name. The
  // fallback text inside <video> is for browsers that cannot play, so it is not a title.
  const named = sanitizeDisplayText(node.aria_label || "", 200);
  if (named) return named;
  const srcPath = String(node.src_path || "").trim();
  if (srcPath) {
    const parts = srcPath.split("/");
    const base = sanitizeDisplayText(parts[parts.length - 1] || "", 120);
    if (base) return base;
  }
  return isAudio ? "Audio" : "Video";
}

export function selectDefaultCaptionTrack(nodeOrTracks) {
  // QML hands node arrays over as sequences (not Array.isArray), so go through toArray.
  const tracks = (nodeOrTracks && typeof nodeOrTracks === "object" && nodeOrTracks.media_tracks !== undefined && !Array.isArray(nodeOrTracks) && typeof nodeOrTracks.length !== "number")
    ? toArray(nodeOrTracks.media_tracks)
    : toArray(nodeOrTracks);
  if (tracks.length === 0) return null;
  let firstCaptions = null;
  for (let i = 0; i < tracks.length; i++) {
    const tr = tracks[i];
    if (!tr || !isSameSiteMediaPath(tr.src_path)) continue;
    const k = String(tr.kind || "captions").toLowerCase();
    if (k !== "captions" && k !== "subtitles") continue;
    if (tr["default"] || tr.is_default) return tr;
    if (!firstCaptions) firstCaptions = tr;
  }
  return firstCaptions;
}

/**
 * Everything the media card shows and says. States: idle, loading (fetch + SHA-256 check),
 * opening (handing the checked copy to the system player), opened, error. Play opens the
 * verified file in the computer's own player; the browser has no player of its own.
 */
export function formatMediaPlaceholderA11y(node, mediaState, maxMediaMb, nowMs) {
  const isAudio = Boolean(node && String(node.tag || "").toLowerCase() === "audio");
  const kindWord = isAudio ? "audio" : "video";
  const label = mediaDisplayLabel(node);
  const srcPath = (node && typeof node.src_path === "string") ? node.src_path.trim() : "";
  const refusal = (node && typeof node.media_refusal_reason === "string") ? sanitizeDisplayText(node.media_refusal_reason, 200) : "";
  const blocked = Boolean(node && node.blocked) || Boolean(refusal) || !isSameSiteMediaPath(srcPath);
  const fileSize = Number((mediaState && mediaState.size) || (node && node.file_size) || 0);
  const durationMs = Number((mediaState && mediaState.durationMs) || 0);
  const cap = checkMediaSizeCap(fileSize, maxMediaMb);
  const overCap = !blocked && !cap.allowed;
  const canPlay = !blocked && !overCap;
  const status = (mediaState && mediaState.status) ? String(mediaState.status) : "idle";

  const facts = [];
  if (durationMs > 0) facts.push(formatMediaTime(durationMs));
  if (fileSize > 0) facts.push(formatMediaSize(fileSize));
  else if (!blocked) facts.push("Size checked when you press Play (limit " + cap.capMb + " MB)");
  const factsText = facts.join(" · ");

  let statusDescription;
  if (blocked) {
    statusDescription = refusal || "Not shown: only files from this site can be played.";
  } else if (overCap) {
    statusDescription = cap.message;
  } else if (status === "loading" && mediaState && mediaState.stage) {
    // 0.4.13: say which step is running, for how long, and real byte progress.
    statusDescription = formatLoadStage({
      step: mediaState.stage,
      file: "the " + kindWord,
      startedAt: mediaState.stageStartedAt,
      bytes: mediaState.bytes,
      total: mediaState.total
    }, nowMs === undefined ? Date.now() : nowMs);
  } else if (status === "loading") {
    statusDescription = "Downloading the whole file and checking its SHA-256 hash…";
  } else if (status === "opening") {
    statusDescription = "Checked. Opening it in your computer's player…";
  } else if (status === "opened") {
    statusDescription = "Opened in your computer's player. The file matched its SHA-256 hash.";
  } else if (status === "error") {
    statusDescription = sanitizeDisplayText(String((mediaState && mediaState.error) || "Could not load and check this file."), 300);
  } else {
    statusDescription = "Play opens the verified file in your computer's player.";
  }

  let playButtonText = "▶ Play " + kindWord;
  const stage = (status === "loading" && mediaState && mediaState.stage) ? String(mediaState.stage) : "";
  const progress = mediaProgressFraction(mediaState);
  if (status === "loading") {
    if (stage === "mix") playButtonText = "Trying Mix…";
    else if (stage === "find") playButtonText = "Finding…";
    else if (stage === "download") playButtonText = progress >= 0 ? ("Downloading " + Math.floor(progress * 100) + "%") : "Downloading…";
    else playButtonText = "Checking…";
  }
  else if (status === "opening") playButtonText = "Opening…";
  else if (status === "opened") playButtonText = "▶ Play again";
  else if (status === "error") playButtonText = "Try again";
  const sizeBit = fileSize > 0 ? (", " + formatMediaSize(fileSize)) : "";
  const playButtonName = (status === "error" ? "Try again: play " : "Play ") + kindWord + " " + label
    + " in your computer's player" + sizeBit;

  return {
    label: label,
    factsText: factsText,
    sizeText: fileSize > 0 ? formatMediaSize(fileSize) : "",
    statusDescription: statusDescription,
    playButtonName: playButtonName,
    playButtonText: playButtonText,
    status: status,
    stage: stage,
    progress: stage === "download" ? progress : -1,
    blocked: blocked,
    overCap: overCap,
    canPlay: canPlay
  };
}

/** Download progress 0..1 from a media state's bytes/total, or -1 when the total is unknown. */
export function mediaProgressFraction(mediaState) {
  const t = Number((mediaState && mediaState.total) || 0);
  if (!(t > 0)) return -1;
  const b = Math.max(0, Number((mediaState && mediaState.bytes) || 0));
  return Math.min(1, b / t);
}

/** Parses a WebVTT timestamp (`HH:MM:SS.mmm` or `MM:SS.mmm`) into milliseconds, or -1 if invalid. */
export function parseWebVttTimestamp(raw) {
  if (typeof raw !== "string") return -1;
  const s = raw.trim();
  const m = /^(\d{2,}):(\d{2}):(\d{2})\.(\d{3})$/.exec(s);
  if (m) {
    const h = parseInt(m[1], 10);
    const mi = parseInt(m[2], 10);
    const se = parseInt(m[3], 10);
    const ms = parseInt(m[4], 10);
    if (mi > 59 || se > 59) return -1;
    return (((h * 60 + mi) * 60) + se) * 1000 + ms;
  }
  const m2 = /^(\d{2}):(\d{2})\.(\d{3})$/.exec(s);
  if (m2) {
    const mi = parseInt(m2[1], 10);
    const se = parseInt(m2[2], 10);
    const ms = parseInt(m2[3], 10);
    if (mi > 59 || se > 59) return -1;
    return (mi * 60 + se) * 1000 + ms;
  }
  return -1;
}

/** Strips WebVTT voice/class/style tags and BiDi/control chars from cue text. */
export function cleanVttCueText(raw) {
  if (typeof raw !== "string") return "";
  let s = raw.replace(/<[^>]*>/g, "");
  s = s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&lrm;/g, "")
    .replace(/&rlm;/g, "");
  const lines = s.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const cleaned = sanitizeDisplayText(lines[i], 300);
    if (cleaned) out.push(cleaned);
  }
  return out.join("\n");
}

/**
 * Parses a verified WebVTT string into `{ ok, cues: [{ startMs, endMs, text }], error }`.
 * Strictly requires a `WEBVTT` header (optional UTF-8 BOM), skips NOTE/STYLE/REGION blocks,
 * strips HTML/VTT markup and BiDi controls, and bounds total bytes & cue count.
 */
export function parseWebVtt(vttText) {
  if (typeof vttText !== "string") {
    return { ok: false, cues: [], error: "WebVTT captions must be text" };
  }
  if (vttText.length > MAX_VTT_BYTES) {
    return { ok: false, cues: [], error: "WebVTT captions exceed size limit" };
  }
  let text = vttText;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const firstNewline = text.indexOf("\n");
  const headerLine = (firstNewline === -1 ? text : text.slice(0, firstNewline)).trim();
  if (headerLine !== "WEBVTT" && headerLine.indexOf("WEBVTT ") !== 0 && headerLine.indexOf("WEBVTT\t") !== 0) {
    return { ok: false, cues: [], error: "Missing WEBVTT header" };
  }
  const blocks = text.slice(firstNewline === -1 ? text.length : firstNewline + 1).split(/\n{2,}/);
  const cues = [];
  for (let i = 0; i < blocks.length && cues.length < MAX_VTT_CUES; i++) {
    const rawBlock = blocks[i].trim();
    if (!rawBlock) continue;
    const lines = rawBlock.split("\n");
    const first = lines[0].trim();
    if (first === "NOTE" || first.indexOf("NOTE ") === 0 || first.indexOf("NOTE\t") === 0) continue;
    if (first === "STYLE" || first.indexOf("STYLE ") === 0) continue;
    if (first === "REGION" || first.indexOf("REGION ") === 0) continue;

    let timeIdx = -1;
    if (lines[0].indexOf("-->") !== -1) {
      timeIdx = 0;
    } else if (lines.length > 1 && lines[1].indexOf("-->") !== -1) {
      timeIdx = 1;
    }
    if (timeIdx === -1) continue;

    const arrowIdx = lines[timeIdx].indexOf("-->");
    const startPart = lines[timeIdx].slice(0, arrowIdx).trim();
    const restPart = lines[timeIdx].slice(arrowIdx + 3).trim();
    const endToken = restPart.split(/[\t ]+/)[0] || "";
    const startMs = parseWebVttTimestamp(startPart);
    const endMs = parseWebVttTimestamp(endToken);
    if (startMs < 0 || endMs < 0 || endMs <= startMs) continue;

    const cueText = cleanVttCueText(lines.slice(timeIdx + 1).join("\n"));
    if (!cueText) continue;
    cues.push({ startMs: startMs, endMs: endMs, text: cueText });
  }
  cues.sort(function(a, b) { return a.startMs - b.startMs; });
  return { ok: true, cues: cues, error: "" };
}

/**
 * A checked WebVTT file as plain lines for the Captions panel: "0:05 – 0:16  text".
 * Returns { ok, text, cueCount, error }.
 */
export function captionsAsText(vttText) {
  const parsed = parseWebVtt(vttText);
  if (!parsed.ok) return { ok: false, text: "", cueCount: 0, error: parsed.error || "Not a WebVTT file" };
  const lines = [];
  for (let i = 0; i < parsed.cues.length; i++) {
    const c = parsed.cues[i];
    lines.push(formatMediaTime(c.startMs) + " – " + formatMediaTime(c.endMs) + "  " + c.text.replace(/\n/g, " "));
  }
  return { ok: true, text: lines.join("\n"), cueCount: parsed.cues.length, error: "" };
}

function enrichTreeMediaSizes(node, manifestFiles) {
  if (!node || typeof node !== "object") return node;
  let changed = false;
  let next = node;
  if (node.kind === "media" && node.src_path && !(Number(node.file_size || 0) > 0)) {
    const entry = safeMapGet(manifestFiles, node.src_path);
    if (entry && Number(entry.size || 0) > 0) {
      next = Object.assign({}, node, { file_size: Number(entry.size) });
      changed = true;
    }
  }
  if (Array.isArray(node.children) && node.children.length > 0) {
    let childChanged = false;
    const newChildren = new Array(node.children.length);
    for (let i = 0; i < node.children.length; i++) {
      const c = enrichTreeMediaSizes(node.children[i], manifestFiles);
      newChildren[i] = c;
      if (c !== node.children[i]) childChanged = true;
    }
    if (childChanged) {
      if (!changed) next = Object.assign({}, node);
      next.children = newChildren;
      changed = true;
    }
  }
  if (node.summary) {
    const s = enrichTreeMediaSizes(node.summary, manifestFiles);
    if (s !== node.summary) {
      if (!changed) next = Object.assign({}, node);
      next.summary = s;
      changed = true;
    }
  }
  if (node.caption) {
    const cap = enrichTreeMediaSizes(node.caption, manifestFiles);
    if (cap !== node.caption) {
      if (!changed) next = Object.assign({}, node);
      next.caption = cap;
      changed = true;
    }
  }
  return next;
}

/** Attaches declared byte sizes from a verified SiteManifest to `kind === "media"` nodes. */
export function enrichStaticDocMediaSizes(doc, manifest) {
  if (!doc || typeof doc !== "object" || !doc.root || !manifest || !manifest.files) return doc;
  const nextRoot = enrichTreeMediaSizes(doc.root, manifest.files);
  if (nextRoot === doc.root) return doc;
  return Object.assign({}, doc, { root: nextRoot });
}

/** Tracks in-flight staged Basecamp media/caption fetches keyed by `mediaId`. */
export function createMediaFetchRegistry() {
  return { byId: createSafeMap() };
}

export function registerActiveMediaFetch(registry, entry) {
  if (!registry || !registry.byId || !entry || !entry.mediaId) return;
  safeMapSet(registry.byId, String(entry.mediaId), entry);
}

export function takeMatchingActiveMediaFetch(registry, sessionId) {
  if (!registry || !registry.byId || !sessionId) return null;
  const sid = String(sessionId);
  const keys = Object.keys(registry.byId);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const entry = safeMapGet(registry.byId, k);
    if (entry && (String(entry.sessionId || "") === sid || String(entry.cid || "") === sid)) {
      delete registry.byId[k];
      return entry;
    }
  }
  return null;
}

/** The in-flight media fetch for a Storage session id (without removing it). */
export function findActiveMediaFetchBySession(registry, sessionId) {
  if (!registry || !registry.byId || !sessionId) return null;
  const sid = String(sessionId);
  const all = listActiveMediaFetches(registry);
  for (let i = 0; i < all.length; i++) {
    if (String(all[i].sessionId || "") === sid) return all[i];
  }
  return null;
}

/** True when any media card is in its loading state (drives the once-a-second status clock). */
export function anyMediaStateLoading(map) {
  if (!map || typeof map !== "object") return false;
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length; i++) {
    const v = map[keys[i]];
    if (v && v.status === "loading") return true;
  }
  return false;
}

export function removeActiveMediaFetch(registry, mediaId) {
  if (!registry || !registry.byId || !mediaId) return null;
  const k = String(mediaId);
  const entry = safeMapGet(registry.byId, k);
  if (entry) delete registry.byId[k];
  return entry || null;
}

export function listActiveMediaFetches(registry) {
  if (!registry || !registry.byId) return [];
  const keys = Object.keys(registry.byId);
  const out = [];
  for (let i = 0; i < keys.length; i++) {
    const e = safeMapGet(registry.byId, keys[i]);
    if (e) out.push(e);
  }
  return out;
}

export function hasActiveMediaFetches(registry) {
  return listActiveMediaFetches(registry).length > 0;
}

export function sweepExpiredMediaFetches(registry, nowMs, timeoutMs) {
  const limit = Number(timeoutMs || STAGED_MEDIA_TIMEOUT_MS);
  const all = listActiveMediaFetches(registry);
  const expired = [];
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    // A download that is still receiving bytes is not stuck: time it from its last progress.
    if (e && nowMs - Math.max(Number(e.startedAt || 0), Number(e.lastProgressAt || 0)) >= limit) {
      delete registry.byId[String(e.mediaId)];
      expired.push(e);
    }
  }
  return expired;
}

// ── Network profile + Basecamp 0.4 intents (Names Browser 0.5.0) ─────────────────────────
// The browser's network profile comes from lns_browser_core.network_get (networks/*.json, or the
// user's own file in ~/.config/lns-browser/networks/). In Basecamp the lookup itself runs in the
// Names module on Names' own network; the profile refuses a lookup when it names no registry, and
// when Names reads a different registry than the profile names.

/** The Basecamp module that resolves LNS names (`names.resolve`, `names.page`, `names.get_config`). */
export const NAMES_MODULE = "names";
/** How long a check of Names' registry counts before a lookup checks again. */
export const NAMES_CHECK_MAX_AGE_MS = 30 * 1000;
/** Basecamp's intent payload rules: any single string is at most 65,536 UTF-16 units (LogosIntent.h). */
export const INTENT_MAX_STRING_CHARS = 65536;

function shortId(id) {
  const s = String(id || "");
  return s.length > 12 ? s.slice(0, 6) + "…" + s.slice(-4) : s;
}

/** The profile from network_get's value, or null when it isn't one. Never throws. */
export function networkFromCore(value) {
  if (!value || typeof value !== "object") return null;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const rpc = typeof value.rpc === "string" ? value.rpc.trim() : "";
  if (!name || !rpc) return null;
  let registry = typeof value.registry === "string" ? value.registry.trim() : "";
  if (registry && !PROGRAM_ID_RE.test(registry)) registry = "";
  // Accepted lez-chunk programs: a list (older cores: one string); invalid entries are dropped.
  const lezChunkRaw = typeof value.lez_chunk === "string" ? [value.lez_chunk] : (Array.isArray(value.lez_chunk) ? value.lez_chunk : []);
  const lezChunk = [];
  for (let i = 0; i < lezChunkRaw.length && i < 8; i++) {
    const id = typeof lezChunkRaw[i] === "string" ? lezChunkRaw[i].trim() : "";
    if (id && PROGRAM_ID_RE.test(id) && lezChunk.indexOf(id) < 0) lezChunk.push(id);
  }
  const label = typeof value.label === "string" && value.label.trim() ? value.label.trim() : name;
  const list = [];
  const raw = value.networks;
  const n = raw && typeof raw.length === "number" ? Math.min(raw.length, 64) : 0;
  for (let i = 0; i < n; i++) {
    const e = raw[i];
    if (!e || typeof e.name !== "string" || !e.name) continue;
    list.push({ name: e.name, label: typeof e.label === "string" && e.label ? e.label : e.name, ready: e.ready === true, source: String(e.source || "") });
  }
  return {
    name,
    label,
    rpc,
    registry,
    lez_chunk: lezChunk,
    zone_id: typeof value.zone_id === "string" ? value.zone_id : "",
    lez_version: typeof value.lez_version === "string" ? value.lez_version : "",
    source: String(value.source || ""),
    user_dir: String(value.user_dir || ""),
    ready: registry !== "",
    problem: registry
      ? ""
      : (typeof value.problem === "string" && value.problem
        ? value.problem
        : label + " has no Names registry set yet, so lns:// names can't be looked up on it. Pick another network in Settings, or put the registry's program id in this network's profile."),
    networks: list,
  };
}

/** What Names reads names from, compared with the profile: {state: match|mismatch|unknown, message}. */
export function namesNetworkCheck(net, namesConfig) {
  if (!net || !net.registry) return { state: "unknown", message: "", namesRegistry: "", namesRpc: "" };
  const cfg = namesConfig && typeof namesConfig === "object" ? namesConfig : null;
  const reg = cfg && typeof cfg.registry === "string" ? cfg.registry.trim().replace(/^Public\//, "") : "";
  const rpc = cfg ? String(cfg.names_sequencer || cfg.sequencer || "").trim() : "";
  if (!reg) {
    return {
      state: "unknown",
      message: "Couldn't read which registry Names uses, so names are looked up on Names' own network unchecked.",
      namesRegistry: "",
      namesRpc: rpc,
    };
  }
  if (reg === net.registry) return { state: "match", message: "", namesRegistry: reg, namesRpc: rpc };
  return {
    state: "mismatch",
    message:
      "Names looks names up in registry " + shortId(reg) + (rpc ? " on " + rpc : "") +
      ", but this browser is set to " + net.label + " (registry " + shortId(net.registry) + ")," +
      " so nothing was looked up. Pick the same network in Names and in this browser's Settings.",
    namesRegistry: reg,
    namesRpc: rpc,
  };
}

/** May a name be looked up now? {ok, message}: refused with a plain message when it may not. */
export function networkLookupGate(net, check) {
  if (!net) {
    return {
      ok: false,
      message: "The browser's network settings could not be read, so no name was looked up. Check that LNS Browser Core is installed and up to date.",
    };
  }
  if (!net.registry) return { ok: false, message: net.problem };
  if (check && check.state === "mismatch") return { ok: false, message: check.message };
  return { ok: true, message: "" };
}

/**
 * After a network switch: the red bar and the notice, from the same gate the lookups use, so the notice never
 * says names are looked up on a network the Settings panel says nothing is looked up on. { problem, notice }.
 */
export function networkSwitchResult(net, check, loadError) {
  if (!net) return { problem: "Could not read the network profile: " + String(loadError || "no answer"), notice: "" };
  const gate = networkLookupGate(net, check);
  if (!gate.ok) return { problem: gate.message, notice: "" };
  if (check && check.state === "match") return { problem: "", notice: "Names are now looked up on " + net.label + "." };
  return { problem: "", notice: "This browser now uses " + net.label + "." + (check && check.message ? " " + check.message : "") };
}

/** The status bar's line: it claims "verified" only for a page the badge shows as verified. */
export function statusBarText(badge) {
  const b = badge && typeof badge === "object" ? badge : {};
  if (b.verified && b.lezChunk) return "on LEZ (lez-chunk) · LNS Static Profile v1 · Native Qt Quick · Zero JS · Verified";
  if (b.verified) return "LNS Static Profile v1 · Native Qt Quick · Zero JS · SHA-256 verified";
  return "LNS Static Profile v1 · Native Qt Quick · Zero JS";
}

/**
 * Find in Page on a page with no text to count: a plain line instead of silence. null when the page has text
 * (count its matches); "" for an empty query.
 */
export function findStatusWithoutText(tab, query, gameOpen) {
  if (!String(query || "").trim()) return "";
  const card = tab && tab.fallbackCardState;
  if (gameOpen || (card && card.game)) return "A game page has no text to search.";
  if (tab && tab.staticDoc) return null;
  if (tab && tab.pdfState) return "Find in Page can't search inside a PDF.";
  if (card) return "This file is not shown as text, so there is nothing to search.";
  return "This page has no text to search.";
}

/** One line for Settings: which network, which registry, and what Names says. */
export function networkSummary(net, check) {
  if (!net) return "Network: could not be read.";
  let s = "Network: " + net.label + " — RPC " + net.rpc + ", registry " + (net.registry || "(none yet)");
  if (net.zone_id) s += ", zone " + net.zone_id.slice(0, 8) + "…";
  s += s.endsWith("…") ? " " : ". ";
  if (!net.registry) s += "Names can't be looked up on it until its registry is filled in.";
  else if (check && check.state === "match") s += "Names reads the same registry.";
  else if (check && check.message) s += check.message;
  return s.trim();
}

/**
 * The result of logos.request in one shape. Basecamp 0.4 calls back with one envelope
 * {ok, data, error}; older bridges passed (ok, data, error).
 */
export function intentResult(a, b, c) {
  if (a && typeof a === "object" && Object.prototype.hasOwnProperty.call(a, "ok")) {
    return { ok: a.ok === true, data: a.data, error: a.ok === true ? "" : String(a.error || "failed") };
  }
  return { ok: a === true, data: b, error: a === true ? "" : String(c || "failed") };
}

/** Plain words for the six intent error codes (Basecamp 0.4 app-to-app intents). */
export function intentErrorText(code, what) {
  const thing = what || "Names";
  switch (String(code || "")) {
    case "not_declared": return "This browser did not declare that request, so Basecamp refused it. Update the LNS Browser.";
    case "unavailable": return "No app that can do this is installed (or it may not be asked). Install or update " + thing + " and try again.";
    case "bad_request": return thing + " refused the request as malformed.";
    case "cancelled": return "Cancelled in " + thing + ". Nothing was published.";
    case "timeout": return thing + " did not answer in time. Check " + thing + " before trying again.";
    case "failed": return thing + " could not finish it.";
    default: return thing + " could not finish it (" + String(code || "no reason given") + ").";
  }
}

// ── The Finisher claim: `lez.game.finish` v1 (docs/GAME-REPLAY.md §3) ─────────────────────
export const GAME_FINISH_INTENT = "lez.game.finish";
export const GAME_FINISH_NO_PROVIDER = "To claim, install or update Logos Pioneers (0.7.2 or later)";
export const GAME_FINISH_TOO_LONG = "Run too long to claim";

/** The intent's params, all strings (Basecamp refuses integers from QML). */
export function gameFinishParams(gameRoot, gameId, name, title, replay) {
  return { version: "1", game_root: String(gameRoot || ""), game_id: String(gameId || ""), name: String(name || ""), title: String(title || ""), replay: String(replay || "") };
}

/**
 * The plain line for the person after a lez.game.finish answer: { ok, message }. The envelope (intentResult) says
 * whether an app answered; the provider's own { ok, message, replay_cid } is in its data (an object or JSON text).
 */
/** Provider states that mean the claim is under way or done (lez.game.finish answer data.state). */
export const GAME_FINISH_STARTED_STATES = ["working", "verified", "sent", "landed"];
export function gameFinishAnswer(a, b, c) {
  const res = intentResult(a, b, c);
  let d = res.data;
  if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { d = null; } }
  const obj = d && typeof d === "object" && !Array.isArray(d) ? d : null;
  const msg = obj && typeof obj.message === "string" ? obj.message.trim().slice(0, 500) : "";
  // a claim the provider has started (it may answer before the end, within Basecamp's time limit) is never offered
  // again, whatever its ok flag says: a second claim would pay a second run record
  if (obj && typeof obj.state === "string" && GAME_FINISH_STARTED_STATES.indexOf(obj.state) >= 0) {
    // state goes back to the player: "landed" ends the claim (its number shown); working / verified / sent can be
    // checked again with the same request (Logos Pioneers 0.7.2 answers a repeat with the claim's state, paying nothing)
    const num = typeof obj.number === "string" || typeof obj.number === "number" ? String(obj.number).replace(/[^0-9]/g, "").slice(0, 12) : "";
    const fallback = obj.state === "landed" ? (num ? "You hold Finisher NFT #" + num + ". It is in Logos Pioneers → Collections." : "Your Finisher NFT is in Logos Pioneers → Collections.") : "Logos Pioneers is working on your claim.";
    return { ok: true, message: msg || fallback, state: obj.state, number: num };
  }
  if (res.ok) {
    const ok = !(obj && obj.ok === false);
    return { ok: ok, message: msg || (ok ? "Sent to Logos Pioneers" : "Logos Pioneers could not claim this run.") };
  }
  switch (res.error) {
    case "unavailable": return { ok: false, message: GAME_FINISH_NO_PROVIDER };
    case "not_declared": return { ok: false, message: "This browser did not declare the claim, so Basecamp refused it. Update the LNS Browser." };
    case "bad_request": return { ok: false, message: msg || "Logos Pioneers refused the claim as malformed." };
    case "cancelled": return { ok: false, message: msg || "Cancelled in Logos Pioneers. Nothing was claimed." };
    case "timeout": return { ok: false, message: "Logos Pioneers did not answer in time. Check Logos Pioneers before trying again." };
    default: {
      const why = res.error && res.error !== "failed" ? " (" + String(res.error).slice(0, 200) + ")" : "";
      return { ok: false, message: msg || ("Logos Pioneers could not finish the claim" + why + ".") };
    }
  }
}

/** Why an on-chain page can't go to Names through an intent, or "" when it can. */
export function onChainPageIntentProblem(html) {
  const n = String(html || "").length;
  if (n <= INTENT_MAX_STRING_CHARS) return "";
  return "This page is " + n + " characters long; Basecamp hands at most " + INTENT_MAX_STRING_CHARS +
    " characters to Names in one request. Make it shorter, or publish it to Logos Storage instead.";
}

// ── Basecamp 0.4.1 SandboxImages Raster Image Helpers ──────────────────────

export const SANDBOX_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
export const SANDBOX_IMAGE_MAX_DIM = 4096;
export const SANDBOX_IMAGE_MAX_PIXELS = 16 * 1024 * 1024;

/**
 * Extracts a strict 64-hex SHA-256 cache key from either a bare 64-hex hash or a cached
 * `file://.../<64-hex>.<ext>` URL. Returns "" for anything else.
 */
export function extractCachedImageSha256(fileUrlOrKey) {
  const s = String(fileUrlOrKey || "").trim();
  if (!s) return "";
  if (isValidSha256(s)) return s.toLowerCase();
  if (s.indexOf("file://") !== 0 || s.indexOf("..") !== -1) return "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return "";
  }
  const slashIdx = s.lastIndexOf("/");
  if (slashIdx < 0 || slashIdx === s.length - 1) return "";
  const base = s.slice(slashIdx + 1);
  const dotIdx = base.indexOf(".");
  if (dotIdx <= 0 || dotIdx !== base.lastIndexOf(".")) return "";
  const stem = base.slice(0, dotIdx);
  const ext = base.slice(dotIdx + 1);
  if (!/^[A-Za-z0-9]{1,8}$/.test(ext)) return "";
  return isValidSha256(stem) ? stem.toLowerCase() : "";
}

/**
 * Decides how a QML Image should load a verified cached raster `file://` URL:
 * - On older Basecamp (`sandboxImagesAvailable === false`): keep `file://` unchanged (`mode: "direct"`).
 * - On Basecamp 0.4.1+ (`sandboxImagesAvailable === true`): ask `lns_browser_core` asynchronously
 *   for a PNG/JPEG data URL by its SHA-256 cache key (`mode: "sandbox_async"`).
 */
export function decideRasterImagePlan(rawFileUrl, sandboxImagesAvailable) {
  const s = String(rawFileUrl || "").trim();
  if (!s || s.indexOf("file://") !== 0) {
    return { mode: "empty", source: "", cacheKey: "", reason: "" };
  }
  if (!sandboxImagesAvailable) {
    return { mode: "direct", source: s, cacheKey: "", reason: "" };
  }
  const cacheKey = extractCachedImageSha256(s);
  if (!cacheKey) {
    return { mode: "unavailable", source: "", cacheKey: "", reason: "unsupported image source" };
  }
  return { mode: "sandbox_async", source: "", cacheKey: cacheKey, reason: "" };
}

/**
 * Interprets the JSON value returned by `lns_browser_core.cache_get_image_data_url` and registers
 * an accepted PNG/JPEG data URL with `SandboxImages.sourceFor`. Never returns a broken URL.
 */
export function resolveSandboxImageReply(moduleReply, sourceForFn) {
  if (!moduleReply || typeof moduleReply !== "object") {
    return { ok: false, source: "", code: "error", reason: "image unavailable" };
  }
  const status = String(moduleReply.status || "").trim().toLowerCase();
  if (status === "unsupported") {
    return { ok: false, source: "", code: "unsupported", reason: "unsupported format" };
  }
  if (status === "too_large" || status === "too large") {
    return { ok: false, source: "", code: "too_large", reason: "image too large" };
  }
  if (status === "corrupt") {
    return { ok: false, source: "", code: "corrupt", reason: "image failed verification" };
  }
  if (status === "not_found") {
    return { ok: false, source: "", code: "not_found", reason: "image not in cache" };
  }
  if (status !== "ok") {
    return { ok: false, source: "", code: "error", reason: "image unavailable" };
  }

  const dataUrl = typeof moduleReply.data_url === "string" ? moduleReply.data_url : "";
  const isPng = dataUrl.indexOf("data:image/png;base64,") === 0;
  const isJpeg = dataUrl.indexOf("data:image/jpeg;base64,") === 0;
  if (!isPng && !isJpeg) {
    return { ok: false, source: "", code: "unsupported", reason: "unsupported format" };
  }

  const byteLen = Number(moduleReply.bytes || 0);
  if (byteLen > SANDBOX_IMAGE_MAX_BYTES) {
    return { ok: false, source: "", code: "too_large", reason: "image too large" };
  }
  const w = Number(moduleReply.width || 0);
  const h = Number(moduleReply.height || 0);
  if (w > SANDBOX_IMAGE_MAX_DIM || h > SANDBOX_IMAGE_MAX_DIM || (w > 0 && h > 0 && w * h > SANDBOX_IMAGE_MAX_PIXELS)) {
    return { ok: false, source: "", code: "too_large", reason: "image too large" };
  }

  let sandboxUrl = "";
  if (typeof sourceForFn === "function") {
    try {
      sandboxUrl = String(sourceForFn(dataUrl) || "").trim();
    } catch (_) {
      sandboxUrl = "";
    }
  }
  if (!sandboxUrl || sandboxUrl.indexOf("image://sandbox-media/") !== 0) {
    return { ok: false, source: "", code: "limit_or_budget", reason: "image exceeds display limit" };
  }
  return { ok: true, source: sandboxUrl, code: "ok", reason: "" };
}

/**
 * Formats placeholder text for an image frame. While waiting (`unavailableReason === ""`), keeps
 * existing alt-text-only output; on refusal/failure, appends a short plain reason.
 */
export function formatImagePlaceholderText(altText, unavailableReason) {
  const cleanAlt = sanitizeDisplayText(String(altText || ""), 300);
  const cleanReason = sanitizeDisplayText(String(unavailableReason || ""), 120);
  if (!cleanReason) return cleanAlt;
  if (cleanAlt) return cleanAlt + " (" + cleanReason + ")";
  return "Image not shown (" + cleanReason + ")";
}

/**
 * Refcounted tracker for `image://sandbox-media/...` URLs acquired via `SandboxImages.sourceFor()`.
 * Calls `SandboxImages.release(url)` only when the last item showing that URL goes away or changes.
 */
export function createSandboxImageRegistry() {
  return { refs: createSafeMap() };
}

export function retainSandboxImage(registry, sandboxUrl) {
  if (!registry || !registry.refs) return 0;
  const u = String(sandboxUrl || "").trim();
  if (!u || u.indexOf("image://") !== 0) return 0;
  const next = Number(safeMapGet(registry.refs, u) || 0) + 1;
  safeMapSet(registry.refs, u, next);
  return next;
}

export function releaseSandboxImage(registry, sandboxUrl, releaseFn) {
  if (!registry || !registry.refs) return false;
  const u = String(sandboxUrl || "").trim();
  if (!u || u.indexOf("image://") !== 0) return false;
  const cur = Number(safeMapGet(registry.refs, u) || 0);
  if (cur <= 0) return false;
  if (cur > 1) {
    safeMapSet(registry.refs, u, cur - 1);
    return false;
  }
  delete registry.refs[u];
  if (typeof releaseFn === "function") {
    try { releaseFn(u); } catch (_) {}
  }
  return true;
}

export function releaseAllSandboxImages(registry, releaseFn) {
  if (!registry || !registry.refs) return 0;
  const urls = Object.keys(registry.refs);
  registry.refs = createSafeMap();
  let freed = 0;
  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    if (u && u.indexOf("image://") === 0) {
      freed += 1;
      if (typeof releaseFn === "function") {
        try { releaseFn(u); } catch (_) {}
      }
    }
  }
  return freed;
}

// ── PDF Viewer, Size Limit & Host-Page Iframe Rules ────────────────────────

/** Browser file size limit for LEZ (`lez-chunk`) CIDs: 128 MiB (matches Rust & LNS gateway). */
export const MAX_LEZ_CHUNK_FILE_BYTES = 128 * 1024 * 1024;

/** Maximum allowed same-site `.pdf` `<iframe>` elements per host page. */
export const MAX_PDF_IFRAMES = 4;

/** Maximum 1-based page number supported by the PDF viewer. */
export const MAX_PDF_PAGES = 10000;

/** Strictly allowlisted HTML attributes on a same-site `.pdf` `<iframe>`. */
export const ALLOWED_PDF_IFRAME_ATTRS = Object.freeze(["src", "title", "class", "width", "height", "loading"]);

/**
 * Computes the per-asset byte limit for `startBasecampDownload`.
 * LEZ (`lez-chunk`) page blobs use the 128 MiB limit; Storage HTML pages keep 512 KiB.
 */
export function getDownloadMaxBytes(purpose, isLezCid, assetKind, path) {
  if (purpose === "links_dir" || purpose === "asset_dir") {
    return MAX_LINKS_LIST_BYTES;
  }
  if (purpose === "page") {
    return isLezCid ? MAX_LEZ_CHUNK_FILE_BYTES : (512 * 1024);
  }
  if (assetKind === "css") {
    return 256 * 1024;
  }
  if (assetKind === "image" && isSvgPath(path)) {
    return 64 * 1024;
  }
  return 4 * 1024 * 1024;
}

/** Returns true when `path` ends with `.pdf` (case-insensitive) and has a non-empty stem. */
export function isPdfPath(path) {
  const clean = String(path || "").split("?")[0].split("#")[0].trim();
  if (!clean || clean.endsWith("/")) return false;
  const slash = clean.lastIndexOf("/");
  const base = slash >= 0 ? clean.slice(slash + 1) : clean;
  return base.length > 4 && base.toLowerCase().endsWith(".pdf");
}

/** Returns true when `bytes` begins with the `%PDF-` header. */
export function isPdfBytes(bytes) {
  if (!bytes || bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/** Returns true when a response or file represents a PDF document. */
export function isPdfContent(mime, path, bytes) {
  const bare = String(mime || "").split(";")[0].trim().toLowerCase();
  if (bare === "application/pdf") return true;
  if (bytes && bytes.length >= 5) {
    if ((!bare || bare === "application/octet-stream") && isPdfBytes(bytes)) return true;
    return false;
  }
  return isPdfPath(path);
}

/**
 * Validates `<iframe src="...">` against the exact LNS gateway & Static Profile rules:
 * - Same-site relative path ending in `.pdf` (case-insensitive)
 * - No scheme (`:`), no `//`, no `..`, no backslash `\`, no query (`?`), no fragment (`#`),
 *   no control or BiDi characters
 * - Resolves cleanly against `currentPath`
 */
export function validatePdfIframeSrc(rawSrc, currentPath) {
  const s = decodeHtmlEntities(String(rawSrc || "").trim());
  if (!s || s.length > 1024) {
    return { ok: false, path: "", reason: "empty or overlong src" };
  }
  if (hasBidiOrControlChars(s)) {
    return { ok: false, path: "", reason: "control or bidi character" };
  }
  if (s.indexOf(":") !== -1) {
    return { ok: false, path: "", reason: "scheme not allowed" };
  }
  if (s.indexOf("//") !== -1) {
    return { ok: false, path: "", reason: "double slash not allowed" };
  }
  if (s.indexOf("..") !== -1) {
    return { ok: false, path: "", reason: "parent traversal not allowed" };
  }
  if (s.indexOf("\\") !== -1) {
    return { ok: false, path: "", reason: "backslash not allowed" };
  }
  if (s.indexOf("?") !== -1 || s.indexOf("#") !== -1) {
    return { ok: false, path: "", reason: "query or fragment not allowed" };
  }
  const curClean = String(currentPath || "/").split("?")[0].split("#")[0] || "/";
  let normRes;
  if (s.charAt(0) === "/") {
    normRes = normalizePath(s);
  } else {
    const lastSlash = curClean.lastIndexOf("/");
    const dir = lastSlash >= 0 ? curClean.slice(0, lastSlash) : "";
    normRes = normalizePath((dir ? dir : "") + "/" + s);
  }
  const joined = normRes && normRes.ok ? String(normRes.path || "") : "";
  if (!joined || joined === "/" || joined.endsWith("/")) {
    return { ok: false, path: "", reason: "invalid resolved path" };
  }
  if (!isPdfPath(joined)) {
    return { ok: false, path: "", reason: "not a .pdf path" };
  }
  return { ok: true, path: joined, reason: "" };
}

/**
 * Keeps strictly the allowlisted attributes for a same-site PDF `<iframe>`:
 * `src`, `title`, `class`, `width`, `height`, `loading`.
 * Drops `srcdoc`, `sandbox`, `allow`, `style`, `id`, event handlers, and all other attributes.
 */
export function sanitizePdfIframeAttrs(rawAttrs) {
  const kept = {};
  const dropped = [];
  if (!rawAttrs || typeof rawAttrs !== "object") {
    return { kept: kept, dropped: dropped };
  }
  const keys = Object.keys(rawAttrs);
  for (let i = 0; i < keys.length; i++) {
    const k = String(keys[i] || "").trim().toLowerCase();
    if (!k) continue;
    const rawVal = rawAttrs[keys[i]];
    if (ALLOWED_PDF_IFRAME_ATTRS.indexOf(k) === -1) {
      dropped.push(k);
      continue;
    }
    const val = decodeHtmlEntities(String(rawVal === undefined || rawVal === null ? "" : rawVal).trim());
    if (k === "loading") {
      const low = val.toLowerCase();
      if (low === "lazy" || low === "eager") kept.loading = low;
    } else if (k === "width" || k === "height") {
      const m = /^(\d{1,5})(?:px)?$/i.exec(val);
      if (m && Number(m[1]) > 0) kept[k] = Number(m[1]);
    } else if (k === "title") {
      const clean = sanitizeDisplayText(val, 200);
      if (clean) kept.title = clean;
    } else if (k === "class") {
      const parts = val.split(/\s+/).filter(Boolean).slice(0, 32);
      if (parts.length > 0) kept["class"] = parts.join(" ");
    } else if (k === "src") {
      kept.src = val;
    }
  }
  return { kept: kept, dropped: dropped };
}

/**
 * Parses HTML attribute pairs from a tag's attribute string (supporting double quotes,
 * single quotes, unquoted values, and boolean attributes).
 */
function parseTagAttrsToMap(attrStr) {
  const map = createSafeMap();
  const s = String(attrStr || "");
  const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const name = String(m[1] || "").toLowerCase();
    if (!name) continue;
    const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ""));
    safeMapSet(map, name, val);
  }
  return map;
}

/**
 * Evaluates all `<iframe>`, `<embed>`, and `<object>` elements in an HTML host page against
 * the gateway / Static Profile PDF iframe rules and the site's links tree (`resolveEntryFn`).
 *
 * Returns `{ kept, dropped, isPdfHost }`, where:
 * - `kept` holds up to `MAX_PDF_IFRAMES` (4) verified same-site `.pdf` iframes with only
 *   allowlisted attributes (`src`, `title`, `class`, `width`, `height`, `loading`) and their
 *   resolved site entry (`cid`, `sha256`, `filename`, `size`, `source`).
 * - `dropped` records every dropped `iframe`, `embed`, and `object` with its reason.
 */
export function evaluateHostPagePdfIframes(html, resolveEntryFn, currentPath) {
  const srcHtml = String(html || "");
  const kept = [];
  const dropped = [];
  const len = srcHtml.length;
  let i = 0;
  while (i < len) {
    const lt = srcHtml.indexOf("<", i);
    if (lt === -1) break;
    // Skip comments
    if (srcHtml.slice(lt, lt + 4) === "<!--") {
      const endC = srcHtml.indexOf("-->", lt + 4);
      i = endC === -1 ? len : endC + 3;
      continue;
    }
    // Find tag end respecting quoted attribute values (e.g. srcdoc="<script>...")
    let j = lt + 1;
    let quote = "";
    while (j < len) {
      const ch = srcHtml.charAt(j);
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === "\"" || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      j += 1;
    }
    if (j >= len) break;
    const inside = srcHtml.slice(lt + 1, j).trim();
    i = j + 1;
    if (!inside || inside.charAt(0) === "/" || inside.charAt(0) === "!") continue;
    const tagMatch = /^(iframe|embed|object)(?=[\s/]|$)/i.exec(inside);
    if (!tagMatch) continue;
    const tag = String(tagMatch[1] || "").toLowerCase();
    const attrStr = inside.slice(tag.length);
    if (tag !== "iframe") {
      dropped.push({ tag: tag, reason: tag + " is always dropped" });
      continue;
    }
    const rawMap = parseTagAttrsToMap(attrStr);
    const rawSrc = safeMapGet(rawMap, "src") || "";
    const check = validatePdfIframeSrc(rawSrc, currentPath || "/");
    if (!check.ok) {
      dropped.push({ tag: "iframe", src: rawSrc, reason: check.reason });
      continue;
    }
    if (kept.length >= MAX_PDF_IFRAMES) {
      dropped.push({ tag: "iframe", src: rawSrc, path: check.path, reason: "exceeds max 4 pdf iframes" });
      continue;
    }
    const entry = typeof resolveEntryFn === "function" ? resolveEntryFn(check.path) : null;
    if (!entry || !entry.cid || !isEntryPinOk(entry.cid, entry.sha256)) {
      dropped.push({ tag: "iframe", src: rawSrc, path: check.path, reason: "not in site tree" });
      continue;
    }
    const sanitized = sanitizePdfIframeAttrs(rawMap);
    sanitized.kept.src = check.path;
    const isLez = Boolean(lezChunkHashFromCid(entry.cid));
    kept.push({
      tag: "iframe",
      path: check.path,
      attrs: sanitized.kept,
      droppedAttrs: sanitized.dropped,
      cid: String(entry.cid),
      sha256: String(entry.sha256 || "").toLowerCase(),
      filename: sanitizeFilenameDisplay(entry.filename || check.path.slice(check.path.lastIndexOf("/") + 1)),
      size: Number(entry.size || 0),
      source: entry.source || (isLez ? "LEZ" : "Logos Storage"),
    });
  }
  return { kept: kept, dropped: dropped, isPdfHost: kept.length > 0 };
}

/**
 * Iteratively filters and enriches `kind === "pdf"` nodes in a `StaticDocument` render tree
 * against the site's verified links list / manifest (`resolveEntryFn`).
 * Any PDF iframe that fails allow-rules, exceeds the 4-iframe cap, or does not resolve to a
 * verified entry in the site's tree is dropped.
 */
export function filterStaticDocPdfIframes(doc, resolveEntryFn, currentPath) {
  if (!doc || !doc.root) return doc;
  const keptPdfs = [];
  const seen = createSafeMap();
  let keptCount = 0;

  function cloneTree(rootNode) {
    const outRoot = Object.assign({}, rootNode);
    const stack = [{ src: rootNode, dst: outRoot }];
    while (stack.length > 0) {
      const frame = stack.pop();
      const srcKids = toArray(frame.src.children);
      const dstKids = [];
      for (let i = 0; i < srcKids.length; i++) {
        const ch = srcKids[i];
        if (!ch) continue;
        if (ch.kind === "pdf") {
          if (keptCount >= MAX_PDF_IFRAMES) continue;
          const check = validatePdfIframeSrc(ch.src_path || "", currentPath || "/");
          if (!check.ok) continue;
          const entry = typeof resolveEntryFn === "function" ? resolveEntryFn(check.path) : null;
          if (!entry || !entry.cid || !isEntryPinOk(entry.cid, entry.sha256)) continue;
          keptCount += 1;
          if (!safeMapGet(seen, check.path)) {
            safeMapSet(seen, check.path, true);
            keptPdfs.push(check.path);
          }
          const isLez = Boolean(lezChunkHashFromCid(entry.cid));
          const enriched = Object.assign({}, ch, {
            src_path: check.path,
            src_cid: String(entry.cid),
            pdf_sha256: String(entry.sha256 || "").toLowerCase(),
            pdf_filename: sanitizeFilenameDisplay(entry.filename || check.path.slice(check.path.lastIndexOf("/") + 1)),
            file_size: Number(entry.size || ch.file_size || 0) || null,
            pdf_source: String(entry.source || (isLez ? "LEZ" : "Logos Storage")),
          });
          dstKids.push(enriched);
        } else {
          const copy = Object.assign({}, ch);
          dstKids.push(copy);
          stack.push({ src: ch, dst: copy });
        }
      }
      frame.dst.children = dstKids;
      if (frame.src.summary && typeof frame.src.summary === "object") {
        const sumCopy = Object.assign({}, frame.src.summary);
        frame.dst.summary = sumCopy;
        stack.push({ src: frame.src.summary, dst: sumCopy });
      }
    }
    return outRoot;
  }

  return Object.assign({}, doc, {
    root: cloneTree(doc.root),
    pdfs: keptPdfs,
    is_pdf_host: keptCount > 0,
  });
}

/** Clamps a 1-based page number to `1..=maxPages`. */
export function clampPdfPage(page, totalPages) {
  const maxP = Math.max(1, Math.min(MAX_PDF_PAGES, Math.floor(Number(totalPages) || 1)));
  const p = Math.floor(Number(page) || 1);
  if (p < 1) return 1;
  if (p > maxP) return maxP;
  return p;
}

/**
 * Steps the PDF viewer page by `delta` (`-1` for Previous, `+1` for Next) and always returns
 * immediate user feedback so no button or key press is ever silent.
 */
export function stepPdfPage(currentPage, delta, totalPages) {
  const total = Math.max(1, Math.floor(Number(totalPages) || 1));
  const cur = clampPdfPage(currentPage, total);
  const d = Math.floor(Number(delta) || 0);
  if (d === 0) {
    return { page: cur, changed: false, feedback: "Page " + cur + " of " + total };
  }
  const next = clampPdfPage(cur + d, total);
  if (next === cur) {
    return {
      page: cur,
      changed: false,
      feedback: d < 0 ? "Already on first page (1 of " + total + ")." : "Already on last page (" + total + " of " + total + ").",
    };
  }
  return {
    page: next,
    changed: true,
    feedback: "Rendering page " + next + "…",
  };
}

/**
 * Computes the lazy render plan for `currentPage` (current page ± 1 only, never eager all-pages):
 * current page first, then next page (`current + 1`), then previous page (`current - 1`).
 */
export function computePdfLazyRenderPlan(currentPage, totalPages) {
  const total = Math.floor(Number(totalPages) || 0);
  if (total <= 0) {
    return [Math.max(1, Math.floor(Number(currentPage) || 1))];
  }
  const cur = clampPdfPage(currentPage, total);
  const plan = [cur];
  if (cur + 1 <= total) plan.push(cur + 1);
  if (cur - 1 >= 1) plan.push(cur - 1);
  return plan;
}

/** Width, in screen points, of a PDF page shown at "100%". */
export const PDF_ACTUAL_WIDTH = 1000;

/**
 * How many image pixels to render per screen point: the screen's device pixel ratio (2 on a
 * Retina Mac), at least 1 and at most 3. Rendering at 1 pixel per point on a Retina screen
 * doubles every pixel when it is drawn, which is what made PDF pages look soft.
 */
export function pdfRenderScale(devicePixelRatio) {
  const r = Number(devicePixelRatio);
  if (!isFinite(r) || r <= 1) return 1;
  return Math.min(3, r);
}

/**
 * Computes the target PNG pixel width for `render_pdf_page` given viewport width (in screen
 * points), zoom mode (`"fit"` or `"100%"`) and the screen's device pixel ratio, so the page is
 * rendered at the screen's real pixel density. Quantizes `"fit"` to 100-point buckets to avoid
 * cache churn on resize. Capped at 2400 px, the core module's limit.
 */
export function computePdfZoomWidthPx(viewportWidthPx, zoomMode, devicePixelRatio) {
  const scale = pdfRenderScale(devicePixelRatio);
  const mode = String(zoomMode || "fit").trim().toLowerCase();
  if (mode === "100%" || mode === "actual") {
    return Math.max(200, Math.min(2400, Math.round(PDF_ACTUAL_WIDTH * scale)));
  }
  const raw = Math.max(240, Math.floor(Number(viewportWidthPx) || 900) - 32);
  const bucketed = Math.round(raw / 100) * 100;
  return Math.max(200, Math.min(2400, Math.round(bucketed * scale)));
}

/**
 * Computes the rendered box size `{ width, height }` for an embedded `<iframe src="...pdf">`
 * block: uses explicit `width`/`height` attributes (or CSS px height) when present, otherwise
 * falls back to `pageWidth × 1.3`.
 */
export function computeEmbeddedPdfSize(node, resolvedBoxW, zoom) {
  const z = Math.max(0.5, Number(zoom) || 1.0);
  const availW = Math.max(240, Math.round(Number(resolvedBoxW) || 640));
  const natW = node && Number(node.natural_width) > 0 ? Math.round(Number(node.natural_width) * z) : 0;
  const width = natW > 0 ? Math.max(240, Math.min(availW, natW)) : availW;
  const natH = node && Number(node.natural_height) > 0 ? Math.round(Number(node.natural_height) * z) : 0;
  const cssH = (node && node.style && Number(node.style.height_px) > 0)
    ? Math.round(Number(node.style.height_px) * z)
    : 0;
  const rawH = natH > 0 ? natH : (cssH > 0 ? cssH : Math.round(width * 1.3));
  const height = Math.max(260, Math.min(2000, rawH));
  return { width: width, height: height };
}

/** Formats `"Page N of M"` for the PDF toolbar. */
export function formatPdfPageLabel(currentPage, totalPages) {
  const total = Math.floor(Number(totalPages) || 0);
  if (total <= 0) return "Loading PDF…";
  const cur = clampPdfPage(currentPage, total);
  return "Page " + cur + " of " + total;
}

/**
 * Builds the fallback "not rendered inline" card HTML (matching the existing binary card
 * with Save to Downloads) used when PDF tools are missing or rendering fails.
 */
export function formatPdfFallbackCardHtml(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const rawName = sanitizeFilenameDisplay(o.filename || "");
  const nameCheck = rawName ? validateSaveFilename(rawName) : { ok: false };
  const cid = String(o.cid || "");
  const safeName = nameCheck.ok ? nameCheck.filename : ("document-" + cid.slice(0, 12) + ".pdf");
  const escName = escapeHtml(safeName);
  const source = escapeHtml(String(o.source || "LEZ"));
  const sizeNum = Number(o.size || 0);
  const sha = escapeHtml(String(o.sha256 || ""));
  const reason = sanitizeDisplayText(String(o.reason || ""), 200);
  const dlHref = "cid://" + cid;
  return "<!doctype html><html><head><title>" + escName + "</title><style>"
    + "body{margin:0;padding:32px 24px;}"
    + ".card{max-width:640px;margin:0 auto;padding:24px;border:1px solid #8884;border-radius:10px;}"
    + ".meta{font-family:monospace;font-size:13px;word-break:break-all;}"
    + ".dlbtn{display:inline-block;margin-top:12px;padding:10px 16px;border-radius:6px;background:#1e66f5;color:#ffffff;text-decoration:none;font-weight:600;}"
    + "</style></head><body><div class=\"card\">"
    + "<h1>" + escName + "</h1>"
    + "<p>Verified file from " + source + ". This MIME type (<code>application/pdf</code>) is not rendered inline; you can save the verified file to your Downloads folder.</p>"
    + (reason ? ("<p class=\"meta\">" + escapeHtml(reason) + "</p>") : "")
    + (sizeNum > 0 ? ("<p class=\"meta\">Size: " + sizeNum + " bytes</p>") : "")
    + (cid ? ("<p class=\"meta\">CID: " + escapeHtml(cid) + "</p>") : "")
    + (sha ? ("<p class=\"meta\">SHA-256: " + sha + "</p>") : "")
    + "<p><a class=\"dlbtn\" href=\"" + dlHref + "\" download=\"" + escName + "\">Save to Downloads</a></p>"
    + "</div></body></html>";
}

// ── Save to Parallel Shelf ───────────────────────────────────────────────────

export const PARALLEL_SHELF_MODULE = "parallel_shelf_core";
export const PARALLEL_SHELF_EXTENSIONS = ["txt", "md", "pdf", "epub", "mp3", "m4a", "ogg"];
export const PARALLEL_SHELF_TITLE_MAX = 200;
export const SHELF_SENDING_MSG = "Sending to Parallel Shelf…";
export const SHELF_SENT_MSG = "Sent. Open Parallel Shelf to add it to the shelf.";
export const SHELF_NOT_INSTALLED_MSG =
  "Parallel Shelf is not installed. Install it from the Package Manager to keep this on a shelf.";

const SHELF_LNS_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function isParallelShelfSupportedFile(filename, mimeType) {
  const name = String(filename === undefined || filename === null ? "" : filename).trim();
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  const base = slash >= 0 ? name.slice(slash + 1) : name;
  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1).toLowerCase();
    if (PARALLEL_SHELF_EXTENSIONS.indexOf(ext) >= 0) return true;
    if (ext !== "bin") return false;
  }
  const bare = String(mimeType === undefined || mimeType === null ? "" : mimeType)
    .toLowerCase()
    .split(";")[0]
    .trim();
  return bare === "application/pdf"
    || bare === "application/epub+zip"
    || bare === "text/plain"
    || bare === "text/markdown"
    || bare === "text/x-markdown"
    || bare === "audio/mpeg"
    || bare === "audio/mp3"
    || bare === "audio/mp4"
    || bare === "audio/x-m4a"
    || bare === "audio/m4a"
    || bare === "audio/aac"
    || bare === "audio/ogg"
    || bare === "application/ogg";
}

export function shelfTitleFromFilename(filename) {
  const raw = String(filename === undefined || filename === null ? "" : filename)
    .replace(/\s+/g, " ")
    .replace(BIDI_OR_CTRL_GLOBAL_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "";
  const slash = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"));
  const base = (slash >= 0 ? raw.slice(slash + 1) : raw).trim();
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 && dot < base.length - 1) ? base.slice(0, dot) : base;
  return sanitizeDisplayText(stem, PARALLEL_SHELF_TITLE_MAX);
}

/**
 * Picks `{ source, title }` to send to `lns_browser_core.shelf_inbox_add(source, title)` (Parallel Shelf takes it).
 * - `source` is `lns://<name>` when the tab was opened directly by name (and the name fits
 *   Parallel Shelf's LNS name rule and points at this file, not a multi-file subpath or embedded iframe),
 *   else the bare CID.
 * - `title` is the file name without its extension, plain text, trimmed, <= 200 chars.
 */
export function buildShelfIncomingPayload(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const embedded = Boolean(o.embedded);
  const tabKind = String(o.tabKind || "").toLowerCase();
  const rawHost = String(o.tabHost || "").trim().toLowerCase();
  const rawPath = String(o.path || "/").trim();
  let cid = String(o.cid || "").trim();
  if (cid.toLowerCase().indexOf("cid://") === 0) cid = cid.slice(6).trim();
  let rootCid = String(o.rootCid || "").trim();
  if (rootCid.toLowerCase().indexOf("cid://") === 0) rootCid = rootCid.slice(6).trim();

  const isRootTarget = !rawPath || rawPath === "/" || (cid && rootCid && cid === rootCid);
  let source = "";
  if (!embedded && tabKind === "lns" && isRootTarget && SHELF_LNS_NAME_RE.test(rawHost)) {
    source = "lns://" + rawHost;
  } else if (cid) {
    source = cid;
  } else if (!embedded && tabKind === "lns" && SHELF_LNS_NAME_RE.test(rawHost)) {
    source = "lns://" + rawHost;
  }

  if (!source) {
    return { ok: false, source: "", title: "", error: "No LNS name or CID is available for this file." };
  }

  const title = shelfTitleFromFilename(o.filename || "");
  return { ok: true, source, title, error: "" };
}

export function isParallelShelfMissingError(err) {
  const s = String(err === undefined || err === null ? "" : err).toLowerCase();
  if (!s) return true;
  return s.indexOf("module not loaded") >= 0
    || s.indexOf("module is not loaded") >= 0
    || s.indexOf("module not found") >= 0
    || s.indexOf("unknown module") >= 0
    || s.indexOf("no such module") >= 0
    || s.indexOf("not installed") >= 0
    || s.indexOf("not running") >= 0
    || s.indexOf("not loaded") >= 0
    || s.indexOf("not available") >= 0
    || s.indexOf("not registered") >= 0
    || s.indexOf("cannot find module") >= 0
    || s.indexOf("plugin not found") >= 0
    || s.indexOf("no logos bridge") >= 0
    || s.indexOf("run inside basecamp") >= 0
    || s.indexOf("timeout") >= 0
    || s.indexOf("timed out") >= 0
    || s.indexOf("no answer") >= 0
    || s.indexOf("did not answer") >= 0
    || s.indexOf("empty reply") >= 0;
}

/**
 * Interprets the outcome of `callCore("lns_browser_core", "shelf_inbox_add", [source, title])`.
 * Handles both direct `{queued: n}` values and double-wrapped JSON strings from `parallel_shelf_core`.
 */
export function interpretShelfQueueReply(ok, valueOrError) {
  if (!ok) {
    if (isParallelShelfMissingError(valueOrError)) {
      return { ok: false, missing: true, message: SHELF_NOT_INSTALLED_MSG, queued: 0 };
    }
    const text = sanitizeDisplayText(String(valueOrError || ""), 240);
    return { ok: false, missing: false, message: text || "Could not send to Parallel Shelf.", queued: 0 };
  }

  let cur = valueOrError;
  for (let depth = 0; depth < 3 && typeof cur === "string"; depth++) {
    try {
      cur = JSON.parse(cur);
    } catch (e) {
      break;
    }
  }

  if (cur && typeof cur === "object") {
    if (cur.success === false) {
      const errText = String(cur.error || cur.message || "");
      if (isParallelShelfMissingError(errText)) {
        return { ok: false, missing: true, message: SHELF_NOT_INSTALLED_MSG, queued: 0 };
      }
      return {
        ok: false,
        missing: false,
        message: sanitizeDisplayText(errText, 240) || "Could not send to Parallel Shelf.",
        queued: 0,
      };
    }
    if (cur.success === true && cur.value !== undefined) {
      cur = cur.value;
      if (typeof cur === "string") {
        try { cur = JSON.parse(cur); } catch (e) { /* keep */ }
      }
    }
  }

  if (cur && typeof cur === "object" && typeof cur.queued === "number" && cur.queued >= 0) {
    return { ok: true, missing: false, message: SHELF_SENT_MSG, queued: cur.queued };
  }
  if (cur && typeof cur === "object" && cur.error) {
    const errText = String(cur.error);
    if (isParallelShelfMissingError(errText)) {
      return { ok: false, missing: true, message: SHELF_NOT_INSTALLED_MSG, queued: 0 };
    }
    return { ok: false, missing: false, message: sanitizeDisplayText(errText, 240), queued: 0 };
  }
  return { ok: false, missing: true, message: SHELF_NOT_INSTALLED_MSG, queued: 0 };
}

/**
 * Pure state machine for the "Save to my shelf" button (in-flight lock, immediate
 * "Sending to Parallel Shelf…" status, persistent result message, reset on doc change).
 */
export function createShelfSendController(invokeQueue) {
  let busy = false;
  let statusText = "";
  let isError = false;
  let gen = 0;

  function trigger(payloadOpts, onUpdate) {
    if (busy) return false;
    const payload = buildShelfIncomingPayload(payloadOpts);
    if (!payload.ok) {
      isError = true;
      statusText = payload.error;
      if (typeof onUpdate === "function") onUpdate(state());
      return false;
    }
    busy = true;
    isError = false;
    statusText = SHELF_SENDING_MSG;
    const myGen = ++gen;
    if (typeof onUpdate === "function") onUpdate(state());

    invokeQueue(payload.source, payload.title, function (ok, valueOrError) {
      if (myGen !== gen) return;
      const res = interpretShelfQueueReply(ok, valueOrError);
      busy = false;
      isError = !res.ok;
      statusText = res.message;
      if (typeof onUpdate === "function") onUpdate(state());
    });
    return true;
  }

  function reset() {
    gen += 1;
    busy = false;
    statusText = "";
    isError = false;
  }

  function state() {
    return { busy, disabled: busy, statusText, isError };
  }

  return { trigger, reset, state };
}

// ---------------------------------------------------------------------------------------------------------------
// Logos Map place page. A name with no site that Logos Map knows as a place (its logos_map_core answers place(name))
// shows the place: plain text first, then the map picture and the photos people posted. Without Logos Map (or for a
// name it does not know) the no-site page stays as it is. Everything the core sends is data: text is plain text,
// pictures are PNG or JPEG data: URLs within caps, drawn through Basecamp's sandboxed image provider.
// ---------------------------------------------------------------------------------------------------------------
export const MAP_CORE_MODULE = "logos_map_core";
// Game sound (basecamp/qml/game/sound.mjs): an optional core module; a game is silent without it.
export const GAME_AUDIO_MODULE = "game_audio";
export const MAP_OPEN_INTENT = "map.open";
export const PLACE_TEXT_MAX = 4000;
export const PLACE_FACTS_MAX = 40;
export const PLACE_SECTIONS_MAX = 20;
export const PLACE_SECTION_TEXT_MAX = 4000;
export const PLACE_PICS_MAX = 8;
export const PLACE_POSTS_MAX = 50;
export const PLACE_POST_TEXT_MAX = 1000;
export const PLACE_PHOTOS_MAX = 24;
export const PLACE_MAP_MAX_BYTES = 2 * 1024 * 1024;
export const PLACE_MAP_MAX_SIDE = 2048;
export const PLACE_PHOTO_MAX_BYTES = 600 * 1024;
export const PLACE_WORDS_MAX = 400;
const PLACE_KINDS = { country: "Country", state: "State", capital: "Capital", city: "City", borough: "Borough", area: "Area", airport: "Airport" };

function placeParse(raw) {
  let cur = raw;
  for (let d = 0; d < 2 && typeof cur === "string"; d++) {
    try { cur = JSON.parse(cur); } catch (e) { return null; }
  }
  return cur;
}

/** Long text with its paragraphs kept: each paragraph cleaned like any shown text, the whole cut at max letters. */
export function placeParagraphs(raw, max) {
  const limit = Number(max) > 0 ? Math.floor(Number(max)) : PLACE_TEXT_MAX;
  const parts = String(raw === undefined || raw === null ? "" : raw).split(/\r?\n/);
  const out = [];
  let len = 0;
  for (let i = 0; i < parts.length && len < limit; i++) {
    let p = sanitizeDisplayText(parts[i], limit + 1);
    if (!p) continue;
    if (len + p.length > limit) p = p.slice(0, Math.max(0, limit - len)).trim() + "…";
    out.push(p);
    len += p.length;
  }
  return out.join("\n\n");
}

/** A picture the page may draw: a PNG or JPEG base64 data: URL no bigger than maxBytes (decoded). "" otherwise. */
export function placeImageSrc(raw, maxBytes) {
  const s = typeof raw === "string" ? raw : "";
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(s);
  if (!m) return "";
  const cap = Number(maxBytes) > 0 ? Number(maxBytes) : PLACE_PHOTO_MAX_BYTES;
  if (Math.floor(m[2].length * 3 / 4) > cap) return "";
  return s;
}

function placeNumber(v) {
  const n = typeof v === "number" ? v : (typeof v === "string" && /^-?[0-9]+(\.[0-9]+)?$/.test(v) ? Number(v) : NaN);
  return isFinite(n) ? n : NaN;
}

function placeGroup(n, digits) {
  const fixed = n.toFixed(digits);
  const dot = fixed.indexOf(".");
  let whole = dot >= 0 ? fixed.slice(0, dot) : fixed;
  const frac = dot >= 0 ? fixed.slice(dot) : "";
  let sign = "";
  if (whole.charAt(0) === "-") { sign = "-"; whole = whole.slice(1); }
  let out = "";
  for (let i = 0; i < whole.length; i++) {
    if (i > 0 && (whole.length - i) % 3 === 0) out += ",";
    out += whole.charAt(i);
  }
  return sign + out + frac;
}

/** "40.7128° N, 74.0060° W" for a point, "" when there is none. */
export function placePointText(lat, lon) {
  const a = placeNumber(lat), o = placeNumber(lon);
  if (isNaN(a) || isNaN(o) || a < -90 || a > 90 || o < -180 || o > 180) return "";
  return Math.abs(a).toFixed(4) + "° " + (a >= 0 ? "N" : "S") + ", " + Math.abs(o).toFixed(4) + "° " + (o >= 0 ? "E" : "W");
}

/** place(name)'s value made safe to show, or null (not a place, or nothing usable). */
export function placeView(raw) {
  const p = placeParse(raw);
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const title = sanitizeDisplayText(p.title, 120);
  const name = sanitizeEntryName(p.name);
  if (!title && !name) return null;
  const kind = typeof p.kind === "string" && Object.prototype.hasOwnProperty.call(PLACE_KINDS, p.kind) ? p.kind : "";
  const lat = placeNumber(p.lat), lon = placeNumber(p.lon);
  const point = placePointText(lat, lon);
  const view = {
    name: name, title: title || name, kind: kind, kindLabel: kind ? PLACE_KINDS[kind] : "Place",
    lat: point ? lat : NaN, lon: point ? lon : NaN, pointText: point,
    text: "", facts: [], sections: [], pics: [], numbers: [], sourceText: "", sourceLines: []
  };
  const c = p.card && typeof p.card === "object" && !Array.isArray(p.card) ? p.card : null;
  if (!c) return view;
  view.text = placeParagraphs(c.text, PLACE_TEXT_MAX);
  const pop = placeNumber(c.population), area = placeNumber(c.area_km2);
  if (!isNaN(pop) && pop >= 0) {
    const year = sanitizeDisplayText(c.population_year, 12);
    view.numbers.push({ label: "Population", value: placeGroup(Math.round(pop), 0) + (/^[0-9]{3,4}$/.test(year) ? " (" + year + ")" : "") });
  }
  if (!isNaN(area) && area >= 0) view.numbers.push({ label: "Area", value: placeGroup(area, area >= 100 ? 0 : 1) + " km²" });
  const facts = Array.isArray(c.facts) ? c.facts : [];
  for (let i = 0; i < facts.length && view.facts.length < PLACE_FACTS_MAX; i++) {
    const f = facts[i];
    if (!Array.isArray(f) || f.length < 2) continue;
    const label = sanitizeDisplayText(f[0], 60), value = sanitizeDisplayText(f[1], 300);
    if (label && value) view.facts.push({ label: label, value: value });
  }
  const secs = Array.isArray(c.sections) ? c.sections : [];
  for (let i = 0; i < secs.length && view.sections.length < PLACE_SECTIONS_MAX; i++) {
    const s = secs[i];
    if (!Array.isArray(s) || s.length < 2) continue;
    const head = sanitizeDisplayText(s[0], 100), body = placeParagraphs(s[1], PLACE_SECTION_TEXT_MAX);
    if (head && body) view.sections.push({ title: head, text: body });
  }
  const pics = Array.isArray(c.pics) ? c.pics : [];
  for (let i = 0; i < pics.length && view.pics.length < PLACE_PICS_MAX; i++) {
    const q = pics[i];
    if (!q || typeof q !== "object") continue;
    const src = placeImageSrc(q.src, PLACE_PHOTO_MAX_BYTES);
    if (!src) continue;
    const role = q.role === "flag" ? "Flag" : (q.role === "seal" ? "Seal" : (q.role === "map" ? "Map" : "Photo"));
    const by = sanitizeDisplayText(q.by, 80), lic = sanitizeDisplayText(q.license, 40);
    view.pics.push({ src: src, role: role, credit: [by ? "By " + by : "", lic].filter(function (x) { return x !== ""; }).join(" · ") });
  }
  const so = c.source && typeof c.source === "object" ? c.source : null;
  if (so) {
    const t = sanitizeDisplayText(so.text, 200), tl = sanitizeDisplayText(so.text_license, 40), f = sanitizeDisplayText(so.facts, 200);
    if (t) view.sourceLines.push("Text: " + t + (tl ? " (" + tl + ")" : ""));
    if (f) view.sourceLines.push("Facts: " + f);
  }
  view.sourceText = view.sourceLines.join("\n");
  return view;
}

function placeWhen(at) {
  const n = placeNumber(at);
  if (isNaN(n) || n <= 0) return "";
  const d = new Date(n * 1000);
  if (isNaN(d.getTime())) return "";
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return d.getUTCDate() + " " + m[d.getUTCMonth()] + " " + d.getUTCFullYear();
}

function placeWho(name, by) {
  const n = sanitizeEntryName(name);
  if (n) return n;
  const b = sanitizeDisplayText(by, 64).replace(/[^1-9A-HJ-NP-Za-km-z]/g, "");
  return b ? b.slice(0, 6) + "…" + b.slice(-4) : "someone";
}

function placeHashes(list, max) {
  const out = [];
  const a = Array.isArray(list) ? list : [];
  for (let i = 0; i < a.length && out.length < max; i++) {
    const h = typeof a[i] === "string" ? a[i].toLowerCase() : "";
    if (/^[0-9a-f]{64}$/.test(h) && out.indexOf(h) < 0) out.push(h);
  }
  return out;
}

/**
 * The place's pictures (placeView's pics, each with its drawn `source`): the first photo is the large picture above
 * the text, the first flag goes beside the title, every other picture below the quick facts. A picture the sandbox left
 * out is skipped.
 */
export function placeCardPics(pics) {
  const out = { photo: null, flag: null, more: [] };
  const a = Array.isArray(pics) ? pics : [];
  for (let i = 0; i < a.length; i++) {
    const q = a[i];
    if (!q || typeof q.source !== "string" || q.source === "") continue;
    if (q.role === "Photo" && !out.photo) out.photo = q;
    else if (q.role === "Flag" && !out.flag) out.flag = q;
    else out.more.push(q);
  }
  return out;
}

/** Quick facts on the card: the point, then population and area, then the card's own facts. */
export function placeQuickFacts(view) {
  if (!view) return [];
  const out = [];
  if (view.pointText) out.push({ label: "Coordinates", value: view.pointText });
  return out.concat(view.numbers || [], view.facts || []);
}

/** Credit lines at the bottom of the page: the map's, then each shown picture's (what it is, who made it, its licence). */
export function placeCreditLines(pics, mapView) {
  const out = [];
  if (mapView && mapView.credit) out.push("Map: " + mapView.credit);
  const c = placeCardPics(pics);
  const a = [c.photo, c.flag].concat(c.more);
  for (let i = 0; i < a.length; i++) if (a[i]) out.push(a[i].role + (a[i].credit ? ": " + a[i].credit : ""));
  return out;
}

/** posts(name)'s value: newest first as given, at most 50, each with up to 4 photo hashes. */
export function placePostsView(raw) {
  const a = placeParse(raw);
  const out = [];
  if (!Array.isArray(a)) return out;
  for (let i = 0; i < a.length && out.length < PLACE_POSTS_MAX; i++) {
    const p = a[i];
    if (!p || typeof p !== "object") continue;
    const text = placeParagraphs(p.text, PLACE_POST_TEXT_MAX);
    const photos = placeHashes(p.photos, 4);
    if (!text && photos.length === 0) continue;
    out.push({ who: placeWho(p.name, p.by), when: placeWhen(p.at), text: text, photos: photos, trusted: p.trusted === true });
  }
  return out;
}

/** place_map / place_photos answer {busy:true} while the core works: true then (ask again in a second). */
export function placeBusy(raw) {
  const v = placeParse(raw);
  return !!(v && typeof v === "object" && v.busy === true);
}

/** place_map(name)'s value once ready: {src, width, height, credit, words:[{t, x, y, k, a}]}, or null. */
export function placeMapView(raw) {
  const v = placeParse(raw);
  const m = v && typeof v === "object" && v.map && typeof v.map === "object" ? v.map : null;
  if (!m) return null;
  const src = placeImageSrc(m.src, PLACE_MAP_MAX_BYTES);
  const w = Math.floor(placeNumber(m.width)), h = Math.floor(placeNumber(m.height));
  if (!src || !(w > 0 && h > 0 && w <= PLACE_MAP_MAX_SIDE && h <= PLACE_MAP_MAX_SIDE)) return null;
  const words = [];
  const ws = Array.isArray(m.words) ? m.words : [];
  for (let i = 0; i < ws.length && words.length < PLACE_WORDS_MAX; i++) {
    const q = ws[i];
    if (!q || typeof q !== "object") continue;
    const t = sanitizeDisplayText(q.t, 60), x = placeNumber(q.x), y = placeNumber(q.y), ang = placeNumber(q.a);
    if (!t || isNaN(x) || isNaN(y) || x < 0 || x > 1 || y < 0 || y > 1) continue;
    const k = q.k === "street" || q.k === "spot" ? q.k : "place";
    words.push({ t: t, x: x, y: y, k: k, a: isNaN(ang) ? 0 : Math.max(-90, Math.min(90, ang)) });
  }
  // where the pin is drawn, as a share of the picture (the middle when not given)
  const pinX = placeNumber(m.x), pinY = placeNumber(m.y);
  return { src: src, width: w, height: h, credit: sanitizeDisplayText(m.credit, 120) || "© OpenStreetMap contributors", words: words,
    pinX: pinX >= 0 && pinX <= 1 ? pinX : 0.5, pinY: pinY >= 0 && pinY <= 1 ? pinY : 0.5 };
}

/**
 * The map's words that fit a small picture (boxW x boxH points, words fontPx high): place names only, inside the edges,
 * not touching each other or the pin. The rest are left out rather than drawn over each other.
 */
export function placeMapWords(view, boxW, boxH, fontPx) {
  const out = [];
  if (!view || !Array.isArray(view.words) || !(boxW > 0 && boxH > 0 && fontPx > 0)) return out;
  const s = boxW / 320, px = view.pinX * boxW, py = view.pinY * boxH;
  const boxes = [[px - 12 * s, py - 30 * s, px + 12 * s, py + 2 * s]];
  for (let i = 0; i < view.words.length; i++) {
    const w = view.words[i];
    if (w.k !== "place") continue;
    const x = w.x * boxW, y = w.y * boxH, half = w.t.length * fontPx * 0.3 + 3, b = [x - half, y - fontPx * 0.8, x + half, y + fontPx * 0.8];
    if (!(b[0] > 0 && b[2] < boxW && b[1] > 0 && b[3] < boxH)) continue;
    let hit = false;
    for (let j = 0; j < boxes.length && !hit; j++) hit = b[0] < boxes[j][2] && b[2] > boxes[j][0] && b[1] < boxes[j][3] && b[3] > boxes[j][1];
    if (hit) continue;
    boxes.push(b);
    out.push(w);
  }
  return out;
}

/** place_photos(name)'s value once ready: [{file, who, when, caption, trusted}], at most 24. */
export function placePhotosView(raw) {
  const v = placeParse(raw);
  const a = v && typeof v === "object" && Array.isArray(v.photos) ? v.photos : [];
  const out = [];
  for (let i = 0; i < a.length && out.length < PLACE_PHOTOS_MAX; i++) {
    const p = a[i];
    if (!p || typeof p !== "object") continue;
    const h = placeHashes([p.file], 1);
    if (h.length === 0) continue;
    // x / y are the map's own units, not degrees: a photo opens the map at the place's name
    out.push({ file: h[0], who: placeWho(p.name, p.by), when: placeWhen(p.at), caption: sanitizeDisplayText(p.caption, 200),
      trusted: p.trusted === true });
  }
  return out;
}

/** post_photo(hash)'s value: {src} as a JPEG/PNG data: URL within the photo cap, or "". */
export function placePhotoSrc(raw) {
  const v = placeParse(raw);
  return v && typeof v === "object" ? placeImageSrc(v.src, PLACE_PHOTO_MAX_BYTES) : "";
}

/** map.open's params: the place by name, or a point as "lat,lon" (a photo). */
export function mapOpenParams(name, lat, lon) {
  const a = placeNumber(lat), o = placeNumber(lon);
  if (!isNaN(a) && !isNaN(o) && placePointText(a, o)) return { at: a.toFixed(4) + "," + o.toFixed(4) };
  const n = sanitizeEntryName(name);
  return n ? { name: n } : null;
}

/** map.open's answer as a short line for the button. */
export function mapOpenAnswer(a, b, c) {
  const res = intentResult(a, b, c);
  if (res.ok) return { ok: true, message: "Opened in Logos Map." };
  switch (res.error) {
    case "unavailable": return { ok: false, message: "Install or update Logos Map to open it there." };
    case "not_declared": return { ok: false, message: "This browser did not declare map.open, so Basecamp refused it. Update the LNS Browser." };
    case "cancelled": return { ok: false, message: "Cancelled in Logos Map." };
    case "timeout": return { ok: false, message: "Logos Map did not answer in time." };
    default: return { ok: false, message: "Logos Map could not open it" + (res.error && res.error !== "failed" ? " (" + String(res.error).slice(0, 120) + ")" : "") + "." };
  }
}

// ── The Map tab: Logos Map's own screen (qml/map, copied by logos-map's tools/for-browser.sh) ──────────────────
// Its core answers version() -> {"version":"0.1.12"}; the screen needs 0.1.12 or later (find_names, and the fixes of 2026-12-24).
export const MAP_MIN_CORE = "0.1.12";
function versionParts(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
// "ok" | "old" | "missing" from version()'s value (an object or its JSON text), or "missing" when it failed
export function mapCoreState(value) {
  let v = value;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch (e) { v = { version: v }; } }
  const have = versionParts(v && typeof v === "object" ? v.version : v);
  if (!have) return "missing";
  const need = versionParts(MAP_MIN_CORE);
  for (let i = 0; i < 3; i++) {
    if (have[i] > need[i]) return "ok";
    if (have[i] < need[i]) return "old";
  }
  return "ok";
}
export function mapCoreLine(state) {
  if (state === "old") return "Update Logos Map to " + MAP_MIN_CORE + " or later to see the map.";
  if (state === "missing") return "Install Logos Map to see the map.";
  return "";
}
// what the place page (or a link) asks the map to show: {name, at}, both strings; null when it asks nothing
export function mapAsk(params) {
  if (!params || typeof params !== "object") return null;
  const name = normalizeName(String(params.name || ""));
  const at = String(params.at || "").trim().slice(0, 64);
  if (name !== "" && isValidName(name)) return { name: name, at: "" };
  if (/^-?\d{1,3}(\.\d+)?, ?-?\d{1,3}(\.\d+)?$/.test(at)) return { name: "", at: at.replace(/ /g, "") };
  return null;
}
export function mapTabIndex(tabs) {
  const list = toArray(tabs);
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (t && t.kind === "internal" && t.internalPage === "map") return i;
  }
  return -1;
}
