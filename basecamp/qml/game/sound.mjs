// Game sound for the Basecamp player (GamePlayer.qml), by the web player's rules (web-game/player.mjs):
//   - effects: the pack's audio/effects/sfx_* scores (hpk.mjs effectScores), rendered once per pack by score.mjs,
//     each trimmed as the format renders an effect, cut at SFX_MAX_SECONDS with a short fade, trailing silence
//     trimmed; stepEffects says which ones a step's events play (a stomp picks the bird or the guy by the stomped
//     enemy's sprite name, a stomp's bounce gets only the squish);
//   - songs: each level's song (hpk.mjs levelSong) rendered into one loop, a slice at a time (score.mjs
//     scoreRenderer), so a long song never stalls a frame;
//   - the samples go to the game_audio core module as 16-bit little-endian PCM, base64, in parts of at most
//     PART_BYTES (Basecamp module calls carry text, and a whole song is too big for one call).
// The player hears nothing without that module; the game itself never depends on sound.
// Pure functions, plain ES2016 (Qt's V4): no BigInt, no generators, no ?? or ?.
import * as Hpk from "./hpk.mjs"
import * as Sim from "./sim.mjs"
import * as Score from "./score.mjs"

/** Only these effects are ever rendered (a pack may list others). */
export const SFX_NAMES = ["sfx_coin", "sfx_jump", "sfx_player_death", "sfx_guy_death", "sfx_bird_death", "sfx_target_teleport", "sfx_victory"]
/** Each effect's level (the jump is quieter); the others play at SFX_LEVEL. */
export const SFX_GAIN = { sfx_jump: 0.35 }
export const SFX_LEVEL = 0.8
export const SFX_MAX_SECONDS = 8
/** The original game starts its death sound at the second step (players of it know five notes, not six). */
export const SFX_SKIP_STEPS = { sfx_player_death: 1 }
/** Samples a second sent to the module: mono, enough for these square-and-noise scores. */
export const RATE = 22050
/** PCM bytes in one upload part (base64 makes it a third larger). */
export const PART_BYTES = 196608

/** An effect's level, 0..1. */
export function effectLevel(name) {
    return Object.prototype.hasOwnProperty.call(SFX_GAIN, name) ? SFX_GAIN[name] : SFX_LEVEL
}

/**
 * One of the pack's effects as samples (Float32Array), or null when the pack lacks it or it does not parse,
 * render or sound: trimmed as the format renders an effect, cut at SFX_MAX_SECONDS with an 8 ms fade, the
 * skipped steps and the trailing silence taken off.
 */
export function effectSample(pack, name, rate) {
    if (!pack) return null
    const scores = Hpk.effectScores(pack)
    if (!Object.prototype.hasOwnProperty.call(scores, name)) return null
    const ps = Score.parseScore(scores[name])
    if (!ps.ok) return null
    const skip = (SFX_SKIP_STEPS[name] || 0) * 15 / ps.score.bpm // seconds (a step is 60 / bpm / 4 s)
    const r = Score.renderScore(ps.score, rate, { effect: true, maxSeconds: skip + SFX_MAX_SECONDS })
    if (!r.ok) return null
    const full = Math.ceil(60 / ps.score.bpm / 4 * Score.scoreSteps(ps.score, true) * r.rate) // the length uncut
    if (full > r.samples.length) { // cut: fade the last 8 ms out
        const fade = Math.min(r.samples.length, Math.round(rate * 0.008))
        for (let i = 0; i < fade; i++) r.samples[r.samples.length - 1 - i] *= i / fade
    }
    const start = Math.min(r.samples.length, Math.round(skip * rate))
    let end = r.samples.length
    while (end > start && Math.abs(r.samples[end - 1]) < 1e-4) end--
    if (end === start) return null
    end = Math.min(r.samples.length, end + Math.round(rate * 0.01))
    return r.samples.subarray(start, end)
}

/** The pack's effects as samples: { name: Float32Array } for each of SFX_NAMES the pack has and that sounds. */
export function effectSamples(pack, rate) {
    const out = {}
    for (let n = 0; n < SFX_NAMES.length; n++) {
        const x = effectSample(pack, SFX_NAMES[n], rate)
        if (x) out[SFX_NAMES[n]] = x
    }
    return out
}

