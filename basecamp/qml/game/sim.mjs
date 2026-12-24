// The platformer engine, built into the browser (no code comes from
// a pack). A line-for-line port of the handheld project's pipeline/core/sim.ts (types stripped, same
// integer math: Q8 fixed point, fixed 60 Hz step, arithmetic right shifts) plus levelFromPack(),
// which builds the engine's level objects from a pack's LVLS records the way hsim.h reads them.
// Per-step world hashes must equal sim.ts's and hsim.h's; test/game.test.mjs checks that.
//
// Plain ES2016 for Qt's V4 engine: no BigInt, no optional chaining, no `??`, no class fields.

/** The newest rules this file plays, the name written into a replay of a new run (docs/GAME-REPLAY.md).
 * test/game-replay.test.mjs pins this file's SHA-256 to it: any change to this file must bump RULES (a referee refuses
 * rules it doesn't have). Older rules stay playable for runs recorded under them. */
export const RULES = "lns-sim/2"
/**
 * Rules versions, named as replays name them (sim.ts SIM_RULES). 2 fixed lifts (platforms moving vertically): rules 1
 * compared the player's bottom, rounded up, with the platform's top, rounded down, after this frame's move, so a lift
 * at a speed that is not a whole pixel a frame dropped its rider within a few frames, and a rising lift could pass up
 * through a player falling onto it. Rules 2 compares in Q8 where both were at the start of the frame and lands on the
 * platform's exact top. Levels whose moving platforms all move sideways play the same under both. A run's rules are
 * chosen once (worldInit's rules, simInit's carry.rules, createGame's opts.rules), kept through exits, retries and
 * continues, and are in no hash.
 */
export const SIM_RULES = { "lns-sim/1": 1, "lns-sim/2": 2 }
export const RULES_LATEST = 2
/** A rules name -> its number, or 0 for a name these rules don't have. */
export function rulesNumber(name) { return Object.prototype.hasOwnProperty.call(SIM_RULES, name) ? SIM_RULES[name] : 0 }
/** A rules number -> its name ("" for none). */
export function rulesName(n) { for (const k in SIM_RULES) if (SIM_RULES[k] === n) return k; return "" }

export const CELL_EMPTY = 0, CELL_SOLID = 1, CELL_ONEWAY = 2
export const ENT = { player_spawn: 0, goal: 1, coin: 2, enemy: 3, moving_platform: 4, hazard: 5, collectible: 6, exit: 7, entry: 8, life: 9, grow: 10, power: 11 }
export const OBJ = { reach_goal: 0, collect_all: 1, defeat_all: 2, reach_score: 3 }
export const IN_LEFT = 1, IN_RIGHT = 2, IN_JUMP = 4
/** Replay markers acted on by the world before input & 255 is stepped (sim.ts): IN_RETRY gives up this life (worldRetry);
 * at game over IN_CONTINUE / IN_START_OVER call worldContinue('level' / 'start'). Order: continue, then the retry check. */
export const IN_RETRY = 256, IN_CONTINUE = 512, IN_START_OVER = 1024
/** ST_GAMEOVER: worldRetry spent the last life; nothing steps until worldContinue. */
export const ST_PLAYING = 0, ST_WON = 1, ST_DEAD = 2, ST_TIMEOUT = 3, ST_EXIT = 4, ST_GAMEOVER = 5
/** Lives at the start (counting the life being played), the most a player can hold, coins per extra life (sim.ts). */
export const START_LIVES = 3, MAX_LIVES = 99, COINS_PER_LIFE = 100
/** Sim frames a runner shows DEAD / TIME UP before it calls worldRetry() (sim.ts RETRY_FRAMES, HSIM_RETRY_FRAMES). */
export const RETRY_FRAMES = 60
export const EV_JUMP = 1, EV_COIN = 2, EV_STOMP = 4, EV_DIE = 8, EV_WIN = 16, EV_LAND = 32, EV_ITEM = 64, EV_EXIT = 128, EV_LIFE = 256, EV_HURT = 512, EV_POWER = 1024
/** Powers (sim.ts): small, big, later ones are big plus something. A hit while big goes back to small with INVULN_FRAMES of blinking. */
export const POWER_SMALL = 0, POWER_BIG = 1, INVULN_FRAMES = 90
/** Power-ups (entity power, a = kind, b = frames or 0 for the default): boost[kind] counts down each frame; shield is 0/1. */
export const BOOST_SUPERJUMP = 1, BOOST_SPEED = 2, BOOST_FLOATY = 3, BOOST_DOUBLEJUMP = 4, BOOST_MAGNET = 5, BOOST_FREEZE = 6, BOOST_SHIELD = 7, BOOST_SLOTS = 8
export const BOOST_FRAMES = [0, 900, 900, 900, 1200, 1200, 360, 0]
export const MAGNET_RANGE = 48

