// Game replays and the Finisher claim (docs/GAME-REPLAY.md): replay.mjs's recorder, its lns-game-replay/1 JSON and
// parser, and round trips over the embedded split v3 fixture (test/qml-game/testsplit3.mjs "ok"). A driver here
// steps the game the way GamePlayer.qml stepWith() does (markers, the automatic retry after RETRY_FRAMES, recording
// only steps the engine took, stopping at the win); the replayer is the spec's definition (replay.mjs replayStep: no
// automatic retry, no clock). Also: sim.mjs is pinned to its RULES, and the browser's version to metadata.json.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as World from "../basecamp/qml/game/world.mjs"
import * as Replay from "../basecamp/qml/game/replay.mjs"
import * as Logic from "../basecamp/qml/logic.mjs"
import * as T3 from "./qml-game/testsplit3.mjs"
import { qmlScript, unrle } from "./qml-game/scripts.mjs"
import { SPLIT_GOLDEN } from "./qml-game/golden-split.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const sha = (b) => createHash("sha256").update(b).digest("hex")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ROOT = "zz3MgqSM54y6SE7jgmRz8Dx3bAWbfHkGDFY3hK94ZXgtTRx8Pm2rD" // any CID: the replay only carries it

// The showcase on the embedded v3 fixture ends here (the published Manings v3 has other levels: 1120 / 87 / 4).
const SHOWCASE_END = { status: "WON", key: "sewers-1", score: 940, coins: 69, lives: 4, hash: "sewers-1 92fb8ed8" }

/** The art of the "ok" fixture (loadGame3 with a sync loader). */
function fixtureArt() {
  const files = T3.fixtureFiles("ok")
  let out = null
  World.loadGame3(files["game.hpk"], (h, done) => done(files["art/" + h.slice(0, 16) + ".hpk"]), (r) => { out = r })
  assert.equal(out && out.ok, true, out && out.why)
  return { files, art: out.art }
}
/** A started split v3 game; loader(key, done) answers at once unless `delay` (ms) is given. */
function newGame(delay) {
  const { files, art } = fixtureArt()
  const load = (key, done) => done(files["levels/" + key + ".hpk"] || "no such level: " + key)
  const r = World.createGame(art, delay ? (key, done) => setTimeout(() => load(key, done), delay) : load, {})
  assert.equal(r.ok, true, r.why)
  r.game.start()
  return r.game
}
const hashText = (g) => g.w.key + " " + Sim.hex8(Sim.simHash(g.w.s))
const statusName = (st) => st === Sim.ST_WON ? "WON" : st === Sim.ST_DEAD ? "DEAD" : st === Sim.ST_TIMEOUT ? "TIMEOUT" : st === Sim.ST_GAMEOVER ? "GAME OVER" : st === Sim.ST_EXIT ? "EXIT NOT CONNECTED" : "PLAYING"
const endOf = (g) => ({ status: statusName(g.w.s.status), key: g.w.key, score: g.w.s.score, coins: g.w.s.coins, lives: g.w.s.lives, hash: hashText(g) })

/**
 * GamePlayer.qml's stepping, for one split game: stepWith(input) (markers 512 / 1024 / 256, the automatic retry after
 * retryFrames frames of DEAD / TIME UP, then g.game.step) and its recording; startOverByKey() is Space or R at game over.
 */
