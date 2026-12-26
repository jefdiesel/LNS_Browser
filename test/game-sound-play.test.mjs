// Game sound in the Basecamp player (basecamp/qml/game/sound.mjs): the web player's rules, and the samples as
// PCM16 base64 parts for the game_audio core module.
//   1. effectSamples: the fixture game's seven effects render, each trimmed, the death sound one step in;
//   2. stepEffects: each event plays its effect, a stomp's bounce only the squish, bird or guy by sprite name;
//   3. pcm16Base64 / pcmParts: exact bytes, clipping, parts no larger than the module takes (262144 base64 chars);
//   4. moduleRate and the driver: the device's own rate from game_audio 0.2.0 (at most 48000), 22050 for 0.1.0.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as Sound from "../basecamp/qml/game/sound.mjs"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as World from "../basecamp/qml/game/world.mjs"
import * as T3 from "./qml-game/testsplit3.mjs"

function load3(files) {
  let out = null
  World.loadGame3(files["game.hpk"], (h, done) => done(files["art/" + h.slice(0, 16) + ".hpk"] || "missing"), (r) => { out = r })
  return out
}

test("effectSamples: the seven effects render, trimmed, the same every time; no effects = silent", () => {
  const r = load3(T3.fixtureFiles("effects"))
  assert.ok(r.ok, r.why)
  const a = Sound.effectSamples(r.art, Sound.RATE), b = Sound.effectSamples(r.art, Sound.RATE)
  assert.deepEqual(Object.keys(a).sort(), Sound.SFX_NAMES.slice().sort())
  for (const n of Object.keys(a)) {
    assert.ok(a[n].length > 0 && a[n].length <= (Sound.SFX_MAX_SECONDS + 1) * Sound.RATE, n)
    assert.deepEqual(Array.from(a[n]), Array.from(b[n]), n + " the same samples")
    let peak = 0
    for (const x of a[n]) peak = Math.max(peak, Math.abs(x))
    assert.ok(peak > 0.001 && peak <= 0.8, n + " sounds, inside -0.8..0.8")
    assert.ok(Math.abs(a[n][0]) < 0.81)
  }
  const plain = load3(T3.fixtureFiles("ok"))
  assert.deepEqual(Sound.effectSamples(plain.art, Sound.RATE), {})
  assert.deepEqual(Sound.effectSamples(null, Sound.RATE), {})
  assert.equal(Sound.effectLevel("sfx_jump"), 0.35); assert.equal(Sound.effectLevel("sfx_coin"), 0.8)
})

test("stepEffects: each event plays its effect; nothing when the step did not start playing", () => {
  const pack = { levels: [{ entities: [{ type: Hpk.ENT_ENEMY, sprite: 0 }, { type: Hpk.ENT_ENEMY, sprite: 1 }, { type: Hpk.ENT_COIN, sprite: 0 }] }],
    sprites: [{ name: "guy_walk" }, { name: "Birb_fly" }] }
  const st = (events, alive) => ({ events: events, status: Sim.ST_PLAYING, movers: alive.map((x) => ({ alive: x })) })
  const all = [true, true, true]
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_COIN, all), pack, 0, all), ["sfx_coin"])
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_ITEM, all), pack, 0, all), ["sfx_coin"])
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_DIE, all), pack, 0, all), ["sfx_player_death"])
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_WIN | Sim.EV_COIN, all), pack, 0, all), ["sfx_coin", "sfx_victory"])
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_EXIT, all), pack, 0, all), ["sfx_target_teleport"])
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_JUMP, all), pack, 0, all), ["sfx_jump"])
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_LAND, all), pack, 0, all), [])
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_JUMP | Sim.EV_STOMP, [false, true, true]), pack, 0, all), ["sfx_guy_death"], "the bounce gets only the squish")
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_STOMP, [true, false, true]), pack, 0, all), ["sfx_bird_death"], "a birb by sprite name")
  assert.deepEqual(Sound.stepEffects(st(Sim.EV_COIN, all), pack, 0, null), [], "not playing before the step")
  assert.deepEqual(Sound.aliveBefore(st(0, [true, false])), [true, false])
  assert.equal(Sound.aliveBefore(Object.assign(st(0, [true]), { status: Sim.ST_DEAD })), null)
  assert.equal(Sound.aliveBefore(null), null)
})

