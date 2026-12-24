// HPK1 v2 pack reader for LNS Browser's built-in game player.
//
// A pack is DATA only (tiles, sprites, levels, audio scores). No code from the pack ever runs: the
// engine (sim.mjs) and the renderer (GamePlayer.qml) are part of the browser.
//
// openPack(bytes) validates the whole pack once, the same checks as hpk_open() in the device's C
// reader (pipeline/c/hpk.h of the handheld project), plus hard caps on counts, sizes and dimensions
// so that hostile input is refused quickly and no loop runs on an attacker-chosen count. It never
// throws: the result is { ok: true, pack } or { ok: false, why }.
//
// Split packs (the handheld project's docs/PACK_FORMAT.md, "Split packs"): a game as an ART file
// (header flags 1: sprites, audio, start key) plus one LEVEL file per level (flags 2), fetched by name.
// openArt(bytes) reads an art file; openLevelFile(bytes, art, { key }) reads a level file and validates
// it against its art (sha256, every sprite and music index in range) and the key it was asked for.
// openPack refuses both kinds, as the device's reader does. world.mjs plays them.
//
// Pixels are decoded lazily (spriteFrame / tileImage) into Uint32Array RGBA (byte order R,G,B,A in
// memory, which is the little-endian 32-bit value A<<24 | B<<16 | G<<8 | R).
//
// Plain ES2016 for Qt's V4 engine: no BigInt, no optional chaining, no `??`, no class fields.

export const HPK_VERSION = 2
export const NONE = 0xFFFF
/** Split packs v3 (art that grows, PACK_FORMAT.md "Split packs v3"): a game file, art bundles that are only ever
 * added, and level files that import each picture by its picture hash instead of an index into one art file. */
export const HPK_VERSION_V3 = 3
export const FLAG_BUNDLE = 4
export const V3_CAPS = { gameImports: 1024, levelImports: 255, bundles: 64, artBytes: 2 * 1024 * 1024, gameEffects: 32, effectBytes: 4096,
    // Picture bytes hashed (or compared) while the art is put together, all bundles together. Pictures in a bundle
    // may share pixel data, so without this a 1 MB bundle could make the reader hash gigabytes (0.6.2).
    pictureBytes: 8 * 1024 * 1024 }
const PICTURES_TOO_MUCH = "the game's art bundles describe more than " + V3_CAPS.pictureBytes + " bytes of pictures (pictures may share pixel data, but not this much)"
/** AUDS kinds: 0 a song score, 1 a sound effect score (named audio/effects/<name>). */
export const AUD_SONG = 0, AUD_EFFECT = 1
const EFFECT_NAME_RE = /^audio\/effects\/[a-z0-9_.-]{1,64}$/
/** The picture hash's tag (its canonical bytes start with it). */
export const PICTURE_TAG = "HPKP2"

export const ENT_SPAWN = 0, ENT_GOAL = 1, ENT_COIN = 2, ENT_ENEMY = 3, ENT_PLATFORM = 4, ENT_HAZARD = 5, ENT_COLLECTIBLE = 6, ENT_EXIT = 7, ENT_ENTRY = 8, ENT_LIFE = 9, ENT_GROW = 10, ENT_POWER = 11
/** Power-up kinds (entity a): 1 superjump .. 7 shield (hpk.h HPK_POWER_KINDS is one past the last). */
export const POWER_KINDS = 8
export const WEATHERS = ["none", "rain", "snow", "fog", "ash"]
export const OBJECTIVES = ["reach_goal", "collect_all", "defeat_all", "reach_score"]

// Hard caps (stricter than hpk.h where hpk.h has none). Real packs are far below every one.
export const LIMITS = {
    maxBytes: 16 * 1024 * 1024,   // whole pack
    maxSections: 32,
    maxPalettes: 8192,
    maxTilesets: 64,
    maxSprites: 4096,
    maxLevels: 32,                // HSIM_MAX_LEVELS
    maxAudio: 1024,
    maxMeta: 16,
    maxLicenses: 256,
    maxString: 1024,              // a string must end (NUL) within this many bytes
    maxTileDim: 64,
    maxFrameDim: 1024,
    maxFrames: 4096,
    maxSpritePixels: 4 * 1024 * 1024, // frame_w * frame_h * frame_count of one sprite set
    maxLevelWidth: 1024,          // tiles (validateLevel in level.ts)
    maxLevelHeight: 256,
    maxCellsTotal: 1 << 20,       // width*height summed over all levels (layer records may alias)
    maxEntities: 1024,            // HSIM_MAX_ENTITIES
    maxPlayerBox: 256,            // physics box_w / box_h (they bound the collision loops)
    maxPlayerBoxOffset: 1024,     // |box_x|, |box_y|
    maxLooks: 64,                 // PLYR characters
    maxPowerRows: 8,              // PLYR strip rows per character
    maxPhysics: 65535,            // every physics value but the player box (Q8 speeds, forces, frame counts)
    maxLevelFileBytes: 512 * 1024 // one level file of a split pack
}

export const FLAG_ART = 1, FLAG_LEVEL = 2
/** Level keys of a split game: they are file names (levels/<key>.hpk). */
export const KEY_RE = /^[a-z0-9][a-z0-9-]{0,62}$/
export function isGameKey(k) { return typeof k === "string" && KEY_RE.test(k) }

const TAGS = ["STRS", "PALS", "TILS", "SPRS", "LVLS", "AUDS", "META", "LNKS", "PLYR", "IMPT"]
const S_STRS = 0, S_PALS = 1, S_TILS = 2, S_SPRS = 3, S_LVLS = 4, S_AUDS = 5, S_META = 6, S_LNKS = 7, S_PLYR = 8, S_IMPT = 9
const REC_SIZE = [0, 4, 24, 32, 136, 16, 24, 8, 8, 4]
const MAX_COUNT = [0, LIMITS.maxPalettes, LIMITS.maxTilesets, LIMITS.maxSprites, LIMITS.maxLevels, LIMITS.maxAudio, LIMITS.maxMeta, 1, 1, 1]
// split files: the section counts each kind must have (-1 = any, -2 = 0 or 1, -3 = at least 1)
const SPLIT_COUNTS = {
    art: [-1, -1, 0, -1, 0, -1, 1, 1, 1],
    level: [-1, 1, 1, 0, 1, 0, 1, 1, 0],
    game3: [-1, 0, 0, 0, 0, -1, 1, 1, 1, 1], // AUDS: its sound effects (checked below: at most 32, all kind 1)
    bundle: [-1, -3, 0, -3, 0, 0, 1, 0, 0, 0],
    level3: [-1, 1, 1, 0, 1, -2, 1, 1, 0, 1]
}
const V3_MODES = { game3: true, bundle: true, level3: true }
const KIND_NAMES = { pack: "pack", art: "art", level: "level", game3: "game", bundle: "art bundle", level3: "level" }

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

function fail(why) { return { ok: false, why: String(why) } }

/** Bytes as a Uint8Array (accepts Uint8Array, ArrayBuffer, or a typed-array view); null if neither. */
export function asBytes(input) {
    if (input instanceof Uint8Array) return input
    if (input instanceof ArrayBuffer) return new Uint8Array(input)
    if (input && input.buffer instanceof ArrayBuffer && typeof input.byteOffset === "number" && typeof input.byteLength === "number")
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    return null
}

