// Run engine levels given as JSON through the reference sim.ts, for parity on
// synthetic levels (no pack, no level JSON). Usage: node --experimental-transform-types game-sim-runner.mjs <reference dir> <in.json>
// in.json: { levels: [SimLevel with cells as an array], scripts: [{ name, start, inputs }] }; prints { runs: [{ name, hashes }] }.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
const [refDir, inFile] = process.argv.slice(2)
const Sim = await import(pathToFileURL(join(refDir, "pipeline", "core", "sim.ts")).href)
const spec = JSON.parse(readFileSync(inFile, "utf8"))
const levels = spec.levels.map((L) => Object.assign({}, L, { cells: Uint8Array.from(L.cells) }))
const hex8 = (h) => (h >>> 0).toString(16).padStart(8, "0")
const runs = spec.scripts.map((sc) => {
  const w = Sim.worldInit(levels, sc.start)
  const hashes = [`${w.level} ${hex8(Sim.worldHash(w))}`]
  for (const b of sc.inputs) {
    if (b & Sim.IN_CONTINUE) Sim.worldContinue(levels, w, "level")
    if (w.s.status === Sim.ST_DEAD || w.s.status === Sim.ST_TIMEOUT || (b & Sim.IN_RETRY)) Sim.worldRetry(levels, w)
    Sim.worldStep(levels, w, b & 255)
    hashes.push(`${w.level} ${hex8(Sim.worldHash(w))}`)
  }
  return { name: sc.name, hashes }
})
process.stdout.write(JSON.stringify({ runs }))