/** The player's hitbox for a power: big = physics.playerBox; small = 3/4 of it, same feet, centre x rounded left (sim.ts). */
export function playerBox(P, power) {
    const b = P.playerBox
    if (power >= POWER_BIG) return b
    const w = (b.w * 3) >> 2, h = (b.h * 3) >> 2
    return { x: b.x + ((b.w - w) >> 1), y: b.y + b.h - h, w: w, h: h }
}

function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah ? 1 : 0
}

export function cellAt(L, tx, ty) {
    if (tx < 0 || tx >= L.width) return CELL_SOLID // side walls
    if (ty < 0 || ty >= L.height) return CELL_EMPTY // open above and below
    return L.cells[ty * L.width + tx]
}

/** carry: { score, coins, lives, power, growPending, boost, taken, entry } (all optional), as in sim.ts. */
export function simInit(L, carry) {
    const c = carry || {}
    if (c.rules !== undefined && c.rules !== 1 && c.rules !== 2) throw Error("sim: unknown rules " + JSON.stringify(c.rules) + " (SIM_RULES maps a name like 'lns-sim/2' to its number)")
    const P = L.physics
    const at = c.entry !== undefined && c.entry >= 0 && c.entry < L.entities.length ? L.entities[c.entry] : null
    let spawn = at
    if (spawn === null || spawn === undefined) {
        spawn = null
        for (let i = 0; i < L.entities.length; i++) if (L.entities[i].type === ENT.player_spawn) { spawn = L.entities[i]; break }
        if (spawn === null) spawn = { x: 16, y: 16 }
    }
    const power = (c.power !== undefined && c.power !== null) ? c.power : POWER_SMALL, B = playerBox(P, power)
    const boost = []
    for (let k = 0; k < BOOST_SLOTS; k++) boost.push(c.boost ? (c.boost[k] | 0) : 0)
    const s = {
        frame: 0, status: ST_PLAYING, events: 0,
        px: (spawn.x + B.x) << 8, py: (spawn.y + B.y) << 8, vx: 0, vy: 0,
        onGround: 0, groundPlat: -1, coyote: 0, jumpBuf: 0, cut: 0, prevIn: 0, facing: 1,
        movers: [], taken: new Uint8Array(L.entities.length), itemsLeft: 0, enemiesLeft: 0,
        score: (c.score !== undefined && c.score !== null) ? c.score : 0,
        coins: (c.coins !== undefined && c.coins !== null) ? c.coins : 0,
        lives: (c.lives !== undefined && c.lives !== null) ? c.lives : START_LIVES,
        power: power, invuln: 0, growPending: (c.growPending !== undefined && c.growPending !== null) ? c.growPending : 0,
        boost: boost, airJumped: 0,
        exitTo: -1, exitEntry: -1, exitArmed: 0,
        rules: c.rules !== undefined ? c.rules : RULES_LATEST // SIM_RULES; not part of simHash
    }
    for (let i = 0; i < L.entities.length; i++) {
        const e = L.entities[i]
        const taken = c.taken && i < c.taken.length ? c.taken[i] : 0
        s.taken[i] = taken
        s.movers.push({ x: e.x << 8, y: e.y << 8, dir: 1, alive: taken && e.type === ENT.enemy ? 0 : 1, seg: 0, step: 1, dx: 0, dy: 0, dead: 0 })
        if ((e.type === ENT.coin || e.type === ENT.collectible) && !taken) s.itemsLeft++
        if (e.type === ENT.enemy && !taken) s.enemiesLeft++
    }
    return s
}

/** Winning adds the goal bonus and, with a time limit, points for each whole second left. */
function win(L, s) {
    s.status = ST_WON; s.events |= EV_WIN
    s.score += L.scoring.goal
    if (L.timeLimit > 0) s.score += L.scoring.perSecond * Math.max(0, L.timeLimit - Math.trunc(s.frame / 60))
}

