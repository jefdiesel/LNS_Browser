// Pack reader (hpk.mjs) and engine (sim.mjs) of the built-in game player.
//
//   node --test test/game.test.mjs
//
// Always run: the embedded test pack decodes and opens; hostile packs are refused fast and never throw;
// a pack that passes validation can be played and drawn without throwing.
// Run when the handheld project's reference copy is present (GAME_REF_DIR, default: the folder above
// this repo, holding ref/game and game-assets): pixels equal the C reader's dump (hpk_test.c, built with
// cc), and per-step world hashes of sim.mjs (from the PACK) equal sim.ts (from the level JSON) and
// hsim.h (from the pack) for every parity script.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Art from "../basecamp/qml/game/art.mjs"
import { packBytes, decodeBase64, PACK_SHA256, PACK_SIZE } from "./qml-game/testpack.mjs"
import { qmlScript } from "./qml-game/scripts.mjs"
import { u32, put32, put16, sectionAt, firstItem, VARIANTS, allScripts as scriptsFor } from "./game-helpers.mjs"
const u16 = (b, o) => b[o] | (b[o + 1] << 8)
import { GOLDEN } from "./qml-game/golden.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const REF = resolve(process.env.GAME_REF_DIR || join(here, "..", ".."))
const REF_GAME = join(REF, "ref", "game")
const ASSETS = join(REF, "game-assets")
const WORK = join(REF, "tmp", "game-test")
const haveRef = existsSync(join(REF_GAME, "pipeline", "core", "sim.ts")) && existsSync(join(ASSETS, "manifest.json"))
const haveC = existsSync(join(REF_GAME, "pipeline", "c", "hpk_test.c"))
const refSkip = haveRef ? false : "reference copy of the handheld project not found (set GAME_REF_DIR)"

const PACK = packBytes()
const opened = Hpk.openPack(PACK)

function cBinary() {
  mkdirSync(WORK, { recursive: true })
  const bin = join(WORK, "hpk_test")
  // rebuild whenever refDir's C sources are newer than the binary (a stale engine once hid a real change)
  const srcs = ["hpk_test.c", "hpk.h", "hsim.h"].map((f) => join(REF_GAME, "pipeline", "c", f))
  const stale = !existsSync(bin) || srcs.some((f) => statSync(f).mtimeMs > statSync(bin).mtimeMs)
  if (stale) execFileSync("cc", ["-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-pedantic", "-o", bin, join(REF_GAME, "pipeline", "c", "hpk_test.c")])
  return bin
}
let cbin = null
let cSkip = haveC ? false : "hpk_test.c not found"
if (haveC) { try { cbin = cBinary() } catch (e) { cSkip = "cc failed: " + e.message } }

// ---------------------------------------------------------------- the embedded pack

const clone = () => new Uint8Array(PACK)


test("testpack.mjs decodes to the starter pack (own base64 decoder, sha256 pinned)", () => {
  assert.equal(PACK.length, PACK_SIZE)
  assert.equal(createHash("sha256").update(PACK).digest("hex"), PACK_SHA256)
  if (haveRef) assert.equal(Buffer.compare(Buffer.from(PACK), readFileSync(join(REF_GAME, "packs", "starter.pack"))), 0)
  // the decoder against node's, on awkward lengths and padding
  for (let n = 0; n < 70; n++) {
    const raw = Buffer.from(Array.from({ length: n }, (_, i) => (i * 97 + n * 13) & 255))
    assert.deepEqual(Buffer.from(decodeBase64(raw.toString("base64"))), raw)
  }
  for (const bad of ["A", "AB=", "A===", "@@@@", "AAAA AAA", "AA=A", "\u00e9AAA"]) assert.equal(decodeBase64(bad), null, bad)
})

test("hpk.mjs opens the starter pack", () => {
  assert.equal(opened.ok, true, opened.why)
  const p = opened.pack
  assert.equal(p.palettes.length, 786)
  assert.equal(p.tilesets.length, 3)
  assert.equal(p.sprites.length, 783)
  assert.equal(p.levels.length, 3)
  assert.equal(p.audio.length, 3)
  assert.equal(p.meta.name, "Starter pack")
  assert.equal(p.meta.licenses.length, 1)
  assert.match(p.meta.licenses[0], /^CC0-1\.0: /)
  assert.deepEqual(p.levels.map((l) => [l.name, l.key, l.width, l.height, l.tileSize, l.entities.length]), [["Swamp 1", "swamp-1", 60, 12, 16, 31], ["Lab 1", "lab-1", 100, 12, 16, 40], ["Sewers 1", "sewers-1", 50, 36, 16, 52]])
  assert.deepEqual(p.levels.map((l) => p.tilesets[l.tileset].count), [9, 22, 23])
  const exit = p.levels[0].entities.find((e) => e.type === Hpk.ENT_EXIT)
  assert.equal(exit.a, 1)
  assert.equal(exit.b, -1, "Swamp 1's door arrives at Lab 1's start")
  assert.notEqual(exit.sprite, Hpk.NONE, "the door is drawn")
  assert.equal(p.sprites[exit.sprite].name, "items/decor/lab/reinforced-door")
  assert.equal(p.sprites[p.levels[0].background].name, "backgrounds/swamp")
  assert.equal(p.sprites[p.levels[0].background].frameW, 320)
  assert.equal(p.sprites[p.levels[0].background].frameH, 192)
  assert.equal(Hpk.looksLikePack(PACK), true)
})

