import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  DEFAULT_CONFIG,
  GRACE_MS,
  MAX_SUBNAME_LEN,
  PRICE_TIER_5,
  PRICE_TIER_6_7,
  PRICE_TIER_8_PLUS,
  base58Encode,
  decodeNameRecord,
  decodeSubnameRecord,
  deriveName,
  encodeNameRecord,
  encodeProfile,
  encodeSubnameRecord,
  isValidLabel,
  isValidName,
  parseLnsUrl,
  priceTierForLen,
  recordAddress,
  resolveName,
  seal,
  splitSubname,
  subnameRecordAddress,
  tieredId,
} from "../src/lns.js";
import { StorageClient, bareMimeType, sha256Hex } from "../src/storage.js";
import { buildPublishDeepLink, injectLnsBridge, publishPath } from "../src/manifest.js";
import { createBrowserServer } from "../src/server.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEMO_SITE_DIR = join(__dirname, "..", "examples", "demo-site");

/** Starts a mock Logos Storage node implementing POST /data and GET /data/:cid/network/stream. */
async function startMockStorage() {
  const blobs = new Map();
  let seq = 0;

  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/api/storage/v1/debug/info") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "16Uiu2HAmMockStoragePeer" }));
      return;
    }
    if (req.method === "POST" && req.url === "/api/storage/v1/data") {
      const ct = req.headers["content-type"] || "";
      if (ct.includes(";")) {
        res.writeHead(422, { "Content-Type": "text/plain" });
        res.end(`The MIME type '${ct}' is not valid`);
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      seq += 1;
      const cid = `zDvMockCid${String(seq).padStart(4, "0")}${sha256Hex(buf).slice(0, 12)}`;
      blobs.set(cid, {
        bytes: buf,
        contentType: ct || "application/octet-stream",
      });
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(cid);
      return;
    }
    const m = req.url?.match(/^\/api\/storage\/v1\/data\/([A-Za-z0-9]+)(?:\/network\/stream)?$/);
    if (req.method === "GET" && m) {
      const item = blobs.get(m[1]);
      if (!item) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": item.contentType, "Content-Length": item.bytes.length });
      res.end(item.bytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}/api/storage/v1`,
    blobs,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Starts a mock LEZ 0.4 sequencer answering `getAccountView` (`actor_states`) and `getZoneId`. */
async function startMockSequencer(programId, { zoneId = "" } = {}) {
  const accounts = new Map();

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
    if (body.method === "getZoneId") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: zoneId || null }));
      return;
    }
    if (body.method === "getAccountView") {
      const { account_id, program_account_id } = body.params[0];
      const stateBytes = accounts.get(account_id);
      const result = stateBytes
        ? { data: { actor_states: { [program_account_id]: Array.from(stateBytes) } } }
        : null;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      return;
    }
    res.writeHead(400);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  return {
    rpcUrl: `http://127.0.0.1:${port}/`,
    accounts,
    async putName(name, texts, opts = {}) {
      const { id, key, slotId } = await deriveName(name);
      const targetId = opts.legacy ? id : slotId;
      const addr = await recordAddress(programId, targetId);
      const sealed = await seal(key, encodeProfile({ name, texts }), "record");
      const priceTier = opts.priceTier ?? priceTierForLen(name.length);
      const version = opts.version ?? (opts.legacy ? 6 : 8);
      const recordBytes = encodeNameRecord({ ...opts, version, priceTier, sealed });
      accounts.set(addr, recordBytes);
      return addr;
    },
    async putSubname(fullName, texts, { kind = { type: "permanent" }, version = 8, ownerTag } = {}) {
      const { id, key, parentSlotId } = await deriveName(fullName);
      const addr = await subnameRecordAddress(programId, parentSlotId, id);
      const sealed = await seal(key, encodeProfile({ name: fullName, texts }), "record");
      const recordBytes = encodeSubnameRecord({ version, ownerTag, kind, sealed });
      accounts.set(addr, recordBytes);
      return addr;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("parseLnsUrl handles lns://, subnames, .lez, cid://, bans --, and sanitizes traversal", () => {
  assert.deepEqual(parseLnsUrl("lns://Jef.lez/docs/../about.html?x=1#top"), {
    kind: "lns",
    name: "jef",
    path: "/about.html",
    canonical: "lns://jef/about.html",
  });
  assert.deepEqual(parseLnsUrl("lns://Docs.Jef.lez/guide.html"), {
    kind: "lns",
    name: "docs.jef",
    path: "/guide.html",
    canonical: "lns://docs.jef/guide.html",
  });
  assert.deepEqual(parseLnsUrl("cid://zDvZRwzm8K4nJ2a7q9WTqN1"), {
    kind: "cid",
    cid: "zDvZRwzm8K4nJ2a7q9WTqN1",
    path: "/",
    canonical: "cid://zDvZRwzm8K4nJ2a7q9WTqN1",
  });
  assert.equal(isValidLabel("foo-bar"), true);
  assert.equal(isValidLabel("foo--bar"), false);
  assert.deepEqual(splitSubname("docs.jef"), { label: "docs", parent: "jef" });
  assert.equal(splitSubname("a.b.c"), null);
  assert.equal(isValidName(`${"a".repeat(31)}.${"b".repeat(30)}`), true); // 62 chars (MAX_SUBNAME_LEN)
  assert.equal(MAX_SUBNAME_LEN, 62);
  assert.equal(isValidName(`${"a".repeat(31)}.${"b".repeat(31)}`), false); // 63 chars
  assert.throws(() => parseLnsUrl("not a valid name!"));
  assert.throws(() => parseLnsUrl("lns://foo--bar"));
  assert.throws(() => parseLnsUrl("lns://a.b.c"));
});

test("end-to-end: publish multi-file site -> bind on-chain LNS -> resolve & serve -> reject tampering & DNS rebinding", async () => {
  const registry = DEFAULT_CONFIG.registry;
  const mockStorage = await startMockStorage();
  const mockSeq = await startMockSequencer(registry, { zoneId: DEFAULT_CONFIG.zoneId });
  const browser = createBrowserServer({
    port: 0,
    sequencer: mockSeq.rpcUrl,
    registry,
    storageApi: mockStorage.baseUrl,
    cacheTtlMs: 0,
  });

  try {
    const { url: baseUrl, port } = await browser.listen(0);

    // 1. Publish multi-file demo site to Logos Storage
    const storageClient = new StorageClient(mockStorage.baseUrl);
    const published = await publishPath(storageClient, DEMO_SITE_DIR, { title: "Demo Site" });
    assert.equal(published.mode, "manifest");
    assert.equal(published.files.length, 3);
    assert.ok(published.rootCid.startsWith("zDvMockCid"));

    // 2. Write the root CID + SHA-256 onto the mock LEZ 0.4 chain under `demo`
    await mockSeq.putName("demo", {
      display: "Demo Site",
      cid: published.rootCid,
      "cid.sha256": published.sha256,
      "cid.type": "manifest",
    });

    // 3. Resolve lns://demo via /api/resolve
    const resolveRes = await fetch(`${baseUrl}/api/resolve?url=${encodeURIComponent("lns://demo")}`);
    assert.equal(resolveRes.status, 200);
    const resolved = await resolveRes.json();
    assert.equal(resolved.ok, true);
    assert.equal(resolved.mode, "manifest");
    assert.equal(resolved.verified, true);
    assert.equal(resolved.record.version, 8);
    assert.equal(resolved.cid, published.rootCid);
    assert.equal(resolved.sha256, published.sha256);

    // 4. Serve /site/demo/ (index.html), /site/demo/about.html, and /site/demo/style.css
    const indexRes = await fetch(`${baseUrl}/site/demo/`);
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.headers.get("content-type"), /^text\/html/);
    assert.match(indexRes.headers.get("content-security-policy"), /connect-src 'none'/);
    assert.equal(indexRes.headers.get("referrer-policy"), "no-referrer");
    const indexHtml = await indexRes.text();
    assert.match(indexHtml, /Served from On-Chain CID/);
    assert.match(indexHtml, /lns-navigate/); // navigation bridge injected

    const cssRes = await fetch(`${baseUrl}/site/demo/style.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get("content-type"), /^text\/css/);
    assert.match(await cssRes.text(), /--accent/);

    const aboutRes = await fetch(`${baseUrl}/site/demo/about.html`);
    assert.equal(aboutRes.status, 200);
    assert.match(await aboutRes.text(), /Multi-File Site Manifests/);

    // 5. Tamper with the stored bytes for the root manifest -> must be rejected with SHA-256 mismatch
    mockStorage.blobs.get(published.rootCid).bytes = Buffer.from("<html>evil tampered content</html>");
    const tamperedRes = await fetch(`${baseUrl}/site/demo/`);
    assert.equal(tamperedRes.status, 502);
    assert.match(await tamperedRes.text(), /SHA-256 mismatch/);

    // 6. Anti-DNS-rebinding: non-loopback Host header must be rejected with 403
    const rawHostCheck = await new Promise((resolve, reject) => {
      import("node:http").then(({ request }) => {
        const req = request(
          { host: "127.0.0.1", port, path: "/api/config", headers: { Host: "evil.example.com" } },
          (res) => resolve(res.statusCode),
        );
        req.on("error", reject);
        req.end();
      });
    });
    assert.equal(rawHostCheck, 403);

    // 7. WYSIWYG /editor route serves self-contained HTML with zero external script/stylesheet URLs
    const editorRes = await fetch(`${baseUrl}/editor`);
    assert.equal(editorRes.status, 200);
    assert.match(editorRes.headers.get("content-type"), /^text\/html/);
    const editorHtml = await editorRes.text();
    assert.match(editorHtml, /LNS Site Builder/);
    assert.doesNotMatch(editorHtml, /<script[^>]+src=/i);
    assert.doesNotMatch(editorHtml, /<link[^>]+href="https?:/i);

    // 8. POST /api/publish returns basecamp://intent/names.publish_site deepLink
    const pubRes = await fetch(`${baseUrl}/api/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "helloworld", files: { "/index.html": "<h1>Hi</h1>" } }),
    });
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.ok, true);
    assert.match(pubData.deepLink, /^basecamp:\/\/intent\/names\.publish_site\?p=/);
    const decoded = JSON.parse(Buffer.from(pubData.deepLink.split("?p=")[1], "base64url").toString("utf-8"));
    assert.equal(decoded.name, "helloworld");
    assert.equal(decoded.cid, pubData.rootCid);
    assert.equal(decoded.sha256, pubData.sha256);
  } finally {
    await browser.close();
    await mockSeq.close();
    await mockStorage.close();
  }
});