/** Small -> big, keeping the feet and centre x, if no solid cell is under the big box; otherwise stay pending. */
function tryGrow(L, s) {
    const a = playerBox(L.physics, POWER_SMALL), b = playerBox(L.physics, POWER_BIG), sh = L.tileShift
    const nx = (s.px >> 8) + b.x - a.x, ny = (s.py >> 8) + b.y - a.y
    for (let ty = ny >> sh; ty <= (ny + b.h - 1) >> sh; ty++)
        for (let tx = nx >> sh; tx <= (nx + b.w - 1) >> sh; tx++) if (cellAt(L, tx, ty) === CELL_SOLID) return
    s.px += (b.x - a.x) * 256; s.py += (b.y - a.y) * 256; s.power = POWER_BIG; s.growPending = 0
}

/** An enemy touch (not a stomp) or a hazard: ignored while blinking; the shield takes it; big goes small; small dies. */
function hurt(L, s) {
    if (s.invuln > 0) return
    if (s.boost[BOOST_SHIELD]) { s.boost[BOOST_SHIELD] = 0; s.invuln = INVULN_FRAMES; s.events |= EV_HURT; return }
    if (s.power >= POWER_BIG) {
        const a = playerBox(L.physics, POWER_SMALL), b = playerBox(L.physics, POWER_BIG)
        s.px += (a.x - b.x) * 256; s.py += (a.y - b.y) * 256
        s.power = POWER_SMALL; s.invuln = INVULN_FRAMES; s.growPending = 0; s.events |= EV_HURT
        return
    }
    s.status = ST_DEAD; s.events |= EV_DIE
}