/** The header's version (2 or 3 for the files this player reads), or -1 when the bytes are not HPK1. */
export function fileVersion(input) {
    const b = asBytes(input)
    if (!b || b.length < 16 || b[0] !== 0x48 || b[1] !== 0x50 || b[2] !== 0x4B || b[3] !== 0x31) return -1
    return b[4] | (b[5] << 8)
}

/** True when the bytes start with the HPK1 magic (cheap sniff before a full openPack). */
export function looksLikePack(input) {
    const b = asBytes(input)
    return !!b && b.length >= 4 && b[0] === 0x48 && b[1] === 0x50 && b[2] === 0x4B && b[3] === 0x31
}

function makeReader(b) {
    return {
        u8: function(o) { return b[o] },
        u16: function(o) { return b[o] | (b[o + 1] << 8) },
        i16: function(o) { return ((b[o] | (b[o + 1] << 8)) << 16) >> 16 },
        u32: function(o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 },
        i32: function(o) { return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24) }
    }
}

/** UTF-8 bytes [start, end) to a JS string (invalid sequences become U+FFFD). */
export function utf8(b, start, end) {
    let out = ""
    let i = start
    while (i < end) {
        const c = b[i]
        if (c < 0x80) { out += String.fromCharCode(c); i += 1; continue }
        let n = 0, cp = 0
        if (c >= 0xC2 && c <= 0xDF) { n = 1; cp = c & 0x1F }
        else if (c >= 0xE0 && c <= 0xEF) { n = 2; cp = c & 0x0F }
        else if (c >= 0xF0 && c <= 0xF4) { n = 3; cp = c & 0x07 }
        else { out += "\uFFFD"; i += 1; continue }
        if (i + n >= end) { out += "\uFFFD"; i += 1; continue } // truncated sequence
        let okSeq = true
        for (let k = 1; k <= n; k++) {
            const cc = b[i + k]
            if ((cc & 0xC0) !== 0x80) { okSeq = false; break }
            cp = (cp << 6) | (cc & 0x3F)
        }
        if (!okSeq || (n === 2 && cp < 0x800) || (n === 3 && (cp < 0x10000 || cp > 0x10FFFF)) || (cp >= 0xD800 && cp <= 0xDFFF)) {
            out += "\uFFFD"; i += 1; continue
        }
        if (cp >= 0x10000) {
            cp -= 0x10000
            out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF))
        } else out += String.fromCharCode(cp)
        i += n + 1
    }
    return out
}

/** Bytes per image: (w*h*bpp + 7) >> 3, in doubles (no 32-bit wrap). */
function imageBytes(w, h, bpp) { return Math.floor((w * h * bpp + 7) / 8) }

/**
 * Validate and index an HPK1 v2 pack. Returns { ok: true, pack } or { ok: false, why }.
 * Never throws; every offset/size/count is checked before it is used.
 */
export function openPack(input) { return guarded("pack", input, "pack", null) }

/** An art file of a split game: { ok: true, art } (pack-shaped: sprites, palettes, audio, meta, startKey, sha256) or { ok: false, why }. */
export function openArt(input) { return guarded("art file", input, "art", null) }

/**
 * A level file of a split game, validated against `art` (openArt(...).art) and opts.key (the key it was
 * fetched as). { ok: true, file: { level, palette, tileset, exits, arrivals, meta, size, cells } } or { ok: false, why }.
 * file.level has openPack's level shape with tileset 0 (its own); sprite and music fields index the art.
 */
export function openLevelFile(input, art, opts) { return guarded("level file", input, art && art.v3 ? "level3" : "level", { art: art, key: opts && opts.key }) }

/**
 * The game file of a split v3 game: { ok: true, game: { bytes, size, sha256, startKey, gameId (32 hex), bundles
 * (sha256 hex, load order), imports, looksRaw (PLYR strips as IMPT indices), meta } } or { ok: false, why }.
 * assembleGame3(game, bundles) then makes the art object a split game plays from.
 */
export function openGame3(input) { return guarded("game file", input, "game3", null) }

function guarded(what, input, mode, ctx) {
    try {
        return parseUnsafe(input, mode, ctx)
    } catch (e) {
        return fail(what + " could not be read: " + (e && e.message ? e.message : String(e)))
    }
}

