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
