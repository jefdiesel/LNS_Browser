// The pickup banner (art.mjs pickupBanner): a power-up's name, how long it lasts and what it does, shown for 2 s by both
// players when one is picked up. Display only: it reads the state before and after a step and changes nothing.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as Sim from "../basecamp/qml/game/sim.mjs"
import * as Art from "../basecamp/qml/game/art.mjs"

function state(boost, power) {
    const b = new Array(Sim.BOOST_SLOTS).fill(0)
    for (const k in boost) b[k] = boost[k]
    return { boost: b, power: power === undefined ? Sim.POWER_SMALL : power }
}

test("every power-up kind has a banner with its real duration", () => {
    const want = {
        [Sim.BOOST_SUPERJUMP]: "SUPER JUMP · 15 S", [Sim.BOOST_SPEED]: "SPEED · 15 S", [Sim.BOOST_FLOATY]: "FLOATY · 15 S",
        [Sim.BOOST_DOUBLEJUMP]: "DOUBLE JUMP · 20 S", [Sim.BOOST_MAGNET]: "MAGNET · 20 S", [Sim.BOOST_FREEZE]: "FREEZE · 6 S"
    }
    for (const k in want) {
        const b = Art.pickupBanner(Art.pickupBefore(state({})), state({ [k]: Sim.BOOST_FRAMES[k] }))
        assert.equal(b.title, want[k])
        assert.equal(b.kind, Number(k))
        assert.ok(b.sub.length > 0)
    }
    const sh = Art.pickupBanner(Art.pickupBefore(state({})), state({ [Sim.BOOST_SHIELD]: 1 }))
    assert.equal(sh.title, "SHIELD · ONE HIT")
    assert.equal(Art.pickupBanner(Art.pickupBefore(state({})), state({ [Sim.BOOST_DOUBLEJUMP]: 600 })).title, "DOUBLE JUMP · 10 S", "a pack's own duration")
})

test("a timer counting down, a shield kept, nothing picked up: no banner; picking one up again: a banner", () => {
    assert.equal(Art.pickupBanner(Art.pickupBefore(state({ 4: 700 })), state({ 4: 699 })), null)
    assert.equal(Art.pickupBanner(Art.pickupBefore(state({ 7: 1 })), state({ 7: 1 })), null)
    assert.equal(Art.pickupBanner(Art.pickupBefore(state({})), state({})), null)
    assert.equal(Art.pickupBanner(Art.pickupBefore(state({ 4: 300 })), state({ 4: 1200 })).title, "DOUBLE JUMP · 20 S")
    assert.equal(Art.pickupBanner(null, state({ 4: 1200 })), null)
})

test("growing big has its own banner; shrinking does not", () => {
    const big = Art.pickupBanner(Art.pickupBefore(state({}, Sim.POWER_SMALL)), state({}, Sim.POWER_BIG))
    assert.equal(big.title, "BIG · ONE FREE HIT")
    assert.equal(big.kind, 0)
    assert.equal(Art.pickupBanner(Art.pickupBefore(state({}, Sim.POWER_BIG)), state({}, Sim.POWER_SMALL)), null)
})

test("pickupBefore copies: the step changing the state in place does not change the snapshot", () => {
    const s = state({ 4: 10 })
    const before = Art.pickupBefore(s)
    s.boost[4] = 1200
    assert.equal(before.boost[4], 10)
    assert.equal(Art.pickupBanner(before, s).kind, 4)
})
