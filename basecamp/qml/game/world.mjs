// A lazy world for split games, over the UNCHANGED engine (sim.mjs).
//
// A split game is an art file plus one level file per level, fetched by name through a loader the
// owner supplies: loader(key, done), where done(bytes) delivers a level file and done("why") reports a
// failure. Play is the same as Sim.worldStep over a bundled pack with both edge entries on every level
// (test/game-split.test.mjs checks it step by step): the score carries across exits, what was taken in
// a level stays taken when the player comes back (kept per level key), and an exit starts its target at
// the arrival point it names.
//
// - World indices: the start level is 0; an exit's target gets the next index when a loaded level first
//   names it. game.sims[i] / game.pack.levels[i] stay null until level i has loaded.
// - Exit entities: a = the target's world index; b = -2 - (the exit's index in its level's LNKS exit
//   table). sim.mjs only copies b into exitEntry when the exit fires; this module decodes it and looks the
//   arrival name up in the target's arrival table. An exit that cannot be followed gets a = -1 (the
//   engine ignores it) and a notice says why: a target outside this game, one that failed to load, an
//   arrival name the target does not have, or more levels than the player allows.
// - Holding: if a step reaches an exit whose target is still loading, the step is undone (the state
//   from before it is restored) and kept; nothing steps until the target arrives, then the step runs
//   again and crosses. If the target fails instead, the exit goes inert and the step runs again. So the
//   steps executed are exactly the bundled world's.
// - Prefetch: when a level starts, the targets of its exits are fetched in the background (at most 16
//   per level, at most 4 fetches in flight); a target reached before then is fetched first.
// - Limits: hpk.mjs's per-pack LIMITS hold for the whole game: levels, cells, entities, palettes,
//   tilesets and bytes fetched are counted across every file of the game, one level file is at most 512 KB.
// - Trying again (opts.retryFailed, the Browser's player): an exit whose level failed stays inert for the engine,
//   but when the player arrives on it the reason shows again, and a level that failed to FETCH (the loader said
//   why) is fetched again: the step is undone and held as at an exit whose level is still on its way, so when it
//   arrives the step crosses exactly as if the level had never failed. A level that was fetched but refused
//   (the same pinned bytes would be refused again) only says why again. Standing on the exit does nothing more;
//   a step taken on it counts in stats.divergedSteps (a referee with every level would have crossed there).
//
// Plain ES2016 for Qt's V4 engine: no BigInt, no optional chaining, no `??`, no class fields.
import * as Hpk from "./hpk.mjs"
import * as Sim from "./sim.mjs"

export const PREFETCH_IN_FLIGHT = 4
export const PREFETCH_PER_LEVEL = 16
export const OUTSIDE = "This exit leads outside this game"
/** retryFailed: the end of a notice for a level that failed to fetch. */
export const RETRY_HINT = ". Reach its exit to try again."

/** Cumulative caps for one game (the bundled pack's LIMITS, counted across all its files). */
export const GAME_LIMITS = {
    maxBytes: Hpk.LIMITS.maxBytes,                 // art file + every level file fetched
    maxLevelFileBytes: Hpk.LIMITS.maxLevelFileBytes,
    maxLevels: Hpk.LIMITS.maxLevels,               // world indices (levels named by exits, loaded or not)
    maxCellsTotal: Hpk.LIMITS.maxCellsTotal,
    maxEntitiesTotal: 8192,
    maxPalettes: Hpk.LIMITS.maxPalettes,           // art palettes + one per level
    maxTilesets: Hpk.LIMITS.maxTilesets            // one per level
}

function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k) }

/** Copy of an engine state (sim.mjs mutates in place; a held step restores this). */
export function cloneState(s) {
    const c = {}
    for (const k in s) c[k] = s[k]
    c.movers = s.movers.map(function(m) { const n = {}; for (const k in m) n[k] = m[k]; return n })
    c.taken = new Uint8Array(s.taken)
    if (s.boost) c.boost = s.boost.slice() // power-up timers: a held step must not share them with the live state
    return c
}