function player(game, opts) {
  const o = opts || {}
  const rec = Replay.newRecorder()
  const retryFrames = o.retryFrames || Sim.RETRY_FRAMES
  let downFor = 0, won = false
  const holding = () => !!(game.holding || !game.w.s)
  const retryLevel = (inStep) => {
    if (holding() || !game.retry()) return false
    if (!inStep) Replay.markNext(rec, Sim.IN_RETRY)
    downFor = 0
    return true
  }
  const continueGame = (mode, inStep) => {
    if (holding() || !game.w.s || game.w.s.status !== Sim.ST_GAMEOVER) return false
    if (!game.continueGame(mode)) return false
    if (!inStep) Replay.markNext(rec, mode === "start" ? Sim.IN_START_OVER : Sim.IN_CONTINUE)
    downFor = 0
    return true
  }
  const p = {
    rec, game,
    holding,
    get won() { return won },
    stepWith(input) {
      let applied = 0
      if ((input & Sim.IN_CONTINUE) && !holding() && continueGame("level", true)) applied |= Sim.IN_CONTINUE
      if ((input & Sim.IN_START_OVER) && !holding() && continueGame("start", true)) applied |= Sim.IN_START_OVER
      const ws = game.w.s
      if ((input & Sim.IN_RETRY) && !holding()) { if (retryLevel(true)) applied |= Sim.IN_RETRY }
      else if (o.autoRetry !== false && ws && (ws.status === Sim.ST_DEAD || ws.status === Sim.ST_TIMEOUT) && !holding()) {
        downFor++
        if (downFor >= retryFrames && retryLevel(true)) applied |= Sim.IN_RETRY
      }
      const b = input & 255
      if (!game.step(b)) return false
      if (!won) {
        Replay.record(rec, b | applied)
        if (game.w.s && game.w.s.status === Sim.ST_WON) won = true
      }
      return true
    },
    startOverByKey() { return continueGame("start", false) },
    retryByScript() { return retryLevel(false) },
    json(extra) {
      return Replay.replayJson(rec, Object.assign({ gameId: game.art.gameId, gameSha256: game.art.sha256, root: ROOT, name: "manings", look: 3, browser: "0.6.4", start: game.startKey, end: endOf(game) }, extra || {}))
    }
  }
  return p
}

/** The spec's replay: a fresh game, check the start level, every recorded step with replayStep. The end it reaches. */
function replayOn(game, replay) {
  assert.equal(game.w.key, replay.start, "the run starts at the game's own start level")
  let n = 0
  for (const [input, count] of replay.runs) for (let k = 0; k < count; k++) { assert.equal(Replay.replayStep(game, input), true, "step " + n + " was taken"); n++ }
  assert.equal(n, replay.steps)
  return endOf(game)
}
const countOf = (runs, bit) => runs.reduce((a, r) => a + ((r[0] & bit) ? r[1] : 0), 0)

// ---------------------------------------------------------------- the recorder

test("recorder: equal inputs merge into runs; a marker set with markNext goes on the next step only; reset empties it", () => {
  const rec = Replay.newRecorder()
  for (const v of [2, 2, 2, 6, 6, 0]) Replay.record(rec, v)
  assert.deepEqual(rec.runs, [[2, 3], [6, 2], [0, 1]])
  assert.equal(rec.steps, 6)
  Replay.markNext(rec, Sim.IN_START_OVER)
  Replay.record(rec, 0); Replay.record(rec, 0); Replay.record(rec, 0)
  assert.deepEqual(rec.runs.slice(-2), [[1024, 1], [0, 2]], "1024 on the next step, then plain steps again")
  Replay.record(rec, 2 | Sim.IN_RETRY); Replay.record(rec, 2)
  assert.deepEqual(rec.runs.slice(-2), [[258, 1], [2, 1]])
  Replay.markNext(rec, 7) // not a marker: ignored
  Replay.record(rec, 2)
  assert.deepEqual(rec.runs.slice(-1), [[2, 2]])
  assert.equal(rec.steps, 12)
  assert.equal(rec.broken, false)
  Replay.reset(rec)
  assert.deepEqual(rec, Replay.newRecorder())
})

test("recorder: two markers between the same steps can't be ordered, so that run has no replay", () => {
  const rec = Replay.newRecorder()
  Replay.record(rec, 0)
  Replay.markNext(rec, Sim.IN_RETRY); Replay.markNext(rec, Sim.IN_RETRY)
  Replay.record(rec, 0)
  assert.equal(rec.broken, true)
  assert.equal(Replay.replayJson(rec, { start: "a" }), "")
})