test("pixel decoding: nibble order, RGB565 expansion, out-of-palette index", () => {
  // 4 bpp: the even (left) pixel is the HIGH nibble; pixels pack across rows
  assert.deepEqual(Array.from(Hpk.decodeIndices(new Uint8Array([0x12, 0x34, 0x50]), 0, 5, 1, 4)), [1, 2, 3, 4, 5])
  assert.deepEqual(Array.from(Hpk.decodeIndices(new Uint8Array([0xAB, 0xCD]), 0, 1, 3, 4)), [10, 11, 12])
  // 565 → 888 expansion as hpk_test.c: white, pure red, pure green, pure blue
  const rgba = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24]
  assert.deepEqual(rgba(Hpk.rgb565ToRgba(0xFFFF)), [255, 255, 255, 255])
  assert.deepEqual(rgba(Hpk.rgb565ToRgba(0xF800)), [255, 0, 0, 255])
  assert.deepEqual(rgba(Hpk.rgb565ToRgba(0x07E0)), [0, 255, 0, 255])
  assert.deepEqual(rgba(Hpk.rgb565ToRgba(0x001F)), [0, 0, 255, 255])
  assert.deepEqual(rgba(Hpk.rgb565ToRgba(0x8410)), [132, 130, 132, 255])
  // index 0 and indices past the palette are transparent
  const p = opened.pack
  const pal = Hpk.paletteRgba(p, 0)
  assert.equal(pal[0], 0)
  for (let k = p.palettes[0].count; k < 256; k++) assert.equal(pal[k], 0)
})

test("every sprite frame and tile equals the C reader's dump (hpk_test --dump)", { skip: refSkip || cSkip }, () => {
  const dir = join(WORK, "dump")
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  execFileSync(cbin, [join(REF_GAME, "packs", "starter.pack"), "--dump", dir], { stdio: "pipe" })
  const readPam = (f) => {
    const buf = readFileSync(f)
    const end = buf.indexOf("ENDHDR\n") + 7
    const head = buf.subarray(0, end).toString()
    const w = Number(head.match(/WIDTH (\d+)/)[1]), h = Number(head.match(/HEIGHT (\d+)/)[1])
    return { w, h, rgba: buf.subarray(end, end + w * h * 4) }
  }
  const p = opened.pack
  let frames = 0, tiles = 0, opaque = 0
  for (let si = 0; si < p.sprites.length; si++) {
    for (let f = 0; f < p.sprites[si].frames; f++, frames++) {
      const want = readPam(join(dir, `s${si}_${f}.pam`))
      const got = Hpk.spriteFrame(p, si, f)
      assert.equal(got.w, want.w); assert.equal(got.h, want.h)
      const g8 = new Uint8Array(got.px.buffer, got.px.byteOffset, got.px.length * 4)
      assert.equal(Buffer.compare(Buffer.from(g8), want.rgba), 0, `sprite ${si} frame ${f}`)
      for (let i = 3; i < g8.length; i += 4) if (g8[i]) opaque++
    }
  }
  // the characters and every sprite box, as the C reader prints them (index.txt: look i default strips... name / box i x y w h)
  const ix = readFileSync(join(dir, "index.txt"), "utf8").split("\n")
  const looksC = ix.filter((l) => l.startsWith("look ")), boxesC = ix.filter((l) => l.startsWith("box "))
  assert.equal(looksC.length, p.looks.list.length)
  p.looks.list.forEach((L, i) => assert.equal(looksC[i], "look " + i + " " + (i === p.looks.defaultLook ? 1 : 0) + " " + L.rows.map((r) => r.join(" ")).join(" ") + " " + L.name))
  assert.equal(boxesC.length, p.sprites.length)
  p.sprites.forEach((sp, i) => assert.equal(boxesC[i], "box " + i + " " + sp.boxX + " " + sp.boxY + " " + sp.boxW + " " + sp.boxH))
  for (let ti = 0; ti < p.tilesets.length; ti++) {
    for (let k = 0; k < p.tilesets[ti].count; k++, tiles++) {
      const want = readPam(join(dir, `t${ti}_${k}.pam`))
      const got = Hpk.tileImage(p, ti, k)
      const g8 = new Uint8Array(got.px.buffer, got.px.byteOffset, got.px.length * 4)
      assert.equal(Buffer.compare(Buffer.from(g8), want.rgba), 0, `tileset ${ti} tile ${k}`)
    }
  }
  assert.equal(frames, 1774)
  assert.equal(tiles, 54)
  assert.ok(opaque > 100000, "the comparison saw real pixels")
  console.log(`# pixels: ${frames} sprite frames + ${tiles} tiles equal hpk_test's dump (${opaque} opaque pixels)`)
})

// ---------------------------------------------------------------- engine parity

const variantPacks = {}
function packFor(variant) {
  if (!variant) return opened.pack
  if (!variantPacks[variant]) {
    const b = clone()
    const lvl = firstItem(b, "LVLS")
    for (const p of VARIANTS[variant]) {
      assert.equal(p.level, 0)
      const at = u32(b, lvl + 44) + 24 * p.index
      assert.equal(b[at], Hpk.ENT_COIN)
      put16(b, at + 6, p.value)
    }
    const r = Hpk.openPack(b)
    assert.equal(r.ok, true, r.why)
    variantPacks[variant] = { bytes: b, pack: r.pack }
  }
  return variantPacks[variant].pack
}

function runPackWorld(sc) {
  const levels = Sim.worldFromPack(packFor(sc.variant))
  const w = Sim.worldInit(levels, sc.start)
  const hashes = [`${w.level} ${Sim.hex8(Sim.worldHash(w))}`]
  let events = 0, rides = 0, live = 0, gameOvers = 0
  for (const b of sc.inputs) {
    if (sc.retry && (b & Sim.IN_CONTINUE)) Sim.worldContinue(levels, w, "level")
    if (sc.retry && (b & Sim.IN_START_OVER)) Sim.worldContinue(levels, w, "start")
    if (sc.retry && w.s.status === Sim.ST_GAMEOVER) gameOvers++
    if (sc.retry && (w.s.status === Sim.ST_DEAD || w.s.status === Sim.ST_TIMEOUT || (b & Sim.IN_RETRY))) Sim.worldRetry(levels, w)
    const playing = w.s.status === Sim.ST_PLAYING
    Sim.worldStep(levels, w, b & 255)
    if (playing) live++
    events |= w.s.events
    if (w.s.groundPlat >= 0) rides++
    hashes.push(`${w.level} ${Sim.hex8(Sim.worldHash(w))}`)
  }
  return { hashes, events, rides, live, exits: w.exits, level: w.level, status: w.s.status, score: w.s.score, retries: w.retries, continues: w.continues, gameOvers, lives: w.s.lives, coins: w.s.coins, laterRetries: w.laterRetries || 0 }
}

