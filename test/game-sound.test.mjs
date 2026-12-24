// Game sound: song and effect scores (manings-score/1) read by hpk.mjs and rendered by score.mjs.
//   1. a score parses only inside the format's limits, renders the same samples every time, and follows the
//      format's rendering rules (16-96 steps, 5 ms attack and 8 ms release, the drum and voice levels, a short
//      drum line repeats, an effect is trimmed after its last sound);
//   2. a v3 level keeps its own song, a v2 level finds its song in the art file (levelSong);
//   3. a v3 game file may carry up to 32 sound effects (kind 1), never a song; effectScores finds them by name.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as Score from "../basecamp/qml/game/score.mjs"
import * as World from "../basecamp/qml/game/world.mjs"
import * as T3 from "./qml-game/testsplit3.mjs"

const sha = (b) => createHash("sha256").update(b).digest("hex")
const steps = (n, c) => c.repeat(n)
// shapes of the format's real songs and effects (a 4-bar song, a one-bar effect with a 64-step drum line)
const SONG = { bpm: 100, bars: 4, voices: [[48, "0...c...3...c...2.2...9...7...5.0...c...3...c...2.2...5...7...9.", 0, 0.06], [36, "0.......3.......2...............0.......3.......2...........5...", 1, 0.095]], drums: "1040404020000000100000000000200010404040200000001000000000204020", mix: { hat: 1.5 } }
const BLIP = { bpm: 1200, bars: 1, voices: [[72, "0c..............", 4, 0.05], [60, "5...............", 2, 0.05]], drums: steps(64, "0"), mix: { master: 0.8 } }
const COIN = { bpm: 180, bars: 4, voices: [[96, "04" + steps(62, "."), 0, 0.06]], drums: steps(64, "0"), mix: { master: 0.9, lead: 1.5 } }

test("a score parses inside the limits and is refused outside them", () => {
  assert.ok(Score.parseScore(JSON.stringify(SONG)).ok)
  assert.ok(Score.parseScore(JSON.stringify(BLIP)).ok, "a one-bar effect with a 64-step drum line")
  assert.ok(Score.parseScore(new TextEncoder().encode(JSON.stringify(COIN))).ok, "bytes work too")
  const bad = (patch, why) => {
    const r = Score.parseScore(JSON.stringify(Object.assign({}, SONG, patch)))
    assert.equal(r.ok, false, JSON.stringify(patch)); assert.match(r.why, why)
  }
  bad({ bpm: 0 }, /bpm/); bad({ bpm: 1e9 }, /bpm/); bad({ bpm: "100" }, /bpm/)
  bad({ bars: 0 }, /bars/); bad({ bars: 1.5 }, /bars/); bad({ bars: 99 }, /bars/); bad({ bars: "4" }, /bars/)
  bad({ voices: [[48, steps(513, "."), 0, 0.1]] }, /pattern/)
  bad({ voices: [[48, 7, 0, 0.1]] }, /pattern/)
  bad({ voices: [[48, steps(64, "!"), 0, 0.1]] }, /pattern has/)
  bad({ voices: [[127, "z" + steps(63, "."), 0, 0.1]] }, /above 127/)
  bad({ voices: [[48, steps(64, "."), 0, 5]] }, /gain/); bad({ voices: [[48, steps(64, "."), 0, -1]] }, /gain/)
  bad({ voices: Array(9).fill([48, steps(64, "."), 0, 0.1]) }, /voices/)
  bad({ drums: "xyz" }, /hex/); bad({ drums: steps(999, "0") }, /long/)
  bad({ mix: { master: 99 } }, /mix/); bad({ mix: [] }, /mix/)
  assert.match(Score.parseScore("{").why, /JSON/)
  assert.match(Score.parseScore("[1]").why, /object/)
  assert.match(Score.parseScore("x".repeat(5000)).why, /larger/)
  assert.match(Score.parseScore(new Uint8Array([123, 0, 125])).why, /plain text/)
  // read as the format's renderer reads them (these were refused before, and the song was silent)
  const ok = (patch) => { const r = Score.parseScore(JSON.stringify(Object.assign({}, SONG, patch))); assert.ok(r.ok, JSON.stringify(patch) + ": " + r.why); return r.score }
  const noBars = Object.assign({}, SONG); delete noBars.bars
  assert.equal(Score.parseScore(JSON.stringify(noBars)).score.steps, 16, "a missing bar count is 1")
  assert.equal(ok({ bars: 8, voices: [] }).steps, 96, "at most 96 steps: a longer score is cut")
  assert.equal(ok({ bars: 4 }).steps, 64)
  ok({ voices: [[48, "0", 0, 0.1]] }) // a short pattern rests after its end
  ok({ voices: [[48, steps(64, "."), 0, 2]] }) // a gain above 1
})