test("recorder: too long a run is dropped (over MAX_RUNS runs or MAX_STEPS steps), and steps still count", () => {
  const rec = Replay.newRecorder()
  for (let i = 0; i < Replay.MAX_RUNS + 2; i++) Replay.record(rec, i & 1)
  assert.equal(rec.over, true)
  assert.deepEqual(rec.runs, [], "nothing is kept once it is too long")
  assert.equal(rec.steps, Replay.MAX_RUNS + 2)
  assert.equal(Replay.replayJson(rec, { start: "a" }), "")
  const r2 = Replay.newRecorder()
  r2.runs = [[0, Replay.MAX_STEPS - 1]]; r2.steps = Replay.MAX_STEPS - 1
  Replay.record(r2, 0)
  assert.equal(r2.over, false, "exactly MAX_STEPS steps is allowed")
  assert.notEqual(Replay.replayJson(r2, { start: "a" }), "")
  Replay.record(r2, 0)
  assert.equal(r2.over, true)
  assert.equal(r2.steps, Replay.MAX_STEPS + 1)
})

test("time: m:ss.cc from steps / 60, whole centiseconds rounded down", () => {
  assert.equal(Replay.timeText(0), "0:00.00")
  assert.equal(Replay.timeText(1), "0:00.01")
  assert.equal(Replay.timeText(1806), "0:30.10")
  assert.equal(Replay.timeText(3599), "0:59.98")
  assert.equal(Replay.timeText(3600), "1:00.00")
  assert.equal(Replay.timeText(15234), "4:13.90")
  assert.equal(Replay.timeText(216000), "60:00.00")
})

// ---------------------------------------------------------------- the JSON

test("replayJson writes lns-game-replay/1 exactly as the spec: fields in its order, compact, engine = RULES", () => {
  const rec = Replay.newRecorder()
  for (const v of [2, 2, 6, 0, 0, 0]) Replay.record(rec, v)
  const end = { status: "WON", key: "sewers-1", score: 1120, coins: 87, lives: 4, hash: "sewers-1 0badf00d" }
  const text = Replay.replayJson(rec, { gameId: "fe1ceb2d5b6231c208f69ac7aabaf102", gameSha256: "ab".repeat(32), root: ROOT, name: "gauntletrun", look: 3, browser: "0.6.4", start: "hub", end })
  assert.equal(text, '{"format":"lns-game-replay/1","game_id":"fe1ceb2d5b6231c208f69ac7aabaf102","game_sha256":"' + "ab".repeat(32) +
    '","root":"' + ROOT + '","name":"gauntletrun","look":3,"engine":"lns-sim/2","browser":"0.6.4","rate":60,"start":"hub","steps":6,' +
    '"runs":[[2,2],[6,1],[0,3]],"end":{"status":"WON","key":"sewers-1","score":1120,"coins":87,"lives":4,"hash":"sewers-1 0badf00d"}}')
  const o = JSON.parse(text)
  assert.deepEqual(Object.keys(o), ["format", "game_id", "game_sha256", "root", "name", "look", "engine", "browser", "rate", "start", "steps", "runs", "end"])
  assert.deepEqual(Object.keys(o.end), ["status", "key", "score", "coins", "lives", "hash"])
  assert.equal(o.engine, Sim.RULES)
  // no name: ""; no pick (a game without characters): look 0
  const o2 = JSON.parse(Replay.replayJson(rec, { gameId: "fe1ceb2d5b6231c208f69ac7aabaf102", gameSha256: "ab".repeat(32), root: ROOT, look: -1, browser: "0.6.4", start: "hub", end }))
  assert.equal(o2.name, "")
  assert.equal(o2.look, 0)
})

