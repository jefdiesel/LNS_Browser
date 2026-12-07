// Network profiles (Names Browser 0.5.0): networks/*.json, the user's own files, the empty-registry
// refusal and the zone check, for the localhost browser. The Basecamp core's copies must match.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BUILT_IN_DIR,
  assertRegistry,
  assertZone,
  listNetworks,
  parseProfile,
  profileProblem,
  selectNetwork,
} from "../src/network.js";
import { DEFAULT_CONFIG, resolveName, resolveOnChainPage } from "../src/lns.js";
import { createBrowserServer } from "../src/server.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OFFICIAL_ZONE = "52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb";
const OFFICIAL_CHANNEL = "0404040404040404040404040404040404040404040404040404040404040404";
const OFFICIAL_REGISTRY = "7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U";
const OFFICIAL_LEZ_CHUNK = "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE";
const OFFICIAL_LEZ_CHUNK_V2 = "Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb";
const OUR_REGISTRY = "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA";

function failingFetch() {
  const calls = [];
  const fn = async (...args) => {
    calls.push(args);
    throw new Error("no network in this test");
  };
  fn.calls = calls;
  return fn;
}

test("built-in profiles: official LEZ testnet is the default with its zone, channel, and v8 registry", () => {
  const { defaultName, profiles } = listNetworks({ userDir: null });
  assert.equal(defaultName, "lez-testnet");
  assert.deepEqual(profiles.map((p) => p.name), ["nameswallet-test", "lez-testnet"]);
  const official = selectNetwork("", { userDir: null });
  assert.equal(official.name, "lez-testnet");
  assert.equal(official.rpc, "https://testnet.lez.logos.co/");
  assert.equal(official.channelId, OFFICIAL_CHANNEL);
  assert.equal(official.zoneId, OFFICIAL_ZONE);
  assert.equal(official.registry, OFFICIAL_REGISTRY);
  assert.deepEqual(official.lezChunk, [OFFICIAL_LEZ_CHUNK, OFFICIAL_LEZ_CHUNK_V2]);
  assert.equal(profileProblem(official), "");
  const ours = selectNetwork("nameswallet-test", { userDir: null });
  assert.equal(ours.rpc, "https://lez.nameswallet.app/");
  assert.equal(ours.registry, OUR_REGISTRY);
  assert.deepEqual(ours.lezChunk, []);
  assert.equal(ours.zoneId, "");
  assert.equal(profileProblem(ours), "");
  const empty = parseProfile('{"name":"empty","label":"Empty net","rpc":"https://empty.example/"}', "t");
  assert.match(profileProblem(empty), /has no Names registry set yet/);
  assert.throws(() => selectNetwork("nope", { userDir: null }), /no network called nope/);
});

test("DEFAULT_CONFIG comes from the default profile", () => {
  assert.equal(DEFAULT_CONFIG.network, "lez-testnet");
  assert.equal(DEFAULT_CONFIG.sequencer, "https://testnet.lez.logos.co/");
  assert.equal(DEFAULT_CONFIG.registry, OFFICIAL_REGISTRY);
  assert.deepEqual(DEFAULT_CONFIG.lezChunk, [OFFICIAL_LEZ_CHUNK, OFFICIAL_LEZ_CHUNK_V2]);
  assert.equal(DEFAULT_CONFIG.zoneId, OFFICIAL_ZONE);
});

test("the Basecamp core embeds the same profile files as networks/", () => {
  const coreDir = join(ROOT, "basecamp-module", "rust-lib", "networks");
  const files = readdirSync(BUILT_IN_DIR).filter((f) => f.endsWith(".json")).sort();
  assert.deepEqual(readdirSync(coreDir).filter((f) => f.endsWith(".json")).sort(), files);
  for (const f of files) {
    assert.equal(readFileSync(join(coreDir, f), "utf8"), readFileSync(join(BUILT_IN_DIR, f), "utf8"), f);
  }
});

