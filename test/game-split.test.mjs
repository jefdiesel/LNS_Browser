// Split packs (an art file + one level file per level, fetched by name)
// in the built-in game player: hpk.mjs (openArt, openLevelFile) and the lazy world (world.mjs).
//
//   node --test test/game-split.test.mjs
//
// Always run (embedded starter split, game/testsplit.mjs): old readers refuse split files; the files open;
// hostile and over-limit inputs are refused with a reason; exits that cannot be followed do nothing and
// say why; prefetch stays within its caps; the lazy world draws what a bundled pack draws.
// Run when the handheld project's reference copy is present (GAME_REF_DIR, default: the folder above this
// repo, holding ref/game with packs/starter-split and packs/starter-edges.pack from `npm run split`):
//   1. per step, (level key, simHash) of the bundled pack B (both edge entries on every level) equals the
//      lazy world over the split files with a synchronous loader, for all 11 parity scripts;
//   2. the same with an asynchronous loader and random delays, over the steps executed;
//   3. B and today's bundled pack (testpack.mjs) give the same player every step (edge entries are inert);
//   and the reference C reader (hpk_test) refuses both split kinds.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Art from "../basecamp/qml/game/art.mjs"
import * as World from "../basecamp/qml/game/world.mjs"
import * as TestSplit from "./qml-game/testsplit.mjs"
import { packBytes } from "./qml-game/testpack.mjs"
import { qmlScript } from "./qml-game/scripts.mjs"
import { SPLIT_GOLDEN } from "./qml-game/golden-split.mjs"
import { u32, put16, put32, sectionAt, allScripts, patchEntities } from "./game-helpers.mjs"
import { levelParts, writeLevel, entity } from "./game-split-fixtures.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const REF = resolve(process.env.GAME_REF_DIR || join(here, "..", ".."))
const REF_GAME = join(REF, "ref", "game")
const SPLIT_DIR = join(REF_GAME, "packs", "starter-split")
const B_FILE = join(REF_GAME, "packs", "starter-edges.pack")
const WORK = join(REF, "tmp", "game-split-test")
const haveRef = existsSync(join(SPLIT_DIR, "game.hpk")) && existsSync(B_FILE)
const refSkip = haveRef ? false : "reference split not found (run `npm run split -- --out packs/starter-split --bundled packs/starter-edges.pack` in the handheld project, set GAME_REF_DIR)"

const ART = TestSplit.artBytes()
const KEYS = TestSplit.LEVEL_KEYS
const FILES = {}
for (const k of KEYS) FILES[k] = TestSplit.levelBytes(k)
const sha = (b) => createHash("sha256").update(b).digest("hex")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const syncLoader = (files) => (key, done) => done(Object.prototype.hasOwnProperty.call(files, key) ? files[key] : "no such level: " + key)
const cur = (g) => g.w.key + " " + Sim.hex8(Sim.simHash(g.w.s))
const artOf = () => { const r = Hpk.openArt(ART); assert.equal(r.ok, true, r.why); return r.art }

/** A started game over `files` (sync loader unless given). Returns the game. */
function game(files, opts, loader) {
  const r = World.createGame(ART, loader || syncLoader(files), opts || {})
  assert.equal(r.ok, true, r.why)
  r.game.start()
  return r.game
}

function cBinary() {
  const refC = join(REF_GAME, "pipeline", "c")
  if (!existsSync(join(refC, "hpk_test.c"))) return null
  mkdirSync(WORK, { recursive: true })
  const bin = join(WORK, "hpk_test")
  const srcs = ["hpk_test.c", "hpk.h", "hsim.h"].map((f) => join(refC, f))
  if (!existsSync(bin) || srcs.some((f) => statSync(f).mtimeMs > statSync(bin).mtimeMs))
    execFileSync("cc", ["-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-pedantic", "-o", bin, join(refC, "hpk_test.c")])
  return bin
}

// ---------------------------------------------------------------- the files

test("testsplit.mjs holds the starter split (sha256 pinned; equal to the split CLI's output in the reference)", () => {
  assert.deepEqual(KEYS, ["swamp-1", "lab-1", "sewers-1"])
  assert.equal(sha(ART), TestSplit.ART_SHA256)
  for (const k of KEYS) assert.equal(sha(FILES[k]), TestSplit.LEVEL_SHA256[k], k)
  assert.equal(Hpk.sha256Hex(ART), TestSplit.ART_SHA256, "hpk.mjs's own sha256")
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 1000]) {
    const b = new Uint8Array(n).map((_, i) => (i * 31 + n) & 255)
    assert.equal(Hpk.sha256Hex(b), sha(b), "sha256 of " + n + " bytes")
  }
  if (haveRef) {
    assert.equal(Buffer.compare(Buffer.from(ART), readFileSync(join(SPLIT_DIR, "game.hpk"))), 0)
    for (const k of KEYS) assert.equal(Buffer.compare(Buffer.from(FILES[k]), readFileSync(join(SPLIT_DIR, "levels", k + ".hpk"))), 0, k)
    const manifest = readFileSync(join(SPLIT_DIR, "SPLIT.txt"), "utf8")
    assert.match(manifest, new RegExp("^game\\.hpk " + ART.length + " " + TestSplit.ART_SHA256 + "$", "m"))
  }
  console.log(`# starter split: game.hpk ${ART.length} B, ${KEYS.map((k) => `levels/${k}.hpk ${FILES[k].length} B`).join(", ")}`)
})

