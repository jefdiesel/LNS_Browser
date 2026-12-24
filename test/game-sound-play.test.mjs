// Game sound in the Basecamp player (basecamp/qml/game/sound.mjs): the web player's rules, and the samples as
// PCM16 base64 parts for the game_audio core module.
//   1. effectSamples: the fixture game's seven effects render, each trimmed, the death sound one step in;
//   2. stepEffects: each event plays its effect, a stomp's bounce only the squish, bird or guy by sprite name;
//   3. pcm16Base64 / pcmParts: exact bytes, clipping, parts no larger than the module takes (262144 base64 chars).
import { test } from "node:test"
import assert from "node:assert/strict"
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

// a fake game_audio: answers like the 0.1.0 method list, later (async) or at once; refuses what `refuse` names
function fakeAudio(opt) {
  const o = opt || {}, calls = [], later = []
  const answer = (m, a) => {
    if (o.missing) return null
    if (m === "version") return { version: o.version || "0.1.0", backend: "null", rate: "48000" }
    if (o.refuse && o.refuse(m, a)) return { ok: false, why: "refused" }
    return { ok: true }
  }
  const call = (m, a, done) => {
    calls.push([m].concat(a))
    if (a.some((x) => typeof x !== "string")) throw new Error("a non-string argument to " + m)
    const r = answer(m, a)
    if (o.async) later.push(() => done(r)); else done(r)
  }
  const flush = () => { while (later.length) later.shift()() }
  return { call, calls, flush, names: () => calls.map((c) => c[0]) }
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

test("driver: effects render one a frame, are sent in parts, then play on their events", () => {
  const f = fakeAudio({ async: true }), d = Sound.newDriver(f.call, "lnsb-2")
  d.start(); f.flush()
  const pack = effectsWorld()
  d.usePack(pack)
  for (let i = 0; i < Sound.SFX_NAMES.length + 2; i++) { d.frame(true, null); f.flush() }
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
  for (let i = 0; i < 10; i++) d.frame(true, null)
  assert.equal(d.fx.sfx_coin, "failed"); assert.equal(d.fx.sfx_jump, "ok")
  d.noteStep({ events: Sim.EV_COIN, status: Sim.ST_PLAYING, movers: [] }, 0, [])
  d.frame(true, null)
  assert.ok(!f.calls.some((c) => c[0] === "play" && /sfx_coin/.test(c[1])), "no play of a refused effect")
  const g = fakeAudio({ async: true }), e = Sound.newDriver(g.call, "lnsb-5")
  e.start(); g.flush(); e.usePack(pack); e.frame(true, null) // one effect on its way
  e.usePack(pack); g.flush()
  for (let i = 0; i < 12; i++) { e.frame(true, null); g.flush() }
  for (const n of Sound.SFX_NAMES) assert.equal(e.fx[n], "ok", n + " sent again for the new game")
  assert.ok(g.calls.some((c) => c[0] === "begin" && /fx\.2\./.test(c[1])))
  // a throwing host call never reaches the game
  const h = Sound.newDriver(() => { throw new Error("boom") }, "lnsb-6")
  h.start(); h.usePack(pack); h.frame(true, null); h.close()
  assert.equal(h.ready(), false)
})
