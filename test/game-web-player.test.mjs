// The web game player (web-game/player.mjs, served by the gateway) in node, over a stand-in page, canvas and
// Web Audio. The player files are staged flat in a temp folder, as the gateway serves them, and play the
// embedded v3 fixtures (test/qml-game/testsplit3.mjs):
//   1. the golden run replays the same through the player, over the page's pinned file addresses;
//   2. a republish never mixes versions: a file whose pinned address is gone is read by path and must match;
//   3. a passing gateway error (502/503/504, no answer) is tried again; when it stays, the game "could not load";
//   4. sound: effects as the format renders them, and only while sound is live.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL, fileURLToPath } from "node:url"
import * as T3 from "./qml-game/testsplit3.mjs"
import { qmlScript } from "./qml-game/scripts.mjs"
import { SPLIT_GOLDEN } from "./qml-game/golden-split.mjs"
import { withSounds } from "./game-helpers.mjs"

const here = fileURLToPath(new URL(".", import.meta.url))
const sha = (b) => createHash("sha256").update(b).digest("hex")
const stage = mkdtempSync(join(tmpdir(), "lns-web-player-"))
copyFileSync(join(here, "..", "web-game", "player.mjs"), join(stage, "player.mjs"))
for (const f of ["sim", "hpk", "art", "world", "score"]) copyFileSync(join(here, "..", "basecamp", "qml", "game", f + ".mjs"), join(stage, f + ".mjs"))
process.on("exit", () => rmSync(stage, { recursive: true, force: true }))

const realSetTimeout = globalThis.setTimeout
let loads = 0

/**
 * A fresh player over a stand-in page. files: { "/path": bytes } served by path; pinned: data-files;
 * route(url, n) -> undefined (serve normally) | a status number | bytes, n counting requests for that url.
 */
async function startPlayer({ files, pinned = null, route = null, rate = 48000, buttons = [], oldSafari = false, brokenAudio = false, title = "" }) {
  const log = { fetches: [], sources: [], gains: [], texts: [] }
  const listeners = {}, docListeners = {}, counts = {}
  const ctx2d = () => new Proxy({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), measureText: (s) => ({ width: String(s).length * 6 }), fillText: (s) => { log.texts.push(String(s)); if (log.texts.length > 400) log.texts.shift() } },
    { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true } })
  // the page's touch buttons (data-key), each with its pointer listeners
  const btns = {}
  for (const code of buttons) {
    const on = {}
    btns[code] = { dataset: { key: code }, classList: { add() {}, remove() {} }, setPointerCapture() {}, addEventListener: (n, f) => { on[n] = f },
      tap: () => { for (const n of ["pointerdown", "pointerup"]) on[n]({ pointerId: 1, preventDefault() {} }) } }
  }
  const canvas = () => ({ width: 0, height: 0, style: {}, getContext: ctx2d, on: {}, addEventListener(n, f) { this.on[n] = f } })
  const dataset = { art: "/game.hpk" }
  if (pinned) dataset.files = JSON.stringify(pinned)
  if (title) dataset.title = title
  dataset.name = "manings"
  const els = { "lns-game": { dataset, children: [], getBoundingClientRect: () => ({ width: 960 }) }, "lns-game-screen": canvas(), "lns-game-status": { textContent: "" } }
  const store = {}
  globalThis.window = globalThis
  globalThis.devicePixelRatio = 1
  globalThis.matchMedia = () => ({ matches: false })
  globalThis.innerHeight = 800
  globalThis.addEventListener = (n, f) => { (listeners[n] = listeners[n] || []).push(f) }
  globalThis.document = { hasFocus: () => true, getElementById: (id) => els[id], createElement: () => canvas(), querySelectorAll: () => Object.values(btns), addEventListener: (n, f) => { (docListeners[n] = docListeners[n] || []).push(f) }, visibilityState: "visible" }
  globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) } }
  globalThis.__raf = []
  globalThis.requestAnimationFrame = (cb) => { globalThis.__raf.push(cb) }
  globalThis.setTimeout = (f, ms) => realSetTimeout(f, Math.min(ms || 0, 2)) // retries without the wait
  const reply = (b) => ({ ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) })
  globalThis.fetch = async (url) => {
    log.fetches.push(url)
    counts[url] = (counts[url] || 0) + 1
    let r = route ? route(url, counts[url]) : undefined
    if (r && typeof r.then === "function") r = await r // a fetch that answers when the test lets it
    if (r === "throw") throw new TypeError("Failed to fetch")
    if (typeof r === "number") return { ok: false, status: r, arrayBuffer: async () => new ArrayBuffer(0) }
    if (r instanceof Uint8Array) return reply(r)
    if (Object.prototype.hasOwnProperty.call(files, url)) return reply(files[url])
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }
  }
  class AudioCtx {
    constructor() { this.sampleRate = rate; this.state = "running"; this.destination = {}; this.currentTime = 0 }
    createGain() { const gn = { gain: { value: 1 }, connect() {}, disconnect() {} }; log.gains.push(gn); return gn }
    createBuffer(ch, len, r) {
      if (!(len > 0)) throw new Error("createBuffer length " + len)
      const d = new Float32Array(len), b = { numberOfChannels: ch, length: len, sampleRate: r, getChannelData: () => d }
      if (!oldSafari) b.copyToChannel = (x) => d.set(x) // Safari before 14.1 has no copyToChannel
      return b
    }
    createBufferSource() { if (brokenAudio) throw new Error("audio broke"); const s = { buffer: null, loop: false, connect() {}, disconnect() {}, addEventListener(n, f) { s["on" + n] = f }, start() { s.started = true; log.sources.push(s) }, stop() { s.stopped = true } }; return s }
    resume() { this.state = "running"; return Promise.resolve() }
  }
  globalThis.AudioContext = AudioCtx
  await import(pathToFileURL(join(stage, "player.mjs")).href + "?load=" + (++loads))
  let t = 0
  const frames = (n) => { for (let i = 0; i < n; i++) { t += 1000 / 60; const q = globalThis.__raf; globalThis.__raf = []; for (const cb of q) cb(t) } }
  const key = (type, code) => { for (const f of listeners[type] || []) f({ code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} }) }
  const game = globalThis.lnsGame
  // until it has loaded or failed
  for (let i = 0; i < 400 && !game.state().loaded && !game.state().error; i++) { await new Promise((r) => realSetTimeout(r, 2)); frames(1) }
  return { game, log, frames, key, els, store, docListeners, btns }
}