/**
 * Split v3: open a game file, fetch every art bundle it lists through bundleLoader(sha256, done) (done(bytes) or
 * done("why"); the caller maps a sha256 to art/<first 16 hex>.hpk in the game's own listing), check them and
 * assemble the art. Calls done({ ok: true, art }) or done({ ok: false, why }) once. Bundles are fetched one at a
 * time, in the game's order, and the byte cap is checked as each arrives. Pass the art to createGame.
 */
export function loadGame3(gameInput, bundleLoader, done) {
    let finished = false
    const finish = function(r) { if (!finished) { finished = true; done(r) } }
    const r = Hpk.openGame3(gameInput)
    if (!r.ok) { finish({ ok: false, why: r.why }); return }
    if (typeof bundleLoader !== "function") { finish({ ok: false, why: "no art loader" }); return }
    const game = r.game, got = []
    let total = game.size
    const next = function() {
        if (finished) return
        if (got.length === game.bundles.length) { finish(Hpk.assembleGame3(game, got)); return }
        const sha = game.bundles[got.length]
        let answered = false
        const take = function(res) {
            if (answered || finished) return
            answered = true
            if (typeof res === "string") { finish({ ok: false, why: "art/" + sha.slice(0, 16) + ".hpk could not load: " + res }); return }
            const b = Hpk.asBytes(res)
            if (!b) { finish({ ok: false, why: "art/" + sha.slice(0, 16) + ".hpk: the loader gave no bytes" }); return }
            total += b.length
            if (total > Hpk.V3_CAPS.artBytes) { finish({ ok: false, why: "the game file and its art bundles hold more than " + Hpk.V3_CAPS.artBytes + " bytes" }); return }
            got.push(b)
            next()
        }
        try { bundleLoader(sha, take) } catch (e) { take("the loader failed: " + (e && e.message ? e.message : e)) }
    }
    next()
}

/**
 * A split game over an art file (v2: its bytes; v3: the art loadGame3 assembled). opts: { startKey (default: the art file's), limits (override caps, tests),
 * onLevel(game, i) -> null | why (e.g. decode its art; a why refuses the level), onChange(game),
 * prefetchPerLevel, prefetchInFlight, rules (a Sim.SIM_RULES number for the whole run; default Sim.RULES_LATEST; a replay
 * passes the rules it was recorded under) }. Returns { ok: true, game } or { ok: false, why }. Call game.start().
 */