function parseUnsafe(input, mode, ctx) {
    if (!LITTLE_ENDIAN) return fail("big-endian host")
    const all = asBytes(input)
    if (!all) return fail("not bytes")
    if (all.length < 16) return fail("too short for a header")
    if (all.length > LIMITS.maxBytes) return fail((mode === "pack" ? "pack" : "file") + " larger than " + LIMITS.maxBytes + " bytes")
    const v3 = V3_MODES[mode] === true
    if ((mode === "level" || mode === "level3") && all.length > LIMITS.maxLevelFileBytes) return fail("level file larger than 512 KB (" + all.length + " bytes)")
    if (mode === "level" && (!ctx.art || !ctx.art.sha256)) return fail("no art file to check the level against")
    if (mode === "level3" && (!ctx.art || !ctx.art.v3 || !ctx.art.pictureIndex)) return fail("no game to check the level against")
    if (all[0] !== 0x48 || all[1] !== 0x50 || all[2] !== 0x4B || all[3] !== 0x31) return fail("bad magic (not HPK1)")
    const R0 = makeReader(all)
    const version = R0.u16(4)
    if (version !== (v3 ? HPK_VERSION_V3 : HPK_VERSION)) return fail("unsupported version " + version)
    const sectionCount = R0.u16(6)
    const fileSize = R0.u32(8)
    const flags = R0.u32(12)
    if (mode === "pack" && flags !== 0) return fail("part of a split game (header flags " + flags + ": 1 = art file, 2 = level file), not a bundled pack")
    if (mode === "art" && flags !== FLAG_ART) return fail("not the art file of a split game (header flags " + flags + ", want 1)")
    if (mode === "level" && flags !== FLAG_LEVEL) return fail("not a level file of a split game (header flags " + flags + ", want 2)")
    if (mode === "game3" && flags !== FLAG_ART) return fail("not the game file of a split game (header flags " + flags + ", want 1)")
    if (mode === "bundle" && flags !== FLAG_BUNDLE) return fail("not an art bundle (header flags " + flags + ", want 4)")
    if (mode === "level3" && flags !== FLAG_LEVEL) return fail("not a level file of a split game (header flags " + flags + ", want 2)")
    if (fileSize > all.length) return fail("file_size " + fileSize + " beyond the " + all.length + " bytes given")
    if (fileSize < 16) return fail("file_size too small")
    const b = fileSize === all.length ? all : all.subarray(0, fileSize)
    const size = fileSize
    const R = makeReader(b)
    const inb = function(off, len) { return off >= 0 && len >= 0 && off + len <= size }
    const split = mode !== "pack"

    if (sectionCount > LIMITS.maxSections) return fail("too many sections (" + sectionCount + ")")
    const nsec = v3 ? 10 : 9, lastSec = v3 ? S_IMPT : S_PLYR
    if (split && sectionCount !== nsec) return fail("a split file has " + nsec + " sections, not " + sectionCount)
    if (!inb(16, sectionCount * 16)) return fail("section table out of range")
    const sec = [null, null, null, null, null, null, null, null, null, null]
    for (let i = 0; i < sectionCount; i++) {
        const at = 16 + i * 16
        const off = R.u32(at + 4), len = R.u32(at + 8), count = R.u32(at + 12)
        if (!inb(off, len) || (off & 3)) return fail("section " + i + " out of range or misaligned")
        const tag = String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])
        const k = TAGS.indexOf(tag)
        if (split && k !== i) return fail("section " + i + " is " + JSON.stringify(tag) + ", want " + TAGS[i] + " (a split file's sections are " + TAGS.slice(0, nsec).join(" ") + ")")
        if (k >= 0 && (split || k !== S_LNKS) && (v3 || k !== S_IMPT)) sec[k] = { offset: off, size: len, count: count } // later entries win, as in hpk_open
    }
    for (let k = 0; k < (split ? nsec : 7); k++) if (!sec[k]) return fail("missing section " + TAGS[k])
    if (!sec[S_PLYR]) sec[S_PLYR] = { offset: 0, size: 0, count: 0 } // optional in a bundled pack
    if (split) {
        const want = SPLIT_COUNTS[mode], kn = KIND_NAMES[mode]
        for (let k = 1; k < nsec; k++) {
            const c = sec[k].count
            if (want[k] >= 0 && c !== want[k]) return fail("a " + kn + " file has " + want[k] + " " + TAGS[k] + ", not " + c)
            if (want[k] === -2 && c > 1) return fail("a " + kn + " file has at most 1 " + TAGS[k] + ", not " + c)
            if (want[k] === -3 && c < 1) return fail("a " + kn + " file has at least 1 " + TAGS[k])
        }
    }

    // Item offset tables: every fixed-size record wholly inside its section, 4-aligned.
    const items = [null, [], [], [], [], [], [], [], [], []]
    for (let k = S_PALS; k <= lastSec; k++) {
        if (k === S_LNKS && !split) continue
        const s = sec[k]
        if (s.count * 4 > s.size) return fail(TAGS[k] + " item table larger than its section")
        if (s.count > MAX_COUNT[k]) return fail(TAGS[k] + " count " + s.count + " above the cap " + MAX_COUNT[k])
        for (let i = 0; i < s.count; i++) {
            const o = R.u32(s.offset + 4 * i)
            if (o < s.offset || o + REC_SIZE[k] > s.offset + s.size || (o & 3)) return fail(TAGS[k] + " item " + i + " offset out of range")
            items[k].push(o)
        }
    }

    // Strings: inside STRS and NUL-terminated within LIMITS.maxString bytes (memoised: records may alias).
    const strs = sec[S_STRS]
    const strMemo = {}
    const strAt = function(off) {
        const key = "s" + off
        if (Object.prototype.hasOwnProperty.call(strMemo, key)) return strMemo[key]
        let res = null
        if (off >= strs.offset && off < strs.offset + strs.size) {
            const end = Math.min(strs.offset + strs.size, off + LIMITS.maxString)
            for (let p = off; p < end; p++) {
                if (b[p] === 0) { res = utf8(b, off, p); break }
            }
        }
        strMemo[key] = res
        return res
    }

    // IMPT (v3 game and level files): the pictures the file draws, each by its picture hash
    let imports = null
    if (mode === "game3" || mode === "level3") {
        const is = sec[S_IMPT], io = items[S_IMPT][0]
        if (io < is.offset + 4) return fail("IMPT item inside its offset table")
        const n = R.u32(io)
        const cap = mode === "game3" ? V3_CAPS.gameImports : V3_CAPS.levelImports
        if (n > cap) return fail("the " + KIND_NAMES[mode] + " file imports " + n + " pictures, more than " + cap)
        if (io + 4 + 36 * n > is.offset + is.size) return fail("IMPT entries run past their section")
        imports = []
        for (let i = 0; i < n; i++) {
            const at = io + 4 + 36 * i
            const nameOff = R.u32(at + 32)
            let name = null
            if (nameOff !== 0) {
                name = strAt(nameOff)
                if (name === null) return fail("IMPT " + i + " name is not a string")
            }
            imports.push({ hash: hexOf(b, at, 32), name: name })
        }
    }

    // PALS
    const palettes = []
    for (let i = 0; i < items[S_PALS].length; i++) {
        const o = items[S_PALS][i]
        const count = R.u16(o)
        if (count === 0 || count > 256 || !inb(o, 4 + 2 * count)) return fail("palette " + i + " bad count or out of range")
        palettes.push({ off: o, count: count, bytes: b })
    }
    const npal = palettes.length

    // TILS
    const tilesets = []
    for (let i = 0; i < items[S_TILS].length; i++) {
        const o = items[S_TILS][i]
        const t = {
            tileW: R.u16(o), tileH: R.u16(o + 2), count: R.u16(o + 4), palette: R.u16(o + 6),
            bpp: R.u8(o + 8), flagsOff: R.u32(o + 12), pixelsOff: R.u32(o + 16)
        }
        if ((t.bpp !== 4 && t.bpp !== 8) || t.palette >= npal) return fail("tileset " + i + " bad bpp or palette")
        if (t.tileW < 1 || t.tileH < 1 || t.tileW > LIMITS.maxTileDim || t.tileH > LIMITS.maxTileDim) return fail("tileset " + i + " tile size " + t.tileW + "x" + t.tileH + " out of range")
        if (!inb(t.flagsOff, t.count) || !inb(t.pixelsOff, t.count * imageBytes(t.tileW, t.tileH, t.bpp))) return fail("tileset " + i + " data out of range")
        if (t.bpp === 4 && palettes[t.palette].count > 16) return fail("tileset " + i + " 4 bpp with more than 16 colours")
        t.tileBytes = imageBytes(t.tileW, t.tileH, t.bpp)
        t.flags = b.subarray(t.flagsOff, t.flagsOff + t.count)
        t.bytes = b
        tilesets.push(t)
    }

    // SPRS
    const sprites = []
    // an art bundle spends the game's picture budget as it is read (ctx.pictureBudget: what the bundles before it
    // left), so a bundle of many records over shared pixel data is refused before their frame lists are built
    const budget = (mode === "bundle" && ctx && typeof ctx.pictureBudget === "number") ? ctx.pictureBudget : -1
    let pictures = 0
    for (let i = 0; i < items[S_SPRS].length; i++) {
        const o = items[S_SPRS][i]
        const s = {
            nameOff: R.u32(o), frameW: R.u16(o + 4), frameH: R.u16(o + 6), frames: R.u16(o + 8), palette: R.u16(o + 10),
            bpp: R.u8(o + 12), flags: R.u8(o + 13), boxX: R.i16(o + 16), boxY: R.i16(o + 18), boxW: R.u16(o + 20), boxH: R.u16(o + 22),
            durationsOff: R.u32(o + 24), pixelsOff: R.u32(o + 28)
        }
        if ((s.bpp !== 4 && s.bpp !== 8) || s.palette >= npal || !s.frames) return fail("sprite " + i + " bad bpp, palette or frame count")
        s.name = strAt(s.nameOff)
        if (s.name === null) return fail("sprite " + i + " name is not a string")
        if ((s.durationsOff & 1) || !inb(s.durationsOff, 2 * s.frames) || !inb(s.pixelsOff, s.frames * imageBytes(s.frameW, s.frameH, s.bpp))) return fail("sprite " + i + " data out of range")
        if (s.bpp === 4 && palettes[s.palette].count > 16) return fail("sprite " + i + " 4 bpp with more than 16 colours")
        if (s.frameW < 1 || s.frameH < 1 || s.frameW > LIMITS.maxFrameDim || s.frameH > LIMITS.maxFrameDim || s.frames > LIMITS.maxFrames
            || s.frameW * s.frameH * s.frames > LIMITS.maxSpritePixels) return fail("sprite " + i + " dimensions out of range")
        s.frameBytes = imageBytes(s.frameW, s.frameH, s.bpp)
        if (budget >= 0) {
            pictures += pictureSize(s)
            if (pictures > budget) return fail(PICTURES_TOO_MUCH)
        }
        s.loop = (s.flags & 1) === 1
        s.bytes = b
        s.durations = []
        for (let f = 0; f < s.frames; f++) s.durations.push(R.u16(s.durationsOff + 2 * f))
        sprites.push(s)
    }
    // a level file's sprite and music fields index its art file (v2) or its own IMPT and AUDS (v3)
    const nspr = mode === "level" ? ctx.art.sprites.length : mode === "level3" ? imports.length : sprites.length

    // AUDS count is needed by the level checks
    const naud = mode === "level" ? ctx.art.audio.length : items[S_AUDS].length
    // player strips are always set (0xFFFF refused in v2 and v3 alike)
    const badPlayer = function(v) { return v >= nspr }

    // LVLS
    const levels = []
    const nlvl = items[S_LVLS].length
    let cellsTotal = 0
    for (let i = 0; i < nlvl; i++) {
        const o = items[S_LVLS][i]
        const L = {
            nameOff: R.u32(o), biomeOff: R.u32(o + 4), width: R.u16(o + 8), height: R.u16(o + 10),
            tileSize: R.u8(o + 12), weatherId: R.u8(o + 13), objective: R.u8(o + 14), flags: R.u8(o + 15),
            timeLimit: R.u16(o + 16), tileset: R.u16(o + 18), background: R.u16(o + 20), music: R.u16(o + 22),
            playerIdle: R.u16(o + 24), playerWalk: R.u16(o + 26), playerJump: R.u16(o + 28), entityCount: R.u16(o + 30),
            layersOff: [R.u32(o + 32), R.u32(o + 36), R.u32(o + 40)], entitiesOff: R.u32(o + 44), pointsOff: R.u32(o + 48),
            pointCount: R.u16(o + 52),
            scoreCoin: R.u16(o + 120), scoreStomp: R.u16(o + 122), scoreGoal: R.u16(o + 124), scorePerSecond: R.u16(o + 126),
            scoreTarget: R.u32(o + 128), keyOff: R.u32(o + 132)
        }
        const ph = []
        for (let k = 0; k < 16; k++) ph.push(R.i32(o + 56 + 4 * k))
        L.physics = {
            gravity: ph[0], jumpVelocity: ph[1], jumpCut: ph[2], maxRunSpeed: ph[3], runAccel: ph[4], friction: ph[5],
            airControl: ph[6], maxFallSpeed: ph[7], coyoteFrames: ph[8], jumpBufferFrames: ph[9], stompBounce: ph[10],
            playerBox: { x: ph[11], y: ph[12], w: ph[13], h: ph[14] }, airFriction: ph[15]
        }
        // caps beyond hpk.h: speeds, forces and frame counts are small non-negative numbers in any real level
        for (let k = 0; k < 16; k++) if (k < 11 || k === 15) { if (ph[k] < 0 || ph[k] > LIMITS.maxPhysics) return fail("level " + i + " physics value " + k + " out of range") }
        const cells = L.width * L.height
        if (L.tileset >= tilesets.length || (L.tileSize !== 16 && L.tileSize !== 32)) return fail("level " + i + " bad tileset or tile size")
        L.name = strAt(L.nameOff); L.biome = strAt(L.biomeOff); L.key = strAt(L.keyOff)
        if (L.name === null || L.biome === null || L.key === null) return fail("level " + i + " name, biome or key is not a string")
        if ((L.background !== NONE && L.background >= nspr) || (L.music !== NONE && L.music >= naud)) return fail("level " + i + " bad background or music" + (split ? " (index past the art file's " + nspr + " sprites / " + naud + " songs)" : ""))
        if (badPlayer(L.playerIdle) || badPlayer(L.playerWalk) || badPlayer(L.playerJump)) return fail("level " + i + " bad player sprite" + (split ? " (index past the " + (v3 ? "level's " + nspr + " imports" : "art file's " + nspr + " sprites") + ")" : ""))
        if (mode === "level" || mode === "level3") {
            if (!isGameKey(L.key)) return fail("level key " + JSON.stringify(L.key) + " is not a game key (" + KEY_RE.source + ")")
            if (L.key !== ctx.key) return fail("this is level " + JSON.stringify(L.key) + ", not the " + JSON.stringify(String(ctx.key)) + " that was asked for (wrong key)")
        }
        // caps beyond hpk.h
        if (L.width < 1 || L.height < 1 || L.width > LIMITS.maxLevelWidth || L.height > LIMITS.maxLevelHeight) return fail("level " + i + " size " + L.width + "x" + L.height + " out of range")
        cellsTotal += cells
        if (cellsTotal > LIMITS.maxCellsTotal) return fail("levels hold more than " + LIMITS.maxCellsTotal + " cells in all")
        if (L.entityCount > LIMITS.maxEntities) return fail("level " + i + " has more than " + LIMITS.maxEntities + " entities")
        const ts = tilesets[L.tileset]
        if (ts.tileW !== L.tileSize || ts.tileH !== L.tileSize) return fail("level " + i + " tileset tiles are not " + L.tileSize + " px")
        const pb = L.physics.playerBox
        if (pb.w < 1 || pb.h < 1 || pb.w > LIMITS.maxPlayerBox || pb.h > LIMITS.maxPlayerBox
            || Math.abs(pb.x) > LIMITS.maxPlayerBoxOffset || Math.abs(pb.y) > LIMITS.maxPlayerBoxOffset) return fail("level " + i + " player box out of range")
        if (L.weatherId >= WEATHERS.length) L.weather = "none"; else L.weather = WEATHERS[L.weatherId]
        // layers
        L.layers = []
        for (let k = 0; k < 3; k++) {
            const lo = L.layersOff[k]
            if (!inb(lo, cells * 2) || (lo & 1)) return fail("level " + i + " layer " + k + " out of range")
            const layer = new Uint16Array(cells)
            for (let c = 0; c < cells; c++) {
                const v = b[lo + 2 * c] | (b[lo + 2 * c + 1] << 8)
                if (v > ts.count) return fail("level " + i + " layer " + k + " references a missing tile")
                layer[c] = v
            }
            L.layers.push(layer)
        }
        if (!inb(L.entitiesOff, L.entityCount * 24) || !inb(L.pointsOff, 4 * L.pointCount) || (L.entitiesOff & 3) || (L.pointsOff & 1)) return fail("level " + i + " entities or points out of range")
        L.entities = []
        for (let k = 0; k < L.entityCount; k++) {
            const e = L.entitiesOff + 24 * k
            const ent = {
                type: R.u8(e), flags: R.u8(e + 1), sprite: R.u16(e + 2), x: R.i16(e + 4), y: R.i16(e + 6),
                bx: R.i16(e + 8), by: R.i16(e + 10), bw: R.u16(e + 12), bh: R.u16(e + 14),
                a: R.i16(e + 16), b: R.i16(e + 18), speed: R.i16(e + 20), sprite2: R.u16(e + 22)
            }
            if (ent.type > ENT_POWER) return fail("level " + i + " entity " + k + " unknown type")
            if (ent.type === ENT_POWER && (ent.a < 1 || ent.a >= POWER_KINDS || ent.b < 0)) return fail("level " + i + " entity " + k + " power-up kind " + ent.a + " or frames " + ent.b + " out of range")
            if ((ent.sprite !== NONE && ent.sprite >= nspr) || (ent.sprite2 !== NONE && ent.sprite2 >= nspr)) return fail("level " + i + " entity " + k + " bad sprite" + (split ? " (index past the art file's " + nspr + " sprites)" : ""))
            if (ent.type === ENT_PLATFORM && (ent.a < 0 || ent.b < 0 || ent.a + ent.b > L.pointCount)) return fail("level " + i + " entity " + k + " platform path out of range")
            if (mode === "pack" && ent.type === ENT_EXIT && (ent.a < -1 || ent.a >= nlvl)) return fail("level " + i + " entity " + k + " exit to a missing level")
            if ((mode === "level" || mode === "level3") && ent.type === ENT_EXIT && (ent.a !== -1 || ent.b !== -1)) return fail("exit entity " + k + " carries a level index (a " + ent.a + ", b " + ent.b + "); a level file links exits by name only (LNKS)")
            L.entities.push(ent)
        }
        L.points = []
        for (let k = 0; k < 2 * L.pointCount; k++) L.points.push(R.i16(L.pointsOff + 2 * k))
        levels.push(L)
    }
    // exits must land on a spawn or entry inside their target level
    for (let i = 0; i < levels.length; i++) {
        const ents = levels[i].entities
        for (let k = 0; k < ents.length; k++) {
            const e = ents[k]
            if (e.type !== ENT_EXIT || e.a < 0 || e.b < 0) continue
            const t = levels[e.a]
            if (e.b >= t.entities.length) return fail("level " + i + " exit " + k + " arrives at a missing entity")
            const tt = t.entities[e.b].type
            if (tt !== ENT_SPAWN && tt !== ENT_ENTRY) return fail("level " + i + " exit " + k + " arrives at an entity that is not a spawn or entry")
        }
    }

    // v3 level: every import must be one of the game's pictures; art fields then index the game's sprite list
    if (mode === "level3") {
        const map = []
        for (let i = 0; i < imports.length; i++) {
            const gi = ctx.art.pictureIndex[imports[i].hash]
            if (gi === undefined) return fail("needs a picture this game doesn't have: " + shownImport(imports[i]))
            map.push(gi)
        }
        const m = function(v) { return v === NONE ? NONE : map[v] }
        const L = levels[0]
        L.background = m(L.background); L.playerIdle = m(L.playerIdle); L.playerWalk = m(L.playerWalk); L.playerJump = m(L.playerJump)
        for (let k = 0; k < L.entities.length; k++) { L.entities[k].sprite = m(L.entities[k].sprite); L.entities[k].sprite2 = m(L.entities[k].sprite2) }
        // L.music stays an index into the level's own AUDS; it becomes L.song once AUDS is read (below)
    }

    // PLYR (optional): the game's characters (hpk.h hpk_looks): u16 look_count, power_count, default_look, reserved,
    // then per look u32 name + u16 strips[power_count][3], stride (4 + 6 * power_count + 3) & ~3.
    let looks = null
    if (items[S_PLYR].length) {
        const ps = sec[S_PLYR], o = items[S_PLYR][0]
        if (o < ps.offset + 4) return fail("PLYR item inside its offset table")
        const lookCount = R.u16(o), powerCount = R.u16(o + 2), defaultLook = R.u16(o + 4)
        if (!lookCount || !powerCount || defaultLook >= lookCount) return fail("PLYR counts or default look out of range")
        if (lookCount > LIMITS.maxLooks || powerCount > LIMITS.maxPowerRows) return fail("PLYR has more than " + LIMITS.maxLooks + " looks or " + LIMITS.maxPowerRows + " power rows")
        const stride = (4 + 6 * powerCount + 3) & ~3
        if (o + 8 + stride * lookCount > ps.offset + ps.size) return fail("PLYR looks run past their section")
        const list = []
        for (let i = 0; i < lookCount; i++) {
            const c = o + 8 + i * stride
            const name = strAt(R.u32(c))
            if (name === null) return fail("PLYR look " + i + " name is not a string")
            const rows = []
            for (let r = 0; r < powerCount; r++) {
                const st = [R.u16(c + 4 + 6 * r), R.u16(c + 6 + 6 * r), R.u16(c + 8 + 6 * r)]
                const nst = mode === "game3" ? imports.length : sprites.length
                for (let k = 0; k < 3; k++) if (st[k] >= nst) return fail("PLYR look " + i + " strip past the " + nst + (mode === "game3" ? " imports" : " sprites"))
                rows.push(st)
            }
            list.push({ name: name, rows: rows })
        }
        looks = { defaultLook: defaultLook, powerCount: powerCount, list: list }
    }

    // AUDS: song and effect scores (score.mjs reads them; nothing here runs them)
    const audio = []
    for (let i = 0; i < items[S_AUDS].length; i++) {
        const o = items[S_AUDS][i]
        const a = { nameOff: R.u32(o), dataOff: R.u32(o + 4), size: R.u32(o + 8), kind: R.u16(o + 12) }
        a.name = strAt(a.nameOff)
        if (a.name === null || !inb(a.dataOff, a.size)) return fail("audio " + i + " out of range")
        a.data = b.subarray(a.dataOff, a.dataOff + a.size)
        audio.push(a)
    }
    if (mode === "game3") { // a v3 game file's AUDS holds its sound effects only
        if (audio.length > V3_CAPS.gameEffects) return fail("a game file has " + audio.length + " sounds, more than " + V3_CAPS.gameEffects)
        for (let i = 0; i < audio.length; i++) {
            if (audio[i].kind !== AUD_EFFECT) return fail("a game file's sound " + i + " is kind " + audio[i].kind + "; a game file holds sound effects (kind 1) only")
            if (audio[i].size > V3_CAPS.effectBytes) return fail("sound effect " + i + " is larger than " + V3_CAPS.effectBytes + " bytes")
            if (!EFFECT_NAME_RE.test(audio[i].name)) return fail("sound effect " + i + " is named " + JSON.stringify(audio[i].name).slice(0, 80) + ", not audio/effects/<a-z 0-9 _ . ->")
        }
    }
    if (mode === "level3") { // a v3 level carries its own song
        const Ls = levels[0]
        Ls.song = Ls.music !== NONE ? audio[Ls.music] : null
        Ls.music = NONE
    }

    // META (item 0, if any)
    let meta = null
    if (items[S_META].length) {
        const o = items[S_META][0]
        const m = {
            name: strAt(R.u32(o)), author: strAt(R.u32(o + 4)), created: strAt(R.u32(o + 8)), generator: strAt(R.u32(o + 12)),
            licenseCount: R.u32(o + 16), licensesOff: R.u32(o + 20), licenses: []
        }
        if (m.name === null || m.author === null || m.created === null || m.generator === null) return fail("META strings out of range")
        if ((m.licensesOff & 3) || !inb(m.licensesOff, 4 * m.licenseCount)) return fail("META licenses out of range")
        if (m.licenseCount > LIMITS.maxLicenses) return fail("META has more than " + LIMITS.maxLicenses + " licenses")
        for (let i = 0; i < m.licenseCount; i++) {
            const s = strAt(R.u32(m.licensesOff + 4 * i))
            if (s === null) return fail("META license " + i + " is not a string")
            m.licenses.push(s)
        }
        meta = m
    }

    if (mode === "pack") {
        return {
            ok: true,
            pack: {
                bytes: b, size: size, version: version,
                palettes: palettes, tilesets: tilesets, sprites: sprites, levels: levels, audio: audio, meta: meta, looks: looks,
                _pal: []
            }
        }
    }

    if (mode === "bundle") return { ok: true, bundle: { bytes: b, size: size, palettes: palettes, sprites: sprites, meta: meta } }

    // LNKS (split files): one record, its tables inside the section
    const ls = sec[S_LNKS], lo = items[S_LNKS][0]
    const inLnks = function(off, len) { return off >= ls.offset && len >= 0 && off + len <= ls.offset + ls.size && (off & 3) === 0 }
    const kind = R.u32(lo)
    if (mode === "game3") {
        if (kind !== 1) return fail("LNKS record kind " + kind + ", a game file has kind 1")
        if (!inLnks(lo, 32)) return fail("LNKS game record out of range")
        const startKey = strAt(R.u32(lo + 4))
        if (startKey === null) return fail("LNKS start key is not a string")
        if (!isGameKey(startKey)) return fail("start key " + JSON.stringify(startKey) + " is not a game key (" + KEY_RE.source + ")")
        const nb = R.u32(lo + 24), bo = R.u32(lo + 28)
        if (nb > V3_CAPS.bundles) return fail("the game lists " + nb + " art bundles, more than " + V3_CAPS.bundles)
        if (!inLnks(bo, 32 * nb)) return fail("LNKS bundle list out of range (" + nb + " bundles)")
        const bundles = [], seenB = {}
        for (let k = 0; k < nb; k++) {
            const h = hexOf(b, bo + 32 * k, 32)
            if (seenB[h]) return fail("art bundle " + h.slice(0, 16) + " is listed twice")
            seenB[h] = true
            bundles.push(h)
        }
        if (!looks) return fail("a game file has the characters (PLYR)")
        return {
            ok: true,
            game: {
                bytes: b, size: size, version: version, flags: flags, sha256: sha256Hex(b), startKey: startKey,
                gameId: hexOf(b, lo + 8, 16), bundles: bundles, imports: imports, looksRaw: looks, meta: meta, audio: audio
            }
        }
    }
    if (mode === "art") {
        if (kind !== 1) return fail("LNKS record kind " + kind + ", an art file has kind 1")
        const startKey = strAt(R.u32(lo + 4))
        if (startKey === null) return fail("LNKS start key is not a string")
        if (!isGameKey(startKey)) return fail("start key " + JSON.stringify(startKey) + " is not a game key (" + KEY_RE.source + ")")
        return {
            ok: true,
            art: {
                bytes: b, size: size, version: version, flags: flags, sha256: sha256Hex(b), startKey: startKey,
                palettes: palettes, tilesets: tilesets, sprites: sprites, levels: levels, audio: audio, meta: meta, looks: looks,
                _pal: []
            }
        }
    }
    if (kind !== 2) return fail("LNKS record kind " + kind + ", a level file has kind 2")
    let tbl = 36 // v2: kind, art sha256 (pin), then the tables; v3: kind, then the tables (no art pin)
    if (mode === "level3") {
        if (!inLnks(lo, 20)) return fail("LNKS level record out of range")
        tbl = 4
    } else {
        if (!inLnks(lo, 52)) return fail("LNKS level record out of range")
        const artSha = hexOf(b, lo + 4, 32)
        if (artSha !== ctx.art.sha256) return fail("made for another art file (its art sha256 " + artSha.slice(0, 16) + "…, this game's " + ctx.art.sha256.slice(0, 16) + "…)")
    }
    const L0 = levels[0], nent = L0.entities.length
    const exitCount = R.u32(lo + tbl), exitsOff = R.u32(lo + tbl + 4), arrivalCount = R.u32(lo + tbl + 8), arrivalsOff = R.u32(lo + tbl + 12)
    if (exitCount > nent || !inLnks(exitsOff, 12 * exitCount)) return fail("LNKS exit table out of range (" + exitCount + " exits)")
    if (arrivalCount > nent || !inLnks(arrivalsOff, 8 * arrivalCount)) return fail("LNKS arrival table out of range (" + arrivalCount + " arrivals)")
    const exits = [], exitSeen = {}
    for (let k = 0; k < exitCount; k++) {
        const o = exitsOff + 12 * k
        const x = { entity: R.u16(o), to: strAt(R.u32(o + 4)), arrival: strAt(R.u32(o + 8)) }
        if (x.entity >= nent || L0.entities[x.entity].type !== ENT_EXIT) return fail("LNKS exit " + k + " names entity " + x.entity + ", which is not an exit")
        if (exitSeen["e" + x.entity]) return fail("LNKS exit " + k + ": entity " + x.entity + " is linked twice")
        exitSeen["e" + x.entity] = true
        if (x.to === null || x.arrival === null) return fail("LNKS exit " + k + " key or arrival name is not a string")
        exits.push(x)
    }
    const arrivals = Object.create(null)
    for (let k = 0; k < arrivalCount; k++) {
        const o = arrivalsOff + 8 * k
        const e = R.u16(o), name = strAt(R.u32(o + 4))
        if (e >= nent || (L0.entities[e].type !== ENT_SPAWN && L0.entities[e].type !== ENT_ENTRY)) return fail("LNKS arrival " + k + " names entity " + e + ", which is not a spawn or entry")
        if (name === null) return fail("LNKS arrival " + k + " name is not a string")
        if (Object.prototype.hasOwnProperty.call(arrivals, name)) return fail("LNKS arrival name " + JSON.stringify(name) + " appears twice")
        arrivals[name] = e
    }
    return {
        ok: true,
        file: {
            bytes: b, size: size, level: L0, palette: palettes[0], tileset: tilesets[0],
            exits: exits, arrivals: arrivals, meta: meta, cells: cellsTotal, entities: nent
        }
    }
}