export function simStep(L, s, input) {
    if (s.status !== ST_PLAYING) return
    const P = L.physics
    const sh = L.tileShift
    s.events = 0

    // 0. Blinking and boosts count down; a pending growth happens once the big box has room. The box is then fixed for the frame.
    if (s.invuln > 0) s.invuln--
    for (let k = 1; k < BOOST_SHIELD; k++) if (s.boost[k] > 0) s.boost[k]--
    if (s.growPending) tryGrow(L, s)
    const B = playerBox(P, s.power), bw = B.w, bh = B.h
    // boosted physics for this frame (Q8: x1.4 = (v * 358) >> 8, x1.5 = v + v/2, /2 = v >> 1)
    const jumpV = s.boost[BOOST_SUPERJUMP] > 0 ? (P.jumpVelocity * 358) >> 8 : P.jumpVelocity
    const maxRun = s.boost[BOOST_SPEED] > 0 ? P.maxRunSpeed + (P.maxRunSpeed >> 1) : P.maxRunSpeed
    const runAccel = s.boost[BOOST_SPEED] > 0 ? P.runAccel + (P.runAccel >> 1) : P.runAccel
    const gravity = s.boost[BOOST_FLOATY] > 0 ? P.gravity >> 1 : P.gravity
    const maxFall = s.boost[BOOST_FLOATY] > 0 ? P.maxFallSpeed >> 1 : P.maxFallSpeed
    const frozen = s.boost[BOOST_FREEZE] > 0

    // 1. Moving platforms: step toward the next path point, at most `speed` per axis; ping-pong.
    for (let i = 0; i < L.entities.length; i++) {
        const e = L.entities[i], m = s.movers[i]
        m.dx = 0; m.dy = 0
        if (e.type !== ENT.moving_platform || e.b < 2) continue
        const next = m.seg + m.step
        const tx = L.points[(e.a + next) * 2] << 8, ty = L.points[(e.a + next) * 2 + 1] << 8
        m.dx = Math.max(-e.speed, Math.min(e.speed, tx - m.x))
        m.dy = Math.max(-e.speed, Math.min(e.speed, ty - m.y))
        m.x += m.dx; m.y += m.dy
        if (m.x === tx && m.y === ty) {
            m.seg = next
            if (m.seg === e.b - 1) m.step = -1
            else if (m.seg === 0) m.step = 1
        }
    }

    // 2. Ride the platform stood on last frame.
    const startPy = s.py // rules 2 lands on a platform the player was above at the start of the frame
    let carryX = 0
    if (s.groundPlat >= 0) {
        const m = s.movers[s.groundPlat]
        carryX = m.dx
        s.py += m.dy
    }

    // 3. Run.
    const dir = (input & IN_RIGHT ? 1 : 0) - (input & IN_LEFT ? 1 : 0)
    const airMul = s.onGround ? 256 : P.airControl
    if (dir !== 0) {
        s.facing = dir
        const acc = (runAccel * airMul) >> 8
        s.vx += dir * acc
        if (s.vx > maxRun) s.vx = maxRun
        if (s.vx < -maxRun) s.vx = -maxRun
    } else {
        // In the air, airFriction (when set) replaces friction × airControl, so a jump keeps its momentum.
        const fr = s.onGround ? P.friction : P.airFriction ? P.airFriction : (P.friction * airMul) >> 8
        if (s.vx > 0) s.vx = Math.max(0, s.vx - fr)
        else if (s.vx < 0) s.vx = Math.min(0, s.vx + fr)
    }

    // 4. Jump: buffered press + coyote time; releasing while rising cuts the jump once.
    const held = input & IN_JUMP
    const pressed = held && !(s.prevIn & IN_JUMP)
    s.prevIn = input
    s.jumpBuf = pressed ? P.jumpBufferFrames : Math.max(0, s.jumpBuf - 1)
    s.coyote = s.onGround ? P.coyoteFrames : Math.max(0, s.coyote - 1)
    if (s.onGround) s.airJumped = 0
    if (s.jumpBuf > 0 && s.coyote > 0) {
        s.vy = -jumpV
        s.jumpBuf = 0; s.coyote = 0; s.cut = 1; s.onGround = 0; s.groundPlat = -1
        s.events |= EV_JUMP
    } else if (pressed && s.boost[BOOST_DOUBLEJUMP] > 0 && !s.onGround && !s.airJumped) {
        // double jump: one more jump in the air, on a fresh press
        s.vy = -jumpV
        s.jumpBuf = 0; s.cut = 1; s.airJumped = 1
        s.events |= EV_JUMP
    }
    if (s.cut && !held && s.vy < 0) { s.vy = (s.vy * P.jumpCut) >> 8; s.cut = 0 }

    // 5. Gravity.
    s.vy += gravity
    if (s.vy > maxFall) s.vy = maxFall

    // 6. Horizontal move + resolve against solid cells (one-way cells never block sideways).
    const mx = s.vx + carryX
    s.px += mx
    if (s.px < 0) { s.px = 0; s.vx = 0 }
    const maxX = ((L.width << sh) - bw) << 8
    if (s.px > maxX) { s.px = maxX; s.vx = 0 }
    {
        const top = s.py >> 8, r0 = top >> sh, r1 = (top + bh - 1) >> sh
        if (mx > 0) {
            const tx = ((s.px >> 8) + bw - 1) >> sh
            for (let ty = r0; ty <= r1; ty++) if (cellAt(L, tx, ty) === CELL_SOLID) { s.px = ((tx << sh) - bw) << 8; s.vx = 0; break }
        } else if (mx < 0) {
            const tx = (s.px >> 8) >> sh
            for (let ty = r0; ty <= r1; ty++) if (cellAt(L, tx, ty) === CELL_SOLID) { s.px = ((tx + 1) << sh) << 8; s.vx = 0; break }
        }
    }

    // 7. Vertical move + resolve. Bottom edge uses ceil so a resting body keeps touching its floor.
    const prevBottom = ((s.py + 255) >> 8) + bh
    s.py += s.vy
    const wasGround = s.onGround
    s.onGround = 0; s.groundPlat = -1
    const left = s.px >> 8, c0 = left >> sh, c1 = (left + bw - 1) >> sh
    if (s.vy > 0) {
        const bottom = ((s.py + 255) >> 8) + bh // exclusive
        let land = 0x7fffffff, plat = -1 // Q8
        const ty = (bottom - 1) >> sh
        const tileTop = ty << sh
        for (let tx = c0; tx <= c1; tx++) {
            const c = cellAt(L, tx, ty)
            if (c === CELL_SOLID || (c === CELL_ONEWAY && prevBottom <= tileTop)) { land = tileTop << 8; break }
        }
        const bhQ = bh << 8
        for (let i = 0; i < L.entities.length; i++) {
            const e = L.entities[i]
            if (e.type !== ENT.moving_platform) continue
            const m = s.movers[i]
            const pleft = (m.x >> 8) + e.bx
            if (!(left < pleft + e.bw && pleft < left + bw)) continue
            if (s.rules >= 2) {
                // rules 2, in Q8: the player's bottom was at or above the platform's top at the start of the frame (before
                // either moved) and is below where the top is now. A top between pixels holds its rider, and a rising
                // platform catches a player falling onto it.
                const ptopQ = m.y + (e.by << 8)
                if (startPy + bhQ <= ptopQ - m.dy && s.py + bhQ > ptopQ && ptopQ < land) { land = ptopQ; plat = i }
            } else {
                const ptop = (m.y >> 8) + e.by
                if (prevBottom <= ptop && bottom > ptop && ptop << 8 < land) { land = ptop << 8; plat = i }
            }
        }
        if (land !== 0x7fffffff) {
            s.py = land - bhQ; s.vy = 0; s.onGround = 1; s.groundPlat = plat; s.cut = 0
            if (!wasGround) s.events |= EV_LAND
        }
    } else if (s.vy < 0) {
        const top = s.py >> 8, ty = top >> sh
        for (let tx = c0; tx <= c1; tx++) if (cellAt(L, tx, ty) === CELL_SOLID) { s.py = ((ty + 1) << sh) << 8; s.vy = 0; break }
    }

    // 8. Enemies patrol between a (min x) and b (max x).
    for (let i = 0; i < L.entities.length; i++) {
        const e = L.entities[i], m = s.movers[i]
        if (e.type !== ENT.enemy) continue
        if (!m.alive) { if (m.dead > 0) m.dead--; continue }
        if (frozen) continue // freeze: enemies stand still
        m.x += m.dir * e.speed
        if (m.dir > 0 && m.x >= e.b << 8) { m.x = e.b << 8; m.dir = -1 }
        else if (m.dir < 0 && m.x <= e.a << 8) { m.x = e.a << 8; m.dir = 1 }
    }

    // 9. Interactions (player box in whole pixels). An exit only fires once the player has been
    //    clear of every exit for a frame, so arriving on top of one never bounces straight back.
    const pxl = s.px >> 8, pyt = s.py >> 8
    let onExit = 0
    for (let i = 0; i < L.entities.length && s.status === ST_PLAYING; i++) {
        const e = L.entities[i], m = s.movers[i]
        const ex = (m.x >> 8) + e.bx, ey = (m.y >> 8) + e.by
        const reach = e.type === ENT.coin && s.boost[BOOST_MAGNET] > 0 ? MAGNET_RANGE : 0 // magnet: coins from further away
        if (!overlap(pxl - reach, pyt - reach, bw + 2 * reach, bh + 2 * reach, ex, ey, e.bw, e.bh)) continue
        if (e.type === ENT.coin && !s.taken[i]) {
            s.taken[i] = 1; s.itemsLeft--; s.score += L.scoring.coin; s.events |= EV_COIN
            if (++s.coins >= COINS_PER_LIFE) { s.coins = 0; s.lives = Math.min(MAX_LIVES, s.lives + 1); s.events |= EV_LIFE }
        } else if (e.type === ENT.life && !s.taken[i]) {
            s.taken[i] = 1; s.lives = Math.min(MAX_LIVES, s.lives + 1); s.events |= EV_LIFE
        } else if (e.type === ENT.grow && !s.taken[i]) {
            s.taken[i] = 1; s.events |= EV_POWER
            if (s.power === POWER_SMALL) s.growPending = 1
        } else if (e.type === ENT.power && !s.taken[i]) {
            s.taken[i] = 1; s.events |= EV_POWER
            s.boost[e.a] = e.a === BOOST_SHIELD ? 1 : e.b > 0 ? e.b : BOOST_FRAMES[e.a]
        } else if (e.type === ENT.collectible && !s.taken[i]) {
            s.taken[i] = 1; s.itemsLeft--; s.score += e.a; s.events |= EV_ITEM
        } else if (e.type === ENT.enemy && m.alive) {
            if (s.vy > 0 && prevBottom <= ey + 4) {
                m.alive = 0; m.dead = 30; s.taken[i] = 1; s.enemiesLeft--; s.score += L.scoring.stomp
                s.vy = -P.stompBounce; s.onGround = 0; s.events |= EV_STOMP
            } else if (!frozen) hurt(L, s) // a frozen enemy is harmless (and still stompable)
        } else if (e.type === ENT.hazard) {
            hurt(L, s)
        } else if (e.type === ENT.goal && L.objective === OBJ.reach_goal) {
            win(L, s)
        } else if (e.type === ENT.exit && e.a >= 0) {
            onExit = 1
            if (s.exitArmed) { s.status = ST_EXIT; s.exitTo = e.a; s.exitEntry = e.b; s.events |= EV_EXIT }
        }
    }
    if (!onExit) s.exitArmed = 1

    // 10. Objectives, falling out, timer.
    if (s.status === ST_PLAYING) {
        if (L.objective === OBJ.collect_all && s.itemsLeft === 0) win(L, s)
        else if (L.objective === OBJ.defeat_all && s.enemiesLeft === 0) win(L, s)
        else if (L.objective === OBJ.reach_score && s.score >= L.scoreTarget) win(L, s)
        else if (pyt > (L.height << sh)) { s.status = ST_DEAD; s.events |= EV_DIE }
    }
    s.frame++
    if (s.status === ST_PLAYING && L.timeLimit > 0 && s.frame >= L.timeLimit * 60) s.status = ST_TIMEOUT
}

