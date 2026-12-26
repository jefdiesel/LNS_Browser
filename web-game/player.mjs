// LNS game player for the web gateway: plays the side-scroller game a name's
// site points at, in any web browser. A web port of LNS Browser's GamePlayer.qml over the SAME engine files
// (sim.mjs, hpk.mjs, art.mjs, world.mjs, byte for byte): the game is data only, nothing from the pack runs.
//
// The page (made by the gateway) says where the art file is: <main id="lns-game" data-art="/game.hpk">.
// Levels are levels/<key>.hpk next to it, fetched as exits lead to them (world.mjs holds a step until the
// level arrives). A split v3 game (PACK_FORMAT.md "Split packs v3") also has art/<sha16>.hpk bundles, all
// fetched before the start level and checked against the full sha256 its game file lists. The gateway checks
// every file against the SHA-256 pinned in the name's listing.
// Pinned files: the page's data-files maps each file (path relative to the game file's folder) to
// { url, sha256 }, the address of the version the page was made from, so a republish while someone plays
// never mixes versions. Every file is checked against that sha256; a file the map does not name, or whose
// pinned address is gone (404), is fetched by path and must still match. A passing gateway error (502, 503,
// 504, or no answer) is tried again a few times before the game says it could not load.
//
// Fixed 60 steps/s from a requestAnimationFrame accumulator, catch-up capped at 4 steps a frame.
// The playfield is composed in JS into one RGBA buffer (Art.drawWorld + bufferSink, "mode B"), put into a
// 320x192 canvas, then drawn scaled by a whole number with no smoothing. HUD text is drawn at full size.
// Keys: Left/Right or A/D move · Space/Up/W/Z/X jump · P pause · C characters · M sound · R start over (after a run).
// Sound: each level's song (its score, rendered by score.mjs into one loop) and the pack's sound effects
// (audio/effects/sfx_*: coin, stomp, death, win, exit, jump) on the sim's per-step events, from the first key
// or tap on (browsers allow sound only after one); M turns all sound off and on, remembered in this browser.
// A pack without effects or songs is silent.
import * as Hpk from "./hpk.mjs"
import * as Sim from "./sim.mjs"
import * as Art from "./art.mjs"
import * as World from "./world.mjs"
import * as Score from "./score.mjs"

const W = Art.SCREEN_W, H = Art.SCREEN_H, PH = Art.PLAY_H, HH = Art.HUD_H
const STEP_MS = 1000 / 60, MAX_CATCH_UP = 4, RETRY_FRAMES = Sim.RETRY_FRAMES
const FONT = 'Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace'

const main = document.getElementById("lns-game")
const view = document.getElementById("lns-game-screen")
const statusLine = document.getElementById("lns-game-status")
const artPath = main.dataset.art || "/game.hpk"
const folder = artPath.slice(0, artPath.lastIndexOf("/") + 1)
const pinned = readPinned(main.dataset.files)
const ctx = view.getContext("2d", { alpha: false })
const pf = document.createElement("canvas")
pf.width = W; pf.height = PH
const pctx = pf.getContext("2d")

// ---- state (one plain object, like the QML player's `g`, plus what QML keeps in properties)
let g = null
const p = {
    loaded: false, loadError: "", loadingKey: "", notice: "", noticeUntil: 0, soundNotice: "", soundNoticeUntil: 0,
    levelIndex: 0, levelName: "", levelKey: "", score: 0, coins: 0, lives: 3, best: 0, newBest: false,
    status: 0, paused: false, hudObjective: "", hudTime: "", boostList: [],
    look: -1, lookNames: [], selecting: false, selectMidRun: false, selectIndex: 0, selectTick: 0, lookChosen: false,
    titling: false, titleDone: false, // the title screen: once when the game opens, before the select (outside the sim)
    gameId: "", autoRun: true, heldMask: 0, k: 1
}
let keysDown = {}, keysTapped = {}
let dirty = true, lastT = 0, fresh = true

function say(text) { if (statusLine.textContent !== text) statusLine.textContent = text }

// ------------------------------------------------------------------ loading

/** The page's pinned files ({ rel: { url, sha256 } }), keeping only same-site URLs and well-formed hashes. */
function readPinned(text) {
    const out = {}
    let j = null
    try { j = JSON.parse(text || "{}") } catch (e) { j = null }
    if (!j || typeof j !== "object" || Array.isArray(j)) return out
    for (const rel in j) {
        const v = j[rel]
        if (!Object.prototype.hasOwnProperty.call(j, rel) || !v || typeof v.url !== "string" || typeof v.sha256 !== "string") continue
        if (!/^\/(?!\/)/.test(v.url) || !/^[0-9a-f]{64}$/.test(v.sha256)) continue
        out[rel] = { url: v.url, sha256: v.sha256 }
    }
    return out
}

const FETCH_RETRIES = [500, 1500, 3000] // ms before each new try of a passing gateway error
const RETRY_STATUS = { 502: true, 503: true, 504: true }

/** One URL's bytes: done({ bytes }) or done({ status, why }); a passing error (502/503/504, no answer) is tried again. */
function fetchUrl(url, done, attempt) {
    const n = attempt || 0
    const again = function(why, status) {
        if (n < FETCH_RETRIES.length) { setTimeout(function() { fetchUrl(url, done, n + 1) }, FETCH_RETRIES[n]); return }
        done({ status: status, why: why + (n ? " (tried " + (n + 1) + " times)" : "") })
    }
    fetch(url, { credentials: "omit" }).then(function(r) {
        if (r.ok) return r.arrayBuffer().then(function(b) { done({ bytes: new Uint8Array(b) }) })
        if (RETRY_STATUS[r.status]) { again("the gateway answered " + r.status, r.status); return }
        done({ status: r.status, why: "the gateway answered " + r.status })
    }).catch(function(e) { again("no answer from the gateway" + (e && e.message ? " (" + e.message + ")" : ""), 0) })
}

/**
 * A file of the game by its path relative to the game file's folder: the pinned address when the page names
 * one (then the path if that address is gone), checked against its pinned sha256. done(bytes) or
 * done({ why }) when it could not load (never a refusal: the bytes were not read).
 */
function fetchFile(rel, done) {
    const pin = Object.prototype.hasOwnProperty.call(pinned, rel) ? pinned[rel] : null
    const checked = function(bytes) {
        if (pin && Hpk.sha256Hex(bytes) !== pin.sha256) { done({ why: "the game was published again since this page loaded: reload the page" }); return }
        done(bytes)
    }
    const byPath = function() {
        fetchUrl(folder + rel, function(r) { if (r.bytes) checked(r.bytes); else done({ why: r.why }) })
    }
    if (!pin) { byPath(); return }
    fetchUrl(pin.url, function(r) {
        if (r.bytes) checked(r.bytes)
        else if (r.status === 404) byPath()
        else done({ why: r.why })
    })
}