export function createGame(artInput, loader, opts) {
    const o = opts || {}
    if (typeof loader !== "function") return { ok: false, why: "no level loader" }
    const r = (artInput && artInput.v3 === true) ? { ok: true, art: artInput } : Hpk.openArt(artInput)
    if (!r.ok) return { ok: false, why: r.why }
    const art = r.art
    const limits = {}
    for (const k in GAME_LIMITS) limits[k] = (o.limits && has(o.limits, k)) ? o.limits[k] : GAME_LIMITS[k]
    if (art.size > limits.maxBytes) return { ok: false, why: "the art file is larger than " + limits.maxBytes + " bytes" }
    const rules = o.rules === undefined ? Sim.RULES_LATEST : o.rules
    if (rules !== 1 && rules !== 2) return { ok: false, why: "unknown game rules " + JSON.stringify(o.rules) }
    const startKey = o.startKey !== undefined ? String(o.startKey) : art.startKey
    if (!Hpk.isGameKey(startKey)) return { ok: false, why: "start key " + JSON.stringify(startKey) + " is not a game key" }

    const g = {
        art: art,
        // pack-shaped view for the drawing code: the art's sprites and audio, palettes and tilesets
        // appended as level files arrive, levels by world index (null until loaded)
        pack: { bytes: art.bytes, size: art.size, version: art.version, palettes: art.palettes.slice(), tilesets: [], sprites: art.sprites, levels: [], audio: art.audio, meta: art.meta, looks: art.looks, _pal: [], split: true },
        sims: [],            // engine levels by world index (null until loaded)
        keys: [],            // world index -> key
        startKey: startKey,
        files: {},           // key -> { state: "idle"|"queued"|"loading"|"ready"|"failed", why, exits, arrivals, index }
        rules: rules,        // Sim.SIM_RULES number, for every level, retry and continue of this game (not hashed)
        w: { level: 0, key: startKey, s: null, taken: {}, exits: 0, entryEntry: -1, retries: 0, continues: 0 },
        holding: null,       // { key, input, snapshot } while a step waits for a level; { key, start: true } before the start level
        error: "",           // the start level could not load
        notices: [],
        noticeSerial: 0,     // +1 per notice (the same text again is a new notice)
        stats: { bytes: art.size, levels: 0, cells: 0, entities: 0, palettes: art.palettes.length, tilesets: 0, fetches: 0, inFlight: 0, mostInFlight: 0, holds: 0, retries: 0, divergedSteps: 0 },
        limits: limits,
        onChange: o.onChange || null,
        _queue: [], _loader: loader, _onLevel: o.onLevel || null,
        _perLevel: o.prefetchPerLevel || PREFETCH_PER_LEVEL, _maxInFlight: o.prefetchInFlight || PREFETCH_IN_FLIGHT,
        _started: false, _gen: 0,
        _retry: o.retryFailed === true,
        _touched: ""         // retryFailed: the failed level whose exit the player was on after the last step
    }
    if (g.pack.palettes.length > limits.maxPalettes) return { ok: false, why: "the art file has more than " + limits.maxPalettes + " palettes" }
    indexOf(g, startKey)

    g.start = function() { if (g._started) return; g._started = true; g.holding = { key: startKey, start: true }; request(g, startKey, true); changed(g) }
    g.restart = function() {
        g.w = { level: 0, key: startKey, s: null, taken: {}, exits: 0, entryEntry: -1, retries: 0, continues: 0 }
        g.holding = null
        g._touched = ""
        if (fileOf(g, startKey).state === "ready") beginStart(g)
        else if (fileOf(g, startKey).state !== "failed") { g.holding = { key: startKey, start: true }; request(g, startKey, true) }
        changed(g)
    }
    /** One engine step. True: the input was taken (run now, or held and run when the level it leads to arrives). False: holding, input refused. */
    g.step = function(input) {
        if (g.holding || !g.w.s) return false
        runStep(g, input | 0, null)
        return true
    }
    /** Sim.worldRetry by key: spend a life; a new life in the current level (score, coins, what was taken stay), or
     * ST_GAMEOVER on the last one. False while holding or before the start level. */
    g.retry = function() {
        const w = g.w
        if (g.holding || !w.s) return false
        const s = w.s
        if (s.status === Sim.ST_GAMEOVER) return false
        if (s.lives <= 1) { s.lives = 0; s.status = Sim.ST_GAMEOVER; changed(g); return true }
        w.s = Sim.simInit(g.sims[w.level], { score: s.score, coins: s.coins, lives: s.lives - 1, taken: s.taken, entry: w.entryEntry, rules: g.rules })
        w.retries++
        changed(g)
        return true
    }
    /** Sim.worldContinue by key, at game over only: "start" = the world again from the start level (g.restart, the
     * game's choice); "level" = START_LIVES and a new life in the current level. False otherwise. */
    g.continueGame = function(mode) {
        const w = g.w
        if (g.holding || !w.s || w.s.status !== Sim.ST_GAMEOVER) return false
        const c = w.continues + 1
        if (mode === "start") { g.restart(); g.w.continues = c; return true }
        const s = w.s
        w.s = Sim.simInit(g.sims[w.level], { score: s.score, coins: s.coins, lives: Sim.START_LIVES, taken: s.taken, entry: w.entryEntry, rules: g.rules })
        w.continues = c
        changed(g)
        return true
    }
    g.status = function(key) { return has(g.files, key) ? g.files[key].state : "idle" }
    g.loadingKey = function() { return g.holding ? g.holding.key : "" }
    return { ok: true, game: g }
}

function changed(g) { if (g.onChange) { try { g.onChange(g) } catch (e) { console.log("lns-game onChange: " + e) } } }
function notice(g, m) { g.notices.push(m); g.noticeSerial++; if (g.notices.length > 50) g.notices.shift() }
function fileOf(g, key) {
    if (!has(g.files, key)) g.files[key] = { state: "idle", why: "", retryable: false, exits: null, arrivals: null, index: -1 }
    return g.files[key]
}

/** World index of key, assigned on first use; -1 when the game already names maxLevels levels. */
function indexOf(g, key) {
    const f = fileOf(g, key)
    if (f.index >= 0) return f.index
    if (g.keys.length >= g.limits.maxLevels) return -1
    f.index = g.keys.length
    g.keys.push(key)
    g.sims.push(null)
    g.pack.levels.push(null)
    return f.index
}

