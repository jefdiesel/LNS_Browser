// Helpers shared by test/game.test.mjs and test/game-split.test.mjs.
import * as Sim from "../basecamp/qml/game/sim.mjs"
import { lcgScripts, parityScripts } from "./qml-game/scripts.mjs"

export const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
export const put32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255 }
export const put16 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255 }
/** Section table entry of `tag` (any section count), or -1. */
export const sectionAt = (b, tag) => {
  const n = b[6] | (b[7] << 8)
  for (let i = 0; i < n; i++) { const at = 16 + 16 * i; if (String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]) === tag) return at }
  return -1
}
export const firstItem = (b, tag) => u32(b, u32(b, sectionAt(b, tag) + 4))

/**
 * The starter levels' coins float out of reach (64 px up; a jump rises 56 px), so one variant lowers
 * Swamp 1's coins to the ground, in the pack (by entity index) and in the reference's level JSON (by id).
 */
export const VARIANTS = {
  "low-coins": [1, 2, 3, 4, 5].map((index) => ({ level: 0, index, id: "c" + (index - 1), field: "y", value: 144 })),
}

/** Apply a variant's patches to a copy of one level's bytes (pack or level file): entity y by index. levelItem = LVLS item index. */
export function patchEntities(bytes, patches, levelItem, ENT_COIN) {
  const b = new Uint8Array(bytes)
  const lvl = u32(b, u32(b, sectionAt(b, "LVLS") + 4) + 4 * levelItem)
  for (const p of patches) {
    const at = u32(b, lvl + 44) + 24 * p.index
    if (b[at] !== ENT_COIN) throw new Error("patch: entity " + p.index + " is not a coin")
    put16(b, at + 6, p.value)
  }
  return b
}

/** runnerBot from the handheld project's chunks.ts, on sim.mjs: a bot that runs right and jumps pits/walls. */
export function runnerBot(levels, start, maxFrames) {
  const w = Sim.worldInit(levels, start), inputs = []
  let hold = 0
  for (let f = 0; f < maxFrames && w.s.status === Sim.ST_PLAYING; f++) {
    const L = levels[w.level], s = w.s, P = L.physics.playerBox, sh = L.tileShift
    const x = s.px >> 8, y = s.py >> 8, front = (x + P.w + 3) >> sh, feet = (y + P.h + 1) >> sh
    let input = Sim.IN_RIGHT
    if (s.onGround) {
      hold = 0
      let pit = Sim.cellAt(L, front, feet) === Sim.CELL_EMPTY
      for (let r = feet; pit && r < L.height; r++) if (Sim.cellAt(L, front, r) !== Sim.CELL_EMPTY) pit = false
      const wall = Sim.cellAt(L, front, (y + P.h - 1) >> sh) === Sim.CELL_SOLID
      if ((pit || wall) && !(s.prevIn & Sim.IN_JUMP)) { input |= Sim.IN_JUMP; hold = 30 }
    } else if (hold > 0) { input |= Sim.IN_JUMP; hold-- }
    inputs.push(input)
    Sim.worldStep(levels, w, input)
  }
  return inputs
}

/** The 11 parity scripts: parityScripts() (8), two runner bots, and the low-coins there-and-back run. levels = engine levels for the bots. */
export function allScripts(levels) {
  const list = parityScripts()
  list.push({ name: "bot@0", start: 0, inputs: runnerBot(levels, 0, 6000) })
  list.push({ name: "bot@1", start: 1, inputs: runnerBot(levels, 1, 6000) })
  for (const sc of [{ name: "low-coins-back@0", start: 0, inputs: lcgScripts(0x77, 3600).back }]) {
    sc.variant = "low-coins"; sc.patches = VARIANTS["low-coins"]
    list.push(sc)
  }
  return list
}