/** The effects the pack has, of SFX_NAMES (what a driver renders, one a frame). */
export function effectNames(pack) {
    const out = []
    if (!pack) return out
    const scores = Hpk.effectScores(pack)
    for (let n = 0; n < SFX_NAMES.length; n++) if (Object.prototype.hasOwnProperty.call(scores, SFX_NAMES[n])) out.push(SFX_NAMES[n])
    return out
}

/** The movers' alive flags before a step (null when nothing could sound: the state is not playing). */
export function aliveBefore(s) {
    if (!s || s.status !== Sim.ST_PLAYING || !s.movers) return null
    const a = []
    for (let i = 0; i < s.movers.length; i++) a.push(!!s.movers[i].alive)
    return a
}

/**
 * The effects one step plays, in SFX_NAMES order. ws: the state the step started with (the engine steps it in
 * place, so its events are this step's); level: the pack level it ran in; alive0: aliveBefore(ws) before the step.
 */
export function stepEffects(ws, pack, level, alive0) {
    if (!ws || !alive0) return []
    const ev = ws.events | 0
    if (!ev) return []
    const on = {}
    if (ev & (Sim.EV_COIN | Sim.EV_ITEM)) on.sfx_coin = true
    if (ev & Sim.EV_DIE) on.sfx_player_death = true
    if (ev & Sim.EV_WIN) on.sfx_victory = true
    if (ev & Sim.EV_EXIT) on.sfx_target_teleport = true
    if ((ev & Sim.EV_JUMP) && !(ev & Sim.EV_STOMP)) on.sfx_jump = true
    if (ev & Sim.EV_STOMP) {
        let bird = false
        const L = pack && pack.levels ? pack.levels[level] : null
        if (L && ws.movers) for (let i = 0; i < ws.movers.length && i < alive0.length; i++) {
            if (alive0[i] && !ws.movers[i].alive && L.entities[i] && L.entities[i].type === Hpk.ENT_ENEMY) {
                const spr = pack.sprites ? pack.sprites[L.entities[i].sprite] : null
                const n = spr && typeof spr.name === "string" ? spr.name.toLowerCase() : ""
                if (n.indexOf("bird") >= 0 || n.indexOf("birb") >= 0) bird = true
            }
        }
        on[bird ? "sfx_bird_death" : "sfx_guy_death"] = true
    }
    const list = []
    for (let k = 0; k < SFX_NAMES.length; k++) if (on[SFX_NAMES[k]]) list.push(SFX_NAMES[k])
    return list
}

/** The song of the level now: { key, bytes } or null (a level without one is silent). */
export function songNow(pack, level) {
    const L = pack && pack.levels ? pack.levels[level] : null
    if (!L) return null
    const b = Hpk.levelSong(pack, L)
    return b ? { key: level + ":" + b.length, bytes: b } : null
}

/** A song's renderer (score.mjs scoreRenderer: render(n) a slice at a time), or null when it cannot play. */
export function songRenderer(bytes, rate) {
    const ps = Score.parseScore(bytes)
    if (!ps.ok) return null
    const w = Score.scoreRenderer(ps.score, rate)
    return w && w.ok ? w : null
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Samples (-1..1) from..to as 16-bit little-endian PCM, base64. */
export function pcm16Base64(samples, from, to) {
    const a = Math.max(0, from | 0), b = Math.min(samples.length, to === undefined ? samples.length : to | 0)
    const bytes = new Uint8Array(Math.max(0, b - a) * 2)
    for (let i = a, j = 0; i < b; i++, j += 2) {
        let x = samples[i]
        x = x > 1 ? 1 : (x < -1 ? -1 : (x === x ? x : 0))
        const v = Math.round(x * 32767) & 0xffff
        bytes[j] = v & 255; bytes[j + 1] = v >> 8
    }
    const out = []
    let line = ""
    for (let i = 0; i < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | ((i + 1 < bytes.length ? bytes[i + 1] : 0) << 8) | (i + 2 < bytes.length ? bytes[i + 2] : 0)
        line += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63)
            + (i + 1 < bytes.length ? B64.charAt((n >> 6) & 63) : "=") + (i + 2 < bytes.length ? B64.charAt(n & 63) : "=")
        if (line.length >= 4096) { out.push(line); line = "" }
    }
    out.push(line)
    return out.join("")
}