/** FNV-1a over the observable state; the C port computes the same value. */
export function simHash(s) {
    let h = 0x811c9dc5
    const mix = function(v) {
        for (let k = 0; k < 4; k++) { h ^= (v >>> (k * 8)) & 255; h = Math.imul(h, 0x01000193) }
    }
    mix(s.frame); mix(s.status); mix(s.px); mix(s.py); mix(s.vx); mix(s.vy); mix(s.onGround); mix(s.groundPlat); mix(s.score); mix(s.coins); mix(s.lives); mix(s.power); mix(s.invuln); mix(s.growPending)
    for (let k = 1; k < BOOST_SLOTS; k++) mix(s.boost[k])
    mix(s.airJumped)
    for (let i = 0; i < s.movers.length; i++) { const m = s.movers[i]; mix(m.x); mix(m.y); mix(m.alive); mix(s.taken[i]) }
    return h >>> 0
}

// ---------------------------------------------------------------- worlds: levels joined by exits

/** rules: a SIM_RULES number for every level, retry and continue of this run (default RULES_LATEST); not part of worldHash. */
export function worldInit(levels, start, score, rules) {
    const st = start === undefined ? 0 : start
    const sc = score === undefined ? 0 : score
    const ru = rules === undefined ? RULES_LATEST : rules
    return { level: st, s: simInit(levels[st], { score: sc, rules: ru }), taken: levels.map(function() { return null }), exits: 0, rules: ru, entryEntry: -1, retries: 0, continues: 0 }
}