test("old readers refuse both split kinds: openPack (flags) and refDir's hpk_test", () => {
  for (const [label, b] of [["art", ART], ...KEYS.map((k) => [k, FILES[k]])]) {
    const r = Hpk.openPack(b)
    assert.equal(r.ok, false, label + " opened as a bundled pack")
    assert.match(r.why, /split/, label)
  }
  const bin = haveRef ? cBinary() : null
  if (bin) {
    for (const f of [join(SPLIT_DIR, "game.hpk"), ...KEYS.map((k) => join(SPLIT_DIR, "levels", k + ".hpk"))]) {
      let err = ""
      try { execFileSync(bin, [f], { stdio: "pipe" }) } catch (e) { err = String(e.stderr) }
      assert.match(err, /hpk_open: error -8/, f + " (HPK_ERR_FLAGS)")
    }
    execFileSync(bin, [B_FILE], { stdio: "pipe" }) // B is a bundled pack
    console.log("# hpk_test refuses game.hpk and both level files (HPK_ERR_FLAGS); opens B")
  }
  // and the split readers refuse the other kinds
  assert.equal(Hpk.openArt(packBytes()).ok, false)
  assert.equal(Hpk.openArt(FILES["swamp-1"]).ok, false)
  assert.equal(Hpk.openLevelFile(ART, artOf(), { key: "swamp-1" }).ok, false)
  assert.equal(Hpk.openLevelFile(packBytes(), artOf(), { key: "swamp-1" }).ok, false)
})

test("openArt and openLevelFile read the starter split; levels have openPack's shape and B's content", { skip: refSkip }, () => {
  const art = artOf()
  assert.equal(art.startKey, "swamp-1")
  assert.equal(art.sprites.length, 88) // the 10 characters x 2 sizes x 3 strips, the 7 power-up icons (refDir f301954)
  assert.equal(art.levels.length, 0)
  assert.equal(art.tilesets.length, 0)
  assert.equal(art.audio.length, 3)
  assert.equal(art.sha256, TestSplit.ART_SHA256)
  const B = Hpk.openPack(readFileSync(B_FILE))
  assert.equal(B.ok, true, B.why)
  for (const [i, k] of KEYS.entries()) {
    const r = Hpk.openLevelFile(FILES[k], art, { key: k })
    assert.equal(r.ok, true, r.why)
    const L = r.file.level, want = B.pack.levels[i]
    for (const f of ["name", "biome", "key", "width", "height", "tileSize", "weather", "objective", "timeLimit", "background", "music", "playerIdle", "playerWalk", "playerJump", "entityCount", "pointCount", "scoreCoin", "scoreStomp", "scoreGoal", "scorePerSecond", "scoreTarget"])
      assert.deepEqual(L[f], want[f], k + " " + f)
    assert.deepEqual(L.physics, want.physics)
    assert.deepEqual(L.layers, want.layers)
    assert.deepEqual(L.points, want.points)
    assert.equal(L.entities.length, want.entities.length)
    L.entities.forEach((e, n) => {
      const w = want.entities[n]
      if (e.type === Hpk.ENT_EXIT) { assert.equal(e.a, -1); assert.equal(e.b, -1); assert.deepEqual(Object.assign({}, e, { a: w.a, b: w.b }), w) }
      else assert.deepEqual(e, w, k + " entity " + n)
    })
    assert.equal(r.file.tileset.count, B.pack.tilesets[want.tileset].count)
    assert.ok(r.file.arrivals[""] === 0 && r.file.arrivals["@left"] === L.entities.length - 2 && r.file.arrivals["@right"] === L.entities.length - 1, JSON.stringify(r.file.arrivals))
    assert.equal(r.file.exits.length > 0, i < KEYS.length - 1, k + ": every level but the last has an exit")
  }
})

// ---------------------------------------------------------------- 1-3: the lazy world equals the bundled one

function bundled() {
  const B = readFileSync(B_FILE)
  const r = Hpk.openPack(B)
  assert.equal(r.ok, true, r.why)
  return { bytes: new Uint8Array(B), pack: r.pack, keys: r.pack.levels.map((l) => l.key) }
}
const variantB = {}
function bundledFor(B, sc) {
  if (!sc.variant) return Sim.worldFromPack(B.pack)
  if (!variantB[sc.variant]) {
    const r = Hpk.openPack(patchEntities(B.bytes, sc.patches, 0, Hpk.ENT_COIN))
    assert.equal(r.ok, true, r.why)
    variantB[sc.variant] = Sim.worldFromPack(r.pack)
  }
  return variantB[sc.variant]
}
function filesFor(sc) {
  if (!sc.variant) return FILES
  const f = Object.assign({}, FILES)
  f["swamp-1"] = patchEntities(FILES["swamp-1"], sc.patches, 0, Hpk.ENT_COIN)
  return f
}
function runBundled(levels, keys, sc, proj) {
  const w = Sim.worldInit(levels, sc.start)
  const at = () => proj ? proj(keys[w.level], w.s) : keys[w.level] + " " + Sim.hex8(Sim.simHash(w.s))
  const out = [at()]
  for (const b of sc.inputs) { Sim.worldStep(levels, w, b); out.push(at()) }
  return { seq: out, exits: w.exits, status: w.s.status, key: keys[w.level], score: w.s.score }
}