// ---------------------------------------------------------------- fetching

function request(g, key, urgent) {
    const f = fileOf(g, key)
    if (f.state === "idle") { f.state = "queued"; if (urgent) g._queue.unshift(key); else g._queue.push(key) }
    else if (f.state === "queued" && urgent) { g._queue.splice(g._queue.indexOf(key), 1); g._queue.unshift(key) }
    pump(g)
}

function pump(g) {
    while (g.stats.inFlight < g._maxInFlight && g._queue.length) {
        const key = g._queue.shift()
        const f = fileOf(g, key)
        if (f.state !== "queued") continue
        f.state = "loading"
        g.stats.inFlight++; g.stats.fetches++
        if (g.stats.inFlight > g.stats.mostInFlight) g.stats.mostInFlight = g.stats.inFlight
        let answered = false
        const done = function(result) {
            if (answered) return
            answered = true
            g.stats.inFlight--
            arrived(g, key, result)
            pump(g)
        }
        try { g._loader(key, done) } catch (e) { done("the loader failed: " + (e && e.message ? e.message : e)) }
    }
}

function arrived(g, key, result) {
    const f = fileOf(g, key)
    const bytes = Hpk.asBytes(result)
    if (!bytes) { failed(g, key, (typeof result === "string" && result) ? result.slice(0, 200) : "the loader gave no bytes", true); return }
    if (bytes.length > g.limits.maxLevelFileBytes) { failed(g, key, "the level file is larger than 512 KB"); return }
    if (g.stats.bytes + bytes.length > g.limits.maxBytes) { failed(g, key, "this game would fetch more than " + g.limits.maxBytes + " bytes in all"); return }
    const r = Hpk.openLevelFile(bytes, g.art, { key: key })
    if (!r.ok) { failed(g, key, r.why); return }
    const file = r.file, L = file.level, s = g.stats, lim = g.limits
    if (f.index < 0) { failed(g, key, "the game names more than " + lim.maxLevels + " levels"); return }
    if (s.levels + 1 > lim.maxLevels) { failed(g, key, "the game has more than " + lim.maxLevels + " levels"); return }
    if (s.cells + file.cells > lim.maxCellsTotal) { failed(g, key, "the game's levels hold more than " + lim.maxCellsTotal + " cells in all"); return }
    if (s.entities + file.entities > lim.maxEntitiesTotal) { failed(g, key, "the game's levels hold more than " + lim.maxEntitiesTotal + " entities in all"); return }
    if (g.pack.palettes.length + 1 > lim.maxPalettes) { failed(g, key, "the game has more than " + lim.maxPalettes + " palettes"); return }
    if (s.tilesets + 1 > lim.maxTilesets) { failed(g, key, "the game has more than " + lim.maxTilesets + " tilesets"); return }
    // into the game's pack view: its palette and tileset appended, the level at its world index
    const i = f.index
    g.pack.palettes.push(file.palette)
    file.tileset.palette = g.pack.palettes.length - 1
    g.pack.tilesets.push(file.tileset)
    L.tileset = g.pack.tilesets.length - 1
    g.pack.levels[i] = L
    g.sims[i] = Sim.levelFromPack(g.pack, i)
    if (g._onLevel) {
        const why = g._onLevel(g, i)
        if (why) { g.pack.levels[i] = null; g.sims[i] = null; failed(g, key, String(why)); return }
    }
    s.bytes += bytes.length; s.levels++; s.cells += file.cells; s.entities += file.entities; s.palettes = g.pack.palettes.length; s.tilesets++
    f.state = "ready"; f.exits = file.exits; f.arrivals = file.arrivals
    link(g, i)
    // exits elsewhere that lead here: does this level have the arrival point they name?
    for (let j = 0; j < g.sims.length; j++) if (j !== i && g.sims[j]) checkArrivals(g, j, key)
    settle(g)
    changed(g)
}