/** The fixture's files by path ("/game.hpk", ...), and the page's pinned map for them (`/_imm/<sha256>/<name>`). */
function site(fixture) {
  const f = T3.fixtureFiles(fixture), files = {}, pinned = {}, imm = {}
  for (const rel of Object.keys(f)) {
    files["/" + rel] = f[rel]
    const h = sha(f[rel]), url = "/_imm/" + h + "/" + rel.slice(rel.lastIndexOf("/") + 1)
    pinned[rel] = { url, sha256: h }
    imm[url] = f[rel]
  }
  return { files, pinned, imm, all: Object.assign({}, files, imm) }
}

test("1. the golden run replays the same through the web player, every file read by its pinned address", async () => {
  const s = site("ok")
  const { game, log } = await startPlayer({ files: s.all, pinned: s.pinned })
  assert.equal(game.state().error, "")
  const r = await game.replay(qmlScript().inputs)
  const last = SPLIT_GOLDEN.checkpoints[SPLIT_GOLDEN.checkpoints.length - 1]
  assert.equal(r.level + " " + r.hash, last.hash)
  assert.deepEqual([r.level, r.status, r.score], [SPLIT_GOLDEN.key, SPLIT_GOLDEN.status, SPLIT_GOLDEN.score])
  assert.ok(log.fetches.length >= 5)
  assert.ok(log.fetches.every((u) => u.startsWith("/_imm/")), "nothing by path: " + log.fetches.join(" "))
  game.resume()
})

test("1b. a page without pinned files (an older gateway) reads by path, as before", async () => {
  const s = site("ok")
  const { game, log } = await startPlayer({ files: s.files })
  const r = await game.replay(qmlScript().inputs)
  assert.deepEqual([r.level, r.status, r.score], [SPLIT_GOLDEN.key, SPLIT_GOLDEN.status, SPLIT_GOLDEN.score])
  assert.ok(log.fetches.every((u) => !u.startsWith("/_imm/")))
})