test("1. B == the lazy world with a synchronous loader: (level key, simHash) every step, 11 scripts", { skip: refSkip }, () => {
  const B = bundled()
  const scripts = allScripts(Sim.worldFromPack(B.pack))
  assert.equal(scripts.length, 11)
  let steps = 0, exits = 0
  for (const sc of scripts) {
    const want = runBundled(bundledFor(B, sc), B.keys, sc)
    const g = game(filesFor(sc), { startKey: B.keys[sc.start] })
    assert.equal(g.holding, null, "a synchronous loader never holds")
    const seq = [cur(g)]
    for (const b of sc.inputs) { assert.equal(g.step(b), true); assert.equal(g.holding, null); seq.push(cur(g)) }
    const bad = seq.findIndex((v, i) => v !== want.seq[i])
    assert.equal(bad, -1, `${sc.name}: diverges at step ${bad} (lazy ${seq[bad]} vs B ${want.seq[bad]})`)
    assert.equal(g.w.exits, want.exits)
    steps += sc.inputs.length; exits += want.exits
    console.log(`# ${sc.name}: ${sc.inputs.length} steps, ${want.exits} exits, ends in ${want.key} status ${want.status} score ${want.score}`)
  }
  assert.ok(exits >= 2, "the scripts cross exits")
  console.log(`# lazy == B: 11 scripts, ${steps} steps, ${exits} crossings`)
})

test("2. asynchronous loader with random delays: the same sequence over the steps executed; holds keep the frame", { skip: refSkip }, async () => {
  const B = bundled()
  const scripts = allScripts(Sim.worldFromPack(B.pack))
  let holds = 0, held = 0
  for (const [n, sc] of scripts.entries()) {
    const want = runBundled(bundledFor(B, sc), B.keys, sc)
    let seed = 0x5117 + n
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 }
    const files = filesFor(sc)
    const loader = (key, done) => setTimeout(() => done(files[key]), Math.floor(rnd() * 30))
    const g = game(files, { startKey: B.keys[sc.start] }, loader)
    const settle = async () => {
      if (!g.holding) return
      holds++
      const key = g.holding.key, frame = g.w.s ? cur(g) : ""
      assert.ok(KEYS.includes(key), "the hold names the level being loaded: " + key)
      while (g.holding) {
        held++
        assert.equal(g.loadingKey(), key)
        if (g.w.s) { assert.equal(cur(g), frame, "nothing steps while holding"); assert.equal(g.w.s.status, Sim.ST_PLAYING) }
        assert.equal(g.step(Sim.IN_RIGHT), false, "input is refused while holding")
        await sleep(2)
      }
    }
    await settle()
    const seq = [cur(g)]
    for (let i = 0; i < sc.inputs.length; i++) {
      if (i % 101 === 0 && rnd() < 0.5) await sleep(rnd() * 20) // sometimes the prefetch lands first
      assert.equal(g.step(sc.inputs[i]), true)
      await settle()
      seq.push(cur(g))
    }
    const bad = seq.findIndex((v, i) => v !== want.seq[i])
    assert.equal(bad, -1, `${sc.name}: diverges at step ${bad} (lazy ${seq[bad]} vs B ${want.seq[bad]})`)
  }
  assert.ok(holds >= scripts.length, `every run held at least once (start) (${holds} holds)`)
  console.log(`# async: 11 scripts equal B over executed steps; ${holds} holds, polled ${held} times`)
})

test("3. B vs today's bundled pack: the same player (key, x, y, vx, vy, score, status, onGround) every step", { skip: refSkip }, () => {
  const B = bundled()
  const D = Hpk.openPack(packBytes())
  assert.equal(D.ok, true)
  const Dkeys = D.pack.levels.map((l) => l.key)
  assert.deepEqual(Dkeys, B.keys)
  // D has only the edge entries some exit names (swamp-1's @right, from lab-1's exit-left; the door arrives at
  // lab-1's spawn); B has both edge entries in every level
  assert.deepEqual(B.pack.levels.map((l, i) => l.entities.length - D.pack.levels[i].entities.length), [1, 2, 2], "B has both edge entries everywhere; D has the referenced ones")
  const proj = (k, s) => [k, s.px, s.py, s.vx, s.vy, s.score, s.status, s.onGround].join(" ")
  const scripts = allScripts(Sim.worldFromPack(D.pack))
  for (const sc of scripts) {
    const dl = sc.variant ? Sim.worldFromPack(Hpk.openPack(patchEntities(packBytes(), sc.patches, 0, Hpk.ENT_COIN)).pack) : Sim.worldFromPack(D.pack)
    const a = runBundled(dl, Dkeys, sc, proj), b = runBundled(bundledFor(B, sc), B.keys, sc, proj)
    const bad = a.seq.findIndex((v, i) => v !== b.seq[i])
    assert.equal(bad, -1, `${sc.name}: player differs at step ${bad} (today ${a.seq[bad]} vs B ${b.seq[bad]})`)
  }
})