test("rendering is the same every time, inside -0.8..0.8, and one loop long", () => {
  const p = Score.parseScore(JSON.stringify(SONG)).score
  const a = Score.renderScore(p, 44100), b = Score.renderScore(p, 44100)
  assert.ok(a.ok)
  assert.equal(sha(Buffer.from(a.samples.buffer)), sha(Buffer.from(b.samples.buffer)))
  assert.equal(a.samples.length, Math.ceil(60 / 100 / 4 * 64 * 44100))
  let peak = 0
  const clip = Math.fround(0.8) // 0.8 as a sample (Float32)
  for (const x of a.samples) { assert.ok(Math.abs(x) <= clip); peak = Math.max(peak, Math.abs(x)) }
  assert.ok(peak > 0.1, "it makes sound")
  const loud = Score.renderScore(Score.parseScore(JSON.stringify(Object.assign({}, SONG, { mix: { master: 4, lead: 4, bass: 4 } }))).score, 8000)
  assert.ok(loud.samples.every((x) => Math.abs(x) <= clip) && loud.samples.some((x) => x === clip), "clipped to ±0.8")
  assert.equal(Score.renderScore(p, 100).ok, false, "rate out of range")
  const notes = Score.voiceNotes({ base: 60, pattern: "0__.c_.." }, 8)
  assert.deepEqual(notes, [{ start: 0, len: 3, midi: 60 }, { start: 4, len: 2, midi: 72 }])
  const silent = Score.renderScore(Score.parseScore(JSON.stringify(Object.assign({}, SONG, { voices: [], drums: "" }))).score, 8000)
  assert.ok(silent.samples.every((x) => x === 0))
})

/** The samples of a parsed score patch at 48 kHz (opts: renderScore's). */
const render = (score, opts) => { const r = Score.renderScore(Score.parseScore(JSON.stringify(score)).score, 48000, opts); assert.ok(r.ok, r.why); return r.samples }
const peakOf = (x, from, to) => { let m = 0; for (let i = from; i < to; i++) m = Math.max(m, Math.abs(x[i])); return m }

test("a note has a 5 ms attack and an 8 ms release; a voice plays at its own gain", () => {
  // one square note (wave 0) over 8 of 16 steps at 60 bpm: 2 s, gain 0.5
  const x = render({ bpm: 60, bars: 1, voices: [[69, "0_______" + steps(8, "."), 0, 0.5]] })
  const ms = (t) => Math.round(t * 48)
  assert.ok(Math.abs(Math.abs(x[ms(2.5)]) - 0.25) < 0.01, "half way up after 2.5 ms")
  assert.ok(Math.abs(Math.abs(x[ms(6)]) - 0.5) < 1e-6, "full level after 5 ms")
  assert.ok(Math.abs(Math.abs(x[ms(2000 - 9)]) - 0.5) < 1e-6, "still full 9 ms before the end")
  assert.ok(Math.abs(Math.abs(x[ms(2000 - 4)]) - 0.25) < 0.01, "half way down 4 ms before the end")
  assert.equal(peakOf(x, ms(2000), x.length), 0, "silent after the note")
})