test("2. a republish: a file whose pinned address is gone is read by path, and only the same bytes are taken", async () => {
  const s = site("ok")
  // the pinned address of swamp-1 is gone (past the gateway's grace window); its path still has the same file
  const gone = s.pinned["levels/swamp-1.hpk"].url
  const a = await startPlayer({ files: s.all, pinned: s.pinned, route: (u) => (u === gone ? 404 : undefined) })
  assert.equal(a.game.state().error, "")
  assert.ok(a.log.fetches.includes("/levels/swamp-1.hpk"), "fell back to the path")
  // now the path holds a NEW swamp-1 (another version of the game): it is not mixed in
  const other = s.files["/levels/swamp-1.hpk"].slice()
  other[other.length - 1] ^= 1
  const b = await startPlayer({ files: Object.assign({}, s.all, { "/levels/swamp-1.hpk": other }), pinned: s.pinned, route: (u) => (u === gone ? 404 : undefined) })
  assert.match(b.game.state().error, /could not start/)
  assert.match(b.game.state().error, /published again since this page loaded: reload the page/)
  assert.doesNotMatch(b.game.state().error, /refused/)
  // a pinned address that answers with other bytes is refused the same way
  const c = await startPlayer({ files: s.all, pinned: s.pinned, route: (u) => (u === s.pinned["game.hpk"].url ? other : undefined) })
  assert.match(c.game.state().error, /^The game file could not load: the game was published again/)
})

test("3. a passing gateway error is tried again; one that stays says 'could not load', not 'refused'", async () => {
  const s = site("ok")
  const art = s.pinned["art/5949f7c5c5b45e1d.hpk"].url
  // 503, 504, no answer, then the bundle: the game plays
  const seq = [503, 504, "throw"]
  const a = await startPlayer({ files: s.all, pinned: s.pinned, route: (u, n) => (u === art && n <= seq.length ? seq[n - 1] : undefined) })
  assert.equal(a.game.state().error, "")
  assert.equal(a.game.state().loaded, true)
  assert.equal(a.log.fetches.filter((u) => u === art).length, 4)
  // a bundle that keeps answering 502: four tries, then "could not load"
  const b = await startPlayer({ files: s.all, pinned: s.pinned, route: (u) => (u === art ? 502 : undefined) })
  assert.equal(b.log.fetches.filter((u) => u === art).length, 4)
  assert.match(b.game.state().error, /^This game could not load: art\/5949f7c5c5b45e1d\.hpk could not load: the gateway answered 502 \(tried 4 times\)/)
  // a refusal that is not passing (403) is not tried again
  const c = await startPlayer({ files: s.all, pinned: s.pinned, route: (u) => (u === art ? 403 : undefined) })
  assert.equal(c.log.fetches.filter((u) => u === art).length, 1)
  assert.match(c.game.state().error, /^This game could not load: .*403/)
  // a level: retried too, then the exit to it goes inert with a notice
  const lab = s.pinned["levels/lab-1.hpk"].url
  const d = await startPlayer({ files: s.all, pinned: s.pinned, route: (u, n) => (u === lab && n <= 2 ? 503 : undefined) })
  const r = await d.game.replay(qmlScript().inputs)
  assert.deepEqual([r.level, r.status, r.score], [SPLIT_GOLDEN.key, SPLIT_GOLDEN.status, SPLIT_GOLDEN.score], "the level arrived on the third try")
  // a bad bundle (wrong bytes for its listed hash) is still refused
  const bad = s.files["/art/5949f7c5c5b45e1d.hpk"].slice()
  bad[100] ^= 1
  const e = await startPlayer({ files: Object.assign({}, s.files, { "/art/5949f7c5c5b45e1d.hpk": bad }) })
  assert.match(e.game.state().error, /^This game was refused: /)
})

const effect = (name, score) => ({ name: "audio/effects/" + name, kind: 1, data: new TextEncoder().encode(JSON.stringify(score)) })
const JUMP = { bpm: 300, bars: 1, voices: [[72, "0_.." + ".".repeat(12), 2, 0.3]] }
/** The "ok" fixture by path, its game file carrying these effects. */
function soundSite(effects) {
  const s = site("ok")
  s.files["/game.hpk"] = withSounds(s.files["/game.hpk"], effects)
  return s.files
}
/** Frames until the song for now plays (a song renders within a wall-clock budget a frame, so count frames, not time). */
function untilPlaying(pl, max = 2000) {
  for (let i = 0; i < max; i++) { if (pl.game.sound().playing) return true; pl.frames(1) }
  return pl.game.sound().playing
}
/** Past the title and the character screen (Space each), then one jump (sound starts on that first key). */
async function jumpOnce(pl) {
  if (pl.game.state().title) { pl.key("keydown", "Space"); pl.key("keyup", "Space") } // no frames: the song test counts them from the first key
  if (pl.game.state().selecting) { pl.key("keydown", "Space"); pl.key("keyup", "Space"); pl.frames(2) }
  pl.key("keydown", "Space"); pl.frames(3); pl.key("keyup", "Space"); pl.frames(3)
}