let artLoadFailed = false // a v3 art bundle could not load (then the game "could not load", it was not refused)

function levelLoader(key, done) {
    const k = String(key)
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(k)) { done("not a level key"); return }
    fetchFile("levels/" + k + ".hpk", function(r) { done(r instanceof Uint8Array ? r : "levels/" + k + ".hpk could not load: " + r.why) })
}

/** Split v3: an art bundle by the sha256 its game file lists (art/<first 16 hex>.hpk next to the game file). */
function artLoader(sha, done) {
    const h = String(sha)
    if (!/^[0-9a-f]{64}$/.test(h)) { done("not a bundle hash"); return }
    fetchFile("art/" + h.slice(0, 16) + ".hpk", function(r) {
        if (r instanceof Uint8Array) { done(r); return }
        artLoadFailed = true
        done(r.why)
    })
}

function newG(extra) {
    const o = {
        acc: 0, steps: 0, dropped: 0, ended: false, downFor: 0,
        fb: new Uint32Array(W * PH), prev: new Uint32Array(W * PH), img: pctx.createImageData(W, PH), sinkB: null,
        hudCache: {}, selCache: {}, boostSig: ""
    }
    for (const key in extra) o[key] = extra[key]
    o.sinkB = Art.bufferSink(o.fb, o.art)
    o.prev.fill(1)
    return o
}

function loadBytes(bytes) {
    if (Hpk.fileVersion(bytes) === Hpk.HPK_VERSION_V3) { // split v3: fetch and check the art bundles first
        p.loadingKey = "the game's art"
        say("Loading the game's art…")
        artLoadFailed = false
        World.loadGame3(bytes, artLoader, function(r3) {
            p.loadingKey = ""
            if (!r3.ok) { fail((artLoadFailed ? "This game could not load: " : "This game was refused: ") + r3.why); return }
            say("")
            startSplit(r3.art, null)
        })
        return
    }
    startSplit(bytes, bytes)
}

/** A split game over its art (v2 art file bytes, or v3 art from World.loadGame3); packBytes: try a bundled pack if it is not one. */
function startSplit(artInput, packBytes) {
    const bytes = packBytes
    const art = Art.newArt()
    const r = World.createGame(artInput, levelLoader, {
        onLevel: function(game, i) { return Art.addLevelArt(art, game.pack, i, { maxPixels: 4 << 20 }) },
        onChange: function(game) { if (g && g.game === game) gameChanged() }
    })
    if (r.ok) {
        g = newG({ split: true, game: r.game, pack: r.game.pack, art: art, levels: r.game.sims, world: r.game.w })
        setupLooks()
        r.game.start()
        gameChanged()
        return
    }
    if (!bytes) { fail("This game was refused: " + r.why); return }
    // one file holding the whole game (a bundled pack)
    const pr = Hpk.openPack(bytes)
    if (!pr.ok) { fail("This game was refused: " + r.why); return }
    if (!pr.pack.levels.length) { fail("This game has no levels."); return }
    const pa = Art.prepareArt(pr.pack, { maxPixels: 4 << 20 })
    if (!pa.ok) { fail("This game was refused: " + pa.why); return }
    const levels = Sim.worldFromPack(pr.pack)
    g = newG({ split: false, pack: pr.pack, art: pa, levels: levels, world: Sim.worldInit(levels, 0) })
    p.loaded = true
    setupLooks()
    syncState()
    dirty = true
}

function fail(why) { p.loadError = why; say(why); dirty = true }

/** Split game: a level arrived or failed, a step started or stopped waiting, the player crossed. */
function gameChanged() {
    const gm = g.game
    g.world = gm.w
    const hd = music.held
    if (hd && gm.holding !== hd.hold) { // the held step ran again (its state stepped on), or the hold was dropped
        music.held = null
        if (hd.s.frame !== hd.frame) sfxNote(hd.s, hd.level, hd.alive0)
    }
    p.loadingKey = gm.loadingKey()
    const n = gm.notices.length ? gm.notices[gm.notices.length - 1] : ""
    if (n !== p.notice) { p.notice = n; if (n) p.noticeUntil = performance.now() + 8000 }
    if (!gm.w.s) { if (gm.error) fail("This game could not start: " + gm.error); dirty = true; return }
    if (!p.loaded) { p.loaded = true; say("") }
    syncState()
    dirty = true
}
function holdingNow() { return !!(g && g.split && (g.game.holding || !g.game.w.s)) }

// ------------------------------------------------------------------ characters (cosmetic: no effect on the sim)

function lookStoreKey() { return "lns-game-look:" + p.gameId }
function setupLooks() {
    const P = g && g.pack ? g.pack.looks : null
    const names = []
    if (P) for (let i = 0; i < P.list.length; i++) names.push(P.list[i].name)
    p.lookNames = names
    p.gameId = g.split ? (g.game.art.v3 ? ("game:" + g.game.art.gameId) : ("art:" + g.game.art.sha256.slice(0, 16))) : ("pack:" + Hpk.sha256Hex(g.pack.bytes).slice(0, 16))
    let r = -1
    try { const v = localStorage.getItem(lookStoreKey()); if (v !== null && /^\d+$/.test(v)) r = Number(v) } catch (e) {}
    p.look = P ? ((r >= 0 && r < P.list.length) ? r : P.defaultLook) : -1
    p.selectIndex = Math.max(0, p.look)
    p.selectMidRun = false
    p.selecting = !!(P && P.list.length > 1)
    if (!p.titleDone) p.titling = true
}
/** Jump, Enter or a tap: the title gives way to the select (or the game). */
function leaveTitle() {
    if (!p.titling) return
    p.titling = false
    p.titleDone = true
    keysDown = {}; keysTapped = {}
    fresh = true
    if (g) g.prev.fill(1)
    dirty = true
}
/** The site's "# title" for the game's folder (the gateway's data-title), else the pack's META name: "Title: sub". */
function titleParts() {
    const t = String(main.dataset.title || (g && g.pack && g.pack.meta && g.pack.meta.name) || "").trim()
    const i = t.indexOf(":")
    return i > 0 ? [t.slice(0, i).trim(), t.slice(i + 1).trim()] : [t, ""]
}
/** The art credit the pack's own license lines support: every line CC0 and one naming The Manings by Maning. */
function artCredit() {
    const m = g && g.pack ? g.pack.meta : null
    if (!m || !m.licenses || !m.licenses.length) return ""
    let manings = false
    for (const l of m.licenses) {
        const s = String(l)
        if (s.indexOf("CC0") !== 0) return ""
        if (s.indexOf("from The Manings by Maning") !== -1) manings = true
    }
    return manings ? "ART: THE MANINGS BY MANING (CC0)" : "ART: CC0"
}
function pickLook(i) {
    const n = p.lookNames.length
    if (!n) return
    p.look = Math.max(0, Math.min(n - 1, i | 0))
    p.lookChosen = true
    try { localStorage.setItem(lookStoreKey(), String(p.look)) } catch (e) {}
    p.selecting = false
    fresh = true
    if (g) g.prev.fill(1)
    dirty = true
}
function openSelect() {
    if (p.lookNames.length < 2 || p.selecting) return
    p.selectIndex = Math.max(0, p.look)
    p.selectMidRun = p.loaded && p.status === Sim.ST_PLAYING
    p.selecting = true
    dirty = true
}
function closeSelect() { if (p.selecting && p.selectMidRun) { p.selecting = false; fresh = true; dirty = true } }
function moveSelect(d) {
    const n = p.lookNames.length
    if (!n) return
    p.selectIndex = (p.selectIndex + (d | 0) + n * 4) % n
    p.selectTick = 0
    dirty = true
}

