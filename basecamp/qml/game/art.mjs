// What the 320x192 playfield shows, for both render modes of GamePlayer.
//
// prepareArt() decodes, once, every image the pack's levels draw (tiles, sprite frames, mirrored
// copies for sprites that face left) under a pixel budget; a split game grows its art one level at a
// time with newArt() + addLevelArt(). drawWorld() walks one frame in the
// device's draw order (the handheld editor's renderDevice: background, background + solid layers,
// entities, player, foreground layer, weather) and hands each piece to a sink:
//   sink.clear(), sink.tile(ti, k, x, y), sink.sprite(si, frame, x, y, flip), sink.rect(x, y, w, h, r, g, b, a256)
// Mode A's sink calls Context2D.drawImage per tile and sprite; mode B's sink (composeFrame) blits into
// one RGBA buffer that is put on the canvas once. Same pieces, same order, same pixels.
//
// Plain ES2016 for Qt's V4 engine: no BigInt, no optional chaining, no `??`, no class fields.
import * as Hpk from "./hpk.mjs"
import * as Sim from "./sim.mjs"

export const SCREEN_W = 320, SCREEN_H = 240, HUD_H = 48, PLAY_H = 192

// ---------------------------------------------------------------- pickup banner (display only, not game rules)

/** What each power-up is called and does, by boost kind (sim.mjs BOOST_*), for the banner a pickup shows. */
export const BOOST_LABELS = [null,
    { name: "SUPER JUMP", how: "JUMP HIGHER" },
    { name: "SPEED", how: "RUN FASTER" },
    { name: "FLOATY", how: "FALL SLOWLY" },
    { name: "DOUBLE JUMP", how: "JUMP AGAIN IN THE AIR" },
    { name: "MAGNET", how: "COINS COME TO YOU" },
    { name: "FREEZE", how: "ENEMIES STOP" },
    { name: "SHIELD", how: "BLOCKS THE NEXT HIT" }]
/** Steps (60 a second) a pickup banner stays up. */
export const BANNER_FRAMES = 120
/** The player's power-ups before a step, for pickupBanner. */
export function pickupBefore(s) {
    if (!s) return null
    return { boost: s.boost ? s.boost.slice() : [], power: s.power | 0 }
}
/**
 * The banner for what a step picked up: { title, sub, kind } ("DOUBLE JUMP · 20 S" / "JUMP AGAIN IN THE AIR"), or null.
 * A power-up whose timer went up was picked up (timers only count down otherwise); growing big is kind 0.
 */
export function pickupBanner(before, s) {
    if (!before || !s || !s.boost) return null
    for (let k = 1; k < BOOST_LABELS.length; k++) {
        const now = s.boost[k] | 0, was = before.boost[k] | 0
        if (now > was) {
            const L = BOOST_LABELS[k]
            const dur = k === Sim.BOOST_SHIELD ? "ONE HIT" : Math.max(1, Math.round(now / 60)) + " S"
            return { title: L.name + " · " + dur, sub: L.how, kind: k }
        }
    }
    if (before.power === Sim.POWER_SMALL && (s.power | 0) >= Sim.POWER_BIG) return { title: "BIG · ONE FREE HIT", sub: "A HIT MAKES YOU SMALL AGAIN", kind: 0 }
    return null
}

/**
 * The banner for a checkpoint: a step that crossed an exit back into the same level (an exit whose `to` is its own
 * level's key, at an entry beside it; the next life starts there). s0: the state the step started with (its events),
 * level0 / level1: the level index before and after the step. { title, sub, kind: -1 } or null. Display only.
 */
export function checkpointBanner(s0, level0, level1) {
    if (!s0 || !(s0.events & Sim.EV_EXIT) || level0 !== level1) return null
    return { title: "CHECKPOINT", sub: "YOUR NEXT LIFE STARTS HERE", kind: -1 }
}

/**
 * Decode everything the levels draw. opts.maxPixels caps the decoded pixels (mirrored copies count).
 * Returns { ok: true, sprites: { [si]: {...} }, tilesets: { [ti]: {...} }, pixels } or { ok: false, why }.
 */
