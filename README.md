# LNS Browser (`lns-browser`)

A local web browser, publisher, and Basecamp `ui_qml` app for **Logos Names (LNS)** + **Logos Storage CID** sites on **LEZ 0.4**, for **Basecamp 0.4.0**.

## How It Works

1. **Publish content to Logos Storage (CID)**:
   - Single HTML file → uploaded directly to your local Logos Storage node (`/api/storage/v1/data`).
   - Multi-file directory → each file is uploaded to get a child CID + SHA-256, and a v1 JSON site manifest (`kind: "lns-site-manifest"`) is uploaded as the root CID.
2. **Pin the CID on-chain in LNS**:
   - Stored in the name's encrypted on-chain profile using the existing LNS text keys:
     - `cid` — root Logos Storage CID
     - `cid.sha256` — SHA-256 hex digest of the root CID bytes (verified before rendering)
     - `cid.type` — `manifest` or `single`
   - Looked up on the network chosen in a **network profile** (see below); the default is the official LEZ v0.4.1 testnet (`lez-testnet`), `https://testnet.lez.logos.co/` with v8 registry `7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U`, zone `52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb`, and channel `0404040404040404040404040404040404040404040404040404040404040404`.
3. **Browse via LNS URLs**:
   - Type `lns://jef`, `jef.lez/about.html`, or `cid://<cid>` in the address bar.
   - The loopback gateway (`127.0.0.1`) resolves the LNS name privately (Argon2id + AES-GCM), streams bytes from your local Logos Storage node, verifies SHA-256, and renders the page inside a sandboxed `<iframe sandbox="allow-scripts">` with strict CSP (`connect-src 'none'`, `Referrer-Policy: no-referrer`) and Host-header DNS-rebinding protection.

## Quick Start

```bash
# Start the local LNS + CID web browser (opens on http://127.0.0.1:7777)
node src/cli.js serve

# Publish a multi-file site directory to your local Logos Storage node
node src/cli.js publish examples/demo-site --name jef --title "Demo Site"

# Resolve an LNS URL from the CLI (uses lez-testnet by default; pass --network nameswallet-test for the legacy test network)
node src/cli.js resolve lns://jef

# List the network profiles
node src/cli.js networks

# Run tests
npm test
```

## Network profiles

Names are looked up on one network, described by a profile in the format of the Names repo's
`networks/*.json`: `name`, `label`, `rpc`, `lez_version`, `channel_id`, `zone_id` and
`programs.registry`. The built-in ones are in [`networks/`](./networks/) (the Basecamp core embeds
copies in `basecamp-module/rust-lib/networks/`; a test checks they match):