test("4a. an effect longer than 8 s is cut at 8 s with a fade, not dropped (W2)", async () => {
  // a 96-step sine at 30 bpm: 48 s
  const pl = await startPlayer({ files: soundSite([effect("sfx_jump", { bpm: 30, bars: 6, voices: [[60, "0" + "_".repeat(95), 3, 0.5]] })]) })
  await jumpOnce(pl)
  assert.deepEqual(pl.game.sound().effects, ["sfx_jump"])
  const src = pl.log.sources.find((x) => !x.loop)
  assert.equal(src.buffer.length, 8 * 48000)
  const d = src.buffer.getChannelData(0)
  assert.ok(Math.abs(d[d.length - 1]) < 1e-3 && Math.abs(d[d.length - 1000]) > 0.05, "faded at the cut, sounding before it")
  // a short effect: trimmed after its last sound (the format's bar, then trailing silence), as before
  const pl2 = await startPlayer({ files: soundSite([effect("sfx_jump", JUMP)]) })
  await jumpOnce(pl2)
  const b = pl2.log.sources.find((x) => !x.loop).buffer
  assert.ok(b.length > 0.01 * 48000 && b.length < 0.2 * 48000, "length " + b.length)
})


test("4b. a song renders a slice per frame, starts once whole, and only the last two songs are kept (W3)", async () => {
  const pl = await startPlayer({ files: site("ok").files })
  await jumpOnce(pl) // sound starts: swamp-1's song (9.6 s) begins rendering
  const loops = () => pl.log.sources.filter((x) => x.loop && !x.stopped).length
  assert.equal(pl.game.sound().song.endsWith(":283"), true)
  assert.equal(pl.game.sound().playing, false, "a 9.6 s song is not made in one frame (at most 48000 samples a frame)")
  assert.equal(untilPlaying(pl), true)
  assert.equal(loops(), 1)
  const inputs = qmlScript().inputs
  const at = async (n) => { await pl.game.replay(inputs.slice(0, n)); pl.frames(1); untilPlaying(pl) } // a frame first: the song switches in a frame
  await at(700) // lab-1
  assert.equal(pl.game.state().level, "lab-1")
  assert.equal(pl.game.sound().playing, true)
  assert.equal(loops(), 1, "one song at a time")
  assert.equal(pl.game.sound().kept.length, 2)
  await at(1300) // sewers-1
  assert.equal(pl.game.state().level, "sewers-1")
  assert.equal(pl.game.sound().playing, true)
  assert.deepEqual(pl.game.sound().kept, ["1:283", "2:283"], "swamp-1's song was let go")
  await pl.game.replay(inputs.slice(0, 400)) // back in swamp-1: rendered again
  pl.frames(2)
  assert.equal(pl.game.state().level, "swamp-1")
  assert.equal(pl.game.sound().playing, false)
  assert.equal(untilPlaying(pl), true)
  assert.equal(pl.game.sound().kept.length, 2)
})