export function worldStep(levels, w, input) {
    simStep(levels[w.level], w.s, input)
    if (w.s.status !== ST_EXIT) return
    const to = w.s.exitTo
    if (to < 0 || to >= levels.length) return // unresolved exit: the run stops here
    w.taken[w.level] = new Uint8Array(w.s.taken)
    const score = w.s.score, coins = w.s.coins, lives = w.s.lives, power = w.s.power, growPending = w.s.growPending, boost = w.s.boost, entry = w.s.exitEntry
    w.level = to
    w.s = simInit(levels[to], { score: score, coins: coins, lives: lives, power: power, growPending: growPending, boost: boost, taken: w.taken[to], entry: entry, rules: w.rules })
    w.exits++
    w.entryEntry = entry
}
/** Spend a life (sim.ts worldRetry). With one to spare: a new life in the current level at its arrival point, keeping
 * the score, coins and everything taken (Jef: collected items do not respawn); platforms, live enemies and the clock
 * start again. On the last life: lives 0 and ST_GAMEOVER. No-op at game over. Retries are not hashed. */
export function worldRetry(levels, w) {
    const s = w.s
    if (s.status === ST_GAMEOVER) return
    if (s.lives <= 1) { s.lives = 0; s.status = ST_GAMEOVER; return }
    w.s = simInit(levels[w.level], { score: s.score, coins: s.coins, lives: s.lives - 1, taken: s.taken, entry: w.entryEntry, rules: w.rules })
    w.retries++
}