test("songNow + songRenderer: a level's song renders a slice at a time; a level without one is silent", () => {
  const files = T3.fixtureFiles("ok"), r = load3(files)
  assert.ok(r.ok, r.why)
  let withSong = 0
  for (const f of Object.keys(files)) {
    if (!f.startsWith("levels/")) continue
    const o = Hpk.openLevelFile(files[f], r.art, { key: f.slice(7, -4) })
    assert.ok(o.ok, o.why)
    const pack = Object.assign({}, r.art, { levels: [o.file.level] }), s = Sound.songNow(pack, 0)
    if (!o.file.level.song) { assert.equal(s, null, f + " has no song"); continue }
    withSong++
    assert.equal(s.key, "0:" + o.file.level.song.size)
    const w = Sound.songRenderer(s.bytes, Sound.RATE), whole = Sound.songRenderer(s.bytes, Sound.RATE)
    assert.ok(w && w.ok && w.samples.length > 0)
    let slices = 0
    while (!w.render(4096)) slices++
    whole.render(whole.samples.length)
    assert.ok(w.done && slices > 0)
    assert.deepEqual(Array.from(w.samples.subarray(0, 5000)), Array.from(whole.samples.subarray(0, 5000)), "slices = whole")
    assert.ok(w.samples.length <= 48 * Sound.RATE, "a song fits game_audio's 48 s")
  }
  assert.ok(withSong > 0, "a fixture level carries a song")
  assert.equal(Sound.songNow(r.art, 999), null)
  assert.equal(Sound.songNow(null, 0), null)
  assert.equal(Sound.songRenderer(new TextEncoder().encode("{}"), Sound.RATE), null)
})

test("pcm16Base64: exact little-endian bytes, clipped, NaN silent; parts fit the module", () => {
  const s = new Float32Array([0, 1, -1, 0.5, 2, -3, NaN])
  const bytes = Buffer.from(Sound.pcm16Base64(s), "base64")
  const v = []
  for (let i = 0; i < bytes.length; i += 2) v.push(bytes.readInt16LE(i))
  assert.deepEqual(v, [0, 32767, -32767, 16384, 32767, -32767, 0])
  assert.equal(Sound.pcm16Base64(s, 1, 3), Buffer.from(Int16Array.from([32767, -32767]).buffer).toString("base64"))
  assert.equal(Sound.pcm16Base64(new Float32Array(0)), "")
  for (const n of [1, 2, 3, 4, 5]) {
    const x = new Float32Array(n).map((_, i) => (i - 2) / 3)
    assert.equal(Sound.pcm16Base64(x), Buffer.from(Int16Array.from(Array.from(x, (y) => Math.round(y * 32767))).buffer).toString("base64"), "length " + n)
  }
  const long = new Float32Array(48 * Sound.RATE).map((_, i) => Math.sin(i / 7) * 0.7)
  const parts = Sound.pcmParts(long)
  assert.equal(parts.length, Math.ceil(long.length * 2 / Sound.PART_BYTES))
  for (const p of parts) assert.ok(p.length <= 262144, "a part fits game_audio's append")
  const back = Buffer.concat(parts.map((p) => Buffer.from(p, "base64")))
  assert.equal(back.length, long.length * 2)
  assert.equal(back.readInt16LE(2 * 1000), Math.round(long[1000] * 32767))
  assert.deepEqual(Sound.pcmParts(new Float32Array(0)), [""])
})

