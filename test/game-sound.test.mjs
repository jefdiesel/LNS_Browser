// Game sound: song and effect scores (manings-score/1) read by hpk.mjs and rendered by score.mjs.
//   1. a score parses only inside the format's limits, and renders the same samples every time;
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
  bad({ bars: 0 }, /bars/); bad({ bars: 1.5 }, /bars/); bad({ bars: 99 }, /bars/)
  bad({ voices: [[48, "0", 0, 0.1]] }, /pattern/)
  bad({ voices: [[48, steps(64, "!"), 0, 0.1]] }, /pattern has/)
  bad({ voices: [[127, "z" + steps(63, "."), 0, 0.1]] }, /above 127/)
  bad({ voices: [[48, steps(64, "."), 0, 2]] }, /gain/)
  bad({ voices: Array(9).fill([48, steps(64, "."), 0, 0.1]) }, /voices/)
  bad({ drums: "xyz" }, /hex/); bad({ drums: steps(999, "0") }, /long/)
  bad({ mix: { master: 99 } }, /mix/); bad({ mix: [] }, /mix/)
  assert.match(Score.parseScore("{").why, /JSON/)
  assert.match(Score.parseScore("[1]").why, /object/)
  assert.match(Score.parseScore("x".repeat(5000)).why, /larger/)
  assert.match(Score.parseScore(new Uint8Array([123, 0, 125])).why, /plain text/)
})

test("rendering is the same every time, inside -1..1, and one loop long", () => {
  const p = Score.parseScore(JSON.stringify(SONG)).score
  const a = Score.renderScore(p, 44100), b = Score.renderScore(p, 44100)
  assert.ok(a.ok)
  assert.equal(sha(Buffer.from(a.samples.buffer)), sha(Buffer.from(b.samples.buffer)))
  assert.equal(a.samples.length, Math.round(44100 * 60 / 100 / 4) * 64)
  let peak = 0
  for (const x of a.samples) { assert.ok(x >= -1 && x <= 1); peak = Math.max(peak, Math.abs(x)) }
  assert.ok(peak > 0.1, "it makes sound")
  assert.equal(Score.renderScore(p, 100).ok, false, "rate out of range")
  const notes = Score.voiceNotes({ base: 60, pattern: "0__.c_.." }, 8)
  assert.deepEqual(notes, [{ start: 0, len: 3, midi: 60 }, { start: 4, len: 2, midi: 72 }])
  const silent = Score.renderScore(Score.parseScore(JSON.stringify(Object.assign({}, SONG, { voices: [], drums: "" }))).score, 8000)
  assert.ok(silent.samples.every((x) => x === 0))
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
