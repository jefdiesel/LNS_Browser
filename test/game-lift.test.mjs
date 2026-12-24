// Lifts (moving platforms that move vertically) under the two game rules, lns-sim/1 and lns-sim/2 (sim.mjs SIM_RULES).
// Rules 2 holds a rider on a lift whose top sits between pixels and lets a rising lift catch a falling player; rules 1,
// kept for runs recorded under it, drops the rider within a few frames. The two levels here are the handheld project's
// lift vectors "lift-up" and "lift-whole" (one flat floor, one lift); their per-frame world hashes, under each rules
// version, come from its C engine, which matches its TypeScript engine. With GAME_LIFT_VECTORS set to that vectors
// folder, every vector there is replayed frame by frame too.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Hpk from "../basecamp/qml/game/hpk.mjs"
import * as World from "../basecamp/qml/game/world.mjs"

const sha = (t) => createHash("sha256").update(t).digest("hex")

function level(speed) {
    const cells = new Uint8Array(30 * 12)
    for (let i = 300; i < 360; i++) cells[i] = Sim.CELL_SOLID
    return {
        width: 30, height: 12, tileShift: 4, cells: cells, objective: 3, timeLimit: 0,
        physics: { gravity: 102, jumpVelocity: 1766, jumpCut: 141, maxRunSpeed: 512, runAccel: 48, friction: 64, airControl: 192, maxFallSpeed: 1536,
            coyoteFrames: 6, jumpBufferFrames: 6, stompBounce: 1024, airFriction: 0, playerBox: { x: 10, y: 10, w: 12, h: 22 } },
        scoring: { coin: 10, stomp: 50, goal: 100, perSecond: 5 }, scoreTarget: 100000,
        entities: [
            { type: Sim.ENT.player_spawn, x: 100, y: 80, bx: 0, by: 0, bw: 32, bh: 32, a: 0, b: 0, speed: 0 },
            { type: Sim.ENT.moving_platform, x: 96, y: 120, bx: 0, by: 0, bw: 32, bh: 16, a: 0, b: 2, speed: speed }
        ],
        points: [96, 120, 96, 40]
    }
}

function run(levels, rules, inputs) {
    const w = Sim.worldInit(levels, 0, 0, rules)
    const lines = [`${w.level} ${Sim.hex8(Sim.worldHash(w))}`]
    let rides = 0
    for (const b of inputs) {
        Sim.worldStep(levels, w, b)
        if (w.s.groundPlat >= 0) rides++
        lines.push(`${w.level} ${Sim.hex8(Sim.worldHash(w))}`)
    }
    return { lines, rides, w }
}

const still = new Array(600).fill(0)
// [level, rules] -> sha256 of the 601 "<level> <worldHash>" lines (start + every frame), the last line
const VECTORS = [
    ["lift-up (3/4 px a frame)", 192, 1, "b5674b481c619062765611e3e5cac128699df6f201a55359ee747b89b8a5a332", "0 e71bfb62"],
    ["lift-up (3/4 px a frame)", 192, 2, "0fc3ab75c4202da273a1c67626e7d17ae0c0ae0bcfe1603c6ae248e0750d7a23", "0 696fa522"],
    ["lift-whole (rising 1 px a frame)", 256, 1, "cd4d789c81f6b57130516e3903bdc1b6b0add890f81c97753656c21577f51118", "0 ff6eadcc"],
    ["lift-whole (rising 1 px a frame)", 256, 2, "b77a81498e2a6da8baaffb95139fe1803528b2c761f8ffe5a77a9bd5b0d11c98", "0 507ab952"]
]

for (const [name, speed, rules, want, last] of VECTORS) {
    test(`${name}, rules ${rules}: every frame's world hash matches the handheld engine's`, () => {
        const r = run([level(speed)], rules, still)
        assert.equal(r.lines.length, 601)
        assert.equal(r.lines[600], last)
        assert.equal(sha(r.lines.join("\n")), want)
    })
}

