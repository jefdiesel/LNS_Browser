// A hazard draws its own art when the game gives it a sprite (strips animate like coins);
// only a hazard with no sprite, from a game made before hazards had art, keeps the translucent red box.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Art from "../basecamp/qml/game/art.mjs"
import { packBytes } from "./qml-game/testpack.mjs"

const opened = Hpk.openPack(packBytes())

function recorder() {
    const calls = []
    return {
        calls,
        clear: function() {},
        tile: function() {},
        sprite: function(si, f, x, y, flip) { calls.push({ kind: "sprite", si, f, x, y }) },
        rect: function(x, y, w, h) { calls.push({ kind: "rect", x, y, w, h }) }
    }
}

// Level 0 of the test pack with its first coin turned into a hazard, using `sprite` for the hazard's art.
// The pack is copied, so other tests keep the real one.
function withHazard(sprite) {
    const p = opened.pack
    const lv = p.levels[0]
    const k = lv.entities.findIndex(function(e) { return e.type === Hpk.ENT_COIN })
    assert.ok(k >= 0, "the test pack's first level has a coin")
    const entities = lv.entities.map(function(e, i) { return i === k ? Object.assign({}, e, { type: Hpk.ENT_HAZARD, sprite }) : e })
    const pack = Object.assign({}, p, { levels: [Object.assign({}, lv, { entities })].concat(p.levels.slice(1)) })
    const levels = Sim.worldFromPack(pack)
    return { pack, levels, k, coinSprite: lv.entities[k].sprite }
}

function drawAt(pack, levels, k, frame) {
    const art = Art.prepareArt(pack, { maxPixels: 4 << 20 })
    assert.equal(art.ok, true, art.why)
    const w = Sim.worldInit(levels, 0)
    const L = levels[0]
    // put the camera on the hazard so it is drawn
    w.s.x = L.entities[k].x << 8
    w.s.y = L.entities[k].y << 8
    w.s.frame = frame
    const sink = recorder()
    Art.drawWorld(pack, art, 0, L, w.s, sink)
    return { sink, art }
}

test("a hazard with a sprite draws that sprite, animated, and no red box", () => {
    const h = withHazard(undefined)
    const sprite = h.coinSprite
    assert.notEqual(sprite, Hpk.NONE, "the coin had art to borrow")
    const g = withHazard(sprite)
    assert.equal(g.levels[0].entities[g.k].type, Sim.ENT.hazard, "the sim sees a hazard")
    const a = drawAt(g.pack, g.levels, g.k, 0)
    const frames = a.art.sprites[sprite].frames
    assert.equal(a.sink.calls.filter(function(c) { return c.kind === "rect" }).length, 0, "no red box")
    const drawn = a.sink.calls.filter(function(c) { return c.kind === "sprite" && c.si === sprite })
    assert.ok(drawn.length >= 1, "the hazard's sprite is drawn")
    if (frames > 1) {
        const b = drawAt(g.pack, g.levels, g.k, 4)
        const later = b.sink.calls.filter(function(c) { return c.kind === "sprite" && c.si === sprite })
        assert.ok(later.some(function(c) { return c.f === 1 % frames }), "a strip moves to its next frame, as coins do")
    }
})

test("a hazard with no sprite (an older game) keeps the red box", () => {
    const g = withHazard(Hpk.NONE)
    const a = drawAt(g.pack, g.levels, g.k, 0)
    const rects = a.sink.calls.filter(function(c) { return c.kind === "rect" })
    assert.equal(rects.length, 1, "one red box, for the one hazard")
    const e = g.levels[0].entities[g.k]
    assert.equal(rects[0].w, e.bw)
    assert.equal(rects[0].h, e.bh)
})

test("a hazard's art changes nothing in play: same steps with or without a sprite", () => {
    const run = function(sprite) {
        const g = withHazard(sprite)
        const w = Sim.worldInit(g.levels, 0)
        for (let i = 0; i < 600; i++) Sim.worldStep(g.levels, w, i % 40 < 30 ? Sim.IN_RIGHT : Sim.IN_RIGHT | Sim.IN_JUMP)
        return JSON.stringify([w.level, w.s.x, w.s.y, w.s.lives, w.s.score])
    }
    const g = withHazard(undefined)
    assert.equal(run(g.coinSprite), run(Hpk.NONE))
})