test("injectLnsBridge intercepts both lns:// navigation and https:// external links", () => {
  const out = injectLnsBridge(Buffer.from("<html><body><a href=\"https://nameswallet.app/browser\">Go</a></body></html>")).toString("utf-8");
  assert.match(out, /lns-navigate/);
  assert.match(out, /lns-external-link/);
  const link = buildPublishDeepLink({ name: "lns://HelloWorld.lez", html: "<h1>Hi</h1>" });
  const payload = JSON.parse(Buffer.from(link.split("?p=")[1], "base64url").toString("utf-8"));
  assert.deepEqual(payload, { name: "helloworld", html: "<h1>Hi</h1>" });
});

test("StorageClient refuses publishing to stand-in local-storage.js and reports unreachable CIDs plainly", async () => {
  assert.equal(DEFAULT_CONFIG.storageApi, "");

  // Stand-in stub server (reports mock: true + 16Uiu2HAmLocalLogosStorageSeed)
  const standin = createServer((req, res) => {
    if (req.url === "/api/storage/v1/debug/info") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "16Uiu2HAmLocalLogosStorageSeed", mock: true }));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise((r) => standin.listen(0, "127.0.0.1", r));
  const port = standin.address().port;
  try {
    const client = new StorageClient(`http://127.0.0.1:${port}/api/storage/v1`);
    await assert.rejects(() => client.upload(Buffer.from("<h1>Hi</h1>")), /Refused to publish to the stand-in/i);
    await assert.rejects(
      () => client.download("z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP"),
      /not on any Logos Storage node this browser can reach/i,
    );
    const unconfigured = new StorageClient("");
    await assert.rejects(
      () => unconfigured.download("z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP"),
      /No Logos Storage node is configured/i,
    );
  } finally {
    await new Promise((r) => standin.close(r));
  }
});

