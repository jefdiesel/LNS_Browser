import test from "node:test"
import assert from "node:assert/strict"

import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as World from "../basecamp/qml/game/world.mjs"
import { bundle, game, sha } from "./game-mk-v3.mjs"

// 0.6.1 hashed every picture record in full, and records may share pixel data, so a 1.2 MB bundle of 4096 records
// over one 1 MiB picture made the reader hash about 4 GiB on Basecamp's UI thread (21 s in node). 0.6.2 refuses
// once more than V3_CAPS.pictureBytes of pictures would be hashed.
test("art bundles whose pictures share pixel data are refused before hashing gigabytes", () => {
  const sprites = []
  for (let i = 0; i < 4096; i++) sprites.push({ w: 1024, h: 1024, frames: 1, boxX: i })
  const B = bundle({ sprites, pixBytes: 1024 * 1024 })
  const t0 = Date.now()
  const r = Hpk.assembleGame3({ bundles: [sha(B)], size: 0, imports: [], looksRaw: { list: [] } }, [B])
  assert.equal(r.ok, false)
  assert.match(r.why, /bytes of pictures/)
  assert.ok(Date.now() - t0 < 2000, "refused in " + (Date.now() - t0) + " ms")
})

test("a small bundle with shared pixel data still opens", () => {
  const sprites = []
  for (let i = 0; i < 4; i++) sprites.push({ w: 16, h: 16, frames: 1, boxX: i })
  const B = bundle({ sprites, pixBytes: 256 })
  const ob = Hpk.assembleGame3({ bundles: [sha(B)], size: 0, imports: [], looksRaw: { list: [] } }, [B])
  assert.equal(ob.ok, true, ob.why)
  assert.ok(ob.art.pictureBytesHashed > 0 && ob.art.pictureBytesHashed <= Hpk.V3_CAPS.pictureBytes)
})

// 0.6.2 checked the budget only after a whole bundle was parsed: 4096 records of 4096 frames each (sharing pixel
// data) built 16M frame durations first. The budget is now spent while the bundle is parsed, before a record's
// frame list is built: the refusal comes from the bundle itself ("art/<sha16>.hpk: ...").
test("the picture budget is checked while a bundle is parsed, before its records' frame lists are built", () => {
  const sprites = []
  for (let i = 0; i < 4096; i++) sprites.push({ w: 1, h: 1, frames: 4096, boxX: i })
  const B = bundle({ sprites, pixBytes: 4096 })
  const t0 = Date.now()
  const r = Hpk.assembleGame3({ bundles: [sha(B)], size: 0, imports: [], looksRaw: { list: [] } }, [B])
  const ms = Date.now() - t0
  assert.equal(r.ok, false)
  assert.equal(r.why, "art/" + sha(B).slice(0, 16) + ".hpk: the game's art bundles describe more than " + Hpk.V3_CAPS.pictureBytes
    + " bytes of pictures (pictures may share pixel data, but not this much)")
  assert.ok(ms < 1000, "refused in " + ms + " ms")
})

test("the budget is shared by all bundles of a game: a later bundle is refused while it is parsed", () => {
  const big = []
  for (let i = 0; i < 6; i++) big.push({ w: 1024, h: 1024, frames: 1, boxX: i }) // 6 MiB of pictures over 1 MiB of pixels
  const A = bundle({ sprites: big, pixBytes: 1024 * 1024 })
  const more = []
  for (let i = 0; i < 5; i++) more.push({ w: 512, h: 1024, frames: 1, boxX: 100 + i }) // 2.5 MiB more over 512 KiB
  const C = bundle({ sprites: more, pixBytes: 512 * 1024, salt: 7 })
  const r = Hpk.assembleGame3({ bundles: [sha(A), sha(C)], size: 0, imports: [], looksRaw: { list: [] } }, [A, C])
  assert.equal(r.ok, false)
  assert.ok(r.why.startsWith("art/" + sha(C).slice(0, 16) + ".hpk: the game's art bundles describe more than"), r.why)
  // each alone is within the budget
  const a = Hpk.assembleGame3({ bundles: [sha(A)], size: 0, imports: [], looksRaw: { list: [] } }, [A])
  assert.equal(a.ok, true, a.why)
  const c = Hpk.assembleGame3({ bundles: [sha(C)], size: 0, imports: [], looksRaw: { list: [] } }, [C])
  assert.equal(c.ok, true, c.why)
})