test("drums: the format's levels, each in its own step, and a short line repeats", () => {
  const kick = render({ bpm: 60, bars: 1, voices: [], drums: "1" + steps(15, "0") })
  const snare = render({ bpm: 60, bars: 1, voices: [], drums: "2" + steps(15, "0") })
  const hat = render({ bpm: 60, bars: 1, voices: [], drums: "4" + steps(15, "0") })
  for (const [x, top, name] of [[kick, 0.2, "kick"], [snare, 0.1, "snare"], [hat, 0.014, "hat"]]) {
    const pk = peakOf(x, 0, x.length)
    assert.ok(pk <= top && pk > top / 3, name + " peak " + pk + " is the format's level, at most " + top)
  }
  assert.equal(peakOf(kick, Math.ceil(0.11 * 48000), kick.length), 0, "the kick sounds 0.11 s and nothing after")
  // at 600 bpm a step is 25 ms: the kick is cut at the next step
  const fast = render({ bpm: 600, bars: 1, voices: [], drums: "1" + steps(15, "0") })
  assert.equal(peakOf(fast, 1200, fast.length), 0, "a drum sounds only in its own step")
  // a 4-step line under a 16-step score plays four times
  const line = render({ bpm: 600, bars: 1, voices: [], drums: "1000" })
  for (let q = 0; q < 4; q++) assert.ok(peakOf(line, q * 4800, q * 4800 + 1200) > 0.05, "repeat " + q)
  // a mix level scales its drum
  const half = render({ bpm: 60, bars: 1, voices: [], drums: "1" + steps(15, "0"), mix: { kick: 0.5 } })
  assert.ok(Math.abs(peakOf(half, 0, half.length) - peakOf(kick, 0, kick.length) / 2) < 1e-6)
})

test("an effect stops after its last sounding step plus one, rounded up to a bar; maxSeconds cuts it", () => {
  const s = Score.parseScore(JSON.stringify(BLIP)).score
  assert.equal(Score.scoreSteps(s, false), 16)
  assert.equal(Score.scoreSteps(s, true), 16, "at least one bar")
  const long = Score.parseScore(JSON.stringify({ bpm: 120, bars: 6, voices: [[60, "0" + steps(40, ".") + "5" + steps(54, "."), 3, 0.3]] })).score
  assert.equal(long.steps, 96)
  assert.equal(Score.scoreSteps(long, true), 48, "last sound at step 41: 43 steps, rounded up to 48")
  const r = Score.renderScore(long, 48000, { effect: true })
  assert.equal(r.samples.length, Math.ceil(60 / 120 / 4 * 48 * 48000))
  const cut = Score.renderScore(long, 48000, { effect: true, maxSeconds: 1 })
  assert.equal(cut.samples.length, 48000)
  assert.deepEqual(Array.from(cut.samples.subarray(0, 1000)), Array.from(r.samples.subarray(0, 1000)), "the same samples, cut")
})

/** TEST ONLY: a copy of a v3 game file with sounds added (STRS stretched to the end so the names sit in it). */
function withSounds(game, sounds) {
  const dv = new DataView(game.buffer, game.byteOffset, game.byteLength)
  const fileSize = dv.getUint32(8, true), enc = new TextEncoder()
  const parts = []
  let at = (fileSize + 3) & ~3
  const nameAt = sounds.map((s) => { const b = enc.encode(s.name + "\0"); parts.push([at, b]); const o = at; at += b.length; return o })
  at = (at + 3) & ~3
  const strsEnd = at, auds = at
  at += 4 * sounds.length
  const recAt = sounds.map(() => { const o = at; at += 16; return o })
  const dataAt = sounds.map((s) => { const o = at; parts.push([at, s.data]); at = (at + s.data.length + 3) & ~3; return o })
  const out = new Uint8Array(at), ov = new DataView(out.buffer)
  out.set(game.subarray(0, fileSize))
  for (const [o, b] of parts) out.set(b, o)
  sounds.forEach((s, i) => {
    ov.setUint32(auds + 4 * i, recAt[i], true)
    ov.setUint32(recAt[i], nameAt[i], true); ov.setUint32(recAt[i] + 4, dataAt[i], true)
    ov.setUint32(recAt[i] + 8, s.data.length, true); ov.setUint16(recAt[i] + 12, s.kind, true)
  })
  ov.setUint32(8, at, true)
  for (let i = 0; i < dv.getUint16(6, true); i++) {
    const e = 16 + 16 * i, tag = String.fromCharCode(...out.subarray(e, e + 4))
    if (tag === "STRS") ov.setUint32(e + 8, strsEnd - ov.getUint32(e + 4, true), true)
    if (tag === "AUDS") { ov.setUint32(e + 4, auds, true); ov.setUint32(e + 8, at - auds, true); ov.setUint32(e + 12, sounds.length, true) }
  }
  return out
}
function load3(files, game) {
  let out = null
  World.loadGame3(game || files["game.hpk"], (h, done) => done(files["art/" + h.slice(0, 16) + ".hpk"] || "missing"), (r) => { out = r })
  return out
}
const fx = (name, score, kind) => ({ name: name, kind: kind === undefined ? 1 : kind, data: new TextEncoder().encode(JSON.stringify(score)) })