test("4c. M, pause and hiding the page stop the effects already sounding; a hidden page drops the queued ones (W4, W9)", async () => {
  const files = soundSite([effect("sfx_jump", JUMP)])
  const sounding = (pl) => pl.log.sources.filter((x) => !x.loop && !x.stopped).length
  const show = (pl, v) => { globalThis.document.visibilityState = v; for (const f of pl.docListeners.visibilitychange || []) f() }
  // pause
  const a = await startPlayer({ files })
  await jumpOnce(a)
  assert.equal(sounding(a), 1)
  a.key("keydown", "KeyP"); a.key("keyup", "KeyP")
  assert.equal(sounding(a), 0, "pause stops it")
  // M
  const b = await startPlayer({ files })
  await jumpOnce(b)
  assert.equal(sounding(b), 1)
  b.key("keydown", "KeyM"); b.key("keyup", "KeyM") // music off: the effects go on
  b.key("keydown", "KeyM"); b.key("keyup", "KeyM")
  assert.equal(b.game.sound().on, false)
  assert.equal(sounding(b), 0, "M stops it")
  // hiding the page, also for an effect queued in the last frame before (W9)
  const c = await startPlayer({ files })
  await jumpOnce(c)
  show(c, "hidden")
  assert.equal(sounding(c), 0, "hiding stops it")
  show(c, "visible")
  c.frames(10) // land again
  c.key("keydown", "Space"); c.frames(1) // the jump's step: its effect is queued for the next frame
  const before = c.game.sound().effects.length
  show(c, "hidden"); show(c, "visible")
  c.key("keyup", "Space"); c.frames(3)
  assert.equal(c.game.sound().effects.length, before, "the effect queued before the page was hidden does not play on return")
  c.frames(20)
  c.key("keydown", "Space"); c.frames(3); c.key("keyup", "Space")
  assert.equal(c.game.sound().effects.length, before + 1, "the next jump sounds")
})

test("4d. a step held at an exit plays its teleport when the crossing happens, and never if the level fails (W8)", async () => {
  const files = soundSite([effect("sfx_target_teleport", JUMP), effect("sfx_coin", JUMP)])
  const inputs = qmlScript().inputs.slice(0, 539) // the 539th step crosses from swamp-1 into lab-1
  for (const answer of ["bytes", 404]) {
    let open = null
    const gate = new Promise((r) => { open = r })
    const pl = await startPlayer({ files, route: (u) => (u === "/levels/lab-1.hpk" ? gate.then(() => (answer === 404 ? 404 : undefined)) : undefined) })
    await jumpOnce(pl)
    let during = null
    const watch = () => {
      if (pl.game.state().loading !== "lab-1") { realSetTimeout(watch, 1); return }
      pl.frames(1) // a frame while the step is held: what has played by now
      during = pl.game.sound().effects.slice()
      open()
    }
    watch()
    const r = await pl.game.replay(inputs)
    pl.frames(2)
    assert.ok(during, "the step was held for lab-1")
    assert.ok(!during.includes("sfx_target_teleport"), answer + ": no teleport while the step waits")
    const after = pl.game.sound().effects
    if (answer === "bytes") {
      assert.equal(r.level, "lab-1")
      assert.equal(after.filter((x) => x === "sfx_target_teleport").length, 1, "one teleport, at the crossing")
    } else {
      assert.equal(r.level, "swamp-1", "the exit went inert: no crossing")
      assert.ok(!after.includes("sfx_target_teleport"), "no teleport for a crossing that never happened")
      assert.match(pl.game.state().notice, /Could not load lab-1/)
    }
  }
})

test("4e. M before any other key starts sound (not off), its notice has its own slot, on the character screen too (W10, W12, W5)", async () => {
  const files = soundSite([effect("sfx_jump", JUMP)])
  const a = await startPlayer({ files })
  assert.deepEqual([a.game.sound().on, a.game.sound().started], [true, false], "on, not started")
  a.key("keydown", "KeyM"); a.key("keyup", "KeyM")
  assert.deepEqual([a.game.sound().on, a.game.sound().started], [true, true], "M started it")
  assert.notEqual(a.store["lns-game-music"], "0", "and did not remember it as off")
  assert.equal(a.game.state().soundNotice, "MUSIC AND SOUNDS ON · M: MUSIC OFF")
  assert.equal(a.game.state().title, true, "the fixture starts on the title screen")
  {
    a.log.texts.length = 0
    a.frames(2)
    assert.ok(a.log.texts.includes("MUSIC AND SOUNDS ON · M: MUSIC OFF"), "shown on the title screen")
  }
  a.key("keydown", "Space"); a.key("keyup", "Space")
  assert.equal(a.game.state().selecting, true, "then the character screen")
  {
    a.log.texts.length = 0
    a.frames(2)
    assert.ok(a.log.texts.includes("MUSIC AND SOUNDS ON · M: MUSIC OFF"), "shown on the character screen")
  }
  a.key("keydown", "KeyM"); a.key("keyup", "KeyM")
  assert.deepEqual([a.game.sound().on, a.game.sound().mode, a.store["lns-game-music"], a.game.state().soundNotice], [true, 1, "sounds", "MUSIC OFF, SOUNDS ON · M: ALL OFF"])
  a.key("keydown", "KeyM"); a.key("keyup", "KeyM")
  assert.deepEqual([a.game.sound().on, a.game.sound().mode, a.store["lns-game-music"], a.game.state().soundNotice], [false, 0, "0", "SOUND OFF · M: ALL ON"])
  // a game change (here, crossing into lab-1) leaves the sound notice alone
  await a.game.replay(qmlScript().inputs.slice(0, 545))
  assert.equal(a.game.state().level, "lab-1")
  assert.equal(a.game.state().soundNotice, "SOUND OFF · M: ALL ON")
  // the touch row's M button: the same, first tap starts sound, the next ones step through the settings
  const b = await startPlayer({ files, buttons: ["ArrowLeft", "ArrowRight", "KeyM", "KeyC", "Space"] })
  b.btns.KeyM.tap()
  assert.deepEqual([b.game.sound().on, b.game.sound().started], [true, true])
  b.btns.KeyM.tap()
  assert.equal(b.game.sound().mode, 1, "music off, sounds on")
  b.btns.KeyM.tap()
  assert.equal(b.game.sound().on, false)
  b.btns.KeyM.tap()
  assert.equal(b.game.sound().on, true)
})