test("pcmEncoder: the parts a piece at a time, each part the base64 of its own samples", () => {
  const long = new Float32Array(3 * Sound.PART_BYTES / 2 + 5).map((_, i) => Math.sin(i / 5) * 0.6)
  const per = Sound.PART_BYTES / 2
  assert.equal(Sound.ENCODE_STEP % 3, 0, "pieces join: a multiple of 3 samples")
  assert.equal(per % Sound.ENCODE_STEP, 0, "a part is whole pieces")
  for (const x of [long, long.subarray(0, per), long.subarray(0, per + 1), long.subarray(0, 1), long.subarray(0, 2), new Float32Array(0)]) {
    const want = []
    for (let at = 0; at < x.length; at += per) want.push(Sound.pcm16Base64(x, at, at + per))
    if (!want.length) want.push("")
    for (const n of [1, 1000, Sound.ENCODE_STEP, 50000, 1 << 30]) {
      const e = Sound.pcmEncoder(x)
      let calls = 0
      while (!e.done) { assert.ok(e.step(n) > 0); calls++ }
      assert.deepEqual(e.parts, want, x.length + " samples, " + n + " a step")
      if (n === 1) assert.equal(calls, countPieces(x.length, per), "one piece a step")
    }
    assert.deepEqual(Sound.pcmParts(x), want)
  }
  // a small part size: every part its own base64
  const e = Sound.pcmEncoder(long.subarray(0, 7), 4)
  e.step(1 << 30)
  assert.deepEqual(e.parts, [0, 2, 4, 6].map((a) => Sound.pcm16Base64(long, a, Math.min(7, a + 2))))
})
function countPieces(len, per) {
  let n = 0
  for (let at = 0; at < len; at += per) n += Math.ceil(Math.min(per, len - at) / Sound.ENCODE_STEP)
  return Math.max(1, n)
}

test("effectRenderer: a slice at a time gives effectSample's samples", () => {
  const r = load3(T3.fixtureFiles("effects"))
  for (const rate of [22050, 48000]) for (const n of Sound.SFX_NAMES) {
    const e = Sound.effectRenderer(r.art, n, rate)
    assert.ok(e && e.w.ok, n)
    let slices = 0
    while (!e.w.done) { e.w.render(Sound.RENDER_STEP); slices++ }
    assert.ok(slices >= 1)
    assert.deepEqual(Array.from(e.finish()), Array.from(Sound.effectSample(r.art, n, rate)), n + " at " + rate)
  }
  assert.equal(Sound.effectRenderer(r.art, "sfx_nothing", 22050), null)
  assert.equal(Sound.effectRenderer(null, "sfx_coin", 22050), null)
})

test("moduleRate: the device's own rate from game_audio 0.2.0, held to 22050..48000; 22050 for 0.1.0 and anything odd", () => {
  const v2 = (rate, version) => Sound.moduleRate({ version: version || "0.2.0", backend: "coreaudio", rate: rate })
  assert.equal(Sound.RATE, 22050)
  assert.equal(Sound.RATE_MAX, 48000)
  assert.equal(v2("48000"), 48000)
  assert.equal(v2("44100"), 44100)
  assert.equal(v2("96000"), 48000, "a faster device resamples")
  assert.equal(v2("192000"), 48000)
  assert.equal(v2("384000"), 48000)
  assert.equal(v2("32000"), 32000)
  assert.equal(v2("22050"), 22050)
  assert.equal(v2("16000"), 22050, "a slower device: the module brings 22050 down")
  assert.equal(v2("8000"), 22050)
  assert.equal(v2(44100), 44100, "a number works too")
  assert.equal(v2("44100", "0.2.1"), 44100)
  assert.equal(v2("44100", "0.10.0"), 44100)
  assert.equal(v2("44100", "1.0.0"), 44100)
  // game_audio 0.1.0 says "48000" whatever the device, resamples linearly and takes at most 48000
  assert.equal(Sound.moduleRate({ version: "0.1.0", backend: "coreaudio", rate: "48000" }), 22050)
  assert.equal(v2("44100", "0.1.9"), 22050)
  assert.equal(v2("44100", "0.1"), 22050)
  for (const bad of ["", "abc", "48000.0", "4.8e4", "048000", " 48000", "48000 ", "-48000", "0", "7999", "999999", "1000000", "48k", 48000.5, -1, NaN, Infinity, null, undefined, {}, [], true])
    assert.equal(v2(bad), 22050, JSON.stringify(bad) + " (" + typeof bad + ")")
  for (const bad of [null, undefined, "0.2.0", 2, {}, { rate: "48000" }, { version: 2, rate: "48000" }, { version: "", rate: "48000" }, { version: "x.y.z", rate: "48000" }])
    assert.equal(Sound.moduleRate(bad), 22050, JSON.stringify(bad))
})

