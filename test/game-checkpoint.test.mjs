// Checkpoints: an exit whose `to` is its own level, at an entry beside it. Crossing it re-enters the level there (the
// next life starts there), and both players show a CHECKPOINT banner for it (Art.checkpointBanner, display only);
// an exit to another level shows none. The level is one flat floor: spawn, a checkpoint exit, its entry 8 px left,
// and an exit on to level 1.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Art from "../basecamp/qml/game/art.mjs"

function level(withCheckpoint) {
    const cells = new Uint8Array(60 * 12)
    for (let i = 660; i < 720; i++) cells[i] = Sim.CELL_SOLID
    const ents = [{ type: Sim.ENT.player_spawn, x: 40, y: 144, bx: 0, by: 0, bw: 32, bh: 32, a: 0, b: 0, speed: 0 }]
    if (withCheckpoint) {
        ents.push({ type: Sim.ENT.exit, x: 300, y: 140, bx: 0, by: 0, bw: 23, bh: 36, a: 0, b: 2, speed: 0 }) // cp1 -> its own level, entry 2
        ents.push({ type: Sim.ENT.entry, x: 292, y: 144, bx: 0, by: 0, bw: 32, bh: 32, a: 0, b: 0, speed: 0 }) // cp1e
    }
    ents.push({ type: Sim.ENT.exit, x: 600, y: 140, bx: 0, by: 0, bw: 23, bh: 36, a: 1, b: -1, speed: 0 }) // on to level 1
    return {
        width: 60, height: 12, tileShift: 4, cells: cells, objective: 3, timeLimit: 0,
        physics: { gravity: 102, jumpVelocity: 1766, jumpCut: 141, maxRunSpeed: 512, runAccel: 48, friction: 64, airControl: 192, maxFallSpeed: 1536,
            coyoteFrames: 6, jumpBufferFrames: 6, stompBounce: 1024, airFriction: 0, playerBox: { x: 10, y: 10, w: 12, h: 22 } },
        scoring: { coin: 10, stomp: 50, goal: 100, perSecond: 5 }, scoreTarget: 100000,
        entities: ents, points: []
    }
}

for (const rules of [1, 2]) {
    test(`rules ${rules}: a checkpoint re-enters the level beside it, shows CHECKPOINT once, and the next life starts there`, () => {
        const levels = [level(true), level(false)]
        const w = Sim.worldInit(levels, 0, 0, rules)
        const banners = []
        let i = 0
        for (; i < 400 && w.level === 0; i++) {
            const s0 = w.s, l0 = w.level
            Sim.worldStep(levels, w, Sim.IN_RIGHT)
            const b = Art.checkpointBanner(s0, l0, w.level)
            if (b) banners.push({ i: i, x: w.s.movers ? null : null, b: b, entry: w.entryEntry })
        }
        assert.equal(w.level, 1, "ran on to level 1")
        assert.equal(banners.length, 1, "one banner: the checkpoint, not the exit to level 1")
        assert.deepEqual(banners[0].b, { title: "CHECKPOINT", sub: "YOUR NEXT LIFE STARTS HERE", kind: -1 })
        assert.equal(banners[0].entry, 2, "arrived at cp1e")
        // a death after the checkpoint: the next life starts at cp1e, one life fewer
        const w2 = Sim.worldInit(levels, 0, 0, rules)
        for (let k = 0; k <= banners[0].i; k++) Sim.worldStep(levels, w2, Sim.IN_RIGHT)
        assert.equal(w2.level, 0)
        const lives = w2.s.lives
        w2.s.status = Sim.ST_DEAD
        Sim.worldRetry(levels, w2)
        assert.equal(w2.s.lives, lives - 1)
        assert.equal(w2.s.status, Sim.ST_PLAYING)
        const fresh = Sim.worldInit(levels, 0, 0, rules)
        assert.ok(w2.s.px > fresh.s.px + 200 * 256, "starts at the checkpoint, not the spawn: " + w2.s.px + " vs " + fresh.s.px)
    })
}

test("no banner for a death, a level exit or no step", () => {
    assert.equal(Art.checkpointBanner(null, 0, 0), null)
    assert.equal(Art.checkpointBanner({ events: Sim.EV_EXIT }, 0, 1), null, "an exit to another level")
    assert.equal(Art.checkpointBanner({ events: Sim.EV_DIE }, 0, 0), null, "a death")
    assert.deepEqual(Art.checkpointBanner({ events: Sim.EV_EXIT | Sim.EV_COIN }, 3, 3).title, "CHECKPOINT")
})
