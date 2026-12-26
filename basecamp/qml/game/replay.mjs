// Game replays (docs/GAME-REPLAY.md, format lns-game-replay/1): the player records every engine step of a run as
// run-length [input, count] pairs, and writes them out with the run's game, root list and end for the Finisher claim.
//
// - A recorded input is one step's input: bits 0-7 the engine input byte, plus the markers the step applied first
//   (sim.mjs IN_RETRY 256, IN_CONTINUE 512, IN_START_OVER 1024). A marker that happened outside a step (a key at
//   game over) goes on the next recorded step (markNext).
// - Replaying (replayStep): the markers exactly as GamePlayer stepWith() applies them (512, then 1024, then 256),
//   then the split-game step over the same files. No automatic retry, no clock, no rendering.
//
// Plain ES2016 for Qt's V4 engine: no BigInt, no optional chaining, no `??`, no async, no generators.
import * as Sim from "./sim.mjs"

export const FORMAT = "lns-game-replay/1"
/** Engine steps per second. Time = steps / RATE. */
export const RATE = 60
/** A replay holds at most this many steps (about 4.6 hours). */
export const MAX_STEPS = 1000000
/** A replay longer than this (UTF-8 bytes of its JSON) is not sent: "Run too long to claim". */
export const MAX_BYTES = 256 * 1024
/** Every recorded input is below this: the input byte plus the three markers. */
export const INPUT_LIMIT = 2048
export const MARKERS = Sim.IN_RETRY | Sim.IN_CONTINUE | Sim.IN_START_OVER
/** Each run is at least 6 bytes of JSON ("[0,1],"), so past this many runs the replay is over MAX_BYTES anyway. */
export const MAX_RUNS = Math.floor(MAX_BYTES / 6) + 1

/**
 * { runs: [[input, count], ...], steps, from (steps taken before the latest start over: the finish time leaves them out), next (markers for the next step), over (too long: runs no longer kept),
 * broken (two markers happened between the same two steps: their order can't be written, so no replay) }
 */
export function newRecorder() { return { runs: [], steps: 0, from: 0, next: 0, over: false, broken: false } }

export function reset(rec) { rec.runs = []; rec.steps = 0; rec.from = 0; rec.next = 0; rec.over = false; rec.broken = false }

/** A marker (256 / 512 / 1024) that happened outside a step: it goes on the next recorded step. */
export function markNext(rec, bits) {
    const b = (bits | 0) & MARKERS
    if (!b) return
    if (rec.next) rec.broken = true // only scripts can do two things between steps
    rec.next |= b
}

/** One step the engine really took, with input (input byte | markers it applied). Equal inputs merge into one run. */
export function record(rec, input) {
    const v = (((input | 0) & (INPUT_LIMIT - 1)) | rec.next) >>> 0
    rec.next = 0
    rec.steps++
    if (rec.over) return
    if (rec.steps > MAX_STEPS) { rec.over = true; rec.runs = []; return }
    const n = rec.runs.length
    if (n && rec.runs[n - 1][0] === v) { rec.runs[n - 1][1]++; return }
    if (n >= MAX_RUNS) { rec.over = true; rec.runs = []; return }
    rec.runs.push([v, 1])
}

/** UTF-8 byte length of a string. */
export function byteLength(text) {
    const s = String(text)
    let n = 0
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i)
        if (c < 0x80) n += 1
        else if (c < 0x800) n += 2
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { const d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d <= 0xdfff) { n += 4; i++ } else n += 3 }
        else n += 3
    }
    return n
}

/**
 * The lns-game-replay/1 JSON text of a recording, or "" when the run is too long (over MAX_STEPS or MAX_BYTES) or broken.
 * info: { gameId, gameSha256, root, name, look, browser, start, end: { status, key, score, coins, lives, hash } }.
 */
export function replayJson(rec, info) {
    if (rec.over || rec.broken || rec.steps > MAX_STEPS) return ""
    const e = info.end || {}
    const o = {
        format: FORMAT,
        game_id: String(info.gameId || ""),
        game_sha256: String(info.gameSha256 || ""),
        root: String(info.root || ""),
        name: String(info.name || ""),
        look: Math.max(0, info.look | 0),
        engine: Sim.RULES,
        browser: String(info.browser || ""),
        rate: RATE,
        start: String(info.start || ""),
        steps: rec.steps,
        runs: rec.runs,
        end: { status: String(e.status || ""), key: String(e.key || ""), score: e.score | 0, coins: e.coins | 0, lives: e.lives | 0, hash: String(e.hash || "") }
    }
    const text = JSON.stringify(o)
    return byteLength(text) > MAX_BYTES ? "" : text
}