/** The samples as upload parts: base64 PCM16 strings of at most partBytes PCM bytes each (at least one part). */
export function pcmParts(samples, partBytes) {
    const per = Math.max(1, Math.floor((partBytes || PART_BYTES) / 2))
    const parts = []
    for (let at = 0; at < samples.length; at += per) parts.push(pcm16Base64(samples, at, at + per))
    if (!parts.length) parts.push("")
    return parts
}

// ------------------------------------------------------------------ the driver (one per player)

/** The game_audio module this player needs (version() answers at least this). */
export const MODULE_MIN = "0.1.0"
/** The client's master level while sound is on (the web player's master gain). */
export const MASTER = "0.5"
export const KEEPALIVE_MS = 1000
/** A frame renders at most this long, or SONG_SLICE_MAX samples, of a song. */
export const SONG_SLICE_MS = 4
export const SONG_SLICE_MAX = 48000
/** Songs kept uploaded (the newest; an older one's slot is reused). */
export const SONG_SLOTS = 2
const CLIENT_RE = /^[a-z0-9_-]{1,16}$/

function versionAtLeast(v, min) {
    const a = String(v || "").split("."), b = min.split(".")
    for (let i = 0; i < 3; i++) {
        const x = parseInt(a[i], 10), y = parseInt(b[i], 10)
        if (!(x >= 0)) return false
        if (x !== y) return x > y
    }
    return true
}

/**
 * A sound driver for one player over the game_audio module.
 *   call(method, args, done): the host's module call (args all strings); done(obj) with the parsed answer, or
 *     done(null) when the call failed. play, song, stopSong, alive and volume are sent without waiting.
 *   client: this player's own client name ([a-z0-9_-]{1,16}), so closing it never silences another player.
 *   now(): milliseconds (tests pass their own clock).
 * The player calls start() once, usePack(pack) when a game starts, noteStep(...) after each live step,
 * frame(live, song) every frame and whenever it may have to go quiet, setOn(on) for M, close() when it goes.
 * Nothing here can stop the game: a missing module or a refused call only means silence.
 */