function allScripts() { return scriptsFor(Sim.worldFromPack(opened.pack)) }

test("sim.mjs from the pack == sim.ts from the level JSON == hsim.h from the pack, every step", { skip: refSkip }, () => {
  const scripts = allScripts()
  // the reference run through all three levels with every power-up (refDir f301954 levels/showcase.inputs.json): the win
  const show = join(REF_GAME, "levels", "showcase.inputs.json")
  if (existsSync(show)) { const j = JSON.parse(readFileSync(show, "utf8")); scripts.push({ name: "showcase@0", start: 0, inputs: Array.isArray(j) ? j : j.inputs }) }
  mkdirSync(WORK, { recursive: true })
  const sf = join(WORK, "scripts.json")
  writeFileSync(sf, JSON.stringify(scripts))
  const ref = JSON.parse(execFileSync(process.execPath, ["--experimental-transform-types", "--no-warnings", join(here, "game-ref-runner.mjs"), REF_GAME, ASSETS, sf], { encoding: "utf8", maxBuffer: 1 << 28 }))
  assert.deepEqual(ref.levels, opened.pack.levels.map((l) => l.key), "the pack holds the reference levels in order")
  let steps = 0, live = 0, events = 0, rides = 0, exits = 0, wins = 0, deaths = 0, cSteps = 0
  for (let k = 0; k < scripts.length; k++) {
    const sc = scripts[k], mine = runPackWorld(sc), ts = ref.runs[k]
    assert.equal(ts.name, sc.name)
    assert.equal(mine.hashes.length, sc.inputs.length + 1)
    const bad = mine.hashes.findIndex((h, i) => h !== ts.hashes[i])
    assert.equal(bad, -1, `${sc.name}: sim.mjs and sim.ts diverge at step ${bad} (${mine.hashes[bad]} vs ${ts.hashes[bad]})`)
    if (cbin) {
      const inF = join(WORK, `in_${k}.txt`), outF = join(WORK, `out_${k}.txt`)
      writeFileSync(inF, sc.inputs.join("\n") + "\n")
      let packFile = join(REF_GAME, "packs", "starter.pack")
      if (sc.variant) { packFile = join(WORK, sc.variant + ".pack"); packFor(sc.variant); writeFileSync(packFile, variantPacks[sc.variant].bytes) }
      execFileSync(cbin, [packFile, "--world", String(sc.start), inF, outF], { stdio: "pipe" })
      const c = readFileSync(outF, "utf8").trim().split("\n")
      const badC = mine.hashes.findIndex((h, i) => h !== c[i])
      assert.equal(c.length, mine.hashes.length)
      assert.equal(badC, -1, `${sc.name}: sim.mjs and hsim.h diverge at step ${badC} (${mine.hashes[badC]} vs ${c[badC]})`)
      cSteps += sc.inputs.length
    }
    steps += sc.inputs.length; live += mine.live; events |= mine.events; rides += mine.rides; exits += mine.exits
    if (mine.status === Sim.ST_WON) wins++
    if (mine.status === Sim.ST_DEAD) deaths++
    console.log(`# ${sc.name}: ${sc.inputs.length} steps (${mine.live} while playing), ${mine.exits} exits, ends in level ${mine.level} status ${mine.status} score ${mine.score}`)
  }
  // coverage, so parity cannot pass on frozen states
  assert.ok(steps >= 3000 && live >= 3000, `at least 3000 steps while playing (got ${live} of ${steps})`)
  assert.ok(exits >= 2, "runs cross exits")
  assert.ok(events & Sim.EV_COIN, "a coin is collected")
  assert.ok(events & Sim.EV_ITEM, "a collectible is collected")
  assert.ok(events & Sim.EV_STOMP, "an enemy is stomped")
  assert.ok(rides > 0, "a moving platform is ridden")
  assert.ok(wins >= 1 && deaths >= 1, "runs both win and die")
  console.log(`# parity: ${scripts.length} scripts, ${steps} steps (${live} while playing) equal in sim.mjs, sim.ts${cbin ? ` and hsim.h (${cSteps} steps)` : ""}`)
})

// Power-ups and hits (refDir 672c33c + d4e2b3b): a pack-only variant where Swamp 1's five coins are on the ground and
// become power-ups of more kinds plus the shield (some with short timers, so they run out mid-run). sim.ts == hsim.h
// is the handheld project's test:c; here sim.mjs == hsim.h on the same patched bytes, with retries and continues.
function powerPack() {
  const b = clone(), lvl = firstItem(b, "LVLS"), ents = u32(b, lvl + 44)
  const kinds = [[6, 120], [3, 240], [5, 0], [2, 0], [7, 0]] // freeze runs out before the enemy; the shield is the last one
  for (let n = 0; n < 5; n++) {
    const at = ents + 24 * (n + 1)
    assert.equal(b[at], Hpk.ENT_COIN)
    b[at] = Hpk.ENT_POWER; put16(b, at + 6, 144); put16(b, at + 16, kinds[n][0]); put16(b, at + 18, kinds[n][1])
  }
  const r = Hpk.openPack(b)
  assert.equal(r.ok, true, r.why)
  return { bytes: b, pack: r.pack }
}