// ------------------------------------------------------------------ run control

function restart() {
    if (!g) return
    music.held = null
    g.pickup = null
    if (g.split) { g.game.restart(); g.world = g.game.w } else g.world = Sim.worldInit(g.levels, 0)
    g.ended = false; g.acc = 0; g.downFor = 0
    p.newBest = false
    keysTapped = {}
    syncState()
    dirty = true
}
/** Spend a life: a new life in the current level, or GAME OVER on the last one. */
function retryLevel() {
    if (!g || holdingNow()) return
    if (g.split) { if (!g.game.retry()) return; g.world = g.game.w } else Sim.worldRetry(g.levels, g.world)
    g.ended = false; g.acc = 0; g.downFor = 0
    keysTapped = {}
    syncState()
    dirty = true
}
/** Game over only: start again from level 1 ("start") or, for replays, in this level ("level"). */
function continueGame(mode) {
    if (!g || holdingNow() || !g.world.s || g.world.s.status !== Sim.ST_GAMEOVER) return
    if (g.split) { if (!g.game.continueGame(mode)) return; g.world = g.game.w } else Sim.worldContinue(g.levels, g.world, mode)
    g.ended = false; g.acc = 0; g.downFor = 0
    if (mode === "start") p.newBest = false
    keysTapped = {}
    syncState()
    dirty = true
}
function setPaused(v) { p.paused = !!v; if (g) g.acc = 0; fresh = true; dirty = true; safely(musicUpdate) }

// ------------------------------------------------------------------ music

// songs: rendered a slice per frame (job), the last SONG_KEEP kept ({ key, buf }, newest last; buf null = cannot play)
// effects: through their own volume control (sfxBus), the ones still sounding in `playing`; held: a step held for a
// level still loading, whose effects play when it runs again ({ hold, s, frame, level, alive0 })
const music = { ctx: null, gain: null, sfxBus: null, src: null, key: "", songs: [], job: null, on: true, songOn: true, broken: false, sfxPack: null, sfx: {}, pending: {}, playing: [], held: null, log: [] }
const SONG_KEEP = 2, SONG_SLICE_MS = 4, SONG_SLICE_MAX = 48000 // a frame renders at most 4 ms, or 48000 samples, of a song
// which effect each event plays (EV_STOMP picks the bird or the guy by the stomped enemy's sprite name)
const SFX_GAIN = { sfx_jump: 0.35 }
// only these are ever rendered (a pack may list others), each trimmed as the format says and cut at SFX_MAX_SECONDS
const SFX_NAMES = ["sfx_coin", "sfx_jump", "sfx_player_death", "sfx_guy_death", "sfx_bird_death", "sfx_target_teleport", "sfx_victory"]
const SFX_MAX_SECONDS = 8
// the original game starts its death sound at the second step (players of it know five notes, not six)
const SFX_SKIP_STEPS = { sfx_player_death: 1 }
// remembered: "1" music and sounds, "sounds" sounds without music, "0" all off
try { const v = localStorage.getItem("lns-game-music"); music.on = v !== "0"; music.songOn = v !== "sounds" } catch (e) {}
// the three settings and their words: the same as sound.mjs, which this page does not load (a test compares them)
const MODE_OFF = 0, MODE_SOUNDS = 1, MODE_ALL = 2
function soundMode() { return !music.on ? MODE_OFF : music.songOn ? MODE_ALL : MODE_SOUNDS }
function nextMode(mode) { return mode === MODE_ALL ? MODE_SOUNDS : mode === MODE_SOUNDS ? MODE_OFF : MODE_ALL }
function modeNotice(mode) {
    return mode === MODE_ALL ? "MUSIC AND SOUNDS ON · M: MUSIC OFF" : mode === MODE_SOUNDS ? "MUSIC OFF, SOUNDS ON · M: ALL OFF" : "SOUND OFF · M: ALL ON"
}
/** Sound must never stop the game or eat a key: an error in it turns sound off for this page, once, with a notice. */
function safely(fn) {
    if (music.broken) return
    try { fn() } catch (e) {
        music.broken = true
        try { if (music.src) music.src.stop() } catch (x) {}
        try { console.log("lns-game sound: " + (e && e.message ? e.message : e)) } catch (x) {}
        p.soundNotice = "NO SOUND IN THIS BROWSER"; p.soundNoticeUntil = performance.now() + 4000; dirty = true
    }
}
/** Samples as a one-channel AudioBuffer (getChannelData: Safari before 14.1 has no copyToChannel). */
function audioBuffer(samples, rate) {
    const buf = music.ctx.createBuffer(1, samples.length, rate)
    buf.getChannelData(0).set(samples)
    return buf
}
/** On a key or tap (a user gesture): make the audio context once, then play what should be playing. */
function musicUnlock() {
    if (music.broken) return
    if (!music.ctx && music.on) {
        const AC = window.AudioContext || window.webkitAudioContext
        if (!AC) return
        try {
            music.ctx = new AC()
            music.gain = music.ctx.createGain()
            music.gain.gain.value = 0.5
            music.gain.connect(music.ctx.destination)
            music.sfxBus = music.ctx.createGain()
            music.sfxBus.connect(music.gain)
        } catch (e) { music.ctx = null; return }
    }
    if (music.ctx && music.ctx.state === "suspended") music.ctx.resume()
    musicUpdate()
}
function currentSong() {
    if (!g || !g.world.s || !p.loaded) return null
    const lv = g.pack.levels[g.world.level]
    const b = Hpk.levelSong(g.pack, lv)
    return b ? { key: g.world.level + ":" + b.length, bytes: b } : null
}
/** The pack's effects as audio buffers (rendered once per pack): each up to its last sounding step (rounded up to a
 *  bar, as the format renders an effect), cut at SFX_MAX_SECONDS with a short fade, trailing silence trimmed. */