test("a v3 game file carries sound effects by name; a song or too many are refused", () => {
  const files = T3.fixtureFiles("ok")
  const plain = load3(files)
  assert.ok(plain.ok)
  assert.deepEqual(Hpk.effectScores(plain.art), {}, "no effects: silent")
  const g = withSounds(files["game.hpk"], [fx("audio/effects/sfx_coin", COIN), fx("audio/effects/sfx_jump", BLIP), fx("audio/effects/sfx_coin", BLIP)])
  const r = load3(files, g)
  assert.ok(r.ok, r.why)
  const e = Hpk.effectScores(r.art)
  assert.deepEqual(Object.keys(e).sort(), ["sfx_coin", "sfx_jump"])
  assert.equal(new TextDecoder().decode(e.sfx_coin), JSON.stringify(COIN), "the first of two with one name wins")
  for (const k in e) assert.ok(Score.parseScore(e[k]).ok)
  const song = load3(files, withSounds(files["game.hpk"], [fx("audio/songs/x", SONG, 0)]))
  assert.equal(song.ok, false); assert.match(song.why, /kind 0/)
  const many = load3(files, withSounds(files["game.hpk"], Array.from({ length: 33 }, (_, i) => fx("audio/effects/e" + i, COIN))))
  assert.equal(many.ok, false); assert.match(many.why, /more than 32/)
  const big = load3(files, withSounds(files["game.hpk"], [{ name: "audio/effects/big", kind: 1, data: new Uint8Array(4097) }]))
  assert.equal(big.ok, false); assert.match(big.why, /larger than 4096/)
})

test("the game's own fixtures: effects opens with the seven, game-song is refused, names follow the rule", () => {
  const files = T3.fixtureFiles("effects"), r = load3(files)
  assert.ok(r.ok, r.why)
  assert.deepEqual(Object.keys(Hpk.effectScores(r.art)).sort(),
    ["sfx_bird_death", "sfx_coin", "sfx_guy_death", "sfx_jump", "sfx_player_death", "sfx_target_teleport", "sfx_victory"])
  for (const [n, b] of Object.entries(Hpk.effectScores(r.art))) assert.ok(Score.parseScore(b).ok, n + " parses")
  const ok = T3.fixtureFiles("ok")
  for (const f of Object.keys(ok)) if (f !== "game.hpk") assert.equal(sha(files[f]), sha(ok[f]), f + " is the same file as in ok")
  const song = load3(T3.fixtureFiles("game-song"))
  assert.equal(song.ok, false); assert.match(song.why, /kind 0/)
  for (const bad of ["sfx_coin", "audio/effects/", "audio/effects/Coin", "audio/effects/a b", "audio/effects/" + "x".repeat(65), "audio/songs/x"]) {
    const g = load3(ok, withSounds(ok["game.hpk"], [fx(bad, COIN)]))
    assert.equal(g.ok, false, bad); assert.match(g.why, /named/)
  }
})

test("each level's song: v3 levels carry their own, v2 levels index the art file", () => {
  const files = T3.fixtureFiles("ok"), r = load3(files)
  let checked = 0, withSong = 0
  for (const f of Object.keys(files)) {
    if (!f.startsWith("levels/")) continue
    const o = Hpk.openLevelFile(files[f], r.art, { key: f.slice(7, -4) })
    assert.ok(o.ok, o.why)
    const L = o.file.level, s = Hpk.levelSong(r.art, L)
    if (L.song) { assert.ok(s && s.length === L.song.size); assert.ok(Score.parseScore(s).ok, f + " song parses"); withSong++ }
    else assert.equal(s, null)
    checked++
  }
  assert.ok(checked > 0)
  assert.ok(withSong > 0, "at least one fixture level carries a song")
  // v2: the level's music index into the art file's audio
  const art = { audio: [{ kind: 0, data: new Uint8Array([123, 125]) }, { kind: 1, data: new Uint8Array([1]) }] }
  assert.deepEqual(Array.from(Hpk.levelSong(art, { music: 0 })), [123, 125])
  assert.equal(Hpk.levelSong(art, { music: 1 }), null, "an effect is not a song")
  assert.equal(Hpk.levelSong(art, { music: 0xffff }), null)
  assert.equal(Hpk.levelSong(art, null), null)
})