test("StorageClient.upload strips MIME parameters (e.g. charset) while publishPath keeps them in the manifest", async () => {
  assert.equal(bareMimeType("text/html; charset=utf-8"), "text/html");
  assert.equal(bareMimeType("Text/CSS; charset=UTF-8; foo=bar"), "text/css");
  assert.equal(bareMimeType("application/vnd.logos.site-manifest+json"), "application/vnd.logos.site-manifest+json");
  assert.equal(bareMimeType(""), "application/octet-stream");

  const mockStorage = await startMockStorage();
  try {
    const client = new StorageClient(mockStorage.baseUrl);
    const uploaded = await client.upload(Buffer.from("<h1>Hi</h1>"), {
      filename: "index.html",
      contentType: "text/html; charset=utf-8",
    });
    assert.equal(mockStorage.blobs.get(uploaded.cid).contentType, "text/html");

    const published = await publishPath(client, DEMO_SITE_DIR, { title: "Demo Site" });
    const manifestBlob = mockStorage.blobs.get(published.rootCid);
    assert.equal(manifestBlob.contentType, "application/vnd.logos.site-manifest+json");
    const manifest = JSON.parse(manifestBlob.bytes.toString("utf-8"));
    assert.equal(manifest.files["/index.html"].contentType, "text/html; charset=utf-8");
    assert.equal(mockStorage.blobs.get(manifest.files["/index.html"].cid).contentType, "text/html");
  } finally {
    await mockStorage.close();
  }
});