function sfxPrepare() {
    if (!music.ctx || !g || music.sfxPack === g.pack) return
    music.sfxPack = g.pack
    music.sfx = {}
    const scores = Hpk.effectScores(g.pack)
    const rate = Math.min(48000, music.ctx.sampleRate)
    for (let n = 0; n < SFX_NAMES.length; n++) {
        const name = SFX_NAMES[n]
        if (!Object.prototype.hasOwnProperty.call(scores, name)) continue
        const ps = Score.parseScore(scores[name])
        if (!ps.ok) continue
        const skip = (SFX_SKIP_STEPS[name] || 0) * 15 / ps.score.bpm // seconds (a step is 60 / bpm / 4 s)
        const r = Score.renderScore(ps.score, rate, { effect: true, maxSeconds: skip + SFX_MAX_SECONDS })
        if (!r.ok) continue
        const full = Math.ceil(60 / ps.score.bpm / 4 * Score.scoreSteps(ps.score, true) * r.rate) // the length uncut
        if (full > r.samples.length) { // cut: fade the last 8 ms out
            const fade = Math.min(r.samples.length, Math.round(rate * 0.008))
            for (let i = 0; i < fade; i++) r.samples[r.samples.length - 1 - i] *= i / fade
        }
        const start = Math.min(r.samples.length, Math.round(skip * rate))
        let end = r.samples.length
        while (end > start && Math.abs(r.samples[end - 1]) < 1e-4) end--
        if (end === start) continue
        end = Math.min(r.samples.length, end + Math.round(rate * 0.01))
        music.sfx[name] = audioBuffer(r.samples.subarray(start, end), rate)
    }
}
/** After a step: the events it raised, as effects to play this frame. alive0: the movers' alive flags before the step. */
function sfxNote(ws, level, alive0) {
    if (!music.ctx || !music.on || !ws) return
    const ev = ws.events
    if (!ev) return
    if (ev & (Sim.EV_COIN | Sim.EV_ITEM)) music.pending.sfx_coin = true
    if (ev & Sim.EV_DIE) music.pending.sfx_player_death = true
    if (ev & Sim.EV_WIN) music.pending.sfx_victory = true
    if (ev & Sim.EV_EXIT) music.pending.sfx_target_teleport = true
    if ((ev & Sim.EV_JUMP) && !(ev & Sim.EV_STOMP)) music.pending.sfx_jump = true // a stomp's bounce gets only the squish
    if (ev & Sim.EV_STOMP) {
        let bird = false
        const L = g.pack.levels[level]
        if (alive0 && L) for (let i = 0; i < ws.movers.length && i < alive0.length; i++) {
            if (alive0[i] && !ws.movers[i].alive && L.entities[i] && L.entities[i].type === Hpk.ENT_ENEMY) {
                const spr = g.pack.sprites[L.entities[i].sprite]
                const n = spr && typeof spr.name === "string" ? spr.name.toLowerCase() : ""
                if (n.indexOf("bird") >= 0 || n.indexOf("birb") >= 0) bird = true
            }
        }
        music.pending[bird ? "sfx_bird_death" : "sfx_guy_death"] = true
    }
}
/** Sound can be heard now: on, not paused, the page shown (a song also stops after a win or game over; effects don't). */
function soundLive() { return music.on && !p.paused && inView && document.visibilityState === "visible" }
/** Off, paused or hidden: effects still sounding stop, and the ones queued for the next frame are dropped. */
function sfxSilence() {
    music.pending = {}
    const list = music.playing
    music.playing = []
    for (let i = 0; i < list.length; i++) { try { list[i].stop() } catch (e) {} list[i].disconnect() }
}
function sfxFlush() {
    const names = Object.keys(music.pending)
    if (!names.length) return
    music.pending = {}
    if (!music.ctx || !soundLive()) return
    sfxPrepare()
    for (let i = 0; i < names.length; i++) {
        const buf = music.sfx[names[i]]
        if (!buf) continue
        const src = music.ctx.createBufferSource(), gn = music.ctx.createGain()
        gn.gain.value = SFX_GAIN[names[i]] || 0.8
        src.buffer = buf
        src.connect(gn); gn.connect(music.sfxBus)
        src.onended = function() { const k = music.playing.indexOf(src); if (k >= 0) music.playing.splice(k, 1) }
        src.start(0)
        music.playing.push(src)
        music.log.push(names[i]); if (music.log.length > 200) music.log.shift()
    }
}
/** The song for now (none while paused, hidden, off, or after a win or game over); switches only when it changes.
 *  A song not yet rendered becomes the job musicWork renders, a slice per frame; it starts once whole. */
function musicUpdate() {
    if (!music.ctx) return
    const live = soundLive()
    music.sfxBus.gain.value = live ? 1 : 0
    if (!live && (music.playing.length || Object.keys(music.pending).length)) sfxSilence()
    const playing = live && music.songOn && p.loaded && p.status !== Sim.ST_WON && p.status !== Sim.ST_GAMEOVER
    const song = playing ? currentSong() : null
    const key = song ? song.key : ""
    if (!music.songOn) music.job = null // music off: a song still being made is dropped
    if (key === music.key) return
    if (music.src) { try { music.src.stop() } catch (e) {} music.src.disconnect(); music.src = null }
    music.key = key
    if (!song) return
    const kept = keptSong(key)
    if (kept) { if (kept.buf) startSong(kept.buf); return }
    if (music.job && music.job.key === key) return // still rendering
    const ps = Score.parseScore(song.bytes)
    const w = ps.ok ? Score.scoreRenderer(ps.score, Math.min(48000, music.ctx.sampleRate)) : null
    if (!w || !w.ok) { keepSong(key, null); return }
    music.job = { key: key, w: w } // replaces a song no longer wanted
}
/** Each frame: a slice of the song being rendered; once whole, kept, and started if it is still the song for now. */
function musicWork() {
    const job = music.job
    if (!job || !music.ctx) return
    const t0 = performance.now()
    let made = 0
    while (!job.w.done && made < SONG_SLICE_MAX && performance.now() - t0 < SONG_SLICE_MS) { job.w.render(8192); made += 8192 }
    if (!job.w.done) return
    music.job = null
    const buf = audioBuffer(job.w.samples, job.w.rate)
    keepSong(job.key, buf)
    if (music.key === job.key && !music.src) startSong(buf)
}
function keptSong(key) {
    for (let i = 0; i < music.songs.length; i++) if (music.songs[i].key === key) return music.songs[i]
    return null
}
function keepSong(key, buf) {
    music.songs = music.songs.filter(function(x) { return x.key !== key })
    music.songs.push({ key: key, buf: buf })
    while (music.songs.length > SONG_KEEP) music.songs.shift()
}
function startSong(buf) {
    const src = music.ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    src.connect(music.gain)
    src.start(0)
    music.src = src
}
/** M: the next sound setting (music and sounds, sounds only, off), remembered in this browser. While sound is on but
 *  not started yet (no key or tap so far), M starts it instead. The notice has its own slot (game notices don't wipe it) and shows on the
 *  character screen too. */