test("power-ups, growing and hits: sim.mjs == hsim.h (--world-retry) on a pack holding every power-up kind", { skip: refSkip || cSkip }, () => {
  const P = powerPack(), levels = Sim.worldFromPack(P.pack)
  const packFile = join(WORK, "power.pack")
  mkdirSync(WORK, { recursive: true })
  writeFileSync(packFile, P.bytes)
  const mark = (b, i) => (i % 900 === 450 ? b | Sim.IN_RETRY : b) | (i % 450 === 200 ? Sim.IN_CONTINUE : 0)
  const scripts = scriptsFor(levels).map((sc) => Object.assign({}, sc, { inputs: sc.inputs.map(mark) }))
  const seen = { power: 0, hurt: 0, grow: 0, shield: 0, frozen: 0, airJump: 0, expired: 0, big: 0 }
  let steps = 0
  for (let k = 0; k < scripts.length; k++) {
    const sc = scripts[k], w = Sim.worldInit(levels, sc.start)
    const hashes = [`${w.level} ${Sim.hex8(Sim.worldHash(w))}`]
    for (const b of sc.inputs) {
      if (b & Sim.IN_CONTINUE) Sim.worldContinue(levels, w, "level")
      if (w.s.status === Sim.ST_DEAD || w.s.status === Sim.ST_TIMEOUT || (b & Sim.IN_RETRY)) Sim.worldRetry(levels, w)
      const before = w.s.boost.slice(), wasSmall = w.s.power === 0, shielded = w.s.boost[Sim.BOOST_SHIELD]
      Sim.worldStep(levels, w, b & 255)
      const s = w.s
      if (s.events & Sim.EV_POWER) seen.power++
      if (s.events & Sim.EV_HURT) { seen.hurt++; if (shielded && !s.boost[Sim.BOOST_SHIELD]) seen.shield++ }
      if (wasSmall && s.power === 1) seen.grow++
      if (s.power) seen.big++
      if (s.boost[Sim.BOOST_FREEZE] > 0) seen.frozen++
      if (s.events & Sim.EV_JUMP && s.airJumped) seen.airJump++
      for (let q = 1; q < 7; q++) if (before[q] === 1 && s.boost[q] === 0) seen.expired++
      hashes.push(`${w.level} ${Sim.hex8(Sim.worldHash(w))}`)
    }
    const inF = join(WORK, `pin_${k}.txt`), outF = join(WORK, `pout_${k}.txt`)
    writeFileSync(inF, sc.inputs.join("\n") + "\n")
    execFileSync(cbin, [packFile, "--world-retry", String(sc.start), inF, outF], { stdio: "pipe" })
    const c = readFileSync(outF, "utf8").trim().split("\n")
    assert.equal(c.length, hashes.length, sc.name)
    const bad = hashes.findIndex((h, i) => h !== c[i])
    assert.equal(bad, -1, `${sc.name}: sim.mjs and hsim.h diverge at step ${bad} (${hashes[bad]} vs ${c[bad]})`)
    steps += sc.inputs.length
  }
  console.log(`# power parity: ${scripts.length} scripts, ${steps} steps equal in sim.mjs and hsim.h; seen ${JSON.stringify(seen)}`)
  assert.ok(seen.power >= 5 && seen.grow >= 1 && seen.big > 100, "power-ups and the grow item are taken: " + JSON.stringify(seen))
  assert.ok(seen.frozen > 0 && seen.expired > 0, "a freeze runs and timers run out: " + JSON.stringify(seen))
})

// The same rules on a synthetic level, where every rule is reachable on purpose: sim.mjs == sim.ts (game-sim-runner.mjs).
// A flat floor with a grow item, every power-up kind, enemies, a hazard and coins up high (magnet, superjump, double jump).
function powerLevel(P) {
  const W = 120, H = 12, cells = new Array(W * H).fill(0)
  for (let x = 0; x < W; x++) cells[10 * W + x] = 1
  for (let x = 60; x < 63; x++) cells[10 * W + x] = 0 // a pit
  const E = (type, x, y, o) => Object.assign({ type, x, y, bx: 0, by: 0, bw: 16, bh: 16, a: 0, b: 0, speed: 0 }, o || {})
  const entities = [E(0, 24, 128), E(10, 60, 144), E(11, 100, 144, { a: 7 }), E(3, 200, 144, { a: 180, b: 300, speed: 96 }),
    E(11, 330, 144, { a: 6, b: 200 }), E(3, 380, 144, { a: 360, b: 460, speed: 128 }), E(11, 480, 144, { a: 4 }), E(11, 520, 144, { a: 1, b: 300 }),
    E(5, 700, 152, { bh: 8 }), E(11, 760, 144, { a: 2, b: 400 }), E(11, 800, 144, { a: 3, b: 400 }), E(11, 840, 144, { a: 5, b: 600 }),
    E(10, 880, 144), E(3, 1000, 144, { a: 940, b: 1100, speed: 160 }), E(5, 1200, 152, { bh: 8 }), E(1, 1880, 128)]
  for (let k = 0; k < 24; k++) entities.push(E(2, 140 + 70 * k, 40 + (k % 4) * 20, { bw: 12, bh: 12 }))
  return { width: W, height: H, tileShift: 4, cells, objective: 0, timeLimit: 0, physics: P, scoring: { coin: 10, stomp: 50, goal: 100, perSecond: 0 }, scoreTarget: 0, entities, points: [] }
}

