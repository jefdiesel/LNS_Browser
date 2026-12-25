// Names Browser 0.5.0 (Basecamp 0.4): the network profile gate, the check of Names' registry,
// logos.request's result envelope, and the intent size limit for on-chain pages.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  NAMES_MODULE,
  INTENT_MAX_STRING_CHARS,
  networkFromCore,
  namesNetworkCheck,
  networkLookupGate,
  networkSummary,
  intentResult,
  intentErrorText,
  onChainPageIntentProblem,
  isNameNotFoundError,
} from "./qml/logic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mainQml = fs.readFileSync(path.join(here, "qml", "Main.qml"), "utf8");
const metadata = JSON.parse(fs.readFileSync(path.join(here, "metadata.json"), "utf8"));
const OUR_REGISTRY = "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA";

const ours = {
  name: "nameswallet-test",
  label: "Names test network (lez.nameswallet.app)",
  rpc: "https://lez.nameswallet.app/",
  registry: OUR_REGISTRY,
  zone_id: "",
  ready: true,
  problem: "",
  source: "built in",
  user_dir: "/home/u/.config/lns-browser/networks",
  networks: [
    { name: "nameswallet-test", label: "Names test network (lez.nameswallet.app)", ready: true, source: "built in" },
    { name: "lez-testnet", label: "Official LEZ testnet (testnet.lez.logos.co)", ready: false, source: "built in" },
  ],
};
const official = {
  ...ours,
  name: "lez-testnet",
  label: "Official LEZ testnet (testnet.lez.logos.co)",
  rpc: "https://testnet.lez.logos.co/",
  registry: "",
  lez_chunk: ["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE"],
  zone_id: "52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb",
  ready: false,
  problem: "Official LEZ testnet (testnet.lez.logos.co) has no Names registry set yet, so lns:// names can't be looked up on it. Pick another network in Settings, or put the registry's program id in this network's profile.",
};

test("networkFromCore keeps a usable profile and drops junk", () => {
  const n = networkFromCore(ours);
  assert.equal(n.name, "nameswallet-test");
  assert.equal(n.registry, OUR_REGISTRY);
  assert.deepEqual(n.lez_chunk, []);
  assert.equal(n.ready, true);
  assert.equal(n.networks.length, 2);
  const off = networkFromCore(official);
  assert.deepEqual(off.lez_chunk, ["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE"]);
  // An older core's single string still reads; a second listed program is kept, junk dropped.
  assert.deepEqual(networkFromCore({ ...official, lez_chunk: "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE" }).lez_chunk, ["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE"]);
  assert.deepEqual(
    networkFromCore({ ...official, lez_chunk: ["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE", "bad!", 7, OUR_REGISTRY] }).lez_chunk,
    ["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE", OUR_REGISTRY],
  );
  assert.equal(networkFromCore(null), null);
  assert.equal(networkFromCore("x"), null);
  assert.equal(networkFromCore({ name: "x" }), null, "no rpc");
  const junk = networkFromCore({ ...ours, registry: "not a program id!", lez_chunk: "bad!" });
  assert.equal(junk.registry, "");
  assert.deepEqual(junk.lez_chunk, []);
  assert.equal(junk.ready, false);
  assert.match(junk.problem, /has no Names registry set yet/);
});

test("an empty registry is refused with the profile's plain message", () => {
  const gate = networkLookupGate(networkFromCore(official), null);
  assert.equal(gate.ok, false);
  assert.match(gate.message, /^Official LEZ testnet \(testnet\.lez\.logos\.co\) has no Names registry set yet/);
  assert.equal(isNameNotFoundError(gate.message), false, "shown as a refusal, not as 'no site'");
  const unread = networkLookupGate(null, null);
  assert.equal(unread.ok, false);
  assert.match(unread.message, /network settings could not be read/);
  assert.equal(networkLookupGate(networkFromCore(ours), { state: "unknown", message: "" }).ok, true);
});

