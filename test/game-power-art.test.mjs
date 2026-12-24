// Power-up tokens animate at the coins' pace (frame >> 2 over the strip, as Level Builder 0.3.3 draws them);
// other pickups (collectibles, lives, grow) stay on frame 0. Drawing only: play is unchanged.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Art from "../basecamp/qml/game/art.mjs"
import { packBytes } from "./qml-game/testpack.mjs"

const opened = Hpk.openPack(packBytes())

function recorder() {
    const calls = []
    return { calls, clear: function() {}, tile: function() {}, rect: function() {},
        sprite: function(si, f, x, y) { calls.push({ si, f, x, y }) } }
}

// level 0 of the test pack with its first coin turned into `type` (a power-up of kind 4 when type is ENT_POWER), same art
function withPickup(type) {
    const p = opened.pack, lv = p.levels[0]
    const k = lv.entities.findIndex(function(e) { return e.type === Hpk.ENT_COIN })
    assert.ok(k >= 0)
    const extra = type === Hpk.ENT_POWER ? { a: 4, b: 0 } : { a: 10 }
    const entities = lv.entities.map(function(e, i) { return i === k ? Object.assign({}, e, { type }, extra) : e })
    const pack = Object.assign({}, p, { levels: [Object.assign({}, lv, { entities })].concat(p.levels.slice(1)) })
    return { pack, levels: Sim.worldFromPack(pack), k, sprite: lv.entities[k].sprite }
}

function framesDrawn(g, frame) {
    const art = Art.prepareArt(g.pack, { maxPixels: 4 << 20 })
    assert.equal(art.ok, true, art.why)
    const w = Sim.worldInit(g.levels, 0), L = g.levels[0]
    w.s.x = L.entities[g.k].x << 8; w.s.y = L.entities[g.k].y << 8; w.s.frame = frame
    // the level's other coins share the strip: mark them taken, so only the changed pickup is drawn with it
    for (let i = 0; i < L.entities.length; i++) if (i !== g.k && L.entities[i].type === Sim.ENT.coin) w.s.taken[i] = 1
    const sink = recorder()
    Art.drawWorld(g.pack, art, 0, L, w.s, sink)
    return { frames: art.sprites[g.sprite].frames, f: sink.calls.filter(function(c) { return c.si === g.sprite }).map(function(c) { return c.f }) }
}

test("a power-up token's strip moves on like a coin's", () => {
    const g = withPickup(Hpk.ENT_POWER)
    assert.equal(g.levels[0].entities[g.k].type, Sim.ENT.power)
    const a = framesDrawn(g, 0), b = framesDrawn(g, 4), c = framesDrawn(g, 8)
    assert.ok(a.frames > 1, "the borrowed coin art is a strip")
    assert.ok(a.f.includes(0))
    assert.ok(b.f.includes(1 % a.frames), "frame 4 shows the strip's next picture")
    assert.ok(c.f.includes(2 % a.frames))
})

test("a collectible with the same strip stays on frame 0", () => {
    const g = withPickup(Hpk.ENT_COLLECTIBLE)
    const b = framesDrawn(g, 4)
    assert.ok(b.f.length >= 1)
    assert.ok(b.f.every(function(f) { return f === 0 }))
})