function toggleMusic() {
    if (music.on && !music.ctx && !music.broken && (window.AudioContext || window.webkitAudioContext)) safely(musicUnlock)
    else {
        const m = nextMode(soundMode())
        music.on = m !== MODE_OFF
        music.songOn = m !== MODE_SOUNDS
        try { localStorage.setItem("lns-game-music", m === MODE_ALL ? "1" : m === MODE_SOUNDS ? "sounds" : "0") } catch (e) {}
        safely(music.on ? musicUnlock : musicUpdate)
    }
    p.soundNotice = music.broken ? "NO SOUND IN THIS BROWSER" : modeNotice(soundMode())
    p.soundNoticeUntil = performance.now() + 2500
    dirty = true
}
document.addEventListener("visibilitychange", function() { safely(musicUpdate) })
// The canvas out of sight (a framing page hid this game's panel, or scrolled far away): a run pauses and the sound
// stops, so a game switched away from never plays under the next one. Back in sight it stays paused: a tap or P.
let inView = true
if (typeof IntersectionObserver === "function") {
    try {
        new IntersectionObserver(function(entries) {
            const e = entries[entries.length - 1]
            const v = !!(e && e.isIntersecting)
            if (v === inView) return
            inView = v
            if (!v && p.loaded && p.status === Sim.ST_PLAYING && !p.paused && !p.selecting && !p.titling) setPaused(true)
            keysDown = {}
            safely(musicUpdate)
            dirty = true
        }).observe(view)
    } catch (e) {}
}

// ------------------------------------------------------------------ input

function keyBit(code) {
    if (code === "ArrowLeft" || code === "KeyA") return Sim.IN_LEFT
    if (code === "ArrowRight" || code === "KeyD") return Sim.IN_RIGHT
    if (code === "Space" || code === "ArrowUp" || code === "KeyW" || code === "KeyZ" || code === "KeyX") return Sim.IN_JUMP
    return 0
}
function isGameKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    const c = e.code
    return keyBit(c) !== 0 || c === "KeyR" || c === "KeyP" || c === "KeyC" || c === "KeyM" || c === "Escape" || c === "Enter" || c === "NumpadEnter"
}
function keyMask() {
    let b = 0, k
    for (k in keysDown) if (keysDown[k]) b |= keysDown[k]
    for (k in keysTapped) b |= keysTapped[k]
    keysTapped = {}
    return b
}
function press(code, repeat) {
    if (code === "KeyM") { if (!repeat) toggleMusic(); return }
    if (p.titling) {
        if (!repeat && ((keyBit(code) & Sim.IN_JUMP) || code === "Enter" || code === "NumpadEnter")) leaveTitle()
        return
    }
    if (p.selecting) {
        if (code === "ArrowLeft" || code === "KeyA") moveSelect(-1)
        else if (code === "ArrowRight" || code === "KeyD") moveSelect(1)
        else if (repeat) return
        else if ((keyBit(code) & Sim.IN_JUMP) || code === "Enter" || code === "NumpadEnter") pickLook(p.selectIndex)
        else if (code === "KeyC" || code === "Escape") closeSelect()
        return
    }
    if (repeat) return
    if (code === "KeyC") { openSelect(); return }
    const bit = keyBit(code)
    if (bit && p.status === Sim.ST_GAMEOVER && (bit & Sim.IN_JUMP)) { continueGame("start"); return }
    if (bit) { keysDown[code] = bit; keysTapped[code] = bit; return }
    if (code === "KeyR") {
        if (p.status === Sim.ST_GAMEOVER) continueGame("start")
        else if (p.status === Sim.ST_WON || p.status === Sim.ST_EXIT) restart()
    } else if (code === "KeyP") setPaused(!p.paused)
}
function release(code) { delete keysDown[code] }

window.addEventListener("keydown", function(e) {
    if (!isGameKey(e)) return
    e.preventDefault()
    if (e.code !== "KeyM") safely(musicUnlock)
    press(e.code, e.repeat)
})
window.addEventListener("keyup", function(e) {
    if (!isGameKey(e)) return
    e.preventDefault()
    release(e.code)
})
window.addEventListener("blur", function() { keysDown = {} })

// Touch buttons (shown on touch screens): hold to move, tap to jump; on the character select ◀ ▶ choose, jump picks.
for (const btn of document.querySelectorAll("[data-key]")) {
    const code = btn.dataset.key
    // M (its own button) starts or switches sound itself: unlocking first would start sound and switch it off at once
    const down = function(e) { e.preventDefault(); try { btn.setPointerCapture(e.pointerId) } catch (x) {} btn.classList.add("down"); if (code !== "KeyM") safely(musicUnlock); press(code, false) }
    const up = function(e) { e.preventDefault(); btn.classList.remove("down"); safely(musicUnlock); release(code) } // a touch counts as a gesture on release
    btn.addEventListener("pointerdown", down)
    btn.addEventListener("pointerup", up)
    btn.addEventListener("pointercancel", up)
    btn.addEventListener("contextmenu", function(e) { e.preventDefault() })
}

// ------------------------------------------------------------------ stepping

function stepWith(input) {
    // replay markers first (sim.ts): 512 / 1024 continue at game over, then 256 or DEAD / TIME UP spends a life
    if ((input & Sim.IN_CONTINUE) && !holdingNow()) continueGame("level")
    if ((input & Sim.IN_START_OVER) && !holdingNow()) continueGame("start")
    const ws = g.world.s
    if ((input & Sim.IN_RETRY) && !holdingNow()) retryLevel()
    else if (ws && (ws.status === Sim.ST_DEAD || ws.status === Sim.ST_TIMEOUT) && !holdingNow()) {
        g.downFor = (g.downFor || 0) + 1
        if (g.downFor >= RETRY_FRAMES) retryLevel()
    }
    input = input & 255
    // the engine steps the state object in place, then may swap in a new one (crossing an exit) or put back a copy
    // (a step held for a loading level): the events of this step are always on the object it started with
    const w0 = g.split ? g.game.w : g.world, s0 = w0.s, level0 = w0.level
    // only a step taken while playing raises events (a finished state keeps its last ones)
    const live0 = !!(s0 && s0.status === Sim.ST_PLAYING && music.ctx && music.on)
    const alive0 = live0 ? s0.movers.map(function(m) { return m.alive }) : null
    const before = Art.pickupBefore(s0)
    let took = true
    if (g.split) { took = g.game.step(input); if (took) g.steps++ }
    else { Sim.worldStep(g.levels, g.world, input); g.steps++ }
    if (took) { // a pickup's banner for 2 s (display only)
        const w1 = g.split ? g.game.w : g.world
        const pb = Art.pickupBanner(before, w1.s) || Art.checkpointBanner(s0, level0, w1.level)
        if (pb) { g.pickup = pb; g.pickupEnd = g.steps + Art.BANNER_FRAMES }
        else if (g.pickup && g.steps >= g.pickupEnd) g.pickup = null
    }
    if (!live0 || !took) return
    const h = g.split ? g.game.holding : null
    if (h && !h.start && h.snapshot) {
        // held at an exit whose level is still loading: the step was undone and runs again when the level arrives
        // (or fails); its effects (the teleport, a coin on the way) are that run's, played then (gameChanged)
        music.held = { hold: h, s: h.snapshot, frame: h.snapshot.frame, level: level0, alive0: alive0 }
        return
    }
    sfxNote(s0, level0, alive0)
}
function stepOnce() {
    if (!g || holdingNow()) return
    const k = keyMask()
    stepWith(k !== 0 ? k : p.heldMask)
}