function isInt(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v }
function isStr(v) { return typeof v === "string" }

/** Check a replay's text: { ok: true, replay } or { ok: false, why }. Shape and limits only; the referee replays it. */
export function parseReplay(text) {
    if (!isStr(text)) return { ok: false, why: "not text" }
    if (byteLength(text) > MAX_BYTES) return { ok: false, why: "larger than " + MAX_BYTES + " bytes" }
    let o = null
    try { o = JSON.parse(text) } catch (e) { return { ok: false, why: "not JSON" } }
    if (!o || typeof o !== "object" || Array.isArray(o)) return { ok: false, why: "not a JSON object" }
    if (o.format !== FORMAT) return { ok: false, why: "format is not " + FORMAT }
    if (!isStr(o.game_id) || !/^[0-9a-f]{32}$/.test(o.game_id)) return { ok: false, why: "game_id is not 32 hex" }
    if (!isStr(o.game_sha256) || !/^[0-9a-f]{64}$/.test(o.game_sha256)) return { ok: false, why: "game_sha256 is not 64 hex" }
    if (!isStr(o.root) || !o.root) return { ok: false, why: "no root" }
    if (!isStr(o.name)) return { ok: false, why: "name is not a string" }
    if (!isInt(o.look) || o.look < 0) return { ok: false, why: "look is not a whole number" }
    if (!isStr(o.engine) || !o.engine) return { ok: false, why: "no engine" }
    if (!isStr(o.browser)) return { ok: false, why: "browser is not a string" }
    if (o.rate !== RATE) return { ok: false, why: "rate is not " + RATE }
    if (!isStr(o.start) || !o.start) return { ok: false, why: "no start level" }
    if (!isInt(o.steps) || o.steps < 0 || o.steps > MAX_STEPS) return { ok: false, why: "steps is not 0.." + MAX_STEPS }
    if (!Array.isArray(o.runs)) return { ok: false, why: "runs is not a list" }
    let sum = 0
    for (let i = 0; i < o.runs.length; i++) {
        const r = o.runs[i]
        if (!Array.isArray(r) || r.length !== 2) return { ok: false, why: "run " + i + " is not [input, count]" }
        if (!isInt(r[0]) || r[0] < 0 || r[0] >= INPUT_LIMIT) return { ok: false, why: "run " + i + ": input is not 0.." + (INPUT_LIMIT - 1) }
        if (!isInt(r[1]) || r[1] < 1) return { ok: false, why: "run " + i + ": count is not 1 or more" }
        sum += r[1]
        if (sum > MAX_STEPS) return { ok: false, why: "more than " + MAX_STEPS + " steps" }
    }
    if (sum !== o.steps) return { ok: false, why: "the runs hold " + sum + " steps, not " + o.steps }
    const e = o.end
    if (!e || typeof e !== "object" || Array.isArray(e)) return { ok: false, why: "no end" }
    if (!isStr(e.status) || !isStr(e.key) || !isStr(e.hash)) return { ok: false, why: "end status, key or hash is not a string" }
    if (!isInt(e.score) || !isInt(e.coins) || !isInt(e.lives)) return { ok: false, why: "end score, coins or lives is not a whole number" }
    return { ok: true, replay: o }
}

/**
 * One recorded step on a split game (world.mjs createGame), as the spec defines a replay: the markers in GamePlayer
 * stepWith()'s order (512 continue in this level, 1024 start over, 256 spend a life), then the engine step.
 * Returns game.step's answer (false: the game was holding, which a recorded run never is with every file at hand).
 */
export function replayStep(game, input) {
    if (input & Sim.IN_CONTINUE) game.continueGame("level")
    if (input & Sim.IN_START_OVER) game.continueGame("start")
    if (input & Sim.IN_RETRY) game.retry()
    return game.step(input & 255)
}

/** Time of a run: "m:ss.cc" from steps at RATE (whole centiseconds, rounded down). */
export function timeText(steps) {
    const cs = Math.floor(Math.max(0, steps | 0) * 100 / RATE)
    const m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60, c = cs % 100
    return m + ":" + (s < 10 ? "0" : "") + s + "." + (c < 10 ? "0" : "") + c
}