test("the split QML run: golden checkpoints of qmlScript() on the lazy world", () => {
  const sc = qmlScript()
  const g = game(FILES)
  const at = [cur(g)]
  for (const b of sc.inputs) { g.step(b); at.push(cur(g)) }
  const now = { script: sc.name, checkpoints: SPLIT_GOLDEN.checkpoints.map((c) => ({ step: c.step, hash: at[c.step] })), exits: g.w.exits, key: g.w.key, status: g.w.s.status, score: g.w.s.score }
  if (process.env.UPDATE_GOLDEN) {
    const steps = [0, 1, 60, 300, 600, 900, 1200, sc.inputs.length]
    const gold = { script: sc.name, checkpoints: steps.map((s) => ({ step: s, hash: at[s] })), exits: g.w.exits, key: g.w.key, status: g.w.s.status, score: g.w.s.score }
    writeFileSync(join(here, "qml-game", "golden-split.mjs"), "// Written by `UPDATE_GOLDEN=1 node --test test/game-split.test.mjs`.\n// (level key, simHash) of qmlScript() after N steps on the lazy world over the embedded starter split;\n// the bundled pack B gives the same sequence (game-split.test.mjs, test 1).\nexport const SPLIT_GOLDEN = " + JSON.stringify(gold, null, 2) + "\n")
    return
  }
  assert.deepEqual(now, SPLIT_GOLDEN)
  assert.ok(SPLIT_GOLDEN.exits >= 1 && SPLIT_GOLDEN.exits >= 2 && SPLIT_GOLDEN.key === "sewers-1" && SPLIT_GOLDEN.status === Sim.ST_WON, "the QML split run crosses lab-1 into sewers-1 and wins")
})

test("the lazy world draws exactly what B draws (art added per level as it loads)", { skip: refSkip }, () => {
  const B = bundled()
  const bArt = Art.prepareArt(B.pack, { maxPixels: 4 << 20 })
  assert.equal(bArt.ok, true)
  const art = Art.newArt()
  const added = []
  const g = game(FILES, { onLevel: (gm, i) => { added.push(gm.keys[i]); return Art.addLevelArt(art, gm.pack, i, { maxPixels: 4 << 20 }) } })
  assert.deepEqual(added.sort(), ["lab-1", "swamp-1"], "both levels loaded (prefetch) and got art")
  const sc = qmlScript(), levelsB = Sim.worldFromPack(B.pack), w = Sim.worldInit(levelsB, 0)
  const fa = new Uint32Array(Art.SCREEN_W * Art.PLAY_H), fb = new Uint32Array(fa.length)
  let frames = 0
  for (let i = 0; i < sc.inputs.length; i++) {
    g.step(sc.inputs[i]); Sim.worldStep(levelsB, w, sc.inputs[i])
    if (i % 50 === 0 || i === sc.inputs.length - 1) {
      Art.composeFrame(fa, g.pack, art, g.w.level, g.sims[g.w.level], g.w.s)
      Art.composeFrame(fb, B.pack, bArt, w.level, levelsB[w.level], w.s)
      assert.equal(Buffer.compare(Buffer.from(fa.buffer), Buffer.from(fb.buffer)), 0, "frame at step " + i + " in " + g.w.key)
      frames++
    }
  }
  assert.equal(g.w.key, "sewers-1")
  assert.equal(art.pixels, bArt.pixels, "the same art in all")
  console.log(`# draw: ${frames} frames of the split world equal B's, in both levels`)
})

// ---------------------------------------------------------------- 4: hostile split inputs

function refusedArt(label, b) {
  let r
  assert.doesNotThrow(() => { r = Hpk.openArt(b) }, label)
  assert.equal(r.ok, false, label + " was accepted")
  assert.equal(typeof r.why, "string")
  return r.why
}
function refusedLevel(label, b, key, art) {
  let r
  assert.doesNotThrow(() => { r = Hpk.openLevelFile(b, art || artOf(), { key: key || "swamp-1" }) }, label)
  assert.equal(r.ok, false, label + " was accepted")
  assert.equal(typeof r.why, "string")
  return r.why
}
const lvlRec = (b) => u32(b, u32(b, sectionAt(b, "LVLS") + 4))
const lnkRec = (b) => u32(b, u32(b, sectionAt(b, "LNKS") + 4))
/** Replace the first occurrence of an ASCII string (NUL-terminated, same length) in STRS. */
function patchString(b, from, to) {
  assert.equal(from.length, to.length)
  const c = new Uint8Array(b), s = sectionAt(c, "STRS"), off = u32(c, s + 4), end = off + u32(c, s + 8)
  for (let i = off; i < end; i++) {
    let ok = c[i - 1] === 0 || i === off
    for (let k = 0; ok && k < from.length; k++) if (c[i + k] !== from.charCodeAt(k)) ok = false
    if (ok && c[i + from.length] === 0) { for (let k = 0; k < to.length; k++) c[i + k] = to.charCodeAt(k); return c }
  }
  throw new Error("string " + from + " not found")
}