/** The pack's sound effects by short name (audio/effects/sfx_coin -> "sfx_coin"): { name: score bytes }. First wins. */
export function effectScores(pack) {
    const out = {}
    const list = pack && pack.audio ? pack.audio : []
    for (let i = 0; i < list.length; i++) {
        const a = list[i]
        if (a.kind !== AUD_EFFECT || !a.data || typeof a.name !== "string") continue
        const short = a.name.slice(a.name.lastIndexOf("/") + 1)
        if (short && !Object.prototype.hasOwnProperty.call(out, short)) out[short] = a.data
    }
    return out
}

/** A level's song score bytes (AUDS kind 0), or null: a v3 level carries its own; others index the pack's audio. */
export function levelSong(pack, L) {
    if (!L) return null
    const a = L.song ? L.song : (L.music !== NONE && pack && pack.audio ? pack.audio[L.music] : null)
    return a && a.kind === 0 && a.data ? a.data : null
}

function hexOf(b, off, n) {
    let h = ""
    for (let k = 0; k < n; k++) h += (b[off + k] < 16 ? "0" : "") + b[off + k].toString(16)
    return h
}

/** An import's name for a message: at most 80 characters, no control or direction characters (it comes from the file). */
function shownImport(imp) {
    if (imp.name === null) return "picture " + imp.hash.slice(0, 16) + "…"
    let out = ""
    for (let i = 0; i < imp.name.length && out.length < 80; i++) {
        const c = imp.name.charCodeAt(i)
        if (c < 32 || (c >= 0x7F && c < 0xA0) || c === 0x200E || c === 0x200F || (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069)) continue
        out += imp.name.charAt(i)
    }
    return out || ("picture " + imp.hash.slice(0, 16) + "…")
}