// a fake game_audio: answers like the 0.1.0 method list (or `version` / `rate`), later (async) or at once; refuses what
// `refuse` names; counts the PCM samples each id receives
function fakeAudio(opt) {
  const o = opt || {}, calls = [], later = [], loaded = {}
  const answer = (m, a) => {
    if (o.missing) return null
    if (m === "version") return { version: o.version || "0.1.0", backend: "null", rate: o.rate || "48000" }
    if (o.refuse && o.refuse(m, a)) return { ok: false, why: "refused" }
    if (m === "begin") loaded[a[0]] = { rate: a[1], samples: 0 }
    if (m === "append" && loaded[a[0]]) loaded[a[0]].samples += Buffer.from(a[1], "base64").length / 2
    return { ok: true }
  }
  const call = (m, a, done) => {
    calls.push([m].concat(a))
    if (a.some((x) => typeof x !== "string")) throw new Error("a non-string argument to " + m)
    const r = answer(m, a)
    if (o.async) later.push(() => done(r)); else done(r)
  }
  const flush = () => { while (later.length) later.shift()() }
  return { call, calls, flush, loaded, names: () => calls.map((c) => c[0]) }
}
function effectsWorld() {
  const files = T3.fixtureFiles("effects"), r = load3(files)
  let level = null
  for (const f of Object.keys(files)) if (f.startsWith("levels/")) {
    const o = Hpk.openLevelFile(files[f], r.art, { key: f.slice(7, -4) })
    if (o.ok && o.file.level.song) { level = o.file.level; break }
  }
  return Object.assign({}, r.art, { levels: level ? [level] : [] })
}

test("driver: version decides; a missing or old module means silence and no calls after", () => {
  for (const opt of [{ missing: true }, { version: "0.0.9" }, { version: "bad" }]) {
    const f = fakeAudio(opt), d = Sound.newDriver(f.call, "lnsb-1")
    d.start(); d.usePack(effectsWorld()); d.frame(true, null)
    assert.equal(d.ready(), false, JSON.stringify(opt))
    assert.deepEqual(f.names(), ["version"])
    d.close(); assert.deepEqual(f.names(), ["version"], "no unload without a module")
  }
  const f = fakeAudio(), d = Sound.newDriver(f.call, "Bad Name!")
  d.start()
  assert.ok(d.ready()); assert.equal(d.client, "lnsb", "a bad client name falls back")
  assert.deepEqual(f.calls[1], ["volume", "lnsb", Sound.MASTER])
})