const OFFICIAL_V8_REGISTRY = "7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U";
const OFFICIAL_ZONE = "52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb";

test("v8 length-tier boundaries (5 / 6 / 7 / 8 chars) derive distinct tiered slots", async () => {
  assert.equal(priceTierForLen(1), PRICE_TIER_5);
  assert.equal(priceTierForLen(4), PRICE_TIER_5);
  assert.equal(priceTierForLen(5), PRICE_TIER_5);
  assert.equal(priceTierForLen(6), PRICE_TIER_6_7);
  assert.equal(priceTierForLen(7), PRICE_TIER_6_7);
  assert.equal(priceTierForLen(8), PRICE_TIER_8_PLUS);
  assert.equal(priceTierForLen(32), PRICE_TIER_8_PLUS);

  const zeroId = new Uint8Array(32);
  await assert.rejects(() => tieredId(zeroId, -1), /price tier must be 0/);
  await assert.rejects(() => tieredId(zeroId, 3), /price tier must be 0/);

  const cases = [
    ["alpha", PRICE_TIER_5],
    ["abcdef", PRICE_TIER_6_7],
    ["abcdefg", PRICE_TIER_6_7],
    ["abcdefgh", PRICE_TIER_8_PLUS],
  ];

  const mockSeq = await startMockSequencer(OFFICIAL_V8_REGISTRY);
  try {
    for (const [name, expectedTier] of cases) {
      const derived = await deriveName(name);
      const expectedSlot = await tieredId(derived.id, expectedTier);
      const otherSlot = await tieredId(derived.id, (expectedTier + 1) % 3);
      assert.deepEqual(derived.slotId, expectedSlot, `${name} uses tier ${expectedTier}`);
      assert.notDeepEqual(derived.slotId, derived.id, `${name} slotId differs from base id`);
      assert.notDeepEqual(derived.slotId, otherSlot, `${name} slotId differs from other tiers`);

      const storedAddr = await mockSeq.putName(name, { display: name });
      const baseAddr = await recordAddress(OFFICIAL_V8_REGISTRY, derived.id);
      assert.equal(storedAddr, await recordAddress(OFFICIAL_V8_REGISTRY, expectedSlot));
      assert.notEqual(storedAddr, baseAddr);
      assert.equal(mockSeq.accounts.has(baseAddr), false);

      const resolved = await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, name);
      assert.ok(resolved, `${name} resolves from its tiered slot`);
      assert.equal(resolved.version, 8);
      assert.equal(resolved.recordAddress, storedAddr);
      assert.equal(resolved.texts.display, name);
    }
  } finally {
    await mockSeq.close();
  }
});