test("rules 2 holds the rider on both lifts; rules 1 drops them (the lift bug it fixes)", () => {
    for (const speed of [192, 256]) {
        const r1 = run([level(speed)], 1, still), r2 = run([level(speed)], 2, still)
        assert.ok(r2.rides > 590, `rules 2 rides ${r2.rides} of 600 frames at speed ${speed}`)
        assert.ok(r1.rides < 5, `rules 1 rides ${r1.rides} of 600 frames at speed ${speed}`)
    }
})

test("rules names: RULES is the newest, both names map both ways, unknown rules are refused", () => {
    assert.equal(Sim.RULES, "lns-sim/2")
    assert.equal(Sim.rulesName(Sim.RULES_LATEST), Sim.RULES)
    assert.equal(Sim.rulesNumber("lns-sim/1"), 1)
    assert.equal(Sim.rulesNumber("lns-sim/2"), 2)
    assert.equal(Sim.rulesNumber("lns-sim/3"), 0)
    assert.equal(Sim.rulesNumber("toString"), 0)
    assert.equal(Sim.rulesName(1), "lns-sim/1")
    assert.equal(Sim.rulesName(9), "")
    assert.throws(() => Sim.simInit(level(192), { rules: 3 }), /unknown rules/)
    assert.throws(() => Sim.simInit(level(192), { rules: "lns-sim/2" }), /unknown rules/)
    assert.equal(Sim.simInit(level(192), {}).rules, Sim.RULES_LATEST)
    const g = World.createGame({ v3: true }, () => {}, { rules: 7 })
    assert.equal(g.ok, false)
    assert.match(g.why, /unknown game rules/)
})

test("a run's rules stay through a retry and a continue, and are in no hash", () => {
    const levels = [level(192)]
    for (const rules of [1, 2]) {
        const w = Sim.worldInit(levels, 0, 0, rules)
        assert.equal(w.rules, rules)
        assert.equal(w.s.rules, rules)
        Sim.worldRetry(levels, w)
        assert.equal(w.s.rules, rules)
        w.s.lives = 1; Sim.worldRetry(levels, w)
        assert.equal(w.s.status, Sim.ST_GAMEOVER)
        Sim.worldContinue(levels, w, "level")
        assert.equal(w.s.rules, rules)
        w.s.lives = 1; Sim.worldRetry(levels, w)
        Sim.worldContinue(levels, w, "start")
        assert.equal(w.rules, rules)
        assert.equal(w.s.rules, rules)
    }
    const a = Sim.worldInit(levels, 0, 0, 1), b = Sim.worldInit(levels, 0, 0, 2)
    assert.equal(Sim.worldHash(a), Sim.worldHash(b))
    assert.equal(Sim.simHash(a.s), Sim.simHash(b.s))
})

const VEC_DIR = process.env.GAME_LIFT_VECTORS || ""
const vecSkip = VEC_DIR && existsSync(VEC_DIR) ? false : "lift vectors not found (set GAME_LIFT_VECTORS)"

test("every lift vector, frame by frame, under its rules", { skip: vecSkip }, () => {
    const files = readdirSync(VEC_DIR).filter((f) => /^lift-[a-z]+(-taps)?-r\d\.inputs\.txt$/.test(f)).sort()
    assert.ok(files.length >= 8, "found " + files.length + " vectors")
    for (const f of files) {
        const m = f.match(/^(lift-[a-z]+)(-taps)?-r(\d)\.inputs\.txt$/)
        const r = Hpk.openPack(new Uint8Array(readFileSync(join(VEC_DIR, m[1] + ".pack"))))
        assert.equal(r.ok, true, r.why)
        const inputs = readFileSync(join(VEC_DIR, f), "utf8").trim().split("\n").map(Number)
        const want = readFileSync(join(VEC_DIR, f.replace(".inputs.txt", ".hashes.txt")), "utf8").trim().split("\n")
        const got = run(Sim.worldFromPack(r.pack), Number(m[3]), inputs).lines
        assert.deepEqual(got, want, f)
    }
})