test("4a. hostile art files are refused with a reason", () => {
  const cuts = new Set([16, 17, 100, 143, 144, 1000, ART.length - 1])
  for (let k = 1; k < 60; k++) cuts.add(16 + Math.floor((ART.length - 17) * k / 60))
  for (const c of cuts) refusedArt("art cut at " + c, ART.slice(0, c))
  const f = (v) => { const b = new Uint8Array(ART); put32(b, 12, v); return b }
  assert.match(refusedArt("art flags 0", f(0)), /flags|art/)
  assert.match(refusedArt("art flags 2", f(2)), /flags|art/)
  assert.match(refusedArt("start key Swamp-1", patchString(ART, "swamp-1", "Swamp-1")), /key/)
  assert.match(refusedArt("start key swamp/1", patchString(ART, "swamp-1", "swamp/1")), /key/)
  const kind = new Uint8Array(ART); put32(kind, lnkRec(kind), 2); assert.match(refusedArt("LNKS kind 2", kind), /LNKS/)
  const tag = new Uint8Array(ART); tag[sectionAt(tag, "LNKS")] = 0x58; assert.match(refusedArt("no LNKS", tag), /LNKS/)
  const til = new Uint8Array(ART); put32(til, sectionAt(til, "TILS") + 12, 1); refusedArt("TILS count 1", til)
  const lv = new Uint8Array(ART); put32(lv, sectionAt(lv, "LVLS") + 12, 1); refusedArt("LVLS count 1", lv)
  const big = new Uint8Array(Hpk.LIMITS.maxBytes + 1); big.set(ART); assert.match(refusedArt("art over 16 MB", big), /larger/)
})

test("4b. hostile level files are refused with a reason", () => {
  const art = artOf(), S = FILES["swamp-1"]
  for (let k = 0; k < 50; k++) { const c = 16 + Math.floor((S.length - 17) * k / 50); refusedLevel("level cut at " + c, S.slice(0, c)) }
  const lk = lnkRec(S), L = lvlRec(S), ents = u32(S, L + 44)
  const one = (label, mut, re, key) => { const b = new Uint8Array(S); mut(b); const why = refusedLevel(label, b, key); if (re) assert.match(why, re, label + ": " + why); return why }
  one("wrong art sha", (b) => { b[lk + 4] ^= 1 }, /art/)
  one("flags 1", (b) => put32(b, 12, 1), /flags|level/)
  one("LNKS kind 1", (b) => put32(b, lk, 1), /LNKS/)
  one("entity sprite = art sprite count", (b) => put16(b, ents + 24 * 1 + 2, art.sprites.length), /sprite/)
  one("enemy dead sprite out of range", (b) => { for (let k = 0; k < (b[L + 30] | (b[L + 31] << 8)); k++) if (b[ents + 24 * k] === Hpk.ENT_ENEMY) { put16(b, ents + 24 * k + 22, 9999); return } throw new Error("no enemy") }, /sprite/)
  one("player sprite out of range", (b) => put16(b, L + 26, art.sprites.length), /sprite/)
  one("background out of range", (b) => put16(b, L + 20, art.sprites.length), /background|sprite/)
  one("music = art audio count", (b) => put16(b, L + 22, art.audio.length), /music|audio/)
  one("level tileset 1", (b) => put16(b, L + 18, 1), /tileset/)
  const exitAt = (b) => { for (let k = 0; k < (b[L + 30] | (b[L + 31] << 8)); k++) if (b[ents + 24 * k] === Hpk.ENT_EXIT) return ents + 24 * k; throw new Error("no exit") }
  one("exit entity a = 0 (a pack index)", (b) => put16(b, exitAt(b) + 16, 0), /exit/)
  one("LNKS exit on a coin", (b) => put16(b, u32(b, lk + 40), 1), /exit/)
  one("LNKS exit entity 999", (b) => put16(b, u32(b, lk + 40), 999), /exit/)
  one("arrival on a coin", (b) => put16(b, u32(b, lk + 48), 1), /arrival/)
  one("exit table out of range", (b) => put32(b, lk + 40, 0xfffffff0), /LNKS|exit/)
  one("exit count 2^31", (b) => put32(b, lk + 36, 0x80000000), /LNKS|exit/)
  one("arrival count 65536", (b) => put32(b, lk + 44, 65536), /LNKS|arrival/)
  assert.match(refusedLevel("lab-1 asked for, swamp-1 given", S, "lab-1"), /key/)
  assert.match(refusedLevel("own key Swamp-1", patchString(S, "swamp-1", "Swamp-1"), "Swamp-1"), /key/)
  // duplicate arrival names, through the fixture writer (which reproduces the real file first)
  const p = levelParts(S)
  assert.equal(Buffer.compare(Buffer.from(writeLevel(p)), Buffer.from(S)), 0, "the fixture writer reproduces split.ts")
  assert.equal(Buffer.compare(Buffer.from(writeLevel(levelParts(FILES["lab-1"]))), Buffer.from(FILES["lab-1"])), 0)
  const dup = Object.assign({}, p, { arrivals: p.arrivals.concat([{ entity: 0, name: "@left" }]) })
  assert.match(refusedLevel("duplicate arrival", writeLevel(dup)), /arrival/)
  // counts over the per-file caps
  const wide = Object.assign({}, p, { width: Hpk.LIMITS.maxLevelWidth + 1, layers: [0, 1, 2].map(() => new Uint8Array((Hpk.LIMITS.maxLevelWidth + 1) * p.height * 2)) })
  assert.match(refusedLevel("width over the cap", writeLevel(wide)), /size|width/)
  const many = Object.assign({}, p, { entities: p.entities.concat(Array.from({ length: Hpk.LIMITS.maxEntities }, () => entity(Hpk.ENT_COIN, 100, 100))), arrivals: [] , exits: [] })
  assert.match(refusedLevel("entities over the cap", writeLevel(many)), /entities/)
  const huge = Object.assign({}, p, { width: 1024, height: 100, layers: [0, 1, 2].map(() => new Uint8Array(1024 * 100 * 2)) })
  const hb = writeLevel(huge)
  assert.ok(hb.length > Hpk.LIMITS.maxLevelFileBytes)
  assert.match(refusedLevel("level file over 512 KB", hb), /512|larger/)
})