export function prepareArt(pack, opts) {
    const maxPixels = (opts && opts.maxPixels) ? opts.maxPixels : (4 << 20)
    const art = newArt()
    const flipWanted = {}
    for (let li = 0; li < pack.levels.length; li++) {
        const f = levelFlips(pack, li)
        for (const k in f) flipWanted[k] = true
    }
    for (let li = 0; li < pack.levels.length; li++) {
        const why = addLevelArt(art, pack, li, { maxPixels: maxPixels, flipWanted: flipWanted })
        if (why) return { ok: false, why: why }
    }
    return art
}

/** Empty art, to grow one level at a time with addLevelArt (a split game's levels arrive one by one). */
export function newArt() {
    return { ok: true, sprites: {}, tilesets: {}, pixels: 0, spriteList: [], tilesetList: [], version: 0 }
}

/** Sprite sets level li draws mirrored: the player strips and walking enemies. */
function levelFlips(pack, li) {
    const L = pack.levels[li], f = {}
    f[L.playerIdle] = true; f[L.playerWalk] = true; f[L.playerJump] = true
    const ps = Hpk.playerSprites(pack)
    for (let k = 0; k < ps.length; k++) f[ps[k]] = true
    for (let k = 0; k < L.entities.length; k++) if (L.entities[k].type === Hpk.ENT_ENEMY && L.entities[k].sprite !== Hpk.NONE) f[L.entities[k].sprite] = true
    return f
}

/**
 * Decode what level li draws that art does not hold yet (its tileset, its sprite sets, mirrored copies
 * it needs), under one pixel budget for the whole art (opts.maxPixels). Returns null, or why it is refused.
 * opts.flipWanted: sprite sets to mirror (default: what this level mirrors).
 */
export function addLevelArt(art, pack, li, opts) {
    const maxPixels = (opts && opts.maxPixels) ? opts.maxPixels : (4 << 20)
    const flipWanted = (opts && opts.flipWanted) ? opts.flipWanted : levelFlips(pack, li)
    const over = "the levels' art is larger than " + maxPixels + " pixels"
    const L = pack.levels[li]
    if (!art.tilesets[L.tileset]) {
        const t = pack.tilesets[L.tileset]
        art.pixels += t.count * t.tileW * t.tileH
        if (art.pixels > maxPixels) return over
        const px = []
        for (let k = 0; k < t.count; k++) px.push(Hpk.tileImage(pack, L.tileset, k).px)
        art.tilesets[L.tileset] = { index: L.tileset, w: t.tileW, h: t.tileH, count: t.count, px: px }
        art.tilesetList.push(L.tileset)
    }
    const list = Hpk.levelSprites(pack, li)
    for (let n = 0; n < list.length; n++) {
        const si = list[n]
        const s = pack.sprites[si]
        const flip = !!flipWanted[si]
        const have = art.sprites[si]
        if (have) {
            if (flip && !have.flip) { // an earlier level drew it unmirrored only
                art.pixels += s.frameW * s.frameH * s.frames
                if (art.pixels > maxPixels) return over
                const fl = []
                for (let f = 0; f < s.frames; f++) fl.push(Hpk.flipX(have.px[f], s.frameW, s.frameH))
                have.flip = fl
                have.version = (have.version || 0) + 1
            }
            continue
        }
        art.pixels += s.frameW * s.frameH * s.frames * (flip ? 2 : 1)
        if (art.pixels > maxPixels) return over
        const px = [], fpx = []
        for (let f = 0; f < s.frames; f++) {
            const img = Hpk.spriteFrame(pack, si, f)
            px.push(img.px)
            if (flip) fpx.push(Hpk.flipX(img.px, s.frameW, s.frameH))
        }
        art.sprites[si] = {
            index: si, w: s.frameW, h: s.frameH, frames: s.frames, px: px, flip: flip ? fpx : null,
            boxX: s.boxX, boxY: s.boxY, frameMs: s.durations[0] > 0 ? s.durations[0] : 100, version: 0
        }
        art.spriteList.push(si)
    }
    art.version++
    return null
}

function mod(f, n) { return ((f % n) + n) % n }

/** The idle, walk and jump strips for a character and power (hpk.h hpk_player_strips): PLYR row
 *  min(power, power_count - 1); without PLYR, the level's own three. look < 0 or past the list: PLYR's default. */
