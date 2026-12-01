#!/usr/bin/env node
// CLI for lns-browser:
//   lns-browser serve    [--port 7777] [--network NAME] [--sequencer URL] [--registry ID] [--storage URL]
//   lns-browser publish  <file-or-dir> [--name <lns-name>] [--title <title>] [--storage URL]
//   lns-browser resolve  <lns-url>     [--network NAME] [--sequencer URL] [--registry ID]
//   lns-browser networks

import { DEFAULT_CONFIG, parseLnsUrl, resolveName } from "./lns.js";
import { USER_DIR, assertZone, listNetworks, profileProblem, selectNetwork } from "./network.js";
import { StorageClient } from "./storage.js";
import { buildNamesProfileCommand, publishPath } from "./manifest.js";
import { createBrowserServer } from "./server.js";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function usage() {
  console.log(`lns-browser — LNS + Logos Storage CID Web Browser & Publisher

Usage:
  lns-browser serve    [--port 7777] [--network NAME] [--sequencer URL] [--registry ID] [--storage URL]
  lns-browser publish  <file-or-dir> [--name NAME] [--title TITLE] [--storage URL]
  lns-browser resolve  <lns-url>     [--network NAME] [--sequencer URL] [--registry ID]
  lns-browser networks

Defaults (network ${DEFAULT_CONFIG.network}, from networks/index.json):
  --sequencer ${DEFAULT_CONFIG.sequencer}
  --registry  ${DEFAULT_CONFIG.registry || "(none)"}
  --storage   ${DEFAULT_CONFIG.storageApi || "(not set — pass a real Logos Storage API URL; port 8080 is Logos Blockchain)"}
Your own profiles: ${USER_DIR}/<name>.json (replaces the built-in profile of that name).`);
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const cmd = positional[0] || "serve";

/** The network for this command: --network (or LNS_BROWSER_NETWORK), with --sequencer / --registry over it. */
function commandNetwork() {
  const wanted = typeof flags.network === "string" ? flags.network : process.env.LNS_BROWSER_NETWORK || "";
  let profile;
  try {
    profile = selectNetwork(wanted);
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
  const sequencer = typeof flags.sequencer === "string" ? flags.sequencer : profile.rpc;
  const registry = typeof flags.registry === "string" ? flags.registry : profile.registry;
  if (!registry) {
    console.error(`error: ${profileProblem(profile)}`);
    process.exit(1);
  }
  return { profile, sequencer, registry };
}

if (cmd === "help" || flags.help) {
  usage();
  process.exit(0);
}

if (cmd === "serve") {
  const port = Number(flags.port ?? 7777);
  const net = commandNetwork();
  const instance = createBrowserServer({
    port,
    sequencer: net.sequencer,
    registry: net.registry,
    network: net.profile.name,
    networkLabel: net.profile.label,
    zoneId: net.profile.zoneId,
    storageApi: flags.storage || DEFAULT_CONFIG.storageApi,
  });
  const addr = await instance.listen(port);
  console.log(`LNS Browser listening on ${addr.url}`);
  console.log(`  Network:   ${net.profile.label} (${net.profile.name}, ${net.profile.source})`);
  console.log(`  Sequencer: ${instance.config.sequencer}`);
  console.log(`  Registry:  ${instance.config.registry}`);
  console.log(`  Storage:   ${instance.config.storageApi || "(not configured — set in Settings or pass --storage URL)"}`);
} else if (cmd === "publish") {
  const target = positional[1];
  if (!target) {
    console.error("error: specify a file or directory to publish");
    process.exit(1);
  }
  const storageUrl = flags.storage || DEFAULT_CONFIG.storageApi;
  if (!storageUrl) {
    console.error("error: pass --storage <URL> (or set LOGOS_STORAGE_API) pointing to a real Logos Storage node. Note: port 8080 is Logos Blockchain, not Storage.");
    process.exit(1);
  }
  const storage = new StorageClient(storageUrl);
  const result = await publishPath(storage, target, {
    title: typeof flags.title === "string" ? flags.title : null,
  });
  const command = buildNamesProfileCommand(typeof flags.name === "string" ? flags.name : "", result);
  console.log(JSON.stringify({ ...result, cidUrl: `cid://${result.rootCid}`, namesCommand: command }, null, 2));
  console.error(`\nTo bind this CID on-chain to your LNS name:\n  ${command}`);
} else if (cmd === "resolve") {
  const raw = positional[1];
  if (!raw) {
    console.error("error: specify an LNS name or URL (e.g. lns://jef)");
    process.exit(1);
  }
  const parsed = parseLnsUrl(raw);
  if (parsed.kind !== "lns") {
    console.log(JSON.stringify(parsed, null, 2));
    process.exit(0);
  }
  const net = commandNetwork();
  try {
    await assertZone(net.sequencer, net.profile.zoneId);
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
  const record = await resolveName(net.sequencer, net.registry, parsed.name);
  if (!record) {
    console.error(`not registered: lns://${parsed.name}`);
    process.exit(1);
  }
  console.log(JSON.stringify({ parsed, record }, null, 2));
} else if (cmd === "networks") {
  const { defaultName, profiles, skipped } = listNetworks();
  for (const p of profiles) {
    const mark = p.name === defaultName ? "*" : " ";
    console.log(`${mark} ${p.name.padEnd(18)} ${p.registry ? "ready     " : "no registry"} ${p.rpc}  (${p.source})`);
  }
  for (const s of skipped) console.error(`skipped: ${s}`);
} else {
  usage();
  process.exit(1);
}