test("parseReplay accepts the spec's shape and refuses bad shapes and limits", () => {
  const good = { format: "lns-game-replay/1", game_id: "fe1ceb2d5b6231c208f69ac7aabaf102", game_sha256: "ab".repeat(32), root: ROOT, name: "", look: 0, engine: "lns-sim/1", browser: "0.6.4", rate: 60, start: "swamp-1", steps: 55, runs: [[2, 40], [6, 12], [0, 3]], end: { status: "WON", key: "sewers-1", score: 1, coins: 2, lives: 3, hash: "sewers-1 00000000" } }
  const ok = Replay.parseReplay(JSON.stringify(good))
  assert.equal(ok.ok, true, ok.why)
  assert.deepEqual(ok.replay, good)
  const bad = (patch, re) => {
    const o = JSON.parse(JSON.stringify(good))
    patch(o)
    const r = Replay.parseReplay(JSON.stringify(o))
    assert.equal(r.ok, false, "must refuse: " + re)
    assert.match(r.why, re)
  }
  bad((o) => { o.format = "lns-game-replay/2" }, /format/)
  bad((o) => { o.game_id = "FE1CEB2D5B6231C208F69AC7AABAF102" }, /game_id/)
  bad((o) => { o.game_sha256 = "ab" }, /game_sha256/)
  bad((o) => { o.root = "" }, /root/)
  bad((o) => { o.look = 1.5 }, /look/)
  bad((o) => { o.rate = 30 }, /rate/)
  bad((o) => { o.start = "" }, /start/)
  bad((o) => { o.steps = 56 }, /hold 55 steps, not 56/)
  bad((o) => { o.runs[1][1] = 0 }, /run 1: count/)
  bad((o) => { o.runs[0][1] = -40; o.steps = -40 }, /steps|count/)
  bad((o) => { o.runs[2][0] = 2048 }, /run 2: input/)
  bad((o) => { o.runs[2][0] = -1 }, /run 2: input/)
  bad((o) => { o.runs[0] = [2, 40, 1] }, /run 0 is not/)
  bad((o) => { o.runs[0] = "2*40" }, /run 0 is not/)
  bad((o) => { o.runs = {} }, /runs is not a list/)
  bad((o) => { o.steps = Replay.MAX_STEPS + 1; o.runs = [[0, Replay.MAX_STEPS + 1]] }, /steps is not/)
  bad((o) => { delete o.end }, /no end/)
  bad((o) => { o.end.score = "1120" }, /end score/)
  assert.match(Replay.parseReplay("not json").why, /not JSON/)
  assert.match(Replay.parseReplay("[1,2]").why, /not a JSON object/)
  assert.match(Replay.parseReplay(null).why, /not text/)
  const huge = JSON.stringify(Object.assign({}, good, { name: "x".repeat(Replay.MAX_BYTES) }))
  assert.match(Replay.parseReplay(huge).why, /larger than 262144 bytes/)
  assert.equal(Replay.byteLength("aé€😀"), 1 + 2 + 3 + 4)
})

// ---------------------------------------------------------------- round trips on the v3 fixture

test("the showcase, played the way GamePlayer plays it, records, writes, parses and replays to the same end", () => {
  const p = player(newGame())
  const inputs = qmlScript().inputs
  assert.equal(inputs.length, 1806)
  for (const b of inputs) assert.equal(p.stepWith(b), true)
  assert.equal(p.won, true)
  assert.deepEqual(endOf(p.game), SHOWCASE_END)
  assert.equal(SHOWCASE_END.score, SPLIT_GOLDEN.score)
  assert.equal(SHOWCASE_END.hash, SPLIT_GOLDEN.checkpoints[SPLIT_GOLDEN.checkpoints.length - 1].hash)
  // no markers in a clean run: the runs are the showcase's own input runs
  const merged = []
  for (const v of inputs) { const l = merged[merged.length - 1]; if (l && l[0] === v) l[1]++; else merged.push([v, 1]) }
  assert.deepEqual(p.rec.runs, merged)
  const rle = readFileSync(join(here, "qml-game", "scripts.mjs"), "utf8").match(/SHOWCASE_RLE = "([^"]+)"/)[1]
  assert.deepEqual(unrle(rle), inputs)
  const text = p.json()
  assert.ok(Replay.byteLength(text) < 2048, "a 30 s run is about 1 KB of JSON (" + text.length + ")")
  const r = Replay.parseReplay(text)
  assert.equal(r.ok, true, r.why)
  assert.equal(r.replay.steps, 1806)
  assert.equal(r.replay.start, "swamp-1")
  assert.equal(r.replay.game_id, "ad0cb34934521ab9f8def04f77793ed9")
  assert.equal(r.replay.game_sha256, sha(T3.fixtureFiles("ok")["game.hpk"]))
  assert.deepEqual(r.replay.end, SHOWCASE_END)
  assert.deepEqual(replayOn(newGame(), r.replay), SHOWCASE_END)
  console.log("# showcase replay: " + r.replay.runs.length + " runs, " + text.length + " bytes")
})