| Profile | RPC | Registry | Zone | Channel |
| --- | --- | --- | --- | --- |
| `lez-testnet` (default) | `https://testnet.lez.logos.co/` | `7UDc3Bk…TB3U` (LNS v8) | `52a0e231…bcb` (LEZ v0.4.1, zone-bound signatures) | `04040404…0404` |
| `nameswallet-test` | `https://lez.nameswallet.app/` | `6Yxj5k8…N3gA` | none (LEZ 0.4.0, the sequencer doesn't sign zones) | `2da7f7df…5374` |

- **Override or add a network without a rebuild:** put `<name>.json` in `~/.config/lns-browser/networks/`;
  it replaces the built-in profile of that name or adds a new one. Basecamp: Settings shows the
  network in use and switches between them. CLI: `--network <name>` or `LNS_BROWSER_NETWORK`;
  `--sequencer` / `--registry` still override one command.
- **A profile with no registry is refused** with a plain message, before anything is fetched.
- **A pinned zone is checked** (localhost browser): the RPC's `getZoneId` must name the profile's
  zone, else nothing is looked up.
- **In Basecamp the lookup runs in the Names app** (`names.resolve` / `names.page`), on the network
  Names is set to. The browser asks Names which registry it reads (`names.get_config`) and refuses
  a lookup when it differs from the profile's, with a message saying to pick the same network in
  both. A Names that doesn't answer `get_config` is not checked.
- **The browser signs nothing.** Publishing hands off to Names through the `names.publish_site`
  intent; Names checks ownership, signs for its own network and zone, and asks for approval.

## Basecamp 0.4.0

- No `package_manager` / `package_downloader` calls (Basecamp 0.4.0 refuses them); `uses` and
  `provides` in `basecamp/metadata.json` are objects, as app-to-app intents require.
- `logos.request` answers with one envelope `{ok, data, error}` in 0.4.0; the browser reads that
  (and the older three-argument form) and shows the six error codes in plain words, so a cancelled
  publish is no longer reported as published. On-chain pages over 65,536 characters (Basecamp's
  limit for one intent string) are refused before the hand-off.
- Logos Storage module 3.1.0 (storage v0.6.0): every `storage_module` method the browser calls
  (`isRunning`, `peerId`, `network`, `loadConfigOrDefault`, `init`, `start`, `connect`,
  `downloadManifest`, `downloadChunks`, `downloadToUrl`, `downloadCancel`, `uploadInit`,
  `uploadUrl`, `uploadChunk`, `uploadFinalize`) and event keeps its name and arguments. Mix relays
  and DHT proxies are now found by Storage itself; the browser never set a Mix relay list. Storage
  #1556 (provider discovery drops providers on a 1-minute timeout) is not fixed in v0.6.0, so
  direct lookups can still be slow. Remove any patched `storage_module` override from Basecamp's
  user `modules/` folder before running 0.4.0.
- Packages are unsigned: Basecamp 0.4.0 warns when installing them.

## Files on LEZ (`lez-chunk`)

A name can also point directly to a file stored permanently in LEZ transactions via `lez-chunk` — no Logos Storage node is required:

```bash
names set-text <name> chunk <handle>
# Optional: use this one lez-chunk program id instead of the network profile's list
names set-text <name> chunk.program <program_id>
```

- `<handle>` is the 64-hex transaction hash of the file's `lez-chunk` manifest. The accepted programs are the list `programs.lez_chunk` in `networks/lez-testnet.json` (format 1 program `G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE` and format 2 program `Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb`). The manifest may go to any listed program; its pieces must go to the same one.
- Format 1 and format 2 files are read. Format 2 adds bigger pieces (up to 448 KiB) and optional zstd compression of the whole file (`encoding` 1); pieces and the Merkle root are over the stored bytes, the SHA-256 over the original file.
- `lns_browser_core` fetches the manifest and piece transactions via LEZ JSON-RPC (`getTransaction`), checks that every transaction is a public call to an accepted `lez-chunk` program, verifies every Merkle leaf and the Merkle root, decompresses zstd files with a hard cap of `original_size` (zip-bomb guard), checks the length and whole-file SHA-256, and caches the verified stored bytes on disk by Merkle root.
- Supported types: HTML (rendered through the same zero-JS LNS Static Profile v1 sanitizer, with `<img src="lezchunk:<handle>">` images), PNG/JPEG/GIF/WebP, SVG, `text/plain`, and a verified **Save to Downloads** card for any other MIME type.
- Browser limits: stored and original size `<= 8 MiB`, at most `128` pieces per page view, and at most `4` concurrent RPC calls. On any check failure, the browser displays **"This file failed its check on LEZ"** and renders zero file bytes.

- 0.7.0: the Map tab: Logos Map's own screen in a tab (toolbar map button, ⋯ → Map, or a place page's **Show on map**). It needs Logos Map 0.1.5 or later (otherwise the tab says to install or update it), asks LEZ only while its tab is in front, and opens a name's page in a tab. Posting a comment, a photo or a pin from it asks Names Wallet for approval as LNS Browser. The screen in `basecamp/qml/map` is copied from Logos Map by its `tools/for-browser.sh`: change it there, not here.
- 0.7.2: the Map tab has Logos Map 0.1.12's screen: a comment with a line break shows with the others, places and map blocks from strangers are checked and limited, and the names shown are those in view. It needs Logos Map 0.1.12 or later.
- 0.7.3: game sound at the sound device's own rate, up to 48 kHz, with game_audio 0.2.0 or later (it plays each sound at the device's rate, so the songs and effects keep their full range; before, they were made at 22,050 Hz). With game_audio 0.1.0 they stay at 22,050 Hz. The effects and the song are now made a little at a time, about 4 ms of work a frame, instead of a whole effect or song part in one frame.
- 0.7.4: game sound has three settings. `M` steps through them: music and sounds, sounds without music (the level's song stops, the coins, jumps and other effects still play), and all off; the setting is kept while LNS Browser stays open. Turning the music off also drops a song that is still being made, so it costs nothing while off, and turning it on again starts the level's song again.
- 0.7.5: the Map tab has Logos Map 0.1.19's screen: streets nobody has shared on the map come from OpenStreetMap, only after you say yes (OpenStreetMap's server then sees your IP address and the areas you look at); street names in English or as on the signs; sharing streets from the World map says what it costs; an event's web page has a button. It needs Logos Map 0.1.19 or later (otherwise the tab says to update it). Also, a game's win screen shows the time of the winning run alone, as the Finisher referee counts it (before, a run lost before a start-over was added in). Both packages name their publisher, `lns:nameswallet`, and the repository has a root `metadata.json` for the LEZ Program Registry's repository check; `lns_browser_core` is 0.4.12 for that change alone (no code change).
- 0.7.1: game sound in Basecamp: each level's song and the game's sound effects (coins, jumps, stomps, deaths, exits, the win), played through the game_audio module when it is installed (optional; without it games play silent, as before). M turns sound off and on; N is the render mode now.
- 0.6.9: the place page is in two columns when the window is wide: a card on the left with the small map, the title and flag, Open in Logos Map and the quick facts (coordinates, population, area, facts), and on the right the place's photo, large, then its text, sections, posts and photos. The map shows only the place names that fit without touching. Credits for the map and pictures are at the bottom. A narrow window shows one column, the card first.
- 0.6.8: a name with no site that Logos Map knows as a place shows its place page (when Logos Map is installed): its text, facts, pictures with their credits, the map with OpenStreetMap's credit, and what people posted; a photo from someone the map does not trust shows only after "Show the photo"; "Open in Logos Map" opens it there. A Finisher claim that is under way can be checked again ("Check my claim") and ends with the NFT's number; on a Retina screen the game scales in half steps; a narrow window keeps the address field usable.
- 0.6.7: every way out of a running game asks first (Back, Forward, Reload, Home, History, an address, a tab's x, Ctrl+W), and a second game in another tab no longer ends a paused run (its card says so; Play there is the choice). The Leave dialog starts on RESUME, its keys work after a click, and Esc resumes. The title covers the HUD and says plainly when a game has a Finisher NFT (the games on the referee's list) and what claiming needs. No PAUSED over the title or picker, the keys come back after another Basecamp app, the HUD's lives match the death banner, the game card is headed by the game's name, and storage start retries back off.
- 0.6.6: every game opens on a title screen (its name from the site's `# title`, the art credit from the pack's license lines, and the Finisher line for a game opened by name), then the character picker, which now takes clicks. Another Browser tab in front keeps the game paused and hidden, and it comes back when its tab does (before, the run was lost). The close button and Esc ask before ending a run or leaving an unclaimed win. One pause banner (P or a click plays on). The game card has no file jargon and one filled button. A name Names is still re-reading is asked again, so a re-pointed game opens its new version.
- 0.6.5: a game pauses when another Basecamp tab is in front (Basecamp's `isActiveTab`; 0.6.4's focus check missed tab switches). A claim that Logos Pioneers has started is never offered again, even when Pioneers answers before it ends. With an older Logos Pioneers, the finish screen says the claim needs 0.7.2 or later. Power-up tokens shine: their strip animates at the coins' pace.
- 0.6.4: the Finisher claim: a won v3 game shows a finish screen whose **Claim your Finisher NFT** button hands the recorded run to Logos Pioneers (see Games below). Lifts (platforms moving up and down) now carry the player and catch a player falling onto them: the game rules are `lns-sim/2`, and a run's replay names the rules it was played under. Picking up a power-up shows its name, how long it lasts and what it does for 2 s. Also: a site folder with no index page opens its `game.hpk`, or lists its files; the game stays open when a tab to its left closes or an address is refused, and closes with its own tab; Esc closes an open panel before the game; the game pauses while another app is in front; a level that failed to load says why again at its exit and is fetched again there; the game card has a Play button and Favorites and History use the game's title; the picture budget is checked while an art bundle is read.
- 0.6.3: a game's hazards draw their own art (a picture or an animated strip, once at the hazard's position); only a hazard with no picture, from a game made before hazards had art, keeps the translucent red box. Play is unchanged. The shared sound code (`score.mjs`) now renders a score exactly as the format says (8 ms release, the format's drum and voice levels); the Basecamp app reads scores but plays no sound.
- 0.6.2: the app reads every `lez-chunk` CID. Before, one in about 256 (those whose manifest transaction hash ends in `00`) was taken for a Logos Storage CID, so the site or file behind it would not open. A game's art bundles may not make the reader hash more than 8 MiB of pictures (pictures may share pixel data; before, a 1 MB bundle could make it hash gigabytes and freeze Basecamp).

## Games (`lns_browser` 0.6.1)

A name's site can hold a side-scroller game. LNS Browser plays it in its built-in player; nothing from the site runs.

- A game is data: one art file (`game.hpk`, tiles, sprites, characters) and one small file per level (`levels/<key>.hpk`). A level's exit names the next level, and the browser fetches that file from the same site listing when the player gets close, checked against the listing's SHA-256 like any other file. Packs of the HPK1 format are read by `basecamp/qml/game/hpk.mjs`, which refuses anything outside its limits.
- Art that grows (0.6.1, split v3): a game file (`game.hpk`) can list art bundles (`art/<first 16 hex of the sha256>.hpk`) that are only ever added, and each level imports its pictures by a hash of the picture itself. A new coin, character or trait ships as one new bundle; old level files keep working unchanged, and the remembered character pick stays with the game. Every bundle is checked against the full sha256 the game file lists, at most 64 bundles and 2 MiB of art in all. Games made for 0.6.0 play as before.
- Sound (0.6.1): a game may carry sound effects (`audio/effects/<name>`, up to 32 in the game file) and each level its own song, as small scores (`score.mjs` turns a score into sound; nothing in a game runs). The web player plays them: each level's song, a coin, a jump, a stomp, a death, an exit, a win; `M` steps through three settings: music and sounds, sounds without music, all off. In LNS Browser itself games stay silent for now: Basecamp gives apps no sound yet. A game without sounds is simply quiet.
- The engine (`sim.mjs`, `world.mjs`) and the drawing (`art.mjs`) are part of the browser: fixed 60 steps a second, integer maths, the same result on every machine (the tests replay recorded runs and compare a hash every few hundred steps).
- Opening a name whose folder index is a game file opens the player; so does a folder with no index page that holds a `game.hpk`. A folder with neither shows its files as links. Keys: ←/→ or A/D move, Space/↑/W jump, P pause, C characters (Space or Enter picks), R start over after a run, Esc close (an open panel first).
- Finisher claim (0.6.4): the player records every engine step of a run (`replay.mjs`, format `lns-game-replay/1` in [docs/GAME-REPLAY.md](docs/GAME-REPLAY.md)). When a v3 game opened from a root list in Logos Storage is won, a finish screen shows the time, chips, score and lives and a **Claim your Finisher NFT** button (or Enter). One press per run hands the replay to the app that provides `lez.game.finish` (Logos Pioneers), which stores it and has the referee replay it; the Browser keeps no wallet and stores nothing. Without that app the screen says "To claim, install or update Logos Pioneers (0.7.2 or later)". A replay over 256 KiB is not sent, and Basecamp hands at most 65,536 characters of one string to another app, so in Basecamp that is the real cap (a 10-level game is about 10–30 KB). `sim.mjs` carries its rules version (`RULES`, now `lns-sim/1`), pinned by a test to the file's SHA-256.
- Example: `lns://manings` (three levels, ten characters, The Manings art, CC0). The same game plays in any web browser at `https://manings.lnsweb.online/`: the gateway serves `web-game/player.mjs` over the same engine files.

## Basecamp App (`basecamp/` v0.5.2 + `basecamp-module/` v0.4.2)

- `lns_browser` (`ui_qml`) + `lns_browser_core` (Rust core module) built with `logos-module-builder`.
- Resolves `lns://` URLs via `names.resolve` (with automatic retry on `busy: true`) and on-chain `SetPage` HTML (`names.page`, ≤ 78 KB) on LEZ 0.4, gated by the network profile above.
- Uses Basecamp's built-in `storage_module` when installed (never defaults to port `8080`, which belongs to the Logos Blockchain node), routing all `int`/`bool`/`[tstr]` `storage_module` calls (`connect`, `downloadChunks`, `downloadToUrl`, `uploadUrl`, `uploadInit`) through `lns_browser_core` via `logos-rust-sdk` with real Rust types, plus a local **Storage peers** setting (`~/.config/lns-browser/config.json`) as a workaround for upstream Logos Storage discovery (#1556). When no Storage module is installed, says so plainly and defaults Publish to **On-Chain HTML (≤ 78 KB)**.
- Renders pages natively with zero JS and zero external subresources: safe colors, **SVG-as-Canvas** (`Canvas` + structured ops, zero QtSvg dependency), click-to-confirm `https://` links (**Open in Browser** via `lns_browser_core.open_external_url` + **Copy Link**).
- Publishes via Basecamp's `names.publish_site` intent so Names verifies ownership and asks for a single-click approval before signing.
- Includes a zero-dependency WYSIWYG Site Builder at `http://127.0.0.1:7777/editor` (`src/ui/editor.html`) and AI agent authoring guide in [`AGENT.md`](./AGENT.md).
