// Split packs v3 (PACK_FORMAT.md "Split packs v3"): a game file, art bundles that are only ever added, and level
// files that import each picture by its picture hash. The fixtures (test/qml-game/testsplit3.mjs) are the handheld
// project's `npm run split3:fixtures`:
//   1. ok and two-bundles open, play the v2 golden run step for step, and two-bundles' swamp-1 draws lambda coins;
//   2. v3 draws every frame exactly as the v2 split does (all ten characters, the power-up icons too);
//   3. the seven games a player must refuse are refused, at open or at the level, with the reason;
//   4. v2 and v3 readers refuse each other's files by version, and the picture hash is the spec's.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Art from "../basecamp/qml/game/art.mjs"
import * as World from "../basecamp/qml/game/world.mjs"
import * as TestSplit from "./qml-game/testsplit.mjs"
import * as T3 from "./qml-game/testsplit3.mjs"
import { qmlScript } from "./qml-game/scripts.mjs"
import { SPLIT_GOLDEN } from "./qml-game/golden-split.mjs"

const sha = (b) => createHash("sha256").update(b).digest("hex")
const cur = (g) => g.w.key + " " + Sim.hex8(Sim.simHash(g.w.s))

/** loadGame3 over a fixture's files (sync loaders). { ok, art } or { ok: false, why }. */
function load3(files) {
  let out = null
  World.loadGame3(files["game.hpk"], (h, done) => {
    const p = "art/" + h.slice(0, 16) + ".hpk"
    done(Object.prototype.hasOwnProperty.call(files, p) && files[p] ? files[p] : "no such file: " + p)
  }, (r) => { out = r })
  assert.ok(out, "loadGame3 answers at once with sync loaders")
  return out
}

/** A started v3 game over a fixture; art decoded per level. */
function game3(name) {
  const files = T3.fixtureFiles(name)
  const r = load3(files)
  assert.equal(r.ok, true, r.why)
  const art = Art.newArt()
  const g0 = World.createGame(r.art, (key, done) => {
    const p = "levels/" + key + ".hpk"
    done(Object.prototype.hasOwnProperty.call(files, p) ? files[p] : "no such level: " + key)
  }, { onLevel: (gm, i) => Art.addLevelArt(art, gm.pack, i, { maxPixels: 4 << 20 }) })
  assert.equal(g0.ok, true, g0.why)
  g0.game.start()
  return { g: g0.game, art, assembled: r.art }
}

/** A started v2 game over the embedded starter split; art decoded per level. */
function game2() {
  const files = {}
  for (const k of TestSplit.LEVEL_KEYS) files[k] = TestSplit.levelBytes(k)
  const art = Art.newArt()
  const g0 = World.createGame(TestSplit.artBytes(), (key, done) => done(files[key] || "no such level: " + key),
    { onLevel: (gm, i) => Art.addLevelArt(art, gm.pack, i, { maxPixels: 4 << 20 }) })
  assert.equal(g0.ok, true, g0.why)
  g0.game.start()
  return { g: g0.game, art }
}

function golden(g) {
  const sc = qmlScript(), at = [cur(g)]
  for (const b of sc.inputs) { g.step(b); at.push(cur(g)) }
  return { script: sc.name, checkpoints: SPLIT_GOLDEN.checkpoints.map((c) => ({ step: c.step, hash: at[c.step] })), exits: g.w.exits, key: g.w.key, status: g.w.s.status, score: g.w.s.score }
}

function coinArt(g, key) {
  const li = g.keys.indexOf(key), out = {}
  for (const e of g.pack.levels[li].entities) if (e.type === Hpk.ENT_COIN) { const n = g.pack.sprites[e.sprite].name; out[n] = (out[n] || 0) + 1 }
  return out
}

// ---------------------------------------------------------------- the fixtures