export function newDriver(call, client, now) {
    const d = {
        client: CLIENT_RE.test(client) ? client : "lnsb", state: "new", backend: "", on: true, closed: false,
        pack: null, gen: 0, fx: {}, fxTodo: [], pending: {}, uploads: [], busy: false,
        songWant: "", songOn: "", songs: [], job: null, nextSlot: 0, lastAlive: -1e9, live: false, played: []
    }
    const clock = typeof now === "function" ? now : function() { return Date.now() }
    function send(method, args, done) {
        if (d.closed && method !== "unload") return
        try { call(method, args, done || function() {}) } catch (e) { if (done) done(null) }
    }
    function id(name) { return d.client + ":" + name }

    d.start = function() {
        if (d.state !== "new") return
        d.state = "asking"
        send("version", [], function(r) {
            if (d.closed || d.state !== "asking") return
            if (r && typeof r.version === "string" && versionAtLeast(r.version, MODULE_MIN)) {
                d.state = "ready"; d.backend = String(r.backend || "")
                send("volume", [d.client, d.on ? MASTER : "0"])
            } else d.state = "none"
        })
    }
    d.ready = function() { return d.state === "ready" && !d.closed }
    d.setOn = function(on) {
        d.on = !!on
        if (d.ready()) send("volume", [d.client, d.on ? MASTER : "0"])
        if (!d.on) d.quiet()
    }
    /** A new game (or the same game again): its effects are rendered and sent again, songs too. */
    d.usePack = function(pack) {
        d.gen++
        d.pack = pack || null
        d.fx = {}; d.fxTodo = effectNames(d.pack); d.pending = {}
        d.uploads = d.uploads.filter(function(u) { return u === d.busy })
        d.songs = []; d.job = null; d.songWant = ""; d.songOn = ""
        if (d.ready()) send("stopAll", [d.client])
    }
    /** After a step that started playing (alive0 = aliveBefore of its state): its effects play this frame. */
    d.noteStep = function(ws, level, alive0) {
        if (!d.ready() || !d.on || !d.live) return
        const list = stepEffects(ws, d.pack, level, alive0)
        for (let i = 0; i < list.length; i++) d.pending[list[i]] = true
    }
    /** Off, paused or hidden: the song stops and the effects queued for this frame are dropped. */
    d.quiet = function() {
        d.pending = {}
        d.songWant = ""
        if (d.songOn && d.ready()) send("stopSong", [d.client])
        d.songOn = ""
    }
    function queue(name, samples, done) {
        const gen = d.gen
        d.uploads.push({ id: id(name), parts: pcmParts(samples), i: -1, gen: gen, done: done })
        pump()
    }
    function pump() {
        if (d.busy || d.closed || !d.uploads.length) return
        const u = d.uploads[0]
        d.busy = u
        const next = function(r) {
            d.busy = false
            if (d.closed) return
            if (u.gen !== d.gen || !r || r.ok !== true) { d.uploads.shift(); u.done(false); pump(); return }
            u.i++
            if (u.i > u.parts.length) { d.uploads.shift(); u.done(true) }
            pump()
        }
        if (u.gen !== d.gen) { d.busy = false; d.uploads.shift(); u.done(false); pump(); return }
        if (u.i < 0) send("begin", [u.id, String(RATE)], next)
        else if (u.i < u.parts.length) send("append", [u.id, u.parts[u.i]], next)
        else send("end", [u.id], next)
    }
    /**
     * Every frame. live: sound can be heard now (on, playing, shown, not paused). song: the song for now
     * ({ key, bytes } from songNow, null after a win or game over or between levels).
     */
    d.frame = function(live, song) {
        if (!d.ready()) return
        d.live = !!(live && d.on)
        if (!d.live) { if (d.songOn || d.songWant || Object.keys(d.pending).length) d.quiet(); return }
        const t = clock()
        if (t - d.lastAlive >= KEEPALIVE_MS) { d.lastAlive = t; send("alive", [d.client]) }
        // one effect rendered a frame, then sent in parts
        if (d.fxTodo.length) {
            const name = d.fxTodo.shift(), x = effectSample(d.pack, name, RATE)
            if (x) {
                d.fx[name] = "sending"
                const gen = d.gen
                queue("fx." + gen + "." + name, x, function(ok) { if (gen === d.gen) d.fx[name] = ok ? "ok" : "failed" })
            }
        }
        const names = Object.keys(d.pending)
        d.pending = {}
        for (let i = 0; i < names.length; i++) {
            if (d.fx[names[i]] !== "ok") continue
            send("play", [id("fx." + d.gen + "." + names[i]), String(effectLevel(names[i]))])
            d.played.push(names[i]); if (d.played.length > 200) d.played.shift()
        }
        songWork(song ? song.key : "", song)
    }
    function kept(key) {
        for (let i = 0; i < d.songs.length; i++) if (d.songs[i].key === key) return d.songs[i]
        return null
    }
    function songWork(key, song) {
        if (key !== d.songWant) {
            d.songWant = key
            if (!key) { if (d.songOn) send("stopSong", [d.client]); d.songOn = "" }
        }
        if (key && d.songOn !== key) {
            const k = kept(key)
            if (k && k.state === "ok") { send("song", [id(k.slot), "1"]); d.songOn = key }
            else if (!k && !(d.job && d.job.key === key)) {
                const w = songRenderer(song.bytes, RATE)
                if (!w) d.songs.push({ key: key, slot: "", state: "failed" })
                else d.job = { key: key, w: w, gen: d.gen }
            }
        }
        const job = d.job
        if (!job) return
        if (job.gen !== d.gen) { d.job = null; return }
        const t0 = clock()
        let made = 0
        while (!job.w.done && made < SONG_SLICE_MAX && clock() - t0 < SONG_SLICE_MS) { job.w.render(8192); made += 8192 }
        if (!job.w.done) return
        d.job = null
        const slot = "song." + (d.nextSlot++ % SONG_SLOTS)
        d.songs = d.songs.filter(function(x) { return x.slot !== slot && x.key !== job.key })
        const entry = { key: job.key, slot: slot, state: "sending" }
        d.songs.push(entry)
        queue(slot, job.w.samples, function(ok) { entry.state = ok ? "ok" : "failed" })
    }
    /** The player goes: everything of this client stops and is freed. */
    d.close = function() {
        if (d.closed) return
        const was = d.state === "ready"
        d.closed = true
        d.uploads = []; d.job = null
        if (was) send("unload", [d.client])
    }
    return d
}