// ---------------------------------------------------------------- split v3: picture hash, assembling the art

/**
 * The canonical bytes of one sprite set (PACK_FORMAT.md "Picture hash"): what decides what is drawn, nothing that
 * depends on the file it sits in (no name, offsets or palette index). Little-endian, no padding:
 *   tag, frame_w u16, frame_h u16, frame_count u16, bpp u8, flags u8, box_x i16, box_y i16, box_w u16, box_h u16,
 *   durations u16[frame_count], palette_count u16 (clamped to 1 << bpp), palette RGB565 u16[1 << bpp] (entry 0 and
 *   entries past the count are 0: those indices draw transparent), pixels.
 */
export function pictureBytes(s, palettes) {
    const p = palettes[s.palette], pb = p.bytes
    const nent = 1 << s.bpp, pix = s.frames * s.frameBytes
    const out = new Uint8Array(PICTURE_TAG.length + 16 + 2 * s.frames + 2 + 2 * nent + pix)
    let o = 0
    const u8 = function(v) { out[o++] = v & 255 }
    const u16 = function(v) { out[o++] = v & 255; out[o++] = (v >> 8) & 255 }
    for (let i = 0; i < PICTURE_TAG.length; i++) u8(PICTURE_TAG.charCodeAt(i))
    u16(s.frameW); u16(s.frameH); u16(s.frames); u8(s.bpp); u8(s.flags)
    u16(s.boxX); u16(s.boxY); u16(s.boxW); u16(s.boxH)
    for (let f = 0; f < s.frames; f++) u16(s.durations[f])
    u16(Math.min(p.count, nent))
    for (let i = 0; i < nent; i++) u16(i > 0 && i < p.count ? (pb[p.off + 4 + 2 * i] | (pb[p.off + 5 + 2 * i] << 8)) : 0)
    out.set(s.bytes.subarray(s.pixelsOff, s.pixelsOff + pix), o)
    return out
}
export function pictureHash(s, palettes) { return sha256Hex(pictureBytes(s, palettes)) }
/** The length pictureBytes(s, ...) will have, without building it. */
function pictureSize(s) { return PICTURE_TAG.length + 16 + 2 * s.frames + 2 + 2 * (1 << s.bpp) + s.frames * s.frameBytes }

