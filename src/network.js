// The network LNS names are looked up on: one profile in the format of the Names repo's
// networks/*.json (name, rpc, lez_version, channel_id, zone_id, programs.registry).
//
// Built in: ../networks/*.json (the Basecamp core embeds copies of the same files). A file
// ~/.config/lns-browser/networks/<name>.json replaces the built-in profile of that name, or adds
// a new one, without a rebuild. `--network <name>` (or LNS_BROWSER_NETWORK) picks one; the default
// is networks/index.json's. `--sequencer` / `--registry` still override the profile's values.

import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const BUILT_IN_DIR = fileURLToPath(new URL("../networks/", import.meta.url));
export const USER_DIR = join(homedir(), ".config", "lns-browser", "networks");
const MAX_PROFILE_BYTES = 16 * 1024;
const MAX_USER_PROFILES = 32;

const PROGRAM_ID_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const NAME_RE = /^(?!-)[a-z0-9-]{1,48}(?<!-)$/;

export function isProgramId(text) {
  return PROGRAM_ID_RE.test(String(text || ""));
}

function isAllowedRpc(url) {
  const lower = String(url || "").toLowerCase();
  if (/\s|@/.test(lower)) return false;
  if (lower.startsWith("https://")) {
    const rest = lower.slice(8);
    return rest.length > 0 && !rest.startsWith("/");
  }
  return ["http://127.0.0.1", "http://localhost"].some((p) => {
    if (!lower.startsWith(p)) return false;
    const rest = lower.slice(p.length);
    return rest === "" || rest.startsWith(":") || rest.startsWith("/");
  });
}

/** At most this many lez-chunk program ids are read from `programs.lez_chunk`. */
export const MAX_LEZ_CHUNK_PROGRAMS = 8;

/**
 * `programs.lez_chunk`: the accepted lez-chunk program ids, as a list (older profiles: one
 * string). Blanks are skipped and duplicates dropped; anything else that isn't a program id throws.
 */
function parseLezChunkPrograms(value, source) {
  const bad = () =>
    new Error(
      `programs.lez_chunk in the network profile ${source} isn't a program id (base58, 32 to 44 characters) or a list of them`,
    );
  let items;
  if (value === undefined || value === null) items = [];
  else if (typeof value === "string") items = [value];
  else if (Array.isArray(value)) items = value;
  else throw bad();
  if (items.length > MAX_LEZ_CHUNK_PROGRAMS) {
    throw new Error(
      `programs.lez_chunk in the network profile ${source} lists more than ${MAX_LEZ_CHUNK_PROGRAMS} programs`,
    );
  }
  const out = [];
  for (const item of items) {
    if (typeof item !== "string") throw bad();
    const id = item.trim();
    if (!id) continue;
    if (!isProgramId(id)) throw bad();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** A profile from its JSON text; throws a plain Error naming `source` when it doesn't read. */
export function parseProfile(text, source) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`the network profile ${source} isn't JSON`);
  }
  const textOf = (v) => (typeof v === "string" ? v.trim() : "");
  const name = textOf(json?.name);
  if (!NAME_RE.test(name)) {
    throw new Error(`the network profile ${source} needs a name of lowercase letters, digits and dashes`);
  }
  const rpc = textOf(json.rpc);
  if (!isAllowedRpc(rpc)) {
    throw new Error(
      `rpc in the network profile ${source} must start with https:// (or http://127.0.0.1 / http://localhost)`,
    );
  }
  const zoneId = textOf(json.zone_id).replace(/^0x/, "").toLowerCase();
  if (zoneId && !HEX64_RE.test(zoneId)) {
    throw new Error(`zone_id in the network profile ${source} isn't 64 hex characters`);
  }
  const channelId = textOf(json.channel_id).replace(/^0x/, "").toLowerCase();
  if (channelId && !HEX64_RE.test(channelId)) {
    throw new Error(`channel_id in the network profile ${source} isn't 64 hex characters`);
  }
  const registry = textOf(json.programs?.registry);
  if (registry && !isProgramId(registry)) {
    throw new Error(
      `programs.registry in the network profile ${source} isn't a program id (base58, 32 to 44 characters)`,
    );
  }
  const lezChunk = parseLezChunkPrograms(json.programs?.lez_chunk, source);
  return {
    name,
    label: textOf(json.label) || name,
    lezVersion: textOf(json.lez_version),
    rpc,
    channelId,
    zoneId,
    registry,
    lezChunk,
    source,
  };
}