test("testsplit3.mjs: every embedded fixture file matches its SPLIT.txt (sha256 and size)", () => {
  const names = Object.keys(T3.FIXTURES)
  assert.deepEqual(names, ["bad-bundle-sha", "bundle-listed-twice", "effects", "game-song", "hazard-art", "level-no-player", "level-over-imports", "missing-picture", "ok", "over-cap-bundles", "over-cap-bytes", "two-bundles"])
  for (const n of names) {
    const files = T3.fixtureFiles(n)
    for (const f of T3.FIXTURES[n].files) {
      const b = files[f.path]
      if (n === "over-cap-bundles" && f.path !== "game.hpk") { assert.equal(b, null); continue } // not embedded
      assert.equal(b.length, f.size, n + "/" + f.path)
      if (f.size <= 1024 * 1024) assert.equal(sha(b), f.sha, n + "/" + f.path)
    }
  }
})

// ---------------------------------------------------------------- 1: play

test("v3 ok: the game file, one bundle, three levels; the v2 golden run step for step", () => {
  const { g, assembled } = game3("ok")
  assert.equal(assembled.v3, true)
  assert.equal(assembled.gameId, "ad0cb34934521ab9f8def04f77793ed9")
  assert.equal(assembled.startKey, "swamp-1")
  assert.equal(assembled.bundles.length, 1)
  assert.equal(assembled.sprites.length, 88)
  assert.equal(assembled.looks.list.length, 10, "ten characters")
  assert.deepEqual(golden(g), SPLIT_GOLDEN)
})

test("v3 two-bundles (an art addition): same play as ok; only swamp-1 gained lambda coins", () => {
  const { g, assembled } = game3("two-bundles")
  assert.equal(assembled.bundles.length, 2)
  assert.equal(assembled.sprites.length, 89, "the old 88 pictures plus the lambda coin")
  assert.equal(assembled.gameId, "ad0cb34934521ab9f8def04f77793ed9", "an addition keeps the game id (and so the saved pick)")
  assert.deepEqual(golden(g), SPLIT_GOLDEN)
  assert.deepEqual(coinArt(g, "swamp-1"), { "items/coins/coin-lambda-spritesheet": 10, "items/coins/coins-chip-spritesheet": 10 })
  assert.deepEqual(coinArt(g, "lab-1"), { "items/coins/coins-chip-spritesheet": 27 })
  const ok = T3.fixtureFiles("ok"), two = T3.fixtureFiles("two-bundles")
  for (const p of ["levels/lab-1.hpk", "levels/sewers-1.hpk", "art/5949f7c5c5b45e1d.hpk"]) assert.equal(sha(two[p]), sha(ok[p]), p + " unchanged by the addition")
})

test("v3 levels from before an addition resolve against the newer game file", () => {
  const two = T3.fixtureFiles("two-bundles"), ok = T3.fixtureFiles("ok")
  const r = load3(two)
  assert.equal(r.ok, true, r.why)
  for (const k of ["swamp-1", "lab-1", "sewers-1"]) {
    const f = Hpk.openLevelFile(ok["levels/" + k + ".hpk"], r.art, { key: k })
    assert.equal(f.ok, true, k + ": " + f.why)
  }
})

// ---------------------------------------------------------------- 2: drawing

test("v3 draws every frame exactly as the v2 split (both decode the same pictures as levels load)", () => {
  const A = game3("ok"), B = game2()
  const sc = qmlScript()
  const fa = new Uint32Array(Art.SCREEN_W * Art.PLAY_H), fb = new Uint32Array(fa.length)
  let frames = 0
  for (let i = 0; i < sc.inputs.length; i++) {
    A.g.step(sc.inputs[i]); B.g.step(sc.inputs[i])
    if (i % 25 === 0 || i === sc.inputs.length - 1) {
      Art.composeFrame(fa, A.g.pack, A.art, A.g.w.level, A.g.sims[A.g.w.level], A.g.w.s)
      Art.composeFrame(fb, B.g.pack, B.art, B.g.w.level, B.g.sims[B.g.w.level], B.g.w.s)
      assert.equal(A.g.w.key, B.g.w.key)
      assert.equal(Buffer.compare(Buffer.from(fa.buffer), Buffer.from(fb.buffer)), 0, "frame at step " + i + " in " + A.g.w.key)
      frames++
    }
  }
  assert.ok(frames > 70)
})