function sameBytes(a, c) {
    if (a.length !== c.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== c[i]) return false
    return true
}

/**
 * Split v3: the game file (openGame3(...).game) and its bundles' bytes, in the game record's order, as the art
 * object world.mjs and art.mjs play from: sprites = every distinct picture (a hash seen twice must be the same
 * picture; the first wins), palettes = the bundles' palettes, looks = the characters resolved to sprite indices,
 * pictureIndex: picture hash -> sprite index (level files resolve their imports through it).
 * Refuses: a bundle that does not match its sha256, more than V3_CAPS.artBytes in the game file and bundles
 * (checked as each bundle is added, before hashing it), a picture the characters need that no bundle holds.
 * { ok: true, art } or { ok: false, why }.
 */
export function assembleGame3(game, bundleBytes) {
    try {
        return assembleUnsafe(game, bundleBytes)
    } catch (e) {
        return fail("the game's art could not be read: " + (e && e.message ? e.message : String(e)))
    }
}

function assembleUnsafe(game, list) {
    if (!game || !game.bundles || !list || list.length !== game.bundles.length) return fail("the game's art bundles are not all here")
    let total = game.size, hashed = 0
    const palettes = [], sprites = [], index = Object.create(null)
    const spend = function(n) {
        hashed += n
        return hashed <= V3_CAPS.pictureBytes
    }
    const tooMuch = PICTURES_TOO_MUCH
    for (let i = 0; i < list.length; i++) {
        const sha = game.bundles[i], file = "art/" + sha.slice(0, 16) + ".hpk"
        const bytes = asBytes(list[i])
        if (!bytes) return fail(file + " is not bytes")
        total += bytes.length
        if (total > V3_CAPS.artBytes) return fail("the game file and its art bundles hold more than " + V3_CAPS.artBytes + " bytes")
        if (sha256Hex(bytes) !== sha) return fail(file + " does not match its sha256 in game.hpk")
        const r = guarded(file, bytes, "bundle", { pictureBudget: V3_CAPS.pictureBytes - hashed })
        if (!r.ok) return fail(file + ": " + r.why)
        const B = r.bundle, base = palettes.length
        if (base + B.palettes.length > LIMITS.maxPalettes) return fail("the game's art has more than " + LIMITS.maxPalettes + " palettes")
        for (let k = 0; k < B.palettes.length; k++) palettes.push(B.palettes[k])
        for (let k = 0; k < B.sprites.length; k++) {
            const s = B.sprites[k]
            if (!spend(pictureSize(s))) return fail(tooMuch)
            const canon = pictureBytes(s, B.palettes)
            const h = sha256Hex(canon)
            if (index[h] !== undefined) {
                if (!spend(pictureSize(sprites[index[h]]))) return fail(tooMuch)
                if (!sameBytes(pictureBytes(sprites[index[h]], palettes), canon)) return fail("picture " + h.slice(0, 16) + "… is two different pictures")
                continue // the first wins
            }
            if (sprites.length >= LIMITS.maxSprites) return fail("the game's art has more than " + LIMITS.maxSprites + " pictures")
            const c = Object.assign({}, s)
            c.palette = s.palette + base
            index[h] = sprites.length
            sprites.push(c)
        }
    }
    const chars = []
    for (let i = 0; i < game.imports.length; i++) {
        const gi = index[game.imports[i].hash]
        if (gi === undefined) return fail("game.hpk needs a picture its art bundles don't have: " + shownImport(game.imports[i]))
        chars.push(gi)
    }
    const L = game.looksRaw, list2 = []
    for (let i = 0; i < L.list.length; i++) {
        const rows = []
        for (let r = 0; r < L.list[i].rows.length; r++) {
            const st = L.list[i].rows[r]
            rows.push([chars[st[0]], chars[st[1]], chars[st[2]]])
        }
        list2.push({ name: L.list[i].name, rows: rows })
    }
    return {
        ok: true,
        art: {
            v3: true, bytes: game.bytes, size: total, version: game.version, flags: game.flags, sha256: game.sha256,
            gameId: game.gameId, startKey: game.startKey, bundles: game.bundles.slice(),
            palettes: palettes, tilesets: [], sprites: sprites, levels: [], audio: game.audio || [], meta: game.meta,
            looks: { defaultLook: L.defaultLook, powerCount: L.powerCount, list: list2 },
            pictureIndex: index, pictureBytesHashed: hashed, _pal: []
        }
    }
}