test("power-up rules on a synthetic level: sim.mjs == sim.ts every step (shield, shrink, freeze, double jump, magnet)", { skip: refSkip }, () => {
  const L = powerLevel(Sim.worldFromPack(opened.pack)[0].physics), levels = [L]
  const lcg = (seed) => () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16
  const scripts = []
  for (const seed of [1, 2, 3, 5, 8, 13, 21, 34]) {
    const r = lcg(seed), inputs = []
    let held = 0, jump = 0
    for (let i = 0; i < 4000; i++) {
      if (i % 30 === 0) held = (r() % 10) < 8 ? Sim.IN_RIGHT : (r() % 2 ? Sim.IN_LEFT : 0)
      if (jump <= 0 && r() % 40 === 0) jump = 4 + (r() % 26)
      const j = jump-- > 0 || (jump < -3 && jump > -8 && seed % 2) ? Sim.IN_JUMP : 0 // odd seeds press again in the air
      inputs.push(held | j | (i % 1300 === 1250 ? Sim.IN_CONTINUE : 0))
    }
    scripts.push({ name: "synthetic-" + seed, start: 0, inputs })
  }
  mkdirSync(WORK, { recursive: true })
  const sf = join(WORK, "synthetic.json")
  writeFileSync(sf, JSON.stringify({ levels, scripts }))
  const ref = JSON.parse(execFileSync(process.execPath, ["--experimental-transform-types", "--no-warnings", join(here, "game-sim-runner.mjs"), REF_GAME, sf], { encoding: "utf8", maxBuffer: 1 << 28 }))
  const seen = { power: 0, hurt: 0, shield: 0, shrink: 0, grow: 0, frozen: 0, airJump: 0, magnet: 0, died: 0 }
  for (let k = 0; k < scripts.length; k++) {
    const sc = scripts[k], w = Sim.worldInit(levels, 0), hashes = [`${w.level} ${Sim.hex8(Sim.worldHash(w))}`]
    for (const b of sc.inputs) {
      if (b & Sim.IN_CONTINUE) Sim.worldContinue(levels, w, "level")
      if (w.s.status === Sim.ST_DEAD || w.s.status === Sim.ST_TIMEOUT || (b & Sim.IN_RETRY)) Sim.worldRetry(levels, w)
      const sh = w.s.boost[Sim.BOOST_SHIELD], big = w.s.power, small = w.s.power === 0, coins = w.s.coins
      Sim.worldStep(levels, w, b & 255)
      const s = w.s
      if (s.events & Sim.EV_POWER) seen.power++
      if (s.events & Sim.EV_HURT) { seen.hurt++; if (sh && !s.boost[Sim.BOOST_SHIELD]) seen.shield++; else if (big && !s.power) seen.shrink++ }
      if (small && s.power) seen.grow++
      if (s.events & Sim.EV_DIE) seen.died++
      if (s.boost[Sim.BOOST_FREEZE] > 0) seen.frozen++
      if ((s.events & Sim.EV_JUMP) && s.airJumped && !s.onGround) seen.airJump++
      if (s.coins > coins && s.boost[Sim.BOOST_MAGNET] > 0) seen.magnet++
      hashes.push(`${w.level} ${Sim.hex8(Sim.worldHash(w))}`)
    }
    const bad = hashes.findIndex((h, i) => h !== ref.runs[k].hashes[i])
    assert.equal(bad, -1, `${sc.name}: sim.mjs and sim.ts diverge at step ${bad} (${hashes[bad]} vs ${ref.runs[k].hashes[bad]})`)
  }
  console.log(`# synthetic power parity: ${scripts.length} scripts x 4000 steps equal in sim.mjs and sim.ts; seen ${JSON.stringify(seen)}`)
  for (const k of ["power", "shield", "shrink", "grow", "frozen", "airJump", "magnet", "died"]) assert.ok(seen[k] > 0, k + " never happened: " + JSON.stringify(seen))
})

test("retry parity: sim.mjs == sim.ts == hsim.h (--world-retry) when DEAD or TIMEOUT retries the current level before the next input", { skip: refSkip }, () => {
  // retry on DEAD / TIMEOUT, plus a life given up (Sim.IN_RETRY) every 700 steps; at game over, markers every 450 steps
  // continue in the level (IN_CONTINUE) or start over (IN_START_OVER); they act only at game over (sim.ts 95fb5b8)
  const mark = (b, i) => (i % 700 === 350 ? b | Sim.IN_RETRY : b) | (i % 450 === 200 ? Sim.IN_CONTINUE : 0) | (i % 450 === 420 ? Sim.IN_START_OVER : 0)
  const scripts = allScripts().map((sc) => Object.assign({}, sc, { name: sc.name + "+retry", retry: true, inputs: sc.inputs.map(mark) }))
  mkdirSync(WORK, { recursive: true })
  const sf = join(WORK, "scripts-retry.json")
  writeFileSync(sf, JSON.stringify(scripts))
  const ref = JSON.parse(execFileSync(process.execPath, ["--experimental-transform-types", "--no-warnings", join(here, "game-ref-runner.mjs"), REF_GAME, ASSETS, sf], { encoding: "utf8", maxBuffer: 1 << 28 }))
  let steps = 0, retries = 0, later = 0, cSteps = 0, overs = 0, conts = 0
  for (let k = 0; k < scripts.length; k++) {
    const sc = scripts[k], mine = runPackWorld(sc), ts = ref.runs[k]
    const bad = mine.hashes.findIndex((h, i) => h !== ts.hashes[i])
    assert.equal(bad, -1, `${sc.name}: sim.mjs and sim.ts diverge at step ${bad} (${mine.hashes[bad]} vs ${ts.hashes[bad]})`)
    assert.equal(mine.retries, ts.retries, `${sc.name}: retry count`)
    assert.equal(mine.continues, ts.continues, `${sc.name}: continue count`)
    if (cbin) {
      const inF = join(WORK, `rin_${k}.txt`), outF = join(WORK, `rout_${k}.txt`)
      writeFileSync(inF, sc.inputs.join("\n") + "\n")
      let packFile = join(REF_GAME, "packs", "starter.pack")
      if (sc.variant) { packFile = join(WORK, sc.variant + ".pack"); packFor(sc.variant); writeFileSync(packFile, variantPacks[sc.variant].bytes) }
      execFileSync(cbin, [packFile, "--world-retry", String(sc.start), inF, outF], { stdio: "pipe" })
      const c = readFileSync(outF, "utf8").trim().split("\n")
      const badC = mine.hashes.findIndex((h, i) => h !== c[i])
      assert.equal(badC, -1, `${sc.name}: sim.mjs and hsim.h diverge at step ${badC} (${mine.hashes[badC]} vs ${c[badC]})`)
      cSteps += sc.inputs.length
    }
    steps += sc.inputs.length; retries += mine.retries; overs += mine.gameOvers > 0 ? 1 : 0; conts += mine.continues
    if (mine.retries > 0 && mine.exits > 0) later++
  }
  assert.ok(retries > 0, "the runs die and retry")
  assert.ok(later > 0, "a run that crossed an exit also retried")
  assert.ok(overs > 0 && conts > 0, `runs reach game over and continue (${overs} runs, ${conts} continues)`)
  console.log(`# retry parity: ${scripts.length} scripts, ${steps} steps, ${retries} retries, ${overs} runs to game over, ${conts} continues, equal in sim.mjs, sim.ts${cbin ? ` and hsim.h (${cSteps} steps)` : ""}`)
})