test("driver: effects render a slice at a time, are sent in parts, then play on their events", () => {
  const f = fakeAudio({ async: true }), d = Sound.newDriver(f.call, "lnsb-2")
  d.start(); f.flush()
  const pack = effectsWorld()
  d.usePack(pack)
  for (let i = 0; i < 400 && !Sound.SFX_NAMES.every((n) => d.fx[n] === "ok"); i++) { d.frame(true, null); f.flush() }
  for (const n of Sound.SFX_NAMES) assert.equal(d.fx[n], "ok", n)
  const begins = f.calls.filter((c) => c[0] === "begin")
  assert.equal(begins.length, Sound.SFX_NAMES.length)
  for (const b of begins) { assert.match(b[1], /^lnsb-2:fx\.1\.sfx_[a-z_]+$/); assert.equal(b[2], String(Sound.RATE)) }
  assert.equal(f.calls.filter((c) => c[0] === "end").length, Sound.SFX_NAMES.length)
  for (const c of f.calls.filter((c) => c[0] === "append")) assert.ok(c[2].length <= 262144)
  const ws = { events: Sim.EV_COIN | Sim.EV_JUMP, status: Sim.ST_PLAYING, movers: [] }
  d.noteStep(ws, 0, [])
  d.frame(true, null)
  const plays = f.calls.filter((c) => c[0] === "play")
  assert.deepEqual(plays, [["play", "lnsb-2:fx.1.sfx_coin", "0.8"], ["play", "lnsb-2:fx.1.sfx_jump", "0.35"]])
  assert.ok(f.names().includes("alive"))
  // off (M): nothing plays, volume 0; on again: the master level
  d.setOn(false)
  assert.deepEqual(f.calls[f.calls.length - 1], ["volume", "lnsb-2", "0"])
  d.noteStep(ws, 0, []); d.frame(true, null)
  assert.equal(f.calls.filter((c) => c[0] === "play").length, 2, "no effect while off")
  d.setOn(true)
  assert.deepEqual(f.calls[f.calls.length - 1], ["volume", "lnsb-2", Sound.MASTER])
  // not live (paused, hidden): queued effects drop
  d.noteStep(ws, 0, []); d.frame(false, null); d.frame(true, null)
  assert.equal(f.calls.filter((c) => c[0] === "play").length, 2, "dropped while paused")
})

test("driver: from game_audio 0.2.0 the effects and the song are rendered and sent at the device's rate; 0.1.0 keeps 22050", () => {
  const pack = effectsWorld(), song = Sound.songNow(pack, 0)
  assert.ok(song, "the effects fixture has a level with a song")
  const cases = [["0.2.0", "48000", 48000], ["0.2.0", "44100", 44100], ["0.2.0", "96000", 48000], ["0.1.0", "48000", 22050], ["0.2.0", "48 kHz", 22050]]
  for (const [version, rate, want] of cases) for (const async of [false, true]) {
    const what = version + " at " + rate + (async ? ", slow" : "")
    const f = fakeAudio({ version, rate, async }), d = Sound.newDriver(f.call, "lnsb-7")
    assert.equal(d.rate, Sound.RATE, "22050 until version() answers")
    d.start(); f.flush()
    assert.ok(d.ready(), what)
    assert.equal(d.rate, want, what)
    d.usePack(pack)
    let frames = 0
    while (!f.names().includes("song") && frames < 4000) { d.frame(true, song); f.flush(); frames++ }
    assert.ok(f.names().includes("song"), what + ": the song starts")
    const begins = f.calls.filter((c) => c[0] === "begin")
    assert.equal(begins.length, Sound.SFX_NAMES.length + 1, what + ": seven effects and the song")
    for (const b of begins) assert.equal(b[2], String(want), what + ": " + b[1])
    for (const n of Sound.SFX_NAMES) assert.equal(f.loaded["lnsb-7:fx.1." + n].samples, Sound.effectSample(pack, n, want).length, what + ": every sample of " + n)
    const slot = f.calls.find((c) => c[0] === "song")[1]
    assert.equal(f.loaded[slot].samples, Sound.songRenderer(song.bytes, want).samples.length, what + ": every sample of the song")
    for (const c of f.calls.filter((c) => c[0] === "append")) assert.ok(c[2].length <= 262144, what + ": a part fits game_audio's append")
    d.close()
  }
  // the same score is longer at a higher rate, by the rate
  const a = Sound.songRenderer(song.bytes, 22050).samples.length, b = Sound.songRenderer(song.bytes, 48000).samples.length
  assert.ok(Math.abs(b / a - 48000 / 22050) < 1e-3, a + " vs " + b)
})