// ---------------------------------------------------------------- sha256 (FIPS 180-4), for art binding

const SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]

/** SHA-256 of bytes as 64 lowercase hex digits (blocks read in place; only the padded tail is copied). */
export function sha256Hex(input) {
    const bytes = asBytes(input)
    const len = bytes.length
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
    const w = new Int32Array(64)
    const block = function(src, off) {
        for (let i = 0; i < 16; i++) w[i] = (src[off + 4 * i] << 24) | (src[off + 4 * i + 1] << 16) | (src[off + 4 * i + 2] << 8) | src[off + 4 * i + 3]
        for (let i = 16; i < 64; i++) {
            const x = w[i - 15], y = w[i - 2]
            const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
            const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
        }
        let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7]
        for (let i = 0; i < 64; i++) {
            const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
            const t1 = (h + S1 + ((e & f) ^ (~e & g)) + SHA_K[i] + w[i]) | 0
            const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
            const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
            h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
        }
        H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0
        H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0
    }
    const full = len - (len % 64)
    for (let off = 0; off < full; off += 64) block(bytes, off)
    const tailLen = ((len % 64) + 9 + 63) & ~63
    const tail = new Uint8Array(tailLen)
    for (let i = full; i < len; i++) tail[i - full] = bytes[i]
    tail[len - full] = 0x80
    const hi = Math.floor(len / 0x20000000), lo = (len << 3) >>> 0
    tail[tailLen - 8] = hi >>> 24; tail[tailLen - 7] = (hi >>> 16) & 255; tail[tailLen - 6] = (hi >>> 8) & 255; tail[tailLen - 5] = hi & 255
    tail[tailLen - 4] = lo >>> 24; tail[tailLen - 3] = (lo >>> 16) & 255; tail[tailLen - 2] = (lo >>> 8) & 255; tail[tailLen - 1] = lo & 255
    for (let off = 0; off < tailLen; off += 64) block(tail, off)
    let hex = ""
    for (let i = 0; i < 8; i++) { const v = H[i] >>> 0; hex += ("00000000" + v.toString(16)).slice(-8) }
    return hex
}