function syncState() {
    if (!g || !g.world.s) return
    const w = g.world, s = w.s, lv = g.pack.levels[w.level]
    p.levelIndex = w.level; p.levelName = lv.name; p.levelKey = lv.key
    p.score = s.score; p.coins = s.coins; p.lives = s.lives; p.status = s.status
    if (s.status !== Sim.ST_PLAYING && !g.ended) {
        g.ended = true
        if (s.status === Sim.ST_WON && s.score > p.best) { p.best = s.score; p.newBest = true }
    }
    let obj = ""
    if (lv.objective === 0) {
        let hasGoal = false
        for (let i = 0; i < lv.entities.length; i++) if (lv.entities[i].type === Hpk.ENT_GOAL) { hasGoal = true; break }
        obj = hasGoal ? "REACH GOAL" : "FIND THE EXIT"
    } else if (lv.objective === 1) {
        let items = 0
        for (let j = 0; j < lv.entities.length; j++) if (lv.entities[j].type === Hpk.ENT_COIN || lv.entities[j].type === Hpk.ENT_COLLECTIBLE) items++
        obj = "ITEMS " + (items - s.itemsLeft) + "/" + items
    } else if (lv.objective === 3) obj = "TARGET " + lv.scoreTarget
    else {
        let en = 0
        for (let e = 0; e < lv.entities.length; e++) if (lv.entities[e].type === Hpk.ENT_ENEMY) en++
        obj = "ENEMIES " + (en - s.enemiesLeft) + "/" + en
    }
    p.hudObjective = obj
    p.hudTime = lv.timeLimit ? ("TIME " + Math.max(0, lv.timeLimit - Math.floor(s.frame / 60))) : ""
    // running power-ups, in kind order from x 104, 18 px apart; the number blinks red in the last 2 s
    const bl = []
    if (s.boost) for (let k = 1; k < Sim.BOOST_SLOTS; k++) {
        if (!(s.boost[k] > 0)) continue
        const secs = k === Sim.BOOST_SHIELD ? "" : String(Math.ceil(s.boost[k] / 60))
        const red = k !== Sim.BOOST_SHIELD && s.boost[k] <= 120 && ((s.frame >> 3) & 1) === 1
        bl.push({ kind: k, x: 104 + 18 * bl.length, secs: secs, red: red })
    }
    p.boostList = bl
}

function running() {
    return p.autoRun && p.loaded && !p.paused && !p.selecting && !p.titling && inView && document.visibilityState === "visible"
}

function frame(t) {
    requestAnimationFrame(frame)
    safely(musicUpdate)
    safely(musicWork)
    safely(sfxFlush)
    const ms = lastT ? Math.max(0, t - lastT) : 0
    lastT = t
    if (g && running()) {
        let dt = ms
        if (fresh) { fresh = false; dt = Math.min(dt, STEP_MS) } // first frame after a (re)start or a pause
        g.acc += dt
        let n = 0
        if (holdingNow()) g.acc = 0 // waiting for a level: nothing steps, the frame stays
        while (g.acc >= STEP_MS && n < MAX_CATCH_UP) { stepOnce(); g.acc -= STEP_MS; n++; if (holdingNow()) { g.acc = 0; break } }
        if (g.acc >= STEP_MS) { const drop = Math.floor(g.acc / STEP_MS); g.dropped += drop; g.acc -= drop * STEP_MS }
        if (n > 0) { syncState(); composePlayfield(); dirty = true }
    } else fresh = true
    if (p.selecting || p.titling) {
        const tick = Math.floor(t / 100)
        if (tick !== p.selectTick) { p.selectTick = tick; dirty = true }
    }
    if (p.notice && performance.now() > p.noticeUntil) { p.notice = ""; dirty = true }
    if (p.soundNotice && performance.now() > p.soundNoticeUntil) { p.soundNotice = ""; dirty = true }
    if (dirty) { dirty = false; draw() }
}

// ------------------------------------------------------------------ drawing

/** The height the page's other rows take (status, key line, touch buttons) and main's 8 px gaps, in CSS px. */
function controlsHeight() {
    let h = 0
    for (const el of main.children) {
        if (el === view) continue
        const r = el.getBoundingClientRect()
        if (r.height > 0) h += r.height + 8
    }
    return h
}
function fit() {
    const dpr = window.devicePixelRatio || 1
    const box = main.getBoundingClientRect()
    // the canvas leaves room for the touch row and key line (a landscape phone scrolled to reach the buttons)
    const avW = Math.max(1, box.width) * dpr, avH = Math.max(1, window.innerHeight - 8 - controlsHeight()) * dpr
    const k = Math.max(1, Math.floor(Math.min(avW / W, avH / H)))
    if (k !== p.k || view.width !== W * k) {
        p.k = k
        view.width = W * k; view.height = H * k
        view.style.width = (W * k / dpr) + "px"; view.style.height = (H * k / dpr) + "px"
        dirty = true
    }
}
window.addEventListener("resize", fit)

function composePlayfield() {
    if (!g || !g.world.s) return
    const w = g.world, li = w.level
    Art.drawWorld(g.pack, g.art, li, g.levels[li], w.s, g.sinkB, p.look)
    Art.copyChanged(g.fb, g.prev, g.img.data)
    pctx.putImageData(g.img, 0, 0)
}

/** A small canvas holding sprite si's frame f, scaled k times (nearest) or fitted into a box (fit > 0), cached. */
function spriteCanvas(cache, si, f, k, fitBox) {
    const key = si + "/" + f + "/" + k + "/" + fitBox
    if (cache[key]) return cache[key]
    const s = g && g.art ? g.art.sprites[si] : null
    if (!s) return null
    const sc = Art.scaleRgba(s.px[f % s.frames], s.w, s.h, k, fitBox)
    const c = document.createElement("canvas")
    c.width = sc.w; c.height = sc.h
    const cx = c.getContext("2d")
    const img = cx.createImageData(sc.w, sc.h)
    Art.fillAtlas(img.data, { cols: 1, width: sc.w, height: sc.h }, [sc.px], sc.w, sc.h)
    cx.putImageData(img, 0, 0)
    cache[key] = c
    return c
}