export function playerStrips(pack, lv, look, power) {
    const P = pack.looks
    if (!P || !P.list.length) return [lv.playerIdle, lv.playerWalk, lv.playerJump]
    const i = look >= 0 && look < P.list.length ? look : P.defaultLook
    return P.list[i].rows[Math.max(0, Math.min(power | 0, P.powerCount - 1))]
}

/**
 * Walk one frame of level li (L = its engine level, s = engine state) in the device's draw order.
 * look: the picked character (PLYR index; -1 = the default). Returns the camera { x, y }.
 */
export function drawWorld(pack, art, li, L, s, sink, look) {
    const lv = pack.levels[li]
    const ts = lv.tileSize, W = lv.width, H = lv.height
    const cam = Sim.camera(L, s, SCREEN_W, PLAY_H)
    const frame = s.frame
    sink.clear()
    if (lv.background !== Hpk.NONE && art.sprites[lv.background]) sink.sprite(lv.background, 0, 0, 0, false)
    const x0 = Math.max(0, Math.floor(cam.x / ts)), y0 = Math.max(0, Math.floor(cam.y / ts))
    const x1 = Math.min(W, Math.floor(cam.x / ts) + Math.ceil(SCREEN_W / ts) + 1)
    const y1 = Math.min(H, Math.floor(cam.y / ts) + Math.ceil(PLAY_H / ts) + 1)
    const layer = function(data) {
        for (let y = y0; y < y1; y++) {
            const row = y * W
            for (let x = x0; x < x1; x++) {
                const v = data[row + x]
                if (v) sink.tile(lv.tileset, v - 1, x * ts - cam.x, y * ts - cam.y)
            }
        }
    }
    layer(lv.layers[0])
    layer(lv.layers[1])
    for (let i = 0; i < L.entities.length; i++) {
        const e = L.entities[i], m = s.movers[i], pe = lv.entities[i]
        const X = (m.x >> 8) - cam.x, Y = (m.y >> 8) - cam.y
        const spr = pe.sprite !== Hpk.NONE ? art.sprites[pe.sprite] : null
        if (e.type === Sim.ENT.coin) { if (!s.taken[i] && spr) sink.sprite(pe.sprite, mod(frame >> 2, spr.frames), X, Y, false) }
        // power-up tokens animate at the coins' pace (a shine across a 4-frame strip, as in Level Builder 0.3.3); other pickups stay on frame 0
        else if (e.type === Sim.ENT.power) { if (!s.taken[i] && spr) sink.sprite(pe.sprite, mod(frame >> 2, spr.frames), X, Y, false) }
        else if (e.type === Sim.ENT.collectible || e.type === Sim.ENT.life || e.type === Sim.ENT.grow) { if (!s.taken[i] && spr) sink.sprite(pe.sprite, 0, X, Y, false) }
        else if (e.type === Sim.ENT.exit) { if (spr) sink.sprite(pe.sprite, 0, X, Y, false) }
        else if (e.type === Sim.ENT.goal) { if (spr) sink.sprite(pe.sprite, 0, X + e.bx + ((e.bw - spr.w) >> 1), Y + e.by + e.bh - spr.h, false) }
        // A hazard draws its own art (a strip animates like a coin). Only a game made before hazards had art,
        // with no sprite on the hazard, still gets the translucent red box, so the danger stays visible.
        else if (e.type === Sim.ENT.hazard) { if (spr) sink.sprite(pe.sprite, mod(frame >> 2, spr.frames), X, Y, false); else sink.rect(X, Y, e.bw, e.bh, 230, 40, 40, 115) }
        else if (e.type === Sim.ENT.moving_platform) { if (spr) sink.sprite(pe.sprite, 0, X, Y, false) }
        else if (e.type === Sim.ENT.enemy) {
            if (m.alive) { if (spr) sink.sprite(pe.sprite, mod(frame >> 3, spr.frames), X, Y, m.dir < 0) }
            else if (m.dead > 0 && pe.sprite2 !== Hpk.NONE && art.sprites[pe.sprite2]) sink.sprite(pe.sprite2, 0, X, Y + 8, false)
        }
    }
    // player
    const airborne = !s.onGround
    const moving = Math.abs(s.vx) > 32
    const strips = playerStrips(pack, lv, look === undefined ? -1 : look, s.power)
    const psi = strips[airborne ? 2 : moving ? 1 : 0]
    const ps = art.sprites[psi]
    // blinking after a hit: hidden every other 4 frames (the editor's renderDevice)
    if (ps && !(s.invuln > 0 && ((s.invuln >> 2) & 1))) {
        let f
        if (airborne) f = s.vy < -56 ? 0 : s.vy > 56 ? Math.min(2, ps.frames - 1) : Math.min(1, ps.frames - 1)
        else f = Math.floor((frame * 16.67) / ps.frameMs) % ps.frames
        // the strip's box is where the hitbox top-left sits in its frame; facing left mirrors around the hitbox centre
        const B = Sim.playerBox(L.physics, s.power | 0)
        const X = s.facing < 0 ? (s.px >> 8) + B.w + ps.boxX - ps.w : (s.px >> 8) - ps.boxX
        sink.sprite(psi, f, X - cam.x, (s.py >> 8) - ps.boxY - cam.y, s.facing < 0)
    }
    layer(lv.layers[2])
    weather(lv.weather, frame, cam.x, sink)
    return cam
}