test("v3 characters: every look (all power rows) draws as in v2; the power-up HUD icons are the same pictures", () => {
  const A = game3("ok"), B = game2()
  const fa = new Uint32Array(Art.SCREEN_W * Art.PLAY_H), fb = new Uint32Array(fa.length)
  for (let i = 0; i < 40; i++) { A.g.step(0); B.g.step(0) }
  const lookCount = A.g.pack.looks.list.length
  assert.equal(lookCount, B.g.pack.looks.list.length)
  for (let look = 0; look < lookCount; look++) {
    for (let power = 0; power < A.g.pack.looks.powerCount; power++) {
      const sa = Object.assign({}, A.g.w.s, { power }), sb = Object.assign({}, B.g.w.s, { power })
      Art.composeFrame(fa, A.g.pack, A.art, A.g.w.level, A.g.sims[A.g.w.level], sa, look)
      Art.composeFrame(fb, B.g.pack, B.art, B.g.w.level, B.g.sims[B.g.w.level], sb, look)
      assert.equal(Buffer.compare(Buffer.from(fa.buffer), Buffer.from(fb.buffer)), 0, "look " + look + " power row " + power)
    }
  }
  const pa = Hpk.powerSprites(A.g.pack), pb = Hpk.powerSprites(B.g.pack)
  for (let k = 1; k < pa.length; k++) {
    assert.equal(pa[k] === Hpk.NONE, pb[k] === Hpk.NONE, "power icon " + k + " present in both or neither")
    if (pa[k] === Hpk.NONE) continue
    const xa = Hpk.spriteFrame(A.g.pack, pa[k], 0), xb = Hpk.spriteFrame(B.g.pack, pb[k], 0)
    assert.equal(xa.w, xb.w); assert.equal(xa.h, xb.h)
    assert.deepEqual(Array.from(xa.px), Array.from(xb.px), "power icon " + k)
  }
})

// ---------------------------------------------------------------- 3: refusals

test("v3 refusals at open: bad bundle sha, 65 bundles, over 2 MiB, a bundle listed twice, a song in the game file", () => {
  const cases = {
    "game-song": /kind 0; a game file holds sound effects \(kind 1\) only/,
    "bad-bundle-sha": /art\/5949f7c5c5b45e1d\.hpk does not match its sha256 in game\.hpk/,
    "over-cap-bundles": /65 art bundles, more than 64/,
    "over-cap-bytes": /more than 2097152 bytes/,
    "bundle-listed-twice": /listed twice/
  }
  for (const n in cases) {
    const r = load3(T3.fixtureFiles(n))
    assert.equal(r.ok, false, n + " must be refused")
    assert.match(r.why, cases[n], n)
  }
})

test("v3 refusals at the level: a missing picture, 256 imports, an unset player strip (the game itself opens)", () => {
  const cases = {
    "missing-picture": /needs a picture this game doesn't have: items\/coins\/coin-lambda-spritesheet/,
    "level-over-imports": /imports 256 pictures, more than 255/,
    "level-no-player": /bad player sprite/
  }
  for (const n in cases) {
    const files = T3.fixtureFiles(n)
    const r = load3(files)
    assert.equal(r.ok, true, n + ": the game opens (" + r.why + ")")
    const f = Hpk.openLevelFile(files["levels/swamp-1.hpk"], r.art, { key: "swamp-1" })
    assert.equal(f.ok, false, n + ": swamp-1 is refused")
    assert.match(f.why, cases[n], n)
    for (const k of ["lab-1", "sewers-1"]) assert.equal(Hpk.openLevelFile(files["levels/" + k + ".hpk"], r.art, { key: k }).ok, true, n + ": " + k + " still opens")
  }
})

test("v3 bundle bytes that never arrive, or a loader that fails, refuse the game once with the file's name", () => {
  const ok = T3.fixtureFiles("ok")
  let calls = 0, got = null
  World.loadGame3(ok["game.hpk"], (h, done) => { done("offline"); done("twice") }, (r) => { calls++; got = r })
  assert.equal(calls, 1)
  assert.equal(got.ok, false)
  assert.match(got.why, /^art\/5949f7c5c5b45e1d\.hpk could not load: offline$/)
  World.loadGame3(ok["game.hpk"], () => { throw new Error("boom") }, (r) => { got = r })
  assert.match(got.why, /the loader failed: boom/)
  World.loadGame3(ok["game.hpk"], null, (r) => { got = r })
  assert.match(got.why, /no art loader/)
})