test("v8 NameRecord and SubnameRecord encode/decode round-trip (plus v6 compatibility)", () => {
  const payout = base58Encode(new Uint8Array(32).fill(0x44));
  const payTo = base58Encode(new Uint8Array(32).fill(0x55));

  const fullBytes = encodeNameRecord({
    version: 8,
    ownerTag: new Uint8Array(32).fill(0x11),
    expires: 1_800_000_000_000,
    sealed: Uint8Array.of(1, 2, 3, 4, 5),
    claimed: true,
    priceTier: PRICE_TIER_6_7,
    generation: new Uint8Array(32).fill(0x22),
    subnameSale: { price: 5_000_000n, payout },
    nftTokenId: new Uint8Array(32).fill(0x33),
    nftShielded: true,
    listing: {
      price: 25_000_000n,
      payTo,
      expiresAt: 1_800_000_500_000,
      nonce: 7,
      inMarket: true,
    },
    listingNonce: 7,
    siteListed: 3,
  });
  const decoded = decodeNameRecord(fullBytes);
  assert.deepEqual(decoded, {
    version: 8,
    ownerTag: "11".repeat(32),
    expires: 1_800_000_000_000,
    sealed: Uint8Array.of(1, 2, 3, 4, 5),
    claimed: true,
    priceTier: PRICE_TIER_6_7,
    generation: "22".repeat(32),
    subnameSale: { price: 5_000_000n, payout },
    nftTokenId: "33".repeat(32),
    nftShielded: true,
    listing: {
      price: 25_000_000n,
      payTo,
      expiresAt: 1_800_000_500_000,
      nonce: 7,
      inMarket: true,
    },
    listingNonce: 7,
    siteListed: 3,
  });
  assert.deepEqual(encodeNameRecord(decoded), fullBytes);

  // Minimal v8 record with empty optionals
  const minimalBytes = encodeNameRecord({
    version: 8,
    expires: 1_800_000_000_000,
    sealed: new Uint8Array(0),
    priceTier: PRICE_TIER_8_PLUS,
  });
  const minimal = decodeNameRecord(minimalBytes);
  assert.equal(minimal.version, 8);
  assert.equal(minimal.claimed, false);
  assert.equal(minimal.priceTier, PRICE_TIER_8_PLUS);
  assert.equal(minimal.subnameSale, null);
  assert.equal(minimal.nftShielded, false);
  assert.equal(minimal.listing, null);
  assert.equal(minimal.listingNonce, 0);
  assert.equal(minimal.siteListed, null);

  // Unlisted OTC listing (expiresAt: null, inMarket: false)
  const otc = decodeNameRecord(
    encodeNameRecord({
      version: 8,
      expires: 1_800_000_000_000,
      sealed: new Uint8Array(0),
      listing: { price: 1_000_000n, payTo, expiresAt: null, nonce: 2, inMarket: false },
      listingNonce: 2,
    }),
  );
  assert.deepEqual(otc.listing, { price: 1_000_000n, payTo, expiresAt: null, nonce: 2, inMarket: false });

  // Legacy v6 record remains decodable
  const v6 = decodeNameRecord(
    encodeNameRecord({ version: 6, expires: 1_750_000_000_000, sealed: Uint8Array.of(9, 8), claimed: true }),
  );
  assert.deepEqual(v6, {
    version: 6,
    ownerTag: "00".repeat(32),
    expires: 1_750_000_000_000,
    sealed: Uint8Array.of(9, 8),
    claimed: true,
  });

  // SubnameRecord permanent + revocable round-trip
  const permSub = decodeSubnameRecord(
    encodeSubnameRecord({ version: 8, ownerTag: "aa".repeat(32), kind: { type: "permanent" }, sealed: Uint8Array.of(7) }),
  );
  assert.deepEqual(permSub, {
    version: 8,
    ownerTag: "aa".repeat(32),
    kind: { type: "permanent" },
    sealed: Uint8Array.of(7),
  });
  const revSub = decodeSubnameRecord(
    encodeSubnameRecord({
      version: 8,
      ownerTag: "bb".repeat(32),
      kind: { type: "revocable", parentGeneration: "cc".repeat(32) },
      sealed: Uint8Array.of(8, 9),
    }),
  );
  assert.deepEqual(revSub, {
    version: 8,
    ownerTag: "bb".repeat(32),
    kind: { type: "revocable", parentGeneration: "cc".repeat(32) },
    sealed: Uint8Array.of(8, 9),
  });
});