test("Names on another registry refuses the lookup; same registry or unknown lets it run", () => {
  const net = networkFromCore(ours);
  const same = namesNetworkCheck(net, { registry: OUR_REGISTRY, names_sequencer: "https://lez.nameswallet.app" });
  assert.equal(same.state, "match");
  assert.equal(networkLookupGate(net, same).ok, true);
  const prefixed = namesNetworkCheck(net, { registry: "Public/" + OUR_REGISTRY });
  assert.equal(prefixed.state, "match");
  const other = namesNetworkCheck(net, {
    registry: "38jEfVV1RCyMzu1FGbYcCn5FqxCxKyY58VgzjruAh2gq",
    names_sequencer: "https://testnet.lez.logos.co",
  });
  assert.equal(other.state, "mismatch");
  assert.match(other.message, /Names looks names up in registry 38jEfV…h2gq on https:\/\/testnet\.lez\.logos\.co/);
  assert.match(other.message, /Pick the same network in Names and in this browser's Settings/);
  const gate = networkLookupGate(net, other);
  assert.equal(gate.ok, false);
  assert.equal(gate.message, other.message);
  const unknown = namesNetworkCheck(net, null);
  assert.equal(unknown.state, "unknown");
  assert.equal(networkLookupGate(net, unknown).ok, true, "a Names without get_config still works");
  assert.equal(namesNetworkCheck(networkFromCore(official), { registry: OUR_REGISTRY }).state, "unknown");
});

test("networkSummary says network, RPC, registry and what Names says", () => {
  const net = networkFromCore(ours);
  assert.match(networkSummary(net, { state: "match", message: "" }), /Names test network.*RPC https:\/\/lez\.nameswallet\.app\/, registry 6Yxj5k8.*Names reads the same registry/);
  assert.match(networkSummary(networkFromCore(official), null), /registry \(none yet\), zone 52a0e231… Names can't be looked up on it until its registry is filled in\.$/);
  assert.equal(networkSummary(null, null), "Network: could not be read.");
});

test("logos.request results: Basecamp 0.4's envelope and the older three arguments", () => {
  assert.deepEqual(intentResult({ ok: true, data: { tx: "t" }, error: "" }), { ok: true, data: { tx: "t" }, error: "" });
  // 0.4: a cancelled publish is an envelope object, which must not read as success.
  assert.deepEqual(intentResult({ ok: false, data: null, error: "cancelled" }), { ok: false, data: null, error: "cancelled" });
  assert.deepEqual(intentResult(true, { a: 1 }, ""), { ok: true, data: { a: 1 }, error: "" });
  assert.deepEqual(intentResult(false, null, "unavailable"), { ok: false, data: null, error: "unavailable" });
  assert.equal(intentResult(undefined).ok, false);
  for (const code of ["not_declared", "unavailable", "bad_request", "cancelled", "timeout", "failed", "weird"]) {
    const t = intentErrorText(code, "Names");
    assert.ok(t.length > 10 && !/^undefined/.test(t), code);
  }
  assert.match(intentErrorText("cancelled", "Names"), /Nothing was published/);
});

test("on-chain pages over Basecamp's 65,536-character intent string limit are refused plainly", () => {
  assert.equal(INTENT_MAX_STRING_CHARS, 65536);
  assert.equal(onChainPageIntentProblem("x".repeat(65536)), "");
  assert.match(onChainPageIntentProblem("x".repeat(65537)), /at most 65536 characters to Names/);
});

test("Main.qml: every names.* lookup passes the network gate; publish reads the 0.4 envelope", () => {
  assert.equal(NAMES_MODULE, "names");
  assert.ok(metadata.dependencies.some((d) => d.name === NAMES_MODULE), "the app depends on the module it calls");
  const callNames = mainQml.slice(mainQml.indexOf("function callNamesWithRetry"), mainQml.indexOf("// ── Network profile (0.5.0)"));
  assert.match(callNames, /ensureLookupNetwork\(/);
  assert.doesNotMatch(callNames, /runPendingResolve\(\)\s*\n\s*}\s*$/, "no ungated call");
  // The only direct names.* calls: the gated resolve/page path and the get_config check. The one other direct call
  // is game sound (callGameAudio, the game_audio core module), which never reaches names.
  const direct = [...mainQml.matchAll(/callModuleAsync\(([^,]+),/g)].map((m) => m[1].trim());
  assert.deepEqual(direct.sort(), ["Logic.GAME_AUDIO_MODULE", "Logic.NAMES_MODULE", "moduleName"]);
  assert.doesNotMatch(mainQml, /callModuleAsync\("names"/);
  assert.match(mainQml, /logos\.request\("names\.publish_site", intentParams, function\(a, b, c\) \{\s*var res = Logic\.intentResult\(a, b, c\)/);
  assert.match(mainQml, /Logic\.onChainPageIntentProblem\(pubHtml\)/);
});

test("Basecamp 0.4: no package_manager / package_downloader calls; uses and provides are objects", () => {
  const qmlDir = path.join(here, "qml");
  // every file, subfolders included (qml/game/ holds the game player)
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
  for (const f of walk(qmlDir)) {
    const text = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(text, /package_manager|package_downloader/, path.relative(qmlDir, f));
  }
  for (const key of ["uses", "provides"]) {
    assert.ok(Array.isArray(metadata[key]) && metadata[key].length > 0, key);
    for (const entry of metadata[key]) assert.equal(typeof entry, "object", `${key} entries must be objects (a bare string is ignored)`);
  }
});