/** The starter's swamp-1 as parts, with extra exits to the given keys (entities placed far right, out of reach, unless near). */
function startWithExits(keys, near) {
  const p = levelParts(FILES["swamp-1"])
  const ents = p.entities.slice(), exits = p.exits.slice()
  for (const k of keys) {
    exits.push({ entity: ents.length, to: k, arrival: "" })
    ents.push(entity(Hpk.ENT_EXIT, k === near ? 64 : 900, 128, { w: 16, h: 32, a: -1, b: -1 }))
  }
  // the arrivals point at the edge entries, which must stay last: move them behind the new exits
  const n0 = p.entities.length
  const edges = ents.splice(n0 - 2, 2)
  ents.push(...edges)
  for (const x of exits) if (x.entity >= n0 - 2) x.entity -= 2
  const arrivals = p.arrivals.map((a) => (a.entity >= n0 - 2 ? { entity: a.entity + keys.length, name: a.name } : a))
  return writeLevel(Object.assign({}, p, { entities: ents, exits, arrivals }))
}
/** lab-1 renamed to `key` (its exit still leads back to swamp-1). */
function labAs(key, mut) {
  const p = levelParts(FILES["lab-1"])
  const q = Object.assign({}, p, { key, name: "Lab " + key })
  if (mut) mut(q)
  return writeLevel(q)
}

test("4c. an exit that cannot be followed does nothing, and says why (never a silent hang)", async () => {
  const run = (g, n) => { for (let i = 0; i < n && !g.holding; i++) g.step(Sim.IN_RIGHT | (i % 50 < 22 ? Sim.IN_JUMP : 0)) }
  // a level that fails to load
  for (const [label, bytes, re] of [["refused bytes", FILES["lab-1"].slice(0, 500), /Could not load lab-1/], ["a loader error", "network down", /Could not load lab-1: network down/], ["the wrong level", FILES["swamp-1"], /Could not load lab-1: .*key/]]) {
    const files = Object.assign({}, FILES, { "lab-1": bytes })
    const g = game(files)
    assert.equal(g.status("lab-1"), "failed", label)
    assert.ok(g.notices.some((m) => re.test(m)), label + ": " + JSON.stringify(g.notices))
    assert.equal(g.sims[0].entities.filter((e) => e.type === Sim.ENT.exit)[0].a, -1, label + ": the exit is inert")
    run(g, 1800)
    assert.equal(g.holding, null)
    assert.notEqual(g.w.s.status, Sim.ST_EXIT)
    assert.equal(g.w.key, "swamp-1")
  }
  // the same when the failure comes while the player is already holding at the exit
  let fail = null
  const g = game(FILES, {}, (key, done) => { if (key === "lab-1") fail = done; else done(FILES[key]) })
  const sc = qmlScript()
  let i = 0
  while (i < sc.inputs.length && !g.holding) g.step(sc.inputs[i++])
  assert.equal(g.holding && g.holding.key, "lab-1", "holds at the exit while lab-1 loads")
  const frame = cur(g)
  await sleep(5)
  assert.equal(cur(g), frame)
  fail("timed out")
  assert.equal(g.holding, null, "the hold ends when the load fails")
  assert.ok(g.notices.some((m) => /Could not load lab-1: timed out/.test(m)))
  assert.notEqual(g.w.s.status, Sim.ST_EXIT)
  for (; i < sc.inputs.length; i++) g.step(sc.inputs[i])
  assert.equal(g.w.key, "swamp-1", "the player stays in swamp-1 and keeps playing")
  // an exit to something outside the game
  const outFiles = Object.assign({}, FILES, { "swamp-1": patchString(FILES["swamp-1"], "lab-1", "lab/1") })
  const out = game(outFiles, {}, (key, done) => { assert.notEqual(key, "lab/1"); done(outFiles[key]) })
  assert.ok(out.notices.includes("This exit leads outside this game"), JSON.stringify(out.notices))
  assert.equal(out.sims[0].entities.filter((e) => e.type === Sim.ENT.exit)[0].a, -1)
  for (const bad of ["other:lab-1", "../lab-1", "LAB-1", "lab_1"]) {
    const gg = game(Object.assign({}, FILES, { "swamp-1": startWithExits([bad]) }))
    assert.ok(gg.notices.includes("This exit leads outside this game"), bad)
  }
  // an arrival name the target does not have
  const mp = levelParts(FILES["swamp-1"])
  mp.exits = mp.exits.map((x) => Object.assign({}, x, { arrival: "@lefx" }))
  const miss = game(Object.assign({}, FILES, { "swamp-1": writeLevel(mp) }))
  assert.ok(miss.notices.some((m) => /lab-1.*has no arrival "@lefx"/.test(m)), JSON.stringify(miss.notices))
  assert.equal(miss.sims[0].entities.filter((e) => e.type === Sim.ENT.exit)[0].a, -1)
  // a start level that cannot load: an error, not a hang
  const dead = World.createGame(ART, syncLoader({}), {}).game
  dead.start()
  assert.match(dead.error, /Could not load swamp-1/)
  assert.equal(dead.step(Sim.IN_RIGHT), false)
})