test("v8 one-level subname lookup (permanent, revocable, parent generation rotation, and grace expiry)", async () => {
  const now = 1_700_000_000_000;
  const parentExpires = now + 60_000;
  const gen1 = new Uint8Array(32).fill(0xaa);
  const gen2 = new Uint8Array(32).fill(0xbb);

  const mockSeq = await startMockSequencer(OFFICIAL_V8_REGISTRY);
  try {
    await mockSeq.putName("parent08", { display: "Parent" }, { generation: gen1, expires: parentExpires });
    const blogAddr = await mockSeq.putSubname(
      "blog.parent08",
      { display: "Blog" },
      { kind: { type: "revocable", parentGeneration: gen1 } },
    );
    const docsAddr = await mockSeq.putSubname(
      "docs.parent08",
      { display: "Docs" },
      { kind: { type: "permanent" } },
    );

    const blog = await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "blog.parent08", { now });
    assert.ok(blog);
    assert.equal(blog.name, "blog.parent08");
    assert.equal(blog.version, 8);
    assert.equal(blog.recordAddress, blogAddr);
    assert.equal(blog.expires, parentExpires);
    assert.equal(blog.lapsed, false);
    assert.equal(blog.texts.display, "Blog");

    const docs = await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "docs.parent08", { now });
    assert.ok(docs);
    assert.equal(docs.name, "docs.parent08");
    assert.equal(docs.version, 8);
    assert.equal(docs.recordAddress, docsAddr);
    assert.equal(docs.expires, null);
    assert.equal(docs.lapsed, false);
    assert.equal(docs.texts.display, "Docs");

    // During parent grace period: revocable subname still resolves as lapsed; permanent stays unlapsed
    const inGrace = parentExpires + 1_000;
    const blogInGrace = await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "blog.parent08", { now: inGrace });
    assert.ok(blogInGrace);
    assert.equal(blogInGrace.lapsed, true);
    const docsInGrace = await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "docs.parent08", { now: inGrace });
    assert.ok(docsInGrace);
    assert.equal(docsInGrace.lapsed, false);

    // Past parent grace period: revocable subname stops resolving; permanent subname still resolves
    const pastGrace = parentExpires + GRACE_MS;
    assert.equal(await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "blog.parent08", { now: pastGrace }), null);
    assert.ok(await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "docs.parent08", { now: pastGrace }));

    // Parent generation advances (e.g. transfer): revocable subname stops resolving; permanent still resolves
    await mockSeq.putName("parent08", { display: "New Holder" }, { generation: gen2, expires: now + 120_000 });
    assert.equal(await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "blog.parent08", { now }), null);
    assert.ok(await resolveName(mockSeq.rpcUrl, OFFICIAL_V8_REGISTRY, "docs.parent08", { now }));
  } finally {
    await mockSeq.close();
  }
});