function weather(w, frame, camX, sink) {
    if (w === "none") return
    if (w === "fog") { sink.rect(0, 0, SCREEN_W, PLAY_H, 200, 210, 220, 56); return }
    const n = w === "rain" ? 70 : 45
    for (let i = 0; i < n; i++) {
        // deterministic particle field (the editor's LCG)
        const seed = (Math.imul(i, 1103515245) + 12345) >>> 0
        const sx = (seed % 977) / 977, sy = ((seed >>> 10) % 991) / 991
        if (w === "rain") {
            const x = (sx * SCREEN_W * 2 - camX * 0.5 - frame * 1.5) % SCREEN_W, y = (sy * PLAY_H + frame * 6) % PLAY_H
            sink.rect(Math.floor((x + SCREEN_W) % SCREEN_W), Math.floor(y), 1, 4, 160, 190, 255, 179)
        } else {
            const x = (sx * SCREEN_W - camX * 0.3 + Math.sin(frame / 30 + i) * 4) % SCREEN_W, y = (sy * PLAY_H + frame * (w === "ash" ? 0.4 : 0.8)) % PLAY_H
            if (w === "ash") sink.rect(Math.floor((x + SCREEN_W) % SCREEN_W), Math.floor(y), 2, 2, 90, 80, 80, 230)
            else sink.rect(Math.floor((x + SCREEN_W) % SCREEN_W), Math.floor(y), 2, 2, 255, 255, 255, 256)
        }
    }
}

/** Nearest scaling of an RGBA frame (Uint32 per pixel): by k (k >= 1), or to fit a fit x fit box (fit > 0, never larger than k). */
export function scaleRgba(px, w, h, k, fit) {
    let f = k > 0 ? k : 1
    if (fit > 0) f = Math.min(f, fit / Math.max(w, h))
    const W = Math.max(1, Math.round(w * f)), H = Math.max(1, Math.round(h * f))
    if (W === w && H === h) return { w: w, h: h, px: px }
    const out = new Uint32Array(W * H)
    for (let y = 0; y < H; y++) {
        const sy = Math.min(h - 1, Math.floor(y * h / H))
        for (let x = 0; x < W; x++) out[y * W + x] = px[sy * w + Math.min(w - 1, Math.floor(x * w / W))]
    }
    return { w: W, h: H, px: out }
}

// ---------------------------------------------------------------- mode B: one RGBA buffer

/** Copy src (w x h, RGBA Uint32) to fb (320 x 192) at (dx, dy), clipped; transparent pixels skipped. */
export function blit(fb, src, w, h, dx, dy) {
    const sx0 = dx < 0 ? -dx : 0, sy0 = dy < 0 ? -dy : 0
    const sx1 = Math.min(w, SCREEN_W - dx), sy1 = Math.min(h, PLAY_H - dy)
    if (sx0 >= sx1 || sy0 >= sy1) return
    for (let y = sy0; y < sy1; y++) {
        let o = (dy + y) * SCREEN_W + dx + sx0
        let i = y * w + sx0
        for (let x = sx0; x < sx1; x++, o++, i++) {
            const v = src[i]
            if (v !== 0) fb[o] = v
        }
    }
}