test("driver: a frame's work stops after SLICE_MS; the effects and the song still all arrive", () => {
  const pack = effectsWorld(), song = Sound.songNow(pack, 0)
  let t = 0, reads = 0
  const f = fakeAudio({ version: "0.2.0", rate: "48000" })
  const d = Sound.newDriver(f.call, "lnsb-8", () => { reads++; return t++ }) // a clock 1 ms on at every read
  d.start(); d.usePack(pack)
  let frames = 0, most = 0
  while (!f.names().includes("song") && frames < 5000) { reads = 0; d.frame(true, song); most = Math.max(most, reads); frames++ }
  assert.ok(f.names().includes("song"), "the song starts")
  assert.ok(most <= Sound.SLICE_MS + 3, "clock reads in one frame: " + most)
  assert.ok(frames > 50, "spread over many frames: " + frames)
  for (const n of Sound.SFX_NAMES) assert.equal(d.fx[n], "ok", n)
  const slot = f.calls.find((c) => c[0] === "song")[1]
  assert.equal(f.loaded[slot].samples, Sound.songRenderer(song.bytes, 48000).samples.length)
})

test("driver: the song renders in slices, is sent, loops, stops when not wanted; close unloads only this client", () => {
  const f = fakeAudio(), d = Sound.newDriver(f.call, "lnsb-3")
  d.start()
  const pack = effectsWorld()
  assert.ok(pack.levels.length, "the effects fixture has a level with a song")
  d.usePack(pack)
  const song = Sound.songNow(pack, 0)
  let frames = 0
  while (!f.names().includes("song") && frames < 2000) { d.frame(true, song); frames++ }
  const s = f.calls.find((c) => c[0] === "song")
  assert.ok(s, "the song starts")
  assert.match(s[1], /^lnsb-3:song\.[01]$/); assert.equal(s[2], "1")
  assert.equal(f.calls.filter((c) => c[0] === "song").length, 1)
  d.frame(true, song); d.frame(true, song)
  assert.equal(f.calls.filter((c) => c[0] === "song").length, 1, "started once")
  d.frame(true, null)
  assert.equal(f.calls[f.calls.length - 1][0] === "stopSong" || f.names().includes("stopSong"), true, "won or game over: the song stops")
  d.frame(true, song)
  assert.equal(f.calls.filter((c) => c[0] === "song").length, 2, "back: the kept upload plays again, not sent twice")
  assert.equal(f.calls.filter((c) => c[0] === "begin" && /song/.test(c[1])).length, 1)
  d.frame(false, song)
  assert.equal(f.calls[f.calls.length - 1][0], "stopSong", "paused: the song stops")
  d.close()
  assert.deepEqual(f.calls[f.calls.length - 1], ["unload", "lnsb-3"])
  const n = f.calls.length
  d.frame(true, song); d.noteStep({ events: Sim.EV_COIN, status: Sim.ST_PLAYING, movers: [] }, 0, []); d.frame(true, song)
  assert.equal(f.calls.length, n, "nothing after close")
})