function text(str, x, y, px, color, opts) {
    const k = p.k
    ctx.font = (opts && opts.bold ? "bold " : "") + (px * k) + "px " + FONT
    ctx.fillStyle = color
    ctx.textBaseline = "top"
    ctx.textAlign = opts && opts.align ? opts.align : "left"
    ctx.fillText(str, x * k, y * k)
}
function box(x, y, w, h, color) { const k = p.k; ctx.fillStyle = color; ctx.fillRect(x * k, y * k, w * k, h * k) }
function img(c, x, y) { const k = p.k; ctx.drawImage(c, x * k, y * k, c.width * k, c.height * k) }

function draw() {
    const k = p.k
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = "#000000"
    ctx.fillRect(0, 0, view.width, view.height)
    if (!g || p.loadError) {
        if (p.loadError) text(p.loadError.slice(0, 52), W / 2, 110, 8, "#ff9a9a", { align: "center" })
        else text("LOADING…", W / 2, 110, 10, "#dddddd", { align: "center" })
        return
    }
    if (p.titling && p.loaded) { drawTitle(); if (framedAndBlurred()) drawClickToPlay(); return }
    if (p.selecting && p.loaded) { drawSelect(); if (framedAndBlurred()) drawClickToPlay(); return }
    if (g.world.s) ctx.drawImage(pf, 0, 0, W * k, PH * k)
    drawHud()
    if (!p.loaded) { text("LOADING…", W / 2, 90, 10, "#dddddd", { align: "center" }); return }
    if (p.status !== 0) {
        box(0, 70, W, 50, "rgba(0,0,0,0.55)")
        const st = p.status
        const title = st === 1 ? (p.newBest ? "NEW BEST!" : "LEVEL COMPLETE") : st === 2 ? "YOU DIED" : st === 3 ? "TIME UP"
            : st === 4 ? "EXIT NOT CONNECTED" : st === 5 ? "GAME OVER" : ""
        text(title, W / 2, 78, 16, st === 1 ? "#77ff77" : "#ff7777", { align: "center" })
        const line = (st === 2 || st === 3)
            ? (p.lives > 1 ? ((p.lives - 1) + (p.lives === 2 ? " LIFE" : " LIVES") + " LEFT · BACK TO " + p.levelName.toUpperCase()) : "LAST LIFE LOST")
            : st === 5 ? ("SCORE " + p.score + " · JUMP OR R TO START AGAIN")
            : ("SCORE " + p.score + " · BEST " + p.best + " · R TO START OVER")
        text(line, W / 2, 102, 8, "#cccccc", { align: "center" })
    }
    if (g.pickup && p.status === 0) {
        box(0, 22, W, 38, "rgba(0,0,0,0.55)")
        text(g.pickup.title, W / 2, 25, 16, "#ffd25a", { align: "center", bold: true })
        text(g.pickup.sub, W / 2, 46, 9, "#ffffff", { align: "center" })
    }
    if (p.paused && (p.status === 0 || p.status === 2 || p.status === 3)) { box(W / 2 - 80, H / 2 - 10, 160, 20, "rgba(0,0,0,0.88)"); text("PAUSED · P OR TAP TO PLAY", W / 2, H / 2 - 6, 10, "#ffffff", { align: "center" }) } // one banner, as in LNS Browser
    if (p.loadingKey) {
        const label = "Loading " + p.loadingKey + "…"
        ctx.font = (10 * k) + "px " + FONT
        const tw = Math.ceil(ctx.measureText(label).width / k)
        box(Math.floor((W - tw - 24) / 2), 84, tw + 24, 22, "rgba(0,0,0,0.7)")
        text(label, W / 2, 89, 10, "#ffffff", { align: "center" })
    }
    if (p.notice) {
        box(4, PH - 18, W - 8, 14, "rgba(89,0,0,0.75)")
        text(p.notice.slice(0, 70), 8, PH - 15, 7, "#ffdddd")
    }
    if (p.soundNotice) {
        box(4, 4, W - 8, 14, "rgba(0,0,0,0.7)")
        text(p.soundNotice, W / 2, 7, 7, "#ffffff", { align: "center" })
    }
    if (framedAndBlurred()) drawClickToPlay()
}
/** In another page's frame (nameswallet.app) the keys go to that page until the game is clicked: say so. */
function framedAndBlurred() {
    let framed = false
    try { framed = window.self !== window.top } catch (e) { framed = true }
    return framed && !document.hasFocus()
}
function drawClickToPlay() {
    const y = p.titling ? 194 : H - 34 // on the title: between the start line and the credit
    box(W / 2 - 70, y, 140, 20, "rgba(0,0,0,0.85)")
    text(matchMedia("(pointer: coarse)").matches ? "TAP TO PLAY" : "CLICK TO PLAY", W / 2, y + 5, 10, "#ffd25a", { align: "center", bold: true })
}
window.addEventListener("focus", function() { dirty = true })
window.addEventListener("blur", function() { dirty = true })
view.addEventListener("pointerdown", function() {
    if (!document.hasFocus()) window.focus()
    if (p.titling) { safely(musicUnlock); leaveTitle() } // a tap on the title starts (and unlocks sound)
    else if (p.paused && !p.selecting) { safely(musicUnlock); setPaused(false) } // the banner says a tap plays on
})

function drawHud() {
    box(0, PH, W, HH, "#111111")
    box(0, PH, W, 1 / p.k, "#333333")
    text(p.hudObjective, 8, PH + 6, 8, "#dddddd")
    text("SCORE " + ("000000" + p.score).slice(-Math.max(6, String(p.score).length)), 8, PH + 17, 8, "#ffd25a")
    text(p.hudTime, 250, PH + 6, 8, "#dddddd")
    text(p.levelName.slice(0, 38).toUpperCase(), 8, PH + 28, 8, "#888888")
    text("CHIPS " + ("00" + p.coins).slice(-Math.max(2, String(p.coins).length)), 250, PH + 17, 8, "#ffd25a")
    text("LIVES " + ((p.status === Sim.ST_DEAD || p.status === Sim.ST_TIMEOUT) ? Math.max(0, p.lives - 1) : p.lives), 250, PH + 28, 8, "#7fe08a") // after a death: as the banner counts
    if (!g || !g.pack) return
    const ps = Hpk.powerSprites(g.pack)
    for (let i = 0; i < p.boostList.length; i++) {
        const b = p.boostList[i], si = ps[b.kind]
        if (si === Hpk.NONE) continue
        const c = spriteCanvas(g.hudCache, si, 0, 1, 14)
        if (c) img(c, b.x + Math.floor((14 - c.width) / 2), PH + 5 + Math.floor((14 - c.height) / 2))
        if (b.secs) text(b.secs, b.x + 7, PH + 20, 8, b.red ? "#ff5a5a" : "#dddddd", { align: "center" })
    }
}