/** retryable: the fetch failed (the loader said why), so fetching again may work; a refused file would be refused again. */
function failed(g, key, why, retryable) {
    const f = fileOf(g, key)
    f.state = "failed"; f.why = why; f.retryable = retryable === true
    notice(g, "Could not load " + key + ": " + (g._retry && f.retryable ? String(why).replace(/[.\s]+$/, "") + RETRY_HINT : why))
    if (key === g.startKey && !g.w.s) g.error = "Could not load " + key + ": " + why
    // every loaded exit that leads there now does nothing
    for (let j = 0; j < g.sims.length; j++) {
        if (!g.sims[j]) continue
        const xs = fileOf(g, g.keys[j]).exits
        for (let k = 0; k < xs.length; k++) if (xs[k].to === key) g.sims[j].entities[xs[k].entity].a = -1
    }
    settle(g)
    changed(g)
}

/** Resolve the exits of loaded level i: world indices for their targets, or inert with a notice. */
function link(g, i) {
    const xs = fileOf(g, g.keys[i]).exits, ents = g.sims[i].entities
    for (let k = 0; k < xs.length; k++) {
        const x = xs[k], e = ents[x.entity]
        e.a = -1; e.b = -2 - k
        if (!Hpk.isGameKey(x.to)) { notice(g, OUTSIDE); continue }
        const t = indexOf(g, x.to)
        if (t < 0) { notice(g, "This exit leads to " + x.to + ", but the game names more than " + g.limits.maxLevels + " levels"); continue }
        const tf = fileOf(g, x.to)
        if (tf.state === "failed") continue
        if (tf.state === "ready" && !has(tf.arrivals, x.arrival)) { notice(g, "Level " + x.to + " has no arrival \"" + x.arrival + "\""); continue }
        e.a = t
    }
}

/** After `key` loaded: exits of level j that lead there but name an arrival it lacks go inert. */
function checkArrivals(g, j, key) {
    const xs = fileOf(g, g.keys[j]).exits, tf = fileOf(g, key), ents = g.sims[j].entities
    for (let k = 0; k < xs.length; k++) {
        const x = xs[k]
        if (x.to !== key || ents[x.entity].a < 0) continue
        if (!has(tf.arrivals, x.arrival)) { ents[x.entity].a = -1; notice(g, "Level " + key + " has no arrival \"" + x.arrival + "\"") }
    }
}

/** When level i starts: fetch the targets of its exits in the background. */
function prefetch(g, i) {
    const xs = fileOf(g, g.keys[i]).exits, seen = {}
    let n = 0
    for (let k = 0; k < xs.length && n < g._perLevel; k++) {
        const to = xs[k].to
        if (!Hpk.isGameKey(to) || has(seen, to)) continue
        seen[to] = true
        if (fileOf(g, to).index < 0) continue // over the level cap: inert
        n++
        if (fileOf(g, to).state === "idle") request(g, to, false)
    }
}

// ---------------------------------------------------------------- stepping

function beginStart(g) {
    const i = fileOf(g, g.startKey).index
    g.w.level = i; g.w.key = g.startKey
    g.w.s = Sim.simInit(g.sims[i], { score: 0, rules: g.rules })
    g.w.entryEntry = -1
    prefetch(g, i)
}

/** The held step, or the start, can go on once its level has arrived or failed. */
function settle(g) {
    const h = g.holding
    if (!h) return
    const st = fileOf(g, h.key).state
    if (st !== "ready" && st !== "failed") return
    g.holding = null
    if (h.start) {
        if (st === "ready") beginStart(g)
        return
    }
    // the level failed while the player waited at its exit: the reason shows now; no new try until they step off and back on
    if (st === "failed" && g._retry) g._touched = h.key
    runStep(g, h.input, h.snapshot)
}

/** Does level i have a live exit whose target has not arrived yet, or (retryFailed) one whose level failed? (Then a step needs a snapshot.) */
function pendingExits(g, i) {
    const xs = fileOf(g, g.keys[i]).exits, ents = g.sims[i].entities
    for (let k = 0; k < xs.length; k++) {
        if (ents[xs[k].entity].a < 0) { if (g._retry && failedTarget(g, xs[k].to)) return true; continue }
        if (fileOf(g, xs[k].to).state !== "ready") return true
    }
    return false
}

/** A game key with a world index whose level failed to load. */
function failedTarget(g, key) {
    return Hpk.isGameKey(key) && has(g.files, key) && g.files[key].state === "failed" && g.files[key].index >= 0
}