test("steps after the win are not recorded (the time stops at the win)", () => {
  const p = player(newGame())
  for (const b of qmlScript().inputs) p.stepWith(b)
  const steps = p.rec.steps, before = p.json()
  for (let i = 0; i < 300; i++) p.stepWith(i & 7)
  assert.equal(p.rec.steps, steps)
  assert.equal(p.json(), before)
  assert.equal(Replay.timeText(p.rec.steps), "0:30.10")
})

test("deaths and the automatic retry: each a 256 on the step where it happened, the replay needs no timer", () => {
  const p = player(newGame())
  let n = 0
  while (p.game.w.s.status === Sim.ST_PLAYING && n < 1000) { p.stepWith(Sim.IN_RIGHT); n++ } // runs into the first danger
  assert.equal(p.game.w.s.status, Sim.ST_DEAD, "holding right dies in swamp-1 (" + n + " steps)")
  const dead = Sim.RETRY_FRAMES - 1
  for (let i = 0; i < dead; i++) p.stepWith(0)
  assert.equal(p.game.w.s.status, Sim.ST_DEAD, "DEAD shows for 59 frames")
  const inputs = qmlScript().inputs
  p.stepWith(inputs[0])
  assert.equal(p.game.w.s.status, Sim.ST_PLAYING, "the 60th frame spends a life, then steps the new one")
  assert.equal(p.game.w.s.lives, 2)
  for (let i = 1; i < inputs.length; i++) p.stepWith(inputs[i])
  const live = endOf(p.game) // not the showcase's end: the dying run took an item, and taken items stay taken
  const r = Replay.parseReplay(p.json())
  assert.equal(r.ok, true, r.why)
  // the run without the item it took dies again later: every automatic retry is a 256 on its step
  assert.deepEqual([live.status, live.key, live.lives, countOf(r.replay.runs, Sim.IN_RETRY)], ["GAME OVER", "lab-1", 0, 3], "two more deaths in lab-1, the last life lost")
  assert.deepEqual(r.replay.runs.find((x) => x[0] & Sim.IN_RETRY), [inputs[0] | Sim.IN_RETRY, 1], "on the step where it happened")
  assert.equal(r.replay.steps, n + dead + 1806)
  assert.deepEqual(r.replay.end, live)
  assert.deepEqual(replayOn(newGame(), r.replay), live, "markers only: the replay has no automatic retry")
  // and without the marker the replay goes elsewhere: the 256 is what makes it match
  const noMarker = JSON.parse(JSON.stringify(r.replay))
  for (const run of noMarker.runs) run[0] &= 255
  assert.notDeepEqual(replayOn(newGame(), noMarker), live)
})

test("three deaths, game over, a start over by key (1024 on the next step), then the showcase: the same end as a clean run", () => {
  const p = player(newGame())
  let overAt = -1
  for (let i = 0; i < 2000 && overAt < 0; i++) { p.stepWith(Sim.IN_RIGHT); if (p.game.w.s.status === Sim.ST_GAMEOVER) overAt = i }
  assert.ok(overAt > 0, "game over after three lives")
  for (let i = 0; i < 90; i++) p.stepWith(i % 3) // standing at game over: steps that change nothing
  assert.equal(p.game.w.s.status, Sim.ST_GAMEOVER)
  assert.equal(p.startOverByKey(), true)
  for (const b of qmlScript().inputs) p.stepWith(b)
  assert.deepEqual(endOf(p.game), SHOWCASE_END, "start over = the run from the start level again")
  const r = Replay.parseReplay(p.json())
  assert.equal(r.ok, true, r.why)
  assert.equal(countOf(r.replay.runs, Sim.IN_RETRY), 3, "two new lives and the last one lost")
  assert.equal(countOf(r.replay.runs, Sim.IN_START_OVER), 1)
  const at = r.replay.runs.findIndex((x) => x[0] & Sim.IN_START_OVER)
  assert.deepEqual(r.replay.runs[at], [qmlScript().inputs[0] | Sim.IN_START_OVER, 1], "on the first step after the key")
  assert.deepEqual(replayOn(newGame(), r.replay), SHOWCASE_END)
})