/** The title screen: the first level dimmed, the game's name, the default character idle, how to start. */
function drawTitle() {
    // the first level as it stands before the first step (nothing has composed it yet)
    if (g.world.s) { if (!g.titleBg) { g.prev.fill(1); composePlayfield(); g.titleBg = true } ctx.drawImage(pf, 0, 0, W * p.k, PH * p.k) }
    box(0, 0, W, H, "rgba(13,13,23,0.72)")
    const P = g.pack.looks
    if (P && g.art) {
        const row = Math.min(1, P.powerCount - 1)
        const cur = P.list[Math.max(0, Math.min(P.list.length - 1, p.look >= 0 ? p.look : P.defaultLook))]
        const big = spriteCanvas(g.selCache, cur.rows[row][0], p.selectTick >> 1, 3, 0)
        if (big) img(big, Math.floor((W - big.width) / 2), 168 - big.height)
    }
    const tp = titleParts()
    text(tp[0].toUpperCase().slice(0, 24), W / 2, 34, 22, "#ffd25a", { align: "center", bold: true })
    if (tp[1]) text(tp[1].toUpperCase().slice(0, 48), W / 2, 64, 9, "#ffffff", { align: "center" })
    const touch = matchMedia("(pointer: coarse)").matches
    text(touch ? "TAP TO START" : "SPACE, ENTER OR TAP TO START", W / 2, 178, 10, (p.selectTick % 10) < 7 ? "#ffffff" : "#8a8aa0", { align: "center", bold: true })
    if (p.soundNotice) text(p.soundNotice, W / 2, 200, 8, "#ffd25a", { align: "center" })
    const name = String(main.dataset.name || "")
    const credit = artCredit()
    const line = name && credit ? ("LNS://" + name.toUpperCase() + " · " + credit) : (name ? "LNS://" + name.toUpperCase() : credit)
    if (line) text(line, W / 2, 222, 8, "#9a9ab0", { align: "center" })
}
function drawSelect() {
    const k = p.k
    box(0, 0, W, H, "#0d0d18")
    const P = g.pack.looks
    if (P) {
        const n = P.list.length, row = Math.min(1, P.powerCount - 1)
        const cur = P.list[Math.max(0, Math.min(n - 1, p.selectIndex))]
        const big = spriteCanvas(g.selCache, cur.rows[row][1], p.selectTick, 3, 0)
        if (big) img(big, Math.floor((W - big.width) / 2), 118 - big.height)
        const cell = Math.floor(W / n), x0 = Math.floor((W - cell * n) / 2)
        for (let i = 0; i < n; i++) {
            const si = P.list[i].rows[row][0], sp = g.art.sprites[si]
            if (!sp) continue
            const c = spriteCanvas(g.selCache, si, i === p.selectIndex ? (p.selectTick >> 1) : 0, 1, 0)
            const cx = x0 + i * cell + Math.floor((cell - sp.w) / 2), cy = 190 - sp.h
            if (i === p.selectIndex) {
                box(x0 + i * cell + 1, 150, cell - 2, 44, "#2a2a44")
                ctx.strokeStyle = "#ffd25a"; ctx.lineWidth = k
                ctx.strokeRect((x0 + i * cell + 1.5) * k, 150.5 * k, (cell - 3) * k, 43 * k)
            }
            if (c) img(c, cx, cy)
        }
    }
    text("PICK YOUR CHARACTER", W / 2, 12, 12, "#ffd25a", { align: "center", bold: true })
    const nm = p.lookNames.length ? String(p.lookNames[Math.max(0, Math.min(p.lookNames.length - 1, p.selectIndex))]).toUpperCase() : ""
    text(nm, W / 2, 126, 10, "#ffffff", { align: "center" })
    if (p.soundNotice) text(p.soundNotice, W / 2, 222, 8, "#ffd25a", { align: "center" })
    else text(p.selectMidRun ? "← → CHOOSE · JUMP PICKS · C BACK" : "← → CHOOSE · JUMP TO PLAY", W / 2, 222, 8, "#9a9ab0", { align: "center" })
}

// ------------------------------------------------------------------ checks (a replay, run in-page)

/** Runs a replay (one input per frame, plain array or "v*n,..." RLE) from a fresh start, waiting at each level
 *  hold, then resolves with the end state. Normal play pauses while it runs. */
function unrle(x) {
    if (typeof x !== "string") return x || []
    const t = x.trim()
    if (t.charAt(0) === "[") { // a JSON array given as text (not RLE): every input, first and last included
        try { const a = JSON.parse(t); if (Array.isArray(a)) return a.map(function(v) { return Number(v) | 0 }) } catch (e) {}
        return []
    }
    const out = []
    for (const part of x.split(",")) {
        if (!part) continue
        const m = /^(\d+)(?:\*(\d+))?$/.exec(part)
        if (!m) continue
        const v = Number(m[1]), n = m[2] ? Number(m[2]) : 1
        for (let i = 0; i < n; i++) out.push(v)
    }
    return out
}
async function replay(inputs) {
    const list = unrle(inputs)
    p.autoRun = false
    p.selecting = false
    p.titling = false; p.titleDone = true
    restart()
    const wait = function() { return new Promise(function(r) { setTimeout(r, 20) }) }
    for (let i = 0; i < list.length; i++) {
        let tries = 0
        while (holdingNow()) { if (++tries > 1500) throw new Error("level never arrived: " + p.loadingKey); await wait() }
        stepWith(list[i] | 0)
    }
    while (holdingNow()) await wait()
    syncState()
    composePlayfield()
    dirty = true
    const s = g.world.s
    return { steps: g.steps, level: p.levelKey, status: s.status, score: s.score, coins: s.coins, lives: s.lives,
        hash: g.split ? Sim.hex8(Sim.simHash(s)) : Sim.hex8(Sim.worldHash(g.world)) }
}
window.lnsGame = {
    state: function() { return { loaded: p.loaded, title: p.titling, error: p.loadError, notice: p.notice, soundNotice: p.soundNotice, loading: p.loadingKey, level: p.levelKey, status: p.status, score: p.score, coins: p.coins, lives: p.lives, selecting: p.selecting, steps: g ? g.steps : 0, dropped: g ? g.dropped : 0, scale: p.k } },
    replay: replay,
    resume: function() { p.autoRun = true; fresh = true },
    /** Sound, for checks: on, started (the audio context exists), the song for now and whether it plays, the songs
     *  kept, the last effects started. */
    sound: function() { return { on: music.on, mode: soundMode(), started: !!music.ctx, song: music.key, playing: !!music.src, kept: music.songs.map(function(x) { return x.key }), effects: music.log.slice() } }
}

// ------------------------------------------------------------------ start

fit()
requestAnimationFrame(frame)
say("Loading the game…")
fetchFile(artPath.slice(folder.length), function(r) {
    if (r instanceof Uint8Array) loadBytes(r)
    else fail("The game file could not load: " + r.why)
})