/** retryFailed: the key of a failed level whose (inert) exit in level i the player's box overlaps now, or "". The same box test as sim.mjs's interactions. */
function failedExitUnder(g, i) {
    const s = g.w.s, L = g.sims[i], xs = fileOf(g, g.keys[i]).exits
    if (!s || !xs || !xs.length) return ""
    const B = Sim.playerBox(L.physics, s.power), px = s.px >> 8, py = s.py >> 8
    for (let k = 0; k < xs.length; k++) {
        const x = xs[k]
        if (!failedTarget(g, x.to)) continue
        const e = L.entities[x.entity], m = s.movers[x.entity]
        if (!e || !m) continue
        const ex = (m.x >> 8) + e.bx, ey = (m.y >> 8) + e.by
        if (px < ex + e.bw && ex < px + B.w && py < ey + e.bh && ey < py + B.h) return x.to
    }
    return ""
}

/** Every loaded exit that leads to key goes live again (its level is being fetched again). */
function relinkTo(g, key) {
    const t = fileOf(g, key).index
    for (let j = 0; j < g.sims.length; j++) {
        if (!g.sims[j]) continue
        const xs = fileOf(g, g.keys[j]).exits
        for (let k = 0; k < xs.length; k++) if (xs[k].to === key) g.sims[j].entities[xs[k].entity].a = t
    }
}

/**
 * retryFailed, after a step that stayed in level i: the player arriving on the exit of a failed level. A fetch
 * failure: undo the step, hold it and fetch the level again (it crosses when the level arrives). A refusal: say why
 * again. Standing on it: nothing more (the step stands, and it is one a referee would not take the same way).
 */
function touchFailedExit(g, i, input, before) {
    if (g.w.s && g.w.s.status === Sim.ST_WON) { g._touched = ""; return }
    const key = failedExitUnder(g, i)
    if (!key) { g._touched = ""; return }
    if (key === g._touched) { g.stats.divergedSteps++; return }
    g._touched = key
    const f = fileOf(g, key)
    if (!f.retryable || !before) {
        notice(g, "Could not load " + key + ": " + f.why)
        g.stats.divergedSteps++
        changed(g)
        return
    }
    f.state = "idle"; f.why = ""; f.retryable = false
    relinkTo(g, key)
    g.w.s = before
    g.holding = { key: key, input: input, snapshot: before }
    g.stats.holds++; g.stats.retries++
    request(g, key, true)
    changed(g)
}

function runStep(g, input, snapshot) {
    const w = g.w, i = w.level, L = g.sims[i]
    if (snapshot) w.s = snapshot
    const before = pendingExits(g, i) ? cloneState(w.s) : null
    Sim.simStep(L, w.s, input)
    if (w.s.status !== Sim.ST_EXIT) { if (g._retry) touchFailedExit(g, i, input, before); return }
    const t = w.s.exitTo, k = -2 - w.s.exitEntry
    const xs = fileOf(g, g.keys[i]).exits
    if (t < 0 || t >= g.keys.length || k < 0 || k >= xs.length) return // not an exit this module linked: the run stops, as in worldStep
    const x = xs[k], tf = fileOf(g, x.to)
    if (tf.state !== "ready") {
        // hold: undo the step, keep it, fetch the target first
        w.s = before
        g.holding = { key: x.to, input: input, snapshot: before }
        g.stats.holds++
        request(g, x.to, true)
        changed(g)
        return
    }
    // cross (Sim.worldStep, with keys)
    w.taken[w.key] = new Uint8Array(w.s.taken)
    const score = w.s.score, coins = w.s.coins, lives = w.s.lives, power = w.s.power, growPending = w.s.growPending, boost = w.s.boost
    w.level = t; w.key = x.to
    const arrive = tf.arrivals[x.arrival]
    w.s = Sim.simInit(g.sims[t], { score: score, coins: coins, lives: lives, power: power, growPending: growPending, boost: boost, taken: has(w.taken, x.to) ? w.taken[x.to] : null, entry: arrive, rules: g.rules })
    w.exits++
    w.entryEntry = arrive === undefined ? -1 : arrive
    prefetch(g, t)
    changed(g)
}