test("a win from the level's objective (not a goal tile) ends the run the same way, and replays", () => {
  // swamp-1 made a "reach a score" level (as "collect every chip within N s" would be): the engine's WON is the end
  const byScore = (g) => { g.sims[0].objective = Sim.OBJ.reach_score; g.sims[0].scoreTarget = 10; return g }
  const p = player(byScore(newGame()))
  const inputs = qmlScript().inputs
  let n = 0
  while (!p.won && n < inputs.length) p.stepWith(inputs[n++])
  assert.equal(p.won, true)
  const live = endOf(p.game)
  assert.equal(live.status, "WON")
  assert.equal(live.key, "swamp-1", "won in the start level, before any exit")
  assert.ok(live.score >= 10)
  assert.equal(p.rec.steps, n)
  const r = Replay.parseReplay(p.json())
  assert.equal(r.ok, true, r.why)
  assert.deepEqual(replayOn(byScore(newGame()), r.replay), live)
})

test("a retry by script between steps is a 256 on the next step and replays the same", () => {
  const p = player(newGame())
  const inputs = qmlScript().inputs
  for (let i = 0; i < 400; i++) p.stepWith(inputs[i])
  assert.equal(p.retryByScript(), true)
  for (let i = 0; i < 300; i++) p.stepWith(inputs[i])
  const live = endOf(p.game)
  const r = Replay.parseReplay(p.json())
  assert.equal(r.ok, true, r.why)
  assert.deepEqual(r.replay.runs.find((x) => x[0] & Sim.IN_RETRY), [inputs[0] | Sim.IN_RETRY, 1])
  assert.deepEqual(replayOn(newGame(), r.replay), live)
})

test("levels that arrive late: a step waiting for a level is not a step; the replay (every file at hand) ends the same", async () => {
  const p = player(newGame(15))
  while (p.holding()) await sleep(2) // the start level
  const inputs = qmlScript().inputs
  let i = 0, refused = 0
  while (i < inputs.length) {
    if (p.holding()) { assert.equal(p.game.step(inputs[i]), false); refused++; await sleep(2); continue } // stepOnce/runInputs never step then
    assert.equal(p.stepWith(inputs[i]), true)
    i++
  }
  while (p.holding()) await sleep(2)
  assert.ok(p.game.stats.holds >= 1 || refused === 0, "an exit may have waited for its level")
  assert.deepEqual(endOf(p.game), SHOWCASE_END)
  const r = Replay.parseReplay(p.json())
  assert.equal(r.ok, true, r.why)
  assert.equal(r.replay.steps, 1806, "exactly the steps the engine took")
  assert.deepEqual(replayOn(newGame(), r.replay), SHOWCASE_END)
})

test("a replay over MAX_BYTES is not written (the screen says Run too long to claim)", () => {
  const rec = Replay.newRecorder()
  for (let i = 0; i < 50000; i++) Replay.record(rec, (i % 2) ? 2 : 6)
  assert.equal(rec.over, true, "50,000 one-step runs can't fit in 256 KiB")
  const rec2 = Replay.newRecorder()
  for (let i = 0; i < 30000; i++) Replay.record(rec2, (i % 2) ? 1026 : 1030) // 30,000 runs of 9 bytes
  const info = { gameId: "ad0cb34934521ab9f8def04f77793ed9", gameSha256: "ab".repeat(32), root: ROOT, start: "swamp-1", end: SHOWCASE_END }
  assert.equal(rec2.over, false)
  assert.equal(Replay.replayJson(rec2, info), "", "over 256 KiB of JSON")
  assert.equal(Logic.GAME_FINISH_TOO_LONG, "Run too long to claim")
})