/** Plain words for a profile with no registry, or "" when names can be looked up on it. */
export function profileProblem(profile) {
  if (profile.registry) return "";
  return (
    `${profile.label} has no Names registry set yet, so lns:// names can't be looked up on it. ` +
    `Pick another network (--network), pass --registry <program id>, or put the registry's program id in ` +
    `${join(USER_DIR, profile.name + ".json")}.`
  );
}

function readBuiltIn(dir) {
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  const profiles = index.networks.map((name) => ({
    ...parseProfile(readFileSync(join(dir, `${name}.json`), "utf8"), `${name} (built in)`),
    source: "built in",
  }));
  return { defaultName: index.default, profiles };
}

/**
 * Every profile: the built-in ones, each replaced by a user file of the same name, then the user's
 * other profiles. Files that don't read are listed in `skipped`.
 */
export function listNetworks({ builtInDir = BUILT_IN_DIR, userDir = USER_DIR } = {}) {
  const { defaultName, profiles } = readBuiltIn(builtInDir);
  const skipped = [];
  let files = [];
  try {
    files = readdirSync(userDir).filter((f) => f.endsWith(".json")).sort().slice(0, MAX_USER_PROFILES);
  } catch {
    files = [];
  }
  for (const file of files) {
    const path = join(userDir, file);
    const stem = file.slice(0, -5);
    try {
      const st = lstatSync(path);
      if (!st.isFile()) throw new Error(`${path}: not a regular file`);
      if (st.size > MAX_PROFILE_BYTES) throw new Error(`${path}: larger than 16 KB`);
      const p = parseProfile(readFileSync(path, "utf8"), path);
      if (p.name !== stem) throw new Error(`${path}: its name is ${p.name}, not ${stem}`);
      const at = profiles.findIndex((known) => known.name === p.name);
      if (at >= 0) profiles[at] = p;
      else profiles.push(p);
    } catch (err) {
      skipped.push(err.message);
    }
  }
  return { defaultName, profiles, skipped };
}

/** The profile called `name` (empty: the default). An unknown name is an error. */
export function selectNetwork(name, options = {}) {
  const { defaultName, profiles } = listNetworks(options);
  const wanted = String(name || "").trim() || defaultName;
  const found = profiles.find((p) => p.name === wanted);
  if (!found) {
    throw new Error(`There is no network called ${wanted}. Known: ${profiles.map((p) => p.name).join(", ")}.`);
  }
  return found;
}

/** Refuses a lookup on a network with no registry, in plain words, before anything is fetched. */
export function assertRegistry(registry, networkLabel = "this network") {
  if (!String(registry || "").trim()) {
    throw new Error(
      `${networkLabel} has no Names registry set yet, so no name was looked up. ` +
        `Pick another network (--network) or pass --registry <program id>.`,
    );
  }
}

const zoneChecks = new Map();

/**
 * When the profile pins a zone, checks the RPC's `getZoneId` names the same one before any read
 * (a different zone is a different chain). Remembered per (rpc, zone) for this process.
 */
export async function assertZone(rpcUrl, zoneId, fetchImpl = fetch) {
  const zone = String(zoneId || "").toLowerCase();
  if (!zone) return;
  const key = `${rpcUrl}\n${zone}`;
  if (zoneChecks.get(key) === true) return;
  let answered;
  try {
    const res = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getZoneId", params: [] }),
    });
    const data = await res.json();
    answered = typeof data?.result === "string" ? data.result.toLowerCase().replace(/^0x/, "") : "";
  } catch (err) {
    throw new Error(`Could not ask ${rpcUrl} which zone it serves (${err.message}), so no name was looked up.`);
  }
  if (!answered) {
    throw new Error(`${rpcUrl} does not say which zone it serves, but this network expects zone ${zone.slice(0, 8)}…, so no name was looked up.`);
  }
  if (answered !== zone) {
    throw new Error(
      `${rpcUrl} serves zone ${answered.slice(0, 8)}…, not ${zone.slice(0, 8)}… as this network's profile says, so no name was looked up.`,
    );
  }
  zoneChecks.set(key, true);
}