test("driver: a refused upload leaves that sound silent; a new pack drops the old one's work", () => {
  const f = fakeAudio({ refuse: (m, a) => m === "append" && /sfx_coin/.test(a[0]) }), d = Sound.newDriver(f.call, "lnsb-4")
  d.start()
  const pack = effectsWorld()
  d.usePack(pack)
  for (let i = 0; i < 400 && (d.fxTodo.length || d.fxJob); i++) d.frame(true, null)
  assert.equal(d.fx.sfx_coin, "failed"); assert.equal(d.fx.sfx_jump, "ok")
  d.noteStep({ events: Sim.EV_COIN, status: Sim.ST_PLAYING, movers: [] }, 0, [])
  d.frame(true, null)
  assert.ok(!f.calls.some((c) => c[0] === "play" && /sfx_coin/.test(c[1])), "no play of a refused effect")
  const g = fakeAudio({ async: true }), e = Sound.newDriver(g.call, "lnsb-5")
  e.start(); g.flush(); e.usePack(pack); e.frame(true, null) // one effect on its way
  e.usePack(pack); g.flush()
  for (let i = 0; i < 400 && !Sound.SFX_NAMES.every((n) => e.fx[n] === "ok"); i++) { e.frame(true, null); g.flush() }
  for (const n of Sound.SFX_NAMES) assert.equal(e.fx[n], "ok", n + " sent again for the new game")
  assert.ok(g.calls.some((c) => c[0] === "begin" && /fx\.2\./.test(c[1])))
  // a throwing host call never reaches the game
  const h = Sound.newDriver(() => { throw new Error("boom") }, "lnsb-6")
  h.start(); h.usePack(pack); h.frame(true, null); h.close()
  assert.equal(h.ready(), false)
})

test("driver: music off stops the song and drops one half made; the effects still play; on again: the song comes back", () => {
  const f = fakeAudio(), d = Sound.newDriver(f.call, "lnsb-4")
  d.start()
  const pack = effectsWorld(), song = Sound.songNow(pack, 0), count = (m) => f.calls.filter((c) => c[0] === m).length
  d.usePack(pack)
  for (let i = 0; i < 2000 && !count("song"); i++) d.frame(true, song)
  assert.equal(count("song"), 1)
  d.setMusic(false); d.frame(true, song)
  assert.equal(count("stopSong"), 1, "the song stops")
  d.noteStep({ events: Sim.EV_COIN, status: Sim.ST_PLAYING, movers: [] }, 0, []); d.frame(true, song)
  assert.equal(count("play"), 1, "a coin still sounds")
  assert.equal(f.calls.filter((c) => c[0] === "volume" && c[2] === "0").length, 0, "the volume is untouched")
  for (let i = 0; i < 50; i++) d.frame(true, song)
  assert.equal(count("song"), 1, "no song while the music is off")
  d.setMusic(true); d.frame(true, song)
  assert.equal(count("song"), 2, "the kept song again")
  // turned off while the song is being made: dropped, nothing of it is sent, and made whole when on again
  const g = fakeAudio(), e = Sound.newDriver(g.call, "lnsb-5")
  e.start(); e.usePack(pack)
  for (let i = 0; i < 2000 && !e.job; i++) e.frame(true, song)
  assert.ok(e.job, "being made")
  e.setMusic(false)
  for (let i = 0; i < 50; i++) e.frame(true, song)
  assert.equal(e.job, null)
  assert.equal(g.calls.filter((c) => /song/.test(String(c[1])) || c[0] === "song").length, 0, "nothing of it was sent")
  e.setMusic(true)
  for (let i = 0; i < 2000 && !g.names().includes("song"); i++) e.frame(true, song)
  assert.ok(g.names().includes("song"), "then it plays")
})

test("the three sound settings: M goes round them, and the web player has the same settings and words", () => {
  const { MODE_ALL, MODE_SOUNDS, MODE_OFF, nextMode, modeNotice } = Sound
  assert.deepEqual([MODE_ALL, MODE_SOUNDS, MODE_OFF].map(nextMode), [MODE_SOUNDS, MODE_OFF, MODE_ALL])
  const web = readFileSync(new URL("../web-game/player.mjs", import.meta.url), "utf8")
  assert.ok(web.includes("const MODE_OFF = " + MODE_OFF + ", MODE_SOUNDS = " + MODE_SOUNDS + ", MODE_ALL = " + MODE_ALL))
  for (const fn of [nextMode, modeNotice]) assert.ok(web.includes(String(fn)), fn.name + " differs")
})
