// Reference hashes from the handheld project's own TypeScript engine
// (pipeline/core/sim.ts) driven from its level JSON (compileWorld), for test/game.test.mjs.
// Run by the test as a child process:
//   node --experimental-transform-types game-ref-runner.mjs <reference dir> <assets dir> <scripts.json>
// Prints JSON: { levels: [...keys], runs: [{ name, hashes: ["<level> <hash8>", ...], exits, level, status, score }] }
// Nothing of the reference project is copied into this repo; it is read from <reference dir> at test time.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const [refDir, assets, scriptsFile] = process.argv.slice(2)
const url = (p) => pathToFileURL(join(refDir, p)).href
const { AssetIndex, compileWorld } = await import(url("pipeline/core/assets.ts"))
const sim = await import(url("pipeline/core/sim.ts"))
const { levelKey } = await import(url("pipeline/core/level.ts"))
const idx = await AssetIndex.load(async (p) => readFileSync(join(assets, p), "utf8"))
const order = readFileSync(join(refDir, "levels", "order.txt"), "utf8").trim().split(/\s+/)
const levels = order.map((f) => JSON.parse(readFileSync(join(refDir, "levels", f), "utf8")))
const hex = (h) => (h >>> 0).toString(16).padStart(8, "0")
const compile = (lv) => {
  const world = compileWorld(idx, lv)
  if (world.problems.length) { console.error(JSON.stringify(world.problems)); process.exit(1) }
  return world
}
const plain = compile(levels)
const runs = []
for (const sc of JSON.parse(readFileSync(scriptsFile, "utf8"))) {
  let world = plain
  if (sc.patches && sc.patches.length) {
    // the same change the test made to the pack, made to the level JSON (entities by id)
    const copy = structuredClone(levels)
    for (const p of sc.patches) {
      const e = copy[p.level].entities.find((x) => x.id === p.id)
      if (!e) { console.error(`patch: no entity ${p.id}`); process.exit(1) }
      e[p.field] = p.value
    }
    world = compile(copy)
  }
  const w = sim.worldInit(world.sims, sc.start)
  const hashes = [`${w.level} ${hex(sim.worldHash(w))}`]
  for (const b of sc.inputs) {
    if (sc.retry && (b & 512)) sim.worldContinue(world.sims, w, 'level')
    if (sc.retry && (b & 1024)) sim.worldContinue(world.sims, w, 'start')
    if (sc.retry && (w.s.status === sim.ST_DEAD || w.s.status === sim.ST_TIMEOUT || (b & 256))) sim.worldRetry(world.sims, w)
    sim.worldStep(world.sims, w, b & 255); hashes.push(`${w.level} ${hex(sim.worldHash(w))}`)
  }
  runs.push({ name: sc.name, hashes, exits: w.exits, level: w.level, status: w.s.status, score: w.s.score, retries: w.retries, continues: w.continues })
}
console.log(JSON.stringify({ levels: levels.map(levelKey), runs }))
