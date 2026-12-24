// A split game's level that fails to load, in the Browser's player (world.mjs, opts.retryFailed).
//
//   node --test test/game-retry.test.mjs
//
// The exit of a failed level stays inert for the engine. When the player arrives on it, the reason shows again,
// and a level that failed to fetch is fetched again: the step is undone and held, so if the level now arrives the
// run crosses on exactly the step it would have crossed on had the level never failed (same hashes, step by
// step). A refused level (fetched, but its bytes refused) only says why again. Standing on the exit fetches nothing
// more. Without retryFailed (the web player) nothing changes.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as World from "../basecamp/qml/game/world.mjs"
import * as TestSplit from "./qml-game/testsplit.mjs"
import { qmlScript } from "./qml-game/scripts.mjs"

const ART = TestSplit.artBytes()
const FILES = {}
for (const k of TestSplit.LEVEL_KEYS) FILES[k] = TestSplit.levelBytes(k)
const cur = (g) => g.w.key + " " + Sim.hex8(Sim.simHash(g.w.s))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function game(loader, opts) {
  const r = World.createGame(ART, loader, opts || {})
  assert.equal(r.ok, true, r.why)
  r.game.start()
  return r.game
}
/** Each step's (key hash), for the steps the game took. */
function play(g, inputs) {
  const out = []
  for (const b of inputs) if (g.step(b)) out.push(cur(g))
  return out
}
const plainRun = () => play(game((k, done) => done(FILES[k] || "no such level")), qmlScript().inputs)

test("a level that failed to fetch is fetched again at its exit, and the run crosses on the same step as if it never failed", () => {
  const want = plainRun()
  const asked = []
  const g = game((k, done) => {
    asked.push(k)
    if (k === "lab-1" && asked.filter((x) => x === "lab-1").length === 1) { done("timed out"); return } // the prefetch fails
    done(FILES[k] || "no such level")
  }, { retryFailed: true })
  assert.equal(g.status("lab-1"), "failed", "the prefetch failed when swamp-1 started")
  assert.ok(g.notices.some((m) => m === "Could not load lab-1: timed out" + World.RETRY_HINT), JSON.stringify(g.notices))
  assert.equal(g.sims[0].entities.filter((e) => e.type === Sim.ENT.exit)[0].a, -1, "the exit is inert until the player reaches it")
  const got = play(g, qmlScript().inputs)
  assert.equal(asked.filter((x) => x === "lab-1").length, 2, "fetched once more, at the exit")
  assert.equal(g.stats.retries, 1)
  assert.equal(g.stats.divergedSteps, 0)
  assert.deepEqual(got, want, "step for step the run of a game whose level never failed")
  assert.equal(g.w.key, "sewers-1")
  assert.equal(g.w.s.status, Sim.ST_WON)
})

test("the same with a slow fetch: the step holds at the exit ('Loading lab-1') until the level arrives", async () => {
  const want = plainRun()
  let n = 0, pending = null
  const g = game((k, done) => {
    if (k !== "lab-1") { done(FILES[k] || "no such level"); return }
    n++
    if (n === 1) done("network down")
    else pending = () => done(FILES[k])
  }, { retryFailed: true })
  const inputs = qmlScript().inputs, got = []
  let i = 0
  // the step that reaches the exit is taken but held (step() is true): it is recorded when it runs
  while (i < inputs.length && !g.holding) { if (g.step(inputs[i]) && !g.holding) got.push(cur(g)); i++ }
  assert.equal(g.loadingKey(), "lab-1", "holding at the exit while lab-1 is fetched again")
  assert.ok(pending, "the fetch is on its way")
  const frame = cur(g)
  await sleep(5)
  assert.equal(g.step(inputs[i]), false, "nothing steps while holding")
  assert.equal(cur(g), frame)
  pending()
  assert.equal(g.holding, null)
  got.push(cur(g)) // the held step ran when lab-1 arrived
  for (; i < inputs.length; i++) if (g.step(inputs[i])) got.push(cur(g))
  assert.deepEqual(got, want.slice(0, got.length))
  assert.equal(g.w.key, "sewers-1")
  assert.equal(g.stats.divergedSteps, 0)
})

test("a level that keeps failing: the reason shows again at the exit, it is fetched once per arrival, never every step", () => {
  let calls = 0
  const g = game((k, done) => { if (k === "lab-1") { calls++; done("timed out") } else done(FILES[k] || "no such level") }, { retryFailed: true })
  const before = g.noticeSerial
  let lastFetchStep = -2, back2back = 0
  const sc = qmlScript().inputs
  for (let i = 0; i < sc.length; i++) {
    const n = calls
    g.step(sc[i])
    if (calls > n) { if (lastFetchStep === i - 1) back2back++; lastFetchStep = i }
  }
  assert.equal(g.holding, null, "never stuck holding")
  assert.equal(g.w.key, "swamp-1", "the player stays in swamp-1 and keeps playing")
  assert.ok(calls >= 2, "fetched again at the exit: " + calls)
  assert.equal(calls, 1 + g.stats.retries, "every fetch after the first is one arrival on the exit")
  assert.equal(back2back, 0, "standing on the exit never fetches again: the player must step off and back on")
  assert.ok(g.noticeSerial > before, "the reason shows again")
  assert.ok(g.stats.divergedSteps > 0, "steps over the inert exit are marked: a referee with every level would have crossed")
})

test("a level that was fetched but refused is not fetched again; arriving at its exit says why again", () => {
  let calls = 0
  const wrong = FILES["swamp-1"] // the wrong level under lab-1's name
  const g = game((k, done) => { if (k === "lab-1") { calls++; done(wrong) } else done(FILES[k] || "no such level") }, { retryFailed: true })
  const first = g.notices.filter((m) => /^Could not load lab-1: .*key/.test(m)).length
  assert.equal(first, 1)
  assert.ok(!g.notices.some((m) => m.endsWith(World.RETRY_HINT)), "no 'try again' for a refused file")
  for (const b of qmlScript().inputs) g.step(b)
  assert.equal(calls, 1, "the same pinned bytes would be refused again")
  assert.ok(g.notices.filter((m) => /^Could not load lab-1: .*key/.test(m)).length >= 2, "said again at the exit")
  assert.equal(g.w.key, "swamp-1")
  assert.ok(g.stats.divergedSteps > 0)
})

test("without retryFailed nothing changes: no second fetch, no hint", () => {
  let calls = 0
  const g = game((k, done) => { if (k === "lab-1") { calls++; done("timed out") } else done(FILES[k] || "no such level") })
  for (const b of qmlScript().inputs) g.step(b)
  assert.equal(calls, 1)
  assert.ok(g.notices.includes("Could not load lab-1: timed out"))
  assert.equal(g.stats.retries, 0)
  assert.equal(g.stats.divergedSteps, 0)
})