// ---------------------------------------------------------------- the claim's intent

test("lez.game.finish: string params, and the plain line for each answer", () => {
  const params = Logic.gameFinishParams(ROOT, "ad0cb34934521ab9f8def04f77793ed9", "manings", "Starter pack", "{}")
  assert.deepEqual(params, { version: "1", game_root: ROOT, game_id: "ad0cb34934521ab9f8def04f77793ed9", name: "manings", title: "Starter pack", replay: "{}" })
  for (const k in params) assert.equal(typeof params[k], "string", k + " is a string")
  assert.equal(Logic.GAME_FINISH_INTENT, "lez.game.finish")
  const A = Logic.gameFinishAnswer
  assert.deepEqual(A({ ok: true, data: { ok: true, message: "Stored; the referee checks your run.", replay_cid: "z1" } }), { ok: true, message: "Stored; the referee checks your run." })
  assert.deepEqual(A({ ok: true, data: { ok: true, message: "", replay_cid: "" } }), { ok: true, message: "Sent to Logos Pioneers" })
  assert.deepEqual(A({ ok: true, data: JSON.stringify({ ok: false, message: "No account picked" }) }), { ok: false, message: "No account picked" })
  assert.deepEqual(A({ ok: false, error: "unavailable" }), { ok: false, message: "To claim, install or update Logos Pioneers (0.7.2 or later)" })
  assert.deepEqual(A(false, null, "unavailable"), { ok: false, message: "To claim, install or update Logos Pioneers (0.7.2 or later)" }, "older bridges: (ok, data, error)")
  assert.match(A({ ok: false, error: "cancelled" }).message, /Cancelled in Logos Pioneers/)
  assert.match(A({ ok: false, error: "not_declared" }).message, /did not declare/)
  assert.match(A({ ok: false, error: "timeout" }).message, /did not answer in time/)
  assert.equal(A({ ok: false, error: "failed" }).message, "Logos Pioneers could not finish the claim.")
  assert.equal(A({ ok: false, error: "boom", data: { message: "Referee is down" } }).message, "Referee is down")
  // a claim under way is never offered again, even with ok false (Pioneers 0.7.2's first answer, live on 12-24)
  const working = "Logos Pioneers is still working on your claim. See Logos Pioneers → Collections for how it ends."
  assert.deepEqual(A({ ok: false, error: "failed", data: { ok: false, state: "working", message: working } }), { ok: true, message: working, state: "working", number: "" })
  assert.deepEqual(A({ ok: true, data: { ok: false, state: "verified", message: "" } }), { ok: true, message: "Logos Pioneers is working on your claim.", state: "verified", number: "" })
  // landed ends the claim with its number (Pioneers 0.7.2-b's answer to a repeat, live 12-24: number is a string)
  assert.deepEqual(A({ ok: true, data: { ok: true, state: "landed", message: "You already have this game's Finisher NFT (#3).", replay_cid: "zz3", number: "3" } }),
    { ok: true, message: "You already have this game's Finisher NFT (#3).", state: "landed", number: "3" })
  assert.deepEqual(A({ ok: true, data: { ok: true, state: "landed", message: "", number: "12<b>" } }),
    { ok: true, message: "You hold Finisher NFT #12. It is in Logos Pioneers → Collections.", state: "landed", number: "12" }, "digits only")
  assert.equal(A({ ok: true, data: { ok: true, state: "landed", number: "" } }).message, "Your Finisher NFT is in Logos Pioneers → Collections.")
  assert.equal(A({ ok: true, data: { ok: true, message: "Sent" } }).state, undefined, "no state from the provider: none passed on (not offered again)")
  for (const st of ["working", "verified", "sent", "landed"]) assert.equal(A({ ok: true, data: JSON.stringify({ ok: false, state: st }) }).ok, true, st)
  assert.equal(A({ ok: false, error: "cancelled", data: { ok: false, state: "cancelled" } }).ok, false, "other states stay as the ok flag says")
})