/** Blend an opaque-colour rectangle with alpha a256 (0..256) over fb, clipped. */
export function blendRect(fb, x, y, w, h, r, g, b, a256) {
    const xa = Math.max(0, x | 0), ya = Math.max(0, y | 0)
    const xb = Math.min(SCREEN_W, (x | 0) + (w | 0)), yb = Math.min(PLAY_H, (y | 0) + (h | 0))
    if (xa >= xb || ya >= yb) return
    const na = 256 - a256
    const rr = r * a256, gg = g * a256, bb = b * a256
    for (let yy = ya; yy < yb; yy++) {
        let o = yy * SCREEN_W + xa
        for (let xx = xa; xx < xb; xx++, o++) {
            const v = fb[o]
            const R = ((v & 255) * na + rr) >> 8, G = (((v >>> 8) & 255) * na + gg) >> 8, B = (((v >>> 16) & 255) * na + bb) >> 8
            fb[o] = ((255 << 24) | (B << 16) | (G << 8) | R) >>> 0
        }
    }
}

/** A sink that composes into fb (Uint32Array 320*192, RGBA little-endian). Reuse it across frames. */
export function bufferSink(fb, art) {
    return {
        clear: function() { fb.fill(0xFF000000) },
        tile: function(ti, k, x, y) { const t = art.tilesets[ti]; if (t && k < t.count) blit(fb, t.px[k], t.w, t.h, x, y) },
        sprite: function(si, f, x, y, flip) {
            const s = art.sprites[si]
            if (!s) return
            const list = flip && s.flip ? s.flip : s.px
            blit(fb, list[f], s.w, s.h, x, y)
        },
        rect: function(x, y, w, h, r, g, b, a256) { blendRect(fb, x, y, w, h, r, g, b, a256) }
    }
}

/** Mode B frame (and the reference picture in tests): compose level li into fb. Returns the camera. */
export function composeFrame(fb, pack, art, li, L, s, look) {
    return drawWorld(pack, art, li, L, s, bufferSink(fb, art), look)
}

/**
 * Write the pixels of fb that differ from prev into data (CanvasImageData.data: RGBA bytes) and
 * remember them in prev. Returns how many pixels changed. (Fill prev with 1, a value no composed
 * pixel has, to force a full copy.)
 */
export function copyChanged(fb, prev, data) {
    let n = 0
    for (let i = 0; i < fb.length; i++) {
        const v = fb[i]
        if (v !== prev[i]) {
            prev[i] = v
            const o = i << 2
            data[o] = v & 255
            data[o + 1] = (v >>> 8) & 255
            data[o + 2] = (v >>> 16) & 255
            data[o + 3] = v >>> 24
            n++
        }
    }
    return n
}

// ---------------------------------------------------------------- mode A: atlases for drawImage

/**
 * Atlas layout for n equal cells of w x h: a grid at most ~2048 px wide. Returns { cols, rows, width, height }.
 */
export function atlasLayout(n, w, h) {
    const cols = Math.max(1, Math.min(n, Math.floor(2048 / Math.max(1, w))))
    const rows = Math.max(1, Math.ceil(n / cols))
    return { cols: cols, rows: rows, width: cols * w, height: rows * h }
}

/**
 * Fill a CanvasImageData-like object { data } (RGBA bytes, width = layout.width) with the cells.
 * Only opaque pixels are written (a new image data is transparent black).
 */
export function fillAtlas(data, layout, cells, w, h) {
    for (let c = 0; c < cells.length; c++) {
        const px = cells[c]
        const ox = (c % layout.cols) * w, oy = Math.floor(c / layout.cols) * h
        for (let y = 0; y < h; y++) {
            let o = ((oy + y) * layout.width + ox) * 4
            let i = y * w
            for (let x = 0; x < w; x++, o += 4, i++) {
                const v = px[i]
                if (v === 0) continue
                data[o] = v & 255
                data[o + 1] = (v >>> 8) & 255
                data[o + 2] = (v >>> 16) & 255
                data[o + 3] = v >>> 24
            }
        }
    }
}