test("4f. old Safari (no copyToChannel) plays sound and keeps its first key; a sound error never stops the game (W11)", async () => {
  const files = soundSite([effect("sfx_jump", JUMP)])
  const a = await startPlayer({ files, oldSafari: true })
  assert.equal(a.game.state().title, true)
  a.key("keydown", "Space"); a.key("keyup", "Space") // the first key: starts sound AND passes the title
  assert.equal(a.game.state().title, false, "the first key was not lost")
  assert.equal(a.game.state().selecting, true)
  a.key("keydown", "Space"); a.key("keyup", "Space")
  assert.equal(a.game.state().selecting, false)
  assert.equal(untilPlaying(a), true, "the song plays")
  a.key("keydown", "Space"); a.frames(3); a.key("keyup", "Space"); a.frames(3)
  assert.deepEqual(a.game.sound().effects, ["sfx_jump"])
  // audio that throws: the game goes on, silent, and says so
  const b = await startPlayer({ files, brokenAudio: true })
  b.key("keydown", "Space"); b.key("keyup", "Space")
  b.key("keydown", "Space"); b.key("keyup", "Space")
  assert.equal(b.game.state().selecting, false)
  b.frames(12)
  assert.equal(b.game.state().soundNotice, "NO SOUND IN THIS BROWSER")
  const r = await b.game.replay(qmlScript().inputs)
  assert.deepEqual([r.level, r.status, r.score], [SPLIT_GOLDEN.key, SPLIT_GOLDEN.status, SPLIT_GOLDEN.score])
})


test("5. the title screen: the site's # title split at ':', the art credit, no steps, a key or a tap passes it once", async () => {
  const s = site("ok")
  const a = await startPlayer({ files: s.all, pinned: s.pinned, title: "Manings: Swamp, Lab, Sewers" })
  assert.equal(a.game.state().title, true, "the title screen first")
  a.log.texts.length = 0
  a.frames(2)
  assert.ok(a.log.texts.includes("MANINGS"), a.log.texts.join(" | "))
  assert.ok(a.log.texts.includes("SWAMP, LAB, SEWERS"))
  assert.ok(a.log.texts.includes("SPACE, ENTER OR TAP TO START"))
  assert.ok(a.log.texts.some((t) => t.indexOf("LNS://MANINGS") === 0), "the name line")
  const before = a.game.state()
  a.key("keydown", "ArrowRight"); a.frames(10); a.key("keyup", "ArrowRight")
  assert.equal(a.game.state().title, true, "an arrow does not pass it")
  a.els["lns-game-screen"].on.pointerdown({})
  assert.equal(a.game.state().title, false, "a tap passes it")
  assert.equal(a.game.state().selecting, true, "on to the character screen")
  a.key("keydown", "Space"); a.key("keyup", "Space")
  assert.equal(a.game.state().selecting, false)
  assert.equal(a.game.state().title, false, "once only")
  void before
})