test("4d. limits are cumulative across the files of one game", () => {
  const big = (k) => labAs(k, (q) => { q.width = 1024; q.height = 40; q.layers = [0, 1, 2].map(() => new Uint8Array(1024 * 40 * 2)); q.exits = []; q.entities = q.entities.slice(0, 1).concat(q.entities.slice(-2)); q.arrivals = [{ entity: 0, name: "" }, { entity: 1, name: "@left" }, { entity: 2, name: "@right" }] })
  // cells: 30 levels of 1024 x 40 cells each pass alone, not together
  const keys = Array.from({ length: 30 }, (_, i) => "big-" + i)
  const files = { "swamp-1": startWithExits(keys) }
  for (const k of keys) files[k] = big(k)
  assert.equal(Hpk.openLevelFile(files["big-0"], artOf(), { key: "big-0" }).ok, true, "one alone is fine")
  let g = game(files, { prefetchPerLevel: 64 })
  const failed = keys.filter((k) => g.status(k) === "failed")
  assert.ok(failed.length > 0 && failed.length < keys.length, "some fail: " + failed.length)
  assert.ok(g.notices.some((m) => /cells/.test(m)), JSON.stringify(g.notices.slice(-2)))
  assert.ok(g.stats.cells <= Hpk.LIMITS.maxCellsTotal)
  // entities: 1000 each, cumulative cap
  const ek = Array.from({ length: 12 }, (_, i) => "crowd-" + i)
  const ef = { "swamp-1": startWithExits(ek) }
  // 1000 coins each, before the edge entries (which stay last, where the arrival table points)
  for (const k of ek) ef[k] = labAs(k, (q) => { const n = q.entities.length; const coins = Array.from({ length: 1000 }, () => entity(Hpk.ENT_COIN, 300, 100)); q.entities = q.entities.slice(0, n - 2).concat(coins, q.entities.slice(n - 2)); q.arrivals = q.arrivals.map((a) => (a.entity >= n - 2 ? { entity: a.entity + 1000, name: a.name } : a)) })
  g = game(ef, { prefetchPerLevel: 64 })
  assert.ok(ek.some((k) => g.status(k) === "failed") && g.notices.some((m) => /entities/.test(m)), JSON.stringify(g.notices.slice(-2)))
  assert.ok(g.stats.entities <= World.GAME_LIMITS.maxEntitiesTotal)
  // levels: one level naming 40 others gets world indices for 31 of them
  const lk = Array.from({ length: 40 }, (_, i) => "room-" + i)
  const lf = { "swamp-1": startWithExits(lk), "lab-1": FILES["lab-1"] }
  for (const k of lk) lf[k] = labAs(k)
  g = game(lf, { prefetchPerLevel: 64 })
  assert.equal(g.keys.length, Hpk.LIMITS.maxLevels)
  assert.ok(g.notices.some((m) => /more than 32 levels/.test(m)), JSON.stringify(g.notices.slice(-2)))
  assert.equal(g.sims[0].entities.filter((e) => e.type === Sim.ENT.exit && e.a >= 0).length, 31, "lab-1's exit + 30 rooms")
  // bytes fetched (a lower cap, the same rule), and tilesets
  const cap = ART.length + lf["swamp-1"].length + 3 * lf["room-0"].length + 10
  g = game(lf, { prefetchPerLevel: 64, limits: { maxBytes: cap } })
  assert.ok(g.notices.some((m) => /bytes/.test(m)), JSON.stringify(g.notices.slice(-2)))
  assert.ok(g.stats.bytes <= cap && lk.filter((k) => g.status(k) === "ready").length <= 3)
  g = game(lf, { prefetchPerLevel: 64, limits: { maxTilesets: 3 } })
  assert.equal(lk.filter((k) => g.status(k) === "ready").length + (g.status("lab-1") === "ready" ? 1 : 0), 2)
  assert.ok(g.notices.some((m) => /tilesets/.test(m)))
})

test("cloneState copies the power-up timers (a held step restarts from an untouched snapshot)", () => {
  const levels = Sim.worldFromPack(bundled().pack)
  const s = Sim.simInit(levels[0], { boost: [0, 300, 0, 0, 0, 0, 0, 1] })
  const c = World.cloneState(s)
  Sim.simStep(levels[0], s, Sim.IN_RIGHT)
  assert.equal(s.boost[1], 299)
  assert.equal(c.boost[1], 300, "the snapshot keeps its own timers")
  c.taken[0] = 9; assert.notEqual(s.taken[0], 9)
})

test("prefetch: at most 4 in flight, at most 16 per level; a later exit loads when reached", async () => {
  const keys = Array.from({ length: 20 }, (_, i) => "p-" + i)
  const files = { "swamp-1": startWithExits(keys, "p-19") }
  for (const k of keys) files[k] = labAs(k)
  let inFlight = 0, most = 0
  const asked = []
  const loader = (key, done) => {
    asked.push(key); inFlight++; most = Math.max(most, inFlight)
    setTimeout(() => { inFlight--; done(files[key]) }, 3)
  }
  const g = game(files, {}, loader)
  while (g.holding) await sleep(1)
  await sleep(100)
  assert.ok(most <= 4, "at most 4 in flight (" + most + ")")
  const pre = asked.filter((k) => k !== "swamp-1")
  assert.equal(pre.length, 16, "16 prefetched: " + pre.join(","))
  assert.deepEqual(pre, ["lab-1"].concat(keys.slice(0, 15)))
  assert.equal(g.status("p-19"), "idle")
  // run right into the near exit, which leads to p-19 (not prefetched): hold, fetch it first, cross
  let n = 0
  while (!g.holding && g.w.key === "swamp-1" && n++ < 300) g.step(Sim.IN_RIGHT)
  assert.equal(g.holding && g.holding.key, "p-19")
  assert.equal(asked[asked.length - 1], "p-19")
  while (g.holding) await sleep(1)
  assert.equal(g.w.key, "p-19")
})