test("parseProfile refuses bad values with plain messages", () => {
  assert.ok(parseProfile('{"name":"x","rpc":"https://a.example/"}', "t"));
  for (const [text, why] of [
    ['{"name":"Bad Name","rpc":"https://a/"}', /needs a name/],
    ['{"name":"x","rpc":"http://example.com/"}', /must start with https/],
    ['{"name":"x","rpc":"http://localhost.evil.com/"}', /must start with https/],
    ['{"name":"x","rpc":"https://a/","zone_id":"abc"}', /zone_id/],
    ['{"name":"x","rpc":"https://a/","programs":{"registry":"0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"}}', /isn't a program id/],
    ['{"name":"x","rpc":"https://a/","programs":{"lez_chunk":"0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"}}', /isn't a program id/],
    [`{"name":"x","rpc":"https://a/","programs":{"lez_chunk":["${OFFICIAL_LEZ_CHUNK}","0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"]}}`, /isn't a program id/],
    ['{"name":"x","rpc":"https://a/","programs":{"lez_chunk":[7]}}', /isn't a program id/],
    ['{"name":"x","rpc":"https://a/","programs":{"lez_chunk":{"a":"b"}}}', /isn't a program id/],
    ['{"name":"x","rpc":"https://a/","programs":{"lez_chunk":["","","","","","","","",""]}}', /more than 8/],
    ["{", /isn't JSON/],
  ]) {
    assert.throws(() => parseProfile(text, "t"), why, text);
  }
  assert.equal(parseProfile('{"name":"l","rpc":"http://127.0.0.1:3040"}', "t").rpc, "http://127.0.0.1:3040");
});

test("programs.lez_chunk is a list of accepted programs; an older profile's single string still reads", () => {
  const one = parseProfile(`{"name":"x","rpc":"https://a/","programs":{"lez_chunk":" ${OFFICIAL_LEZ_CHUNK} "}}`, "t");
  assert.deepEqual(one.lezChunk, [OFFICIAL_LEZ_CHUNK]);
  const two = parseProfile(
    JSON.stringify({ name: "x", rpc: "https://a/", programs: { lez_chunk: [OFFICIAL_LEZ_CHUNK, "", OFFICIAL_REGISTRY, OFFICIAL_LEZ_CHUNK] } }),
    "t",
  );
  assert.deepEqual(two.lezChunk, [OFFICIAL_LEZ_CHUNK, OFFICIAL_REGISTRY]);
  assert.deepEqual(parseProfile('{"name":"x","rpc":"https://a/","programs":{"lez_chunk":""}}', "t").lezChunk, []);
  assert.deepEqual(parseProfile('{"name":"x","rpc":"https://a/"}', "t").lezChunk, []);
  // The built-in profile lists both the format 1 and the format 2 program.
  const raw = JSON.parse(readFileSync(join(BUILT_IN_DIR, "lez-testnet.json"), "utf8"));
  assert.deepEqual(raw.programs.lez_chunk, [OFFICIAL_LEZ_CHUNK, OFFICIAL_LEZ_CHUNK_V2]);
  assert.match(raw.programs.lez_chunk_note, /format 2/);
});

test("a user file fills in the official registry without a rebuild; broken files are skipped", () => {
  const dir = mkdtempSync(join(tmpdir(), "lns-net-"));
  try {
    writeFileSync(
      join(dir, "lez-testnet.json"),
      JSON.stringify({ name: "lez-testnet", rpc: "https://testnet.lez.logos.co/", zone_id: OFFICIAL_ZONE, programs: { registry: OUR_REGISTRY } }),
    );
    writeFileSync(join(dir, "mine.json"), JSON.stringify({ name: "mine", rpc: "https://rpc.example/" }));
    writeFileSync(join(dir, "other.json"), JSON.stringify({ name: "not-other", rpc: "https://rpc.example/" }));
    writeFileSync(join(dir, "broken.json"), "{");
    const { profiles, skipped } = listNetworks({ userDir: dir });
    const official = profiles.find((p) => p.name === "lez-testnet");
    assert.equal(official.registry, OUR_REGISTRY);
    assert.ok(official.source.endsWith("lez-testnet.json"));
    assert.ok(profiles.some((p) => p.name === "mine" && p.registry === ""));
    assert.equal(profiles.filter((p) => p.name === "lez-testnet").length, 1);
    assert.equal(skipped.length, 2);
    assert.ok(skipped.some((s) => /its name is not-other/.test(s)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an empty registry is refused before anything is fetched", async () => {
  assert.throws(() => assertRegistry("", "Official LEZ testnet"), /Official LEZ testnet has no Names registry set yet/);
  const f = failingFetch();
  await assert.rejects(resolveName("https://testnet.lez.logos.co/", "", "web", { fetchImpl: f }), /no Names registry set yet/);
  await assert.rejects(resolveOnChainPage("https://testnet.lez.logos.co/", "", "web", { fetchImpl: f }), /no Names registry set yet/);
  assert.equal(f.calls.length, 0);

  const browser = createBrowserServer({
    port: 0,
    sequencer: "https://testnet.lez.logos.co/",
    registry: "",
    networkLabel: "Official LEZ testnet",
    zoneId: OFFICIAL_ZONE,
    fetchImpl: f,
    cacheTtlMs: 0,
  });
  try {
    const { url } = await browser.listen(0);
    const res = await fetch(`${url}/api/resolve?url=${encodeURIComponent("lns://web")}`);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.match(body.error, /Official LEZ testnet has no Names registry set yet, so no name was looked up/);
    assert.equal(f.calls.length, 0, "no RPC call was made");
  } finally {
    await browser.close();
  }
});

test("a pinned zone is checked against the RPC's getZoneId before a read", async () => {
  await assertZone("https://x.example/", "", failingFetch()); // no zone pinned: nothing asked
  const answering = (zone) => {
    const fn = async (_url, init) => {
      fn.calls.push(JSON.parse(init.body).method);
      return { json: async () => (zone === null ? { error: { code: -32601 } } : { result: zone }) };
    };
    fn.calls = [];
    return fn;
  };
  const good = answering(OFFICIAL_ZONE);
  await assertZone("https://good.example/", OFFICIAL_ZONE, good);
  assert.deepEqual(good.calls, ["getZoneId"]);
  await assertZone("https://good.example/", OFFICIAL_ZONE, good); // remembered
  assert.equal(good.calls.length, 1);
  await assert.rejects(
    assertZone("https://other.example/", OFFICIAL_ZONE, answering("00".repeat(32))),
    /serves zone 00000000…, not 52a0e231…/,
  );
  await assert.rejects(assertZone("https://silent.example/", OFFICIAL_ZONE, answering(null)), /does not say which zone/);
});