// ---------------------------------------------------------------- 4: versions, kinds, the hash

test("v2 and v3 readers refuse each other's files by version; kinds are not interchangeable", () => {
  const ok = T3.fixtureFiles("ok")
  assert.equal(Hpk.fileVersion(ok["game.hpk"]), 3)
  assert.equal(Hpk.fileVersion(TestSplit.artBytes()), 2)
  assert.equal(Hpk.fileVersion(new Uint8Array([1, 2, 3])), -1)
  assert.match(Hpk.openArt(ok["game.hpk"]).why, /unsupported version 3/)
  assert.match(Hpk.openPack(ok["game.hpk"]).why, /unsupported version 3/)
  assert.match(Hpk.openGame3(TestSplit.artBytes()).why, /unsupported version 2/)
  assert.match(Hpk.openGame3(ok["art/5949f7c5c5b45e1d.hpk"]).why, /not the game file of a split game \(header flags 4/)
  assert.match(Hpk.openGame3(ok["levels/swamp-1.hpk"]).why, /not the game file of a split game \(header flags 2/)
  const art = load3(ok).art
  assert.match(Hpk.openLevelFile(TestSplit.levelBytes("swamp-1"), art, { key: "swamp-1" }).why, /unsupported version 2/)
  assert.match(Hpk.openLevelFile(ok["levels/swamp-1.hpk"], art, { key: "lab-1" }).why, /not the "lab-1" that was asked for/)
})

test("v3 hostile game files: truncated, or with the bundle list running out of its section, are refused without throwing", () => {
  const g = T3.fixtureFiles("ok")["game.hpk"]
  for (let n = 0; n < g.length; n += 97) {
    const r = Hpk.openGame3(g.subarray(0, n))
    assert.equal(r.ok, false, "truncated at " + n)
  }
  const bad = g.slice()
  const dv = new DataView(bad.buffer)
  // LNKS is section 7: its first item's record; bundle_count at +24
  const lnksOff = dv.getUint32(16 + 7 * 16 + 4, true), rec = dv.getUint32(lnksOff, true)
  dv.setUint32(rec + 24, 60, true)
  assert.match(Hpk.openGame3(bad).why, /bundle list out of range/)
})

test("picture hash: HPKP2 canonical bytes (palette count included, entry 0 and entries past it zero)", () => {
  const ok = T3.fixtureFiles("ok")
  const r = load3(ok)
  const s = r.art.sprites[0], bytes = Hpk.pictureBytes(s, r.art.palettes)
  assert.equal(String.fromCharCode.apply(null, Array.from(bytes.subarray(0, 5))), "HPKP2")
  // the characters' imports are exactly the pictures the game file names
  const g = Hpk.openGame3(ok["game.hpk"]).game
  for (const imp of g.imports) assert.ok(r.art.pictureIndex[imp.hash] !== undefined)
  // a black entry (0x0000) inside the palette and an index past the count hash apart
  const pal = (entries) => { const b = new Uint8Array(4 + 2 * entries.length); b[0] = entries.length; for (let i = 0; i < entries.length; i++) { b[4 + 2 * i] = entries[i] & 255; b[5 + 2 * i] = entries[i] >> 8 }; return { off: 0, count: entries.length, bytes: b } }
  const px = new Uint8Array([0x22, 0x22])
  const spr = { frameW: 2, frameH: 2, frames: 1, bpp: 4, flags: 0, boxX: 0, boxY: 0, boxW: 2, boxH: 2, durations: [100], palette: 0, bytes: px, pixelsOff: 0, frameBytes: 2 }
  assert.notEqual(Hpk.pictureHash(spr, [pal([0, 0xF800, 0x0000])]), Hpk.pictureHash(spr, [pal([0, 0xF800])]))
  assert.equal(Hpk.pictureHash(spr, [pal([0x1234, 0xF800])]), Hpk.pictureHash(spr, [pal([0, 0xF800])]), "entry 0 never draws, so it is not hashed")
})
