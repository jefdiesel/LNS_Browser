// Scripted inputs shared by test/game.test.mjs (node) and
// test/qml-game/tst_game.qml (qmltestrunner). One input byte per 60 Hz step: bit 0 left, bit 1
// right, bit 2 jump. The three patterns are the handheld project's own parity scripts (verify.ts),
// run longer. Plain ES2016 (Qt V4).

export const IN_LEFT = 1, IN_RIGHT = 2, IN_JUMP = 4

/** verify.ts scripts(seed): "random", "runner" and "back", each `len` steps. */
export function lcgScripts(seed, len) {
    let s = seed >>> 0
    const rnd = function() { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 }
    const random = [], runner = [], back = []
    let cur = 0
    for (let f = 0; f < len; f++) {
        if (f % 12 === 0) cur = (rnd() < 0.7 ? IN_RIGHT : rnd() < 0.5 ? IN_LEFT : 0) | (rnd() < 0.35 ? IN_JUMP : 0)
        random.push(cur)
        runner.push(IN_RIGHT | (f % 50 < 22 ? IN_JUMP : 0))
        back.push((f < 600 ? IN_RIGHT : IN_LEFT) | (f % 37 < 9 ? IN_JUMP : 0))
    }
    return { random: random, runner: runner, back: back }
}

/** The scripts the parity tests run: { name, start (level), inputs }. */
export function parityScripts() {
    const out = []
    const seeds = [0x3077, 0x5eed, 0x1001, 0xbeef]
    for (let k = 0; k < seeds.length; k++) {
        const set = lcgScripts(seeds[k], 3600)
        const start = k % 2
        out.push({ name: "random-" + seeds[k].toString(16) + "@" + start, start: start, inputs: set.random })
        if (k < 2) {
            out.push({ name: "runner-" + seeds[k].toString(16) + "@" + start, start: start, inputs: set.runner })
            out.push({ name: "back-" + seeds[k].toString(16) + "@" + start, start: start, inputs: set.back })
        }
    }
    return out
}

/** The run tst_game.qml plays through GamePlayer: crosses from Swamp 1 into Lab 1 and wins there (seed 3077 again since refDir f683659: Swamp 1 ends at a door on the ground). */
/** The handheld project's reference run (refDir f301954 levels/showcase.inputs.json, 1806 frames): Swamp 1, Lab 1 and
 *  Sewers 1 with the grow item and every power-up, two planned hits, ending WON (score 940). "input*count", comma-separated. */
export const SHOWCASE_RLE = "2*64,6*15,2*10,4*5,2*5,6*25,5*5,2*5,6*5,2*25,1*5,6*20,2*10,6*10,2*30,6*20,2*41,6*5,2*5,5*10,1*5,5*5,1*5,5*5,2*5,1*5,2*5,5*5,2*10,0*5,2*86,6*20,0*5,2*96,0*5,2*140,4*5,2*5,6*5,2*95,6*5,2*160,0*5,2*104,6*10,5*5,6*10,1*5,2*89,6*5,0*5,2*10,1*5,0*10,2*5,6*5,2*30,6*5,2*55,6*5,0*5,2*41,1*20,2*10,1*5,0*5,1*5,2*10,1*5,2*5,1*10,2*10,1*5,2*37,1*20,2*5,1*5,2*5,1*5,6*5,1*15,2*5,1*5,2*5,1*10,5*5,1*15,2*10,1*5,2*11,1*5,2*5,1*15,2*5,1*5,2*5,1*25,2*3,1*5,2*5,1*5,2*5,1*44"
export function unrle(x) {
    const out = []
    for (const part of x.split(",")) { const q = part.split("*"); for (let k = 0; k < (q.length > 1 ? Number(q[1]) : 1); k++) out.push(Number(q[0])) }
    return out
}
export function qmlScript() {
    return { name: "showcase@0", start: 0, inputs: unrle(SHOWCASE_RLE) }
}