// ---------------------------------------------------------------- pixels

/** RGB565 to packed RGBA (little-endian Uint32: A<<24 | B<<16 | G<<8 | R), same expansion as hpk_test.c. */
export function rgb565ToRgba(c) {
    const r = (c >> 11) & 31, g = (c >> 5) & 63, bl = c & 31
    const R8 = (r << 3) | (r >> 2), G8 = (g << 2) | (g >> 4), B8 = (bl << 3) | (bl >> 2)
    return ((255 << 24) | (B8 << 16) | (G8 << 8) | R8) >>> 0
}

/** Palette i as Uint32Array(256): index 0 and every index past the palette's count are transparent (0). */
export function paletteRgba(pack, i) {
    if (pack._pal[i]) return pack._pal[i]
    const p = pack.palettes[i]
    const out = new Uint32Array(256)
    const b = p.bytes || pack.bytes // a split game's palettes come from several files
    for (let k = 1; k < p.count; k++) {
        const o = p.off + 4 + 2 * k
        out[k] = rgb565ToRgba(b[o] | (b[o + 1] << 8))
    }
    pack._pal[i] = out
    return out
}

/** Palette indices of one image (4 bpp: even pixel in the HIGH nibble; pixels pack across rows). */
export function decodeIndices(bytes, off, w, h, bpp) {
    const n = w * h
    const out = new Uint8Array(n)
    if (bpp === 8) {
        for (let i = 0; i < n; i++) out[i] = bytes[off + i]
    } else {
        for (let i = 0; i < n; i++) {
            const v = bytes[off + (i >> 1)]
            out[i] = (i & 1) ? (v & 15) : (v >> 4)
        }
    }
    return out
}

function decodeRgba(pack, bytes, off, w, h, bpp, palette) {
    const pal = paletteRgba(pack, palette)
    const idx = decodeIndices(bytes || pack.bytes, off, w, h, bpp)
    const out = new Uint32Array(w * h)
    for (let i = 0; i < out.length; i++) out[i] = pal[idx[i]]
    return out
}

/** Frame f of sprite set si as { w, h, px: Uint32Array RGBA } (null if out of range). */
export function spriteFrame(pack, si, f) {
    const s = pack.sprites[si]
    if (!s || f < 0 || f >= s.frames) return null
    return { w: s.frameW, h: s.frameH, px: decodeRgba(pack, s.bytes, s.pixelsOff + f * s.frameBytes, s.frameW, s.frameH, s.bpp, s.palette) }
}

/** Tile k of tileset ti as { w, h, px: Uint32Array RGBA } (null if out of range). */
export function tileImage(pack, ti, k) {
    const t = pack.tilesets[ti]
    if (!t || k < 0 || k >= t.count) return null
    return { w: t.tileW, h: t.tileH, px: decodeRgba(pack, t.bytes, t.pixelsOff + k * t.tileBytes, t.tileW, t.tileH, t.bpp, t.palette) }
}

/** Mirror an RGBA image left to right. */
export function flipX(px, w, h) {
    const out = new Uint32Array(px.length)
    for (let y = 0; y < h; y++) {
        const r = y * w
        for (let x = 0; x < w; x++) out[r + x] = px[r + w - 1 - x]
    }
    return out
}

/** Sprite sets a level draws: background, the three player strips, entity sprites (unique, sorted). */
/** Every character strip in PLYR (all looks, all power rows), each once. */
export function playerSprites(pack) {
    const out = [], seen = {}
    const P = pack.looks
    if (!P) return out
    for (let i = 0; i < P.list.length; i++) for (let r = 0; r < P.list[i].rows.length; r++) for (let k = 0; k < 3; k++) {
        const si = P.list[i].rows[r][k]
        if (!seen[si]) { seen[si] = true; out.push(si) }
    }
    return out
}

/** The power-up kinds' default sprites, by name (index = kind; NONE when the pack does not hold it): the HUD icons. */
export const POWER_SPRITE_NAMES = ["", "items/decor/beach/pina-colada", "items/decor/lab/yellow-flask", "items/decor/iceland/blue-flask",
    "items/decor/subway/soda-can", "items/decor/1bit/tall-potion", "items/decor/iceland/thermos-flask", "items/decor/1bit/round-potion"]
export function powerSprites(pack) {
    if (pack._powerSprites) return pack._powerSprites
    const out = [NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE]
    for (let i = 0; i < pack.sprites.length; i++) {
        const k = POWER_SPRITE_NAMES.indexOf(pack.sprites[i].name)
        if (k > 0 && out[k] === NONE) out[k] = i
    }
    pack._powerSprites = out
    return out
}

export function levelSprites(pack, li) {
    const L = pack.levels[li]
    const seen = {}
    const out = []
    const add = function(si) { if (si !== NONE && si < pack.sprites.length && !seen[si]) { seen[si] = true; out.push(si) } }
    add(L.background); add(L.playerIdle); add(L.playerWalk); add(L.playerJump)
    const ps = playerSprites(pack)
    for (let k = 0; k < ps.length; k++) add(ps[k])
    const pw = powerSprites(pack)
    for (let k = 1; k < pw.length; k++) add(pw[k])
    for (let k = 0; k < L.entities.length; k++) { add(L.entities[k].sprite); add(L.entities[k].sprite2) }
    out.sort(function(a, c) { return a - c })
    return out
}