test("retry: a death or time-up gives a new life in the CURRENT level (score and items kept); B (Sim.worldRetry) == the lazy world (g.retry), every step", { skip: refSkip }, () => {
  const B = bundled()
  const scripts = allScripts(Sim.worldFromPack(B.pack))
  const ended = (s) => s.status === Sim.ST_DEAD || s.status === Sim.ST_TIMEOUT
  let retries = 0, laterLevel = 0, steps = 0, gameOvers = 0
  for (const sc of scripts) {
    const levels = bundledFor(B, sc)
    const w = Sim.worldInit(levels, sc.start)
    const g = game(filesFor(sc), { startKey: B.keys[sc.start] })
    const want = [], seq = []
    const atB = () => B.keys[w.level] + " " + Sim.hex8(Sim.simHash(w.s))
    want.push(atB()); seq.push(cur(g))
    for (const b of sc.inputs) {
      if (ended(w.s)) {
        const key = B.keys[w.level], deathScore = w.s.score, deathTaken = Array.from(w.s.taken), livesBefore = w.s.lives, coins = w.s.coins
        Sim.worldRetry(levels, w); assert.equal(g.retry(), true)
        assert.equal(B.keys[w.level], key, "a retry stays in the level it happened in")
        if (livesBefore > 1) {
          assert.equal(w.s.status, Sim.ST_PLAYING)
          assert.equal(w.s.lives, livesBefore - 1, "a new life costs one")
          assert.equal(w.s.score, deathScore, "a new life keeps the score")
          assert.equal(w.s.coins, coins, "a new life keeps the coins")
          assert.deepEqual(Array.from(w.s.taken), deathTaken, "a new life keeps what was collected (Jef: items do not respawn)")
          retries++
          if (key !== B.keys[sc.start]) laterLevel++
        } else {
          // the last life: GAME OVER, then the game starts again from level 1 (Jef 2026-12-23)
          assert.equal(w.s.status, Sim.ST_GAMEOVER); assert.equal(w.s.lives, 0)
          assert.equal(cur(g), B.keys[w.level] + " " + Sim.hex8(Sim.simHash(w.s)))
          // 'start' = the game's start level: level 0 in a pack (Sim.worldContinue), the start key in a split game
          if (sc.start === 0) Sim.worldContinue(levels, w, "start")
          else { const c = w.continues + 1; Object.assign(w, Sim.worldInit(levels, sc.start)); w.continues = c }
          assert.equal(g.continueGame("start"), true)
          assert.equal(w.level, sc.start); assert.equal(w.s.lives, Sim.START_LIVES); assert.equal(w.s.score, 0); assert.equal(w.s.coins, 0)
          assert.equal(g.w.continues, w.continues)
          gameOvers++
        }
      }
      Sim.worldStep(levels, w, b); assert.equal(g.step(b), true)
      want.push(atB()); seq.push(cur(g))
    }
    const bad = seq.findIndex((v, i) => v !== want[i])
    assert.equal(bad, -1, `${sc.name}: diverges at step ${bad} (lazy ${seq[bad]} vs B ${want[bad]})`)
    assert.equal(g.w.retries, w.retries)
    steps += sc.inputs.length
  }
  assert.ok(retries > 0, "the scripts die")
  assert.ok(laterLevel > 0, "some death happens after crossing into a later level (the case Jef asked for)")
  assert.ok(gameOvers > 0, "some run loses every life and starts again from level 1")
  console.log(`# retry: 11 scripts, ${steps} steps, ${retries} retries (${laterLevel} in a later level), lazy == B`)
})

test("retry keeps what was taken: coins collected before dying stay collected, and the score stays", () => {
  // A hand-made 1-level check on the bundled starter world: take swamp-1's state, die, retry.
  const levels = Sim.worldFromPack(Hpk.openPack(packBytes()).pack)
  const w = Sim.worldInit(levels, 0)
  const before = Array.from(w.s.taken)
  // walk right until something is taken (or 600 steps)
  let k = 0
  while (k < 600 && Array.from(w.s.taken).every((v, i) => v === before[i]) && w.s.status === Sim.ST_PLAYING) { Sim.worldStep(levels, w, Sim.IN_RIGHT | (k % 40 < 10 ? Sim.IN_JUMP : 0)); k++ }
  const taken = Array.from(w.s.taken), score = w.s.score
  assert.notDeepEqual(taken, before, "something was collected")
  w.s.status = Sim.ST_DEAD
  Sim.worldRetry(levels, w)
  assert.deepEqual(Array.from(w.s.taken), taken, "collected items do not respawn")
  assert.equal(w.s.score, score)
  assert.equal(w.s.status, Sim.ST_PLAYING)
  assert.equal(w.retries, 1)
})