test("golden checkpoints for tst_game.qml match the engine", () => {
  const sc = qmlScript()
  const r = runPackWorld(sc)
  const at = (i) => r.hashes[i]
  const now = { script: sc.name, steps: sc.inputs.length, checkpoints: GOLDEN.checkpoints.map((c) => ({ step: c.step, hash: at(c.step) })), exits: r.exits, level: r.level, status: r.status, score: r.score }
  if (process.env.UPDATE_GOLDEN) {
    const steps = [0, 1, 60, 300, 600, 900, 1200, sc.inputs.length]
    const g = { script: sc.name, steps: sc.inputs.length, checkpoints: steps.map((s) => ({ step: s, hash: at(s) })), exits: r.exits, level: r.level, status: r.status, score: r.score }
    writeFileSync(join(here, "qml-game", "golden.mjs"), "// Written by `UPDATE_GOLDEN=1 node --test test/game.test.mjs`.\n// World hashes (\"<level> <hash>\") of qmlScript() after N steps; sim.ts and hsim.h agree (game.test.mjs).\nexport const GOLDEN = " + JSON.stringify(g, null, 2) + "\n")
    return
  }
  assert.deepEqual(now, GOLDEN)
  assert.ok(GOLDEN.exits >= 1 && GOLDEN.status === Sim.ST_WON, "the QML run crosses an exit and wins")
})

// ---------------------------------------------------------------- hostile packs


function expectRefused(label, bytes, maxMs = 250) {
  const t0 = performance.now()
  let r
  assert.doesNotThrow(() => { r = Hpk.openPack(bytes) }, label)
  const ms = performance.now() - t0
  assert.equal(r.ok, false, `${label} was accepted`)
  assert.equal(typeof r.why, "string")
  assert.ok(ms < maxMs, `${label}: refused in ${ms.toFixed(1)} ms`)
  return r.why
}

/** A pack that passed validation must play and draw: worldFromPack, 300 steps, camera, the art the levels use. */
function playable(p, label) {
  const levels = Sim.worldFromPack(p)
  for (let start = 0; start < levels.length; start++) {
    const w = Sim.worldInit(levels, start)
    for (let i = 0; i < 300; i++) Sim.worldStep(levels, w, i % 40 < 20 ? Sim.IN_RIGHT | Sim.IN_JUMP : Sim.IN_LEFT)
    Sim.camera(levels[w.level], w.s, 320, 192)
  }
  const art = Art.prepareArt(p, { maxPixels: 4 << 20 })
  if (art.ok) {
    const fb = new Uint32Array(320 * 192)
    for (let li = 0; li < p.levels.length; li++) {
      const w = Sim.worldInit(levels, li)
      for (let i = 0; i < 120; i++) Sim.worldStep(levels, w, Sim.IN_RIGHT)
      Art.composeFrame(fb, p, art, w.level, levels[w.level], w.s)
    }
  }
  return label
}

test("hostile input: not bytes, empty, short, bad magic, bad version", () => {
  for (const x of [null, undefined, "HPK1", 42, {}, [], [0x48, 0x50, 0x4b, 0x31]]) expectRefused(String(x), x)
  expectRefused("empty", new Uint8Array(0))
  expectRefused("15 bytes", PACK.subarray(0, 15))
  const m = clone(); m[3] = 0x32; expectRefused("magic HPK2", m)
  const v = clone(); put16(v, 4, 1); expectRefused("version 1", v)
  const big = new Uint8Array(Hpk.LIMITS.maxBytes + 1); big.set(PACK.subarray(0, 64)); expectRefused("over the size cap", big)
})

test("hostile input: truncated at many points (as given, and with file_size patched to match)", () => {
  const t0 = performance.now()
  let n = 0
  const cuts = new Set()
  for (let c = 16; c < 8192; c += 7) cuts.add(c)
  for (let k = 0; k < 400; k++) cuts.add(16 + Math.floor((PACK.length - 17) * k / 400))
  for (const cut of cuts) {
    const t = PACK.slice(0, cut)
    expectRefused(`cut ${cut}`, t)
    const p = PACK.slice(0, cut & ~3); put32(p, 8, p.length)
    if (p.length >= 16) {
      const r = Hpk.openPack(p)
      assert.equal(r.ok, false, `cut ${cut} with file_size patched was accepted`)
    }
    n++
  }
  console.log(`# truncation: ${n} cut points refused in ${(performance.now() - t0).toFixed(0)} ms`)
})

test("hostile input: section table and item offsets out of range", () => {
  const tags = ["STRS", "PALS", "TILS", "SPRS", "LVLS", "AUDS", "META"]
  for (const tag of tags) {
    const at = sectionAt(PACK, tag)
    for (const [field, vals] of [[4, [0xfffffff0, 0xffffffff, PACK.length, 2]], [8, [0xffffffff, PACK.length]], [12, [0xffffffff, 0x10000000]]]) {
      for (const v of vals) {
        const b = clone(); put32(b, at + field, v)
        if (field === 12 && tag === "STRS") continue // STRS count is informational, as in hpk.h
        expectRefused(`${tag} field ${field} = ${v}`, b)
      }
    }
    const d = clone(); d[at] = 0x5a; expectRefused(`${tag} tag renamed`, d)
    if (tag === "STRS") continue
    const items = u32(PACK, at + 4)
    for (const v of [0xfffffff0, 0, u32(PACK, items) + 1, u32(PACK, at + 4) - 4]) {
      const b = clone(); put32(b, items, v); expectRefused(`${tag} item 0 offset ${v}`, b)
    }
  }
  const sc = clone(); put16(sc, 6, 65535); expectRefused("section_count 65535", sc)
  const fs = clone(); put32(fs, 8, PACK.length + 1); expectRefused("file_size past the end", fs)
})