/** After game over (sim.ts worldContinue): 'start' plays the world again from level 0 (the game's choice, Jef 2026-12-23);
 * 'level' gives START_LIVES and a new life in the current level, keeping score, coins and what was taken. No-op otherwise. */
export function worldContinue(levels, w, mode) {
    const s = w.s
    if (s.status !== ST_GAMEOVER) return
    if (mode === "start") { const c = w.continues + 1; Object.assign(w, worldInit(levels, 0, 0, w.rules)); w.continues = c; return }
    w.s = simInit(levels[w.level], { score: s.score, coins: s.coins, lives: START_LIVES, taken: s.taken, entry: w.entryEntry, rules: w.rules })
    w.continues++
}

/** simHash of the current level's state, mixed with the level index. */
export function worldHash(w) {
    let h = 0x811c9dc5
    const vals = [w.level, simHash(w.s)]
    for (let j = 0; j < 2; j++) {
        const v = vals[j]
        for (let k = 0; k < 4; k++) { h ^= (v >>> (k * 8)) & 255; h = Math.imul(h, 0x01000193) }
    }
    return h >>> 0
}

/** Hash as 8 lowercase hex digits (what hpk_test prints). */
export function hex8(h) {
    const s = (h >>> 0).toString(16)
    return "00000000".substring(s.length) + s
}

// ---------------------------------------------------------------- levels from a pack (hsim.h's view)

/**
 * The engine's level object for pack level li (pack = openPack(...).pack). Collision cells come from
 * the solid layer: non-zero is solid, or one-way when its tile has flag bit 0 (hsim_cell).
 */
export function levelFromPack(pack, li) {
    const L = pack.levels[li]
    const flags = pack.tilesets[L.tileset].flags
    const solid = L.layers[1]
    const n = L.width * L.height
    const cells = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
        const v = solid[i]
        cells[i] = v ? ((flags[v - 1] & 1) ? CELL_ONEWAY : CELL_SOLID) : CELL_EMPTY
    }
    const entities = []
    for (let k = 0; k < L.entities.length; k++) {
        const e = L.entities[k]
        entities.push({ type: e.type, x: e.x, y: e.y, bx: e.bx, by: e.by, bw: e.bw, bh: e.bh, a: e.a, b: e.b, speed: e.speed })
    }
    const P = L.physics
    return {
        width: L.width, height: L.height, tileShift: L.tileSize === 32 ? 5 : 4,
        cells: cells, objective: L.objective, timeLimit: L.timeLimit,
        physics: {
            gravity: P.gravity, jumpVelocity: P.jumpVelocity, jumpCut: P.jumpCut, maxRunSpeed: P.maxRunSpeed, runAccel: P.runAccel,
            friction: P.friction, airControl: P.airControl, maxFallSpeed: P.maxFallSpeed, coyoteFrames: P.coyoteFrames,
            jumpBufferFrames: P.jumpBufferFrames, stompBounce: P.stompBounce, airFriction: P.airFriction,
            playerBox: { x: P.playerBox.x, y: P.playerBox.y, w: P.playerBox.w, h: P.playerBox.h }
        },
        scoring: { coin: L.scoreCoin, stomp: L.scoreStomp, goal: L.scoreGoal, perSecond: L.scorePerSecond },
        scoreTarget: L.scoreTarget,
        entities: entities,
        points: L.points.slice()
    }
}

/** Every level of a pack, in pack order (play starts at level 0). */
export function worldFromPack(pack) {
    const out = []
    for (let i = 0; i < pack.levels.length; i++) out.push(levelFromPack(pack, i))
    return out
}

/** Device camera: follow the player, clamp to the level (hsim_camera / the editor's camera()). */
export function camera(L, s, screenW, playfieldH) {
    const W = L.width << L.tileShift, H = L.height << L.tileShift
    const B = playerBox(L.physics, s.power | 0)
    let x = (s.px >> 8) + (B.w >> 1) - (screenW >> 1)
    let y = (s.py >> 8) + (B.h >> 1) - (playfieldH >> 1)
    x = Math.max(0, Math.min(x, W - screenW))
    y = Math.max(0, Math.min(y, H - playfieldH))
    if (W < screenW) x = 0
    if (H < playfieldH) y = H - playfieldH
    return { x: x, y: y }
}