test("v8 site (cid) resolve on official testnet registry + zone (top-level tiered slot and subname)", async () => {
  const mockStorage = await startMockStorage();
  const mockSeq = await startMockSequencer(OFFICIAL_V8_REGISTRY, { zoneId: OFFICIAL_ZONE });
  const browser = createBrowserServer({
    port: 0,
    sequencer: mockSeq.rpcUrl,
    registry: OFFICIAL_V8_REGISTRY,
    network: "lez-testnet",
    networkLabel: "Official LEZ testnet (testnet.lez.logos.co)",
    zoneId: OFFICIAL_ZONE,
    storageApi: mockStorage.baseUrl,
    cacheTtlMs: 0,
  });

  try {
    const { url: baseUrl } = await browser.listen(0);
    const storageClient = new StorageClient(mockStorage.baseUrl);

    const topUpload = await storageClient.upload(
      Buffer.from("<!doctype html><html><body><h1>Top-Level v8 Site</h1></body></html>"),
      { filename: "index.html", contentType: "text/html; charset=utf-8" },
    );
    const subUpload = await storageClient.upload(
      Buffer.from("<!doctype html><html><body><h1>Subname v8 Site</h1></body></html>"),
      { filename: "index.html", contentType: "text/html; charset=utf-8" },
    );

    const topAddr = await mockSeq.putName("mysite08", {
      display: "My v8 Site",
      cid: topUpload.cid,
      "cid.sha256": topUpload.sha256,
      "cid.type": "single",
    });
    const subAddr = await mockSeq.putSubname(
      "docs.mysite08",
      {
        display: "Docs v8 Site",
        cid: subUpload.cid,
        "cid.sha256": subUpload.sha256,
        "cid.type": "single",
      },
      { kind: { type: "permanent" } },
    );

    const topResolveRes = await fetch(`${baseUrl}/api/resolve?url=${encodeURIComponent("lns://mysite08")}`);
    assert.equal(topResolveRes.status, 200);
    const topResolved = await topResolveRes.json();
    assert.equal(topResolved.ok, true);
    assert.equal(topResolved.mode, "single");
    assert.equal(topResolved.verified, true);
    assert.equal(topResolved.cid, topUpload.cid);
    assert.equal(topResolved.sha256, topUpload.sha256);
    assert.equal(topResolved.record.version, 8);
    assert.equal(topResolved.record.recordAddress, topAddr);

    const topPageRes = await fetch(`${baseUrl}/site/mysite08/`);
    assert.equal(topPageRes.status, 200);
    assert.match(await topPageRes.text(), /Top-Level v8 Site/);

    const subResolveRes = await fetch(`${baseUrl}/api/resolve?url=${encodeURIComponent("lns://docs.mysite08")}`);
    assert.equal(subResolveRes.status, 200);
    const subResolved = await subResolveRes.json();
    assert.equal(subResolved.ok, true);
    assert.equal(subResolved.mode, "single");
    assert.equal(subResolved.verified, true);
    assert.equal(subResolved.cid, subUpload.cid);
    assert.equal(subResolved.sha256, subUpload.sha256);
    assert.equal(subResolved.record.version, 8);
    assert.equal(subResolved.record.recordAddress, subAddr);

    const subPageRes = await fetch(`${baseUrl}/site/docs.mysite08/`);
    assert.equal(subPageRes.status, 200);
    assert.match(await subPageRes.text(), /Subname v8 Site/);
  } finally {
    await browser.close();
    await mockSeq.close();
    await mockStorage.close();
  }
});