test("Main.qml hands the claim to lez.game.finish, and metadata.json declares it", () => {
  const meta = JSON.parse(readFileSync(join(here, "..", "basecamp", "metadata.json"), "utf8"))
  assert.ok(meta.uses.some((u) => u.intent === "lez.game.finish"), "Basecamp refuses an undeclared request (not_declared)")
  assert.ok(!(meta.dependencies || []).some((d) => /pioneers/i.test(d.name || d)), "Logos Pioneers is optional: no dependency")
  const main = readFileSync(join(here, "..", "basecamp", "qml", "Main.qml"), "utf8")
  assert.ok(main.includes("logos.request(Logic.GAME_FINISH_INTENT, params,"))
  assert.ok(main.includes("function onClaimRequested(serial, replay)"))
  const gp = readFileSync(join(here, "..", "basecamp", "qml", "game", "GamePlayer.qml"), "utf8")
  assert.ok(gp.includes('import "replay.mjs" as Replay'))
  assert.ok(gp.includes('"Claim your Finisher NFT"') && gp.includes('"Opening Logos Pioneers…"'))
  // every Text in the finish screen is plain text (the provider's message is shown as given)
  const fin = gp.slice(gp.indexOf("id: finishView"), gp.indexOf("visible: player.paused && player.loaded"))
  const texts = fin.split(/\bText\s*\{/).length - 1
  assert.ok(texts >= 7)
  assert.equal(fin.split("textFormat: Text.PlainText").length - 1, texts, "every Text of the finish screen sets textFormat: Text.PlainText")
})

// ---------------------------------------------------------------- versions

// sim.mjs with its RULES value blanked -> the RULES it is. A change to sim.mjs fails here until RULES is bumped (and the
// referee learns the new rules): add the new pair, never edit an old one.
// lns-sim/2 (lifts hold their rider) still plays lns-sim/1 for runs recorded under it: see test/game-lift.test.mjs.
const RULES_PINS = { "lns-sim/1": "d073635994130f39b340c8a248d011f45ad6fddcf13b5e52e9726554d1090241", "lns-sim/2": "43f7fc1d80cef24c1aaebd0e3270c3aa312c5dd3ace2d296b875efe0a3145e3f" }

test("RULES: sim.mjs's SHA-256 (RULES blanked) is pinned to the RULES it declares", () => {
  const text = readFileSync(join(here, "..", "basecamp", "qml", "game", "sim.mjs"), "utf8")
  const lines = text.split("\n").filter((l) => /^export const RULES = /.test(l))
  assert.equal(lines.length, 1, "one RULES line")
  assert.match(lines[0], /^export const RULES = "lns-sim\/\d+"$/)
  const blanked = text.replace(/^export const RULES = "[^"]*"$/m, 'export const RULES = ""')
  assert.equal(Sim.RULES, lines[0].slice(lines[0].indexOf('"') + 1, -1))
  assert.ok(Object.prototype.hasOwnProperty.call(RULES_PINS, Sim.RULES), "RULES " + Sim.RULES + " has no pinned sha256")
  assert.equal(sha(blanked), RULES_PINS[Sim.RULES], "sim.mjs changed: bump RULES in sim.mjs and pin the new sha256 here (" + sha(blanked) + ")")
})

test("the browser version in Main.qml is metadata.json's (written into every replay)", () => {
  const meta = JSON.parse(readFileSync(join(here, "..", "basecamp", "metadata.json"), "utf8"))
  const main = readFileSync(join(here, "..", "basecamp", "qml", "Main.qml"), "utf8")
  const m = main.match(/readonly property string browserVersion: "([^"]+)"/)
  assert.ok(m, "Main.qml declares browserVersion")
  assert.equal(m[1], meta.version)
  assert.equal(meta.version, "0.7.3")
})