test("hostile input: absurd counts, sizes and dimensions", () => {
  const pal = firstItem(PACK, "PALS"), til = firstItem(PACK, "TILS"), spr = firstItem(PACK, "SPRS"), lvl = firstItem(PACK, "LVLS"), meta = firstItem(PACK, "META")
  const cases = [
    ["palette count 0", pal, 16, 0], ["palette count 257", pal, 16, 257], ["palette count 65535", pal, 16, 65535],
    ["tile_w 65535", til, 16, 65535], ["tile_h 0", til + 2, 16, 0], ["tile_count 65535", til + 4, 16, 65535], ["tileset palette 65535", til + 6, 16, 65535],
    ["tileset bpp 2", til + 8, 8, 2], ["tileset flags offset", til + 12, 32, 0xfffffff0], ["tileset pixels offset", til + 16, 32, PACK.length - 1],
    ["frame_w 65535", spr + 4, 16, 65535], ["frame_h 65535", spr + 6, 16, 65535], ["frame_count 0", spr + 8, 16, 0], ["frame_count 65535", spr + 8, 16, 65535],
    ["sprite palette 65535", spr + 10, 16, 65535], ["sprite bpp 0", spr + 12, 8, 0], ["sprite name offset", spr, 32, 0xfffffff0],
    ["durations odd", spr + 24, 32, u32(PACK, spr + 24) + 1], ["sprite pixels offset", spr + 28, 32, PACK.length - 2],
    ["level width 65535", lvl + 8, 16, 65535], ["level height 65535", lvl + 10, 16, 65535], ["level width 0", lvl + 8, 16, 0],
    ["tile_size 8", lvl + 12, 8, 8], ["level tileset 9", lvl + 18, 16, 9], ["background sprite 65534", lvl + 20, 16, 65534],
    ["music 77", lvl + 22, 16, 77], ["player sprite 65535", lvl + 24, 16, 65535], ["entity_count 65535", lvl + 30, 16, 65535],
    ["layer offset odd", lvl + 32, 32, u32(PACK, lvl + 32) + 1], ["layer offset past end", lvl + 36, 32, PACK.length - 2],
    ["entities offset", lvl + 44, 32, 0xfffffff0], ["point_count 65535", lvl + 52, 16, 65535],
    ["player box_w 2^31-1", lvl + 56 + 4 * 13, 32, 0x7fffffff], ["player box_h 2^31-1", lvl + 56 + 4 * 14, 32, 0x7fffffff],
    ["player box_h 0", lvl + 56 + 4 * 14, 32, 0], ["player box_x -2^31", lvl + 56 + 4 * 11, 32, 0x80000000],
    ["level name offset", lvl, 32, 0], ["level key offset", lvl + 132, 32, 0xffffffff],
    ["META license_count huge", meta + 16, 32, 0x3fffffff], ["META licenses odd", meta + 20, 32, u32(PACK, meta + 20) + 2], ["META name", meta, 32, PACK.length],
  ]
  for (const [label, at, bits, v] of cases) {
    const b = clone()
    if (bits === 8) b[at] = v; else if (bits === 16) put16(b, at, v); else put32(b, at, v)
    expectRefused(label, b)
  }
  // entities: a layer cell past the tileset, a bad entity type/sprite, a platform path past the points, an exit to a missing level
  const L = Hpk.openPack(PACK).pack.levels[0]
  const ents = u32(PACK, lvl + 44)
  const ecase = (label, k, off, bits, v) => { const b = clone(); const at = ents + 24 * k + off; if (bits === 8) b[at] = v; else put16(b, at, v); expectRefused(label, b) }
  ecase("entity type 12", 1, 0, 8, 12) // 10 grow, 11 power (refDir 672c33c, d4e2b3b); Swamp 1: grow 11, life 12, door 13, power 14
  ecase("power kind 0", 14, 16, 16, 0)
  ecase("power kind 8", 14, 16, 16, 8)
  ecase("power frames -1", 14, 18, 16, 0xffff)
  ecase("entity sprite 9999", 1, 2, 16, 9999)
  ecase("enemy dead sprite 9999", 6, 22, 16, 9999)
  ecase("platform path past the points", 7, 18, 16, 50)
  ecase("platform first point -1", 7, 16, 16, 0xffff)
  ecase("exit to level 3", 13, 16, 16, 3)
  ecase("exit to level -2", 13, 16, 16, 0xfffe)
  ecase("exit arrives at entity 99", 13, 18, 16, 99)
  ecase("exit arrives at a coin", 13, 18, 16, 1)
  const cell = clone(); put16(cell, u32(PACK, lvl + 36) + 2 * 700, 999); expectRefused("solid layer cell 999", cell)
  assert.equal(L.entities[13].type, Hpk.ENT_EXIT); assert.equal(L.entities[12].type, Hpk.ENT_LIFE)
  assert.equal(L.entities[11].type, Hpk.ENT_GROW); assert.equal(L.entities[14].type, Hpk.ENT_POWER)
  // PLYR (the characters): counts, the default, the stride, every strip index and name
  const ply = firstItem(PACK, "PLYR"), nlook = u16(PACK, ply), npow = u16(PACK, ply + 2), stride = (4 + 6 * npow + 3) & ~3
  const pcase = (label, at, bits, v) => { const b = clone(); if (bits === 16) put16(b, at, v); else put32(b, at, v); expectRefused(label, b) }
  pcase("PLYR look_count 0", ply, 16, 0); pcase("PLYR power_count 0", ply + 2, 16, 0)
  pcase("PLYR default = look_count", ply + 4, 16, nlook); pcase("PLYR look_count past the section", ply, 16, 60000)
  pcase("PLYR power_count 9", ply + 2, 16, 9)
  for (const r of [0, npow - 1]) for (const k of [0, 2]) pcase("PLYR last look strip " + r + "/" + k + " = sprite count", ply + 8 + (nlook - 1) * stride + 4 + 6 * r + 2 * k, 16, Hpk.openPack(PACK).pack.sprites.length)
  pcase("PLYR look name offset", ply + 8 + stride, 32, 0xfffffff0)
  { const b = clone(); put32(b, sectionAt(b, "PLYR") + 12, 2); expectRefused("PLYR count 2", b) }
})

test("hostile input: aliasing records cannot multiply the work (cell budget, string memo)", () => {
  // 32 level items that all point at one level record of 1024 x 256 cells: refused by the cell budget, fast.
  const lv = sectionAt(PACK, "LVLS"), lvOff = u32(PACK, lv + 4), lvSize = u32(PACK, lv + 8)
  const b = new Uint8Array(PACK.length + 32 * 4 + 4 * 1024 * 256 * 2 * 1 + 64)
  b.set(PACK)
  // new LVLS section at the end: 32-entry item table + one level record copied from level 0, re-pointed layers
  const base = (PACK.length + 3) & ~3
  const rec = base + 32 * 4
  for (let i = 0; i < 32; i++) put32(b, base + 4 * i, rec)
  b.set(PACK.subarray(u32(PACK, lvOff), u32(PACK, lvOff) + 136), rec)
  put16(b, rec + 8, 1024); put16(b, rec + 10, 256)
  const layer = rec + 136
  for (let k = 0; k < 3; k++) put32(b, rec + 32 + 4 * k, layer)
  put16(b, rec + 30, 0) // no entities
  put32(b, lv + 4, base); put32(b, lv + 8, 32 * 4 + 136); put32(b, lv + 12, 32)
  const end = layer + 1024 * 256 * 2
  put32(b, 8, end)
  const why = expectRefused("32 aliased 1024x256 levels", b.subarray(0, end), 400)
  assert.match(why, /cells/)
  void lvSize
  // 4096 sprite items all pointing at one record: accepted or refused, but fast (names are memoised)
  const sp = sectionAt(PACK, "SPRS"), spOff = u32(PACK, sp + 4)
  const b2 = new Uint8Array(PACK.length + 4096 * 4 + 8)
  b2.set(PACK)
  const base2 = (PACK.length + 3) & ~3
  for (let i = 0; i < 4096; i++) put32(b2, base2 + 4 * i, u32(PACK, spOff))
  const recOff = u32(PACK, spOff)
  put32(b2, sp + 4, base2); put32(b2, sp + 8, 4096 * 4); put32(b2, sp + 12, 4096)
  put32(b2, 8, base2 + 4096 * 4)
  // the record must lie inside its section: move the table so the record is inside by spanning the old area
  put32(b2, sp + 4, recOff & ~3)
  put32(b2, sp + 8, base2 + 4096 * 4 - (recOff & ~3))
  const t0 = performance.now()
  const r = Hpk.openPack(b2.subarray(0, base2 + 4096 * 4))
  assert.ok(performance.now() - t0 < 400, "aliased sprites handled fast")
  assert.equal(typeof r.ok, "boolean")
})

test("hostile input: random bytes and random bytes behind a valid header", () => {
  let seed = 12345
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed }
  const t0 = performance.now()
  for (let k = 0; k < 300; k++) {
    const n = rnd() % 4096
    const b = new Uint8Array(n)
    for (let i = 0; i < n; i++) b[i] = rnd() >>> 24
    if (k % 2 && n >= 16) { b.set([0x48, 0x50, 0x4b, 0x31, 2, 0, 7, 0]); put32(b, 8, n) }
    let r
    assert.doesNotThrow(() => { r = Hpk.openPack(b) })
    assert.equal(r.ok, false)
  }
  console.log(`# random: 300 buffers refused in ${(performance.now() - t0).toFixed(0)} ms`)
})

test("hostile input: 3000 single-byte mutations never throw; accepted ones play and draw", () => {
  let seed = 777
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed }
  // mutate where it matters: header, section table, item tables, level records and layers, entities
  const hot = []
  for (let i = 0; i < 16 + 7 * 16; i++) hot.push(i)
  for (const tag of ["PALS", "TILS", "SPRS", "LVLS", "AUDS", "META"]) {
    const at = sectionAt(PACK, tag), off = u32(PACK, at + 4), cnt = Math.min(u32(PACK, at + 12), 8)
    for (let i = 0; i < 4 * cnt; i++) hot.push(off + i)
    for (let k = 0; k < cnt; k++) { const rec = u32(PACK, off + 4 * k); for (let i = 0; i < 64; i++) hot.push(rec + i) }
  }
  const lvl = firstItem(PACK, "LVLS")
  for (let i = 0; i < 136; i++) hot.push(lvl + i)
  const ents = u32(PACK, lvl + 44)
  for (let i = 0; i < 24 * 13; i++) hot.push(ents + i)
  let accepted = 0, refused = 0
  const t0 = performance.now()
  for (let k = 0; k < 3000; k++) {
    const b = clone()
    const at = k % 3 === 0 ? rnd() % PACK.length : hot[rnd() % hot.length]
    b[at] = rnd() >>> 24
    let r
    assert.doesNotThrow(() => { r = Hpk.openPack(b) }, `mutation at ${at}`)
    if (r.ok) { accepted++; assert.doesNotThrow(() => playable(r.pack, `mutation at ${at}`), `mutated pack (byte ${at}) plays and draws`) } else refused++
  }
  console.log(`# mutations: ${accepted} accepted (played and drawn), ${refused} refused, ${(performance.now() - t0).toFixed(0)} ms`)
  assert.ok(accepted > 100 && refused > 100)
})

test("the starter pack plays and draws (art prepared within budget)", () => {
  const p = opened.pack
  const art = Art.prepareArt(p, { maxPixels: 4 << 20 })
  assert.equal(art.ok, true, art.why)
  const levels = Sim.worldFromPack(p)
  const fb = new Uint32Array(320 * 192)
  const w = Sim.worldInit(levels, 0)
  Art.composeFrame(fb, p, art, 0, levels[0], w.s)
  let nonBlack = 0
  for (let i = 0; i < fb.length; i++) if ((fb[i] & 0xffffff) !== 0) nonBlack++
  assert.ok(nonBlack > fb.length / 2, "the frame shows the level")
  for (let i = 0; i < fb.length; i++) assert.equal(fb[i] >>> 24, 255, "every composed pixel is opaque")
})
