// Logos Map's rules without a screen: coordinates, tiles in view, module replies, names and pins.
// Plain ES2016 for Qt's JS engine: no BigInt, no generators. Tested in tests/logic.test.mjs.

import { BOROUGHS, HOODS, CITIES } from "./areas.mjs"

export const CORE = "logos_map_core"
export const WORLD = 1073741824 // 2^30 units a side, y south
export const GEO_KEY = "geo"
export const MAX_ZOOM = 19

export function toWorld(lat, lon) {
    const r = Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180
    return { x: (lon + 180) / 360 * WORLD, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * WORLD }
}
export function toLatLon(x, y) {
    const n = Math.PI * (1 - 2 * y / WORLD)
    return { lat: Math.atan((Math.exp(n) - Math.exp(-n)) / 2) * 180 / Math.PI, lon: x / WORLD * 360 - 180 }
}
/** World units in one screen point at a zoom. */
export function unitAt(zoom) { return WORLD / 256 / Math.pow(2, zoom) }
/** The zoom that fits a box [x0, y0, x1, y1] in w by h points. */
export function fitZoom(box, w, h) {
    const u = Math.max((box[2] - box[0]) / Math.max(w, 1), (box[3] - box[1]) / Math.max(h, 1))
    return Math.max(2, Math.min(MAX_ZOOM, Math.log(WORLD / 256 / u) / Math.LN2))
}
/** Tiles covering the view, nearest the middle first: [{key, z, x, y}]. */
export function tilesIn(cx, cy, zoom, w, h, z) {
    const side = WORLD / Math.pow(2, z)
    const u = unitAt(zoom)
    const out = []
    const last = Math.pow(2, z) - 1
    const lo = function(v) { return Math.max(0, Math.floor(v / side)) }
    const hi = function(v) { return Math.min(last, Math.floor(v / side)) }
    for (let y = lo(cy - h / 2 * u); y <= hi(cy + h / 2 * u); y++)
        for (let x = lo(cx - w / 2 * u); x <= hi(cx + w / 2 * u); x++)
            out.push({ key: z + "/" + x + "/" + y, z: z, x: x, y: y, d: Math.pow((x + 0.5) * side - cx, 2) + Math.pow((y + 0.5) * side - cy, 2) })
    return out.sort(function(a, b) { return a.d - b.d })
}

// Marks that turn text around or hide in it are left out: they could disguise who or what it says.
function clean(t) { return String(t === null || t === undefined ? "" : t).replace(/[\u0000-\u0008\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim() }

/** A module's reply: {ok, value, error, missing}. Basecamp sometimes wraps the JSON in one more string. */
export function readReply(reply, who) {
    let r = reply
    for (let i = 0; i < 2 && typeof r === "string"; i++) { try { r = JSON.parse(r) } catch (e) { break } }
    if (r && typeof r === "object" && r.success !== undefined)
        return r.success ? { ok: true, value: r.value, error: "", missing: false } : { ok: false, value: null, error: clean(r.error) || "Something went wrong.", missing: false }
    const text = typeof reply === "string" ? reply : JSON.stringify(r || "")
    if (/not connected|not reachable|no such (module|method)|unknown (module|method)|method not found|module not found|not loaded|not installed/i.test(text))
        return { ok: false, value: null, error: who + " isn't installed.", missing: true }
    return { ok: false, value: null, error: who + " didn't answer. Try again.", missing: false }
}

/** The bare LNS name in what a person typed, or "" when it can't be one. */
export function nameIn(text) {
    const t = clean(text).replace(/[A-Z]/g, function(c) { return c.toLowerCase() }).replace(/^lns:/, "").replace(/^@/, "").replace(/\.lez$/, "")
    return /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?)?$/.test(t) ? t : ""
}
/** An lns:// address LNS Browser can open, with its path, or "". */
export function pageLink(url) {
    const m = /^lns:\/\/([a-z0-9.-]{1,65})(\/[A-Za-z0-9\/_.~%-]{0,200})?$/.exec(String(url || ""))
    return m && nameIn(m[1]) === m[1] ? "lns://" + m[1] + (m[2] || "") : ""
}
/** What to say after asking LNS Browser for a page: "" when it opened or the person said no. Basecamp answers with {ok, error}. */
export function pageAnswer(a, b, c) {
    const one = a !== null && typeof a === "object", e = (one ? a.ok : a) === true ? "" : String((one ? a.error : c) || "failed")
    return e === "" || e === "cancelled" ? "" : e === "unavailable" ? "Install LNS Browser to open pages." : e === "timeout" ? "LNS Browser didn't answer. Try again." : "The page couldn't be opened."
}
/** Text for a StyledText: every character plain, only lns:// addresses are links. */
export function linked(text) {
    const safe = function(t) { return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>") }
    const t = String(text || ""), find = /lns:\/\/[A-Za-z0-9.\/_~%-]+/g
    let out = "", from = 0, m
    while ((m = find.exec(t)) !== null) {
        const whole = m[0].replace(/[.\/-]+$/, ""), url = pageLink(whole)
        out += safe(t.slice(from, m.index)) + (url !== "" ? '<a href="' + url + '">' + whole + "</a>" : safe(whole))
        from = m.index + whole.length
    }
    return out + safe(t.slice(from))
}
/** What a `map.open` link from another app or a page asks to see: an LNS name, or a point "lat,lon". Only ever shown. */
export function asked(params) {
    const p = params && typeof params === "object" ? params : {}
    const name = typeof p.name === "string" ? nameIn(p.name.slice(0, 100)) : ""
    if (name !== "") return { name: name, at: "" }
    const g = typeof p.at === "string" ? readGeo(p.at.slice(0, 60)) : null
    return { name: "", at: g ? geoText(g.lat, g.lon) : "" }
}
/** The link that opens a name in Logos Map, for a page or a message. */
export function linkTo(name) { return "basecamp://intent/map.open?p=" + base64url(JSON.stringify({ name: name })) }
function base64url(ascii) {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    let out = ""
    for (let i = 0; i < ascii.length; i += 3) {
        const n = (ascii.charCodeAt(i) << 16) | ((ascii.charCodeAt(i + 1) || 0) << 8) | (ascii.charCodeAt(i + 2) || 0)
        const left = ascii.length - i
        out += A[n >> 18] + A[(n >> 12) & 63] + (left > 1 ? A[(n >> 6) & 63] : "") + (left > 2 ? A[n & 63] : "")
    }
    return out
}
/** The `geo` record for a point: "43.739200,7.428300" (about 10 cm). */
export function geoText(lat, lon) { return lat.toFixed(6) + "," + lon.toFixed(6) }
/** A point from a `geo` record, or from coordinates a person typed; null when it isn't one. */
export function readGeo(text) {
    const m = /^(?:geo:)?\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*(?:[;,?].*)?$/.exec(clean(text))
    if (!m) return null
    const lat = Number(m[1]), lon = Number(m[2])
    return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lat: lat, lon: lon } : null
}
/** One text entry of a resolved name, whichever shape Names gives (an object, or a list of pairs). */
export function textOf(record, key) {
    const t = record ? record.texts : null
    if (!t) return ""
    if (typeof t.length === "number" && typeof t !== "string") {
        for (let i = 0; i < t.length; i++) {
            const e = t[i]
            if (e && (e.key === key || e[0] === key)) return clean(e.value !== undefined ? e.value : e[1])
        }
        return ""
    }
    return clean(t[key])
}
/** What the panel shows of a resolved name. Everything in it was written by the name's holder. */
export function nameCard(name, record) {
    const g = readGeo(textOf(record, GEO_KEY))
    return { name: name, title: textOf(record, "display").slice(0, 60), about: textOf(record, "bio").slice(0, 280), lat: g ? g.lat : null, lon: g ? g.lon : null }
}

/** Saved pins, only well-formed ones, each name once. */
export function readPins(list) {
    const out = [], seen = {}
    // the person's own list, at most 1 MB of it: cutting it here would lose the rest at the next save
    for (let i = 0; list && i < list.length && out.length < 20000; i++) {
        const p = list[i] || {}
        const n = nameIn(p.name)
        if (n === "" || seen[n] || typeof p.lat !== "number" || typeof p.lon !== "number" || !readGeo(p.lat.toFixed(6) + "," + p.lon.toFixed(6))) continue
        seen[n] = true
        out.push({ name: n, title: clean(p.title).slice(0, 60), about: clean(p.about).slice(0, 280), lat: p.lat, lon: p.lon, kind: clean(p.kind).slice(0, 24), mine: p.mine === true })
    }
    return out
}
/** The pins with one added or moved; `mine` stays once set. */
export function withPin(pins, card, mine) {
    const old = pins.filter(function(p) { return p.name === card.name })[0]
    const rest = pins.filter(function(p) { return p.name !== card.name })
    return [{ name: card.name, title: card.title || "", about: card.about || "", lat: card.lat, lon: card.lon, kind: card.kind || (old && old.kind) || "", mine: !!mine || !!(old && old.mine) }].concat(rest)
}
export function withoutPin(pins, name) { return pins.filter(function(p) { return p.name !== name }) }

/** A Names Wallet request's state for the status line: {kind, text, over}. */
export function requestLine(name, r) {
    const s = r ? String(r.state) : ""
    if (s === "pending") return { kind: "waiting", text: "Approve it in Names Wallet.", over: false }
    if (s === "running" || s === "sent" || s === "approved") return { kind: "working", text: "Putting " + name + " on the map… A new name takes about 5 minutes.", over: false }
    if (s === "done") return { kind: "done", text: name + " is on the map.", over: true }
    if (s === "failed") return { kind: "problem", text: clean(r.error) || "Names Wallet couldn't do it.", over: true }
    if (s === "rejected" || s === "cancelled") return { kind: "", text: "You declined it. Nothing changed.", over: true }
    if (s === "expired") return { kind: "problem", text: "You didn't approve it within 10 minutes. Nothing was sent.", over: true }
    return { kind: "working", text: "Asking Names Wallet…", over: false }
}

/** The hashes of a request's calls that went through, though the request as a whole may have failed. */
export function sentOf(r) {
    const out = [], items = r && Array.isArray(r.items) ? r.items : []
    for (let i = 0; i < items.length; i++) {
        const tx = items[i] && items[i].state === "done" ? String(items[i].tx || "").toLowerCase().replace(/^0x/, "") : ""
        if (/^[0-9a-f]{64}$/.test(tx)) out.push(tx)
    }
    return out
}
/** What a failed request did before it stopped, or "". */
export function paidSoFar(r) {
    const n = sentOf(r).length
    return n === 0 ? "" : n + " of " + r.items.length + " steps went through before that and " + (n === 1 ? "is" : "are") + " paid for."
}
/** The line after a drop request ended without a place: a name that was registered on the way stays theirs. */
export function afterDrop(line, it) {
    if (!line.over || line.kind === "done" || !it || it.owned !== true) return line
    return { kind: line.kind || "waiting", text: line.text + " " + it.name + " is yours: press the button again to put it on the map.", over: true }
}
/** What the button on the drop page asks for, taken once: a name takes minutes to register, and its place must be the
 *  one from the press, whatever is clicked or typed meanwhile. `before` is the last one: a name it registered is still ours.
 *  {name, title, kind, x, y, lat, lon, owned}, or {problem}. */
export function dropForm(name, title, kind, spot, before) {
    const n = nameIn(name)
    if (n === "") return { problem: "Use letters a to z, numbers and hyphens, up to 32." }
    if (!spot) return { problem: "Click the map to put the marker where the name goes." }
    const at = toLatLon(spot.x, spot.y)
    return { name: n, title: String(title || ""), about: "", kind: kind || "other", x: Math.round(spot.x), y: Math.round(spot.y), lat: at.lat, lon: at.lon, owned: !!before && before.owned === true && before.name === n }
}

export function sizeText(m) {
    if (m.id === "world") return "Countries, cities, and streets shared on LEZ"
    if (m.here) return m.bytes < 1000000 ? Math.max(1, Math.round(m.bytes / 1000)) + " KB" : (m.bytes / 1000000).toFixed(1) + " MB"
    return m.mb + " MB download"
}
export function jobLine(j) {
    if (!j || !j.state) return { kind: "", text: "" }
    const pct = Math.floor(j.part * 100) + "%"
    if (j.state === "downloading") return { kind: "working", text: "Downloading " + j.title + "… " + pct }
    if (j.state === "building") return { kind: "working", text: "Making the map of " + j.title + "… " + pct }
    if (j.state === "done") return { kind: "done", text: j.title + " is ready." }
    if (j.state === "failed") return { kind: "problem", text: clean(j.error) }
    return { kind: "", text: "Stopped." }
}
export function dialogPath(url) {
    let t = String(url || "").replace(/^file:\/\/(localhost)?/, "")
    try { return decodeURIComponent(t) } catch (e) { return t }
}

/** Whether a map may ask LEZ by itself about what is in view. Only the World map does: nobody sees where you look in the others. */
export function asksLez(mapId) { return mapId === "world" }

// ── nubs: names with a place on LEZ ──────────────────────────────────────────────────────
export const KINDS = ["cafe", "restaurant", "bar", "shop", "hotel", "museum", "park", "meetup", "studio", "other"]
const ORDER = { country: 0, capital: 1, city: 2, state: 2, borough: 4, area: 5 }
// from how close, and until how close, a kind shows on the map
const SHOWS = { country: [0, 9], capital: [3, 99], city: [3.5, 99], state: [3.5, 9], borough: [9, 14], area: [11, 99] }

/** Nubs as pins, well-formed ones only: {name, title, lat, lon, x, y, kind, by, card, nub: true}. */
export function readNubs(list) {
    const out = []
    for (let i = 0; list && i < list.length; i++) {
        const n = list[i] || {}
        if (nameIn(n.name) === "" || !(n.x >= 0 && n.x < WORLD && n.y >= 0 && n.y < WORLD)) continue
        const p = toLatLon(n.x, n.y)
        out.push({ name: n.name, title: clean(n.title).slice(0, 64), about: "", lat: p.lat, lon: p.lon, x: n.x, y: n.y, kind: clean(n.kind), by: String(n.by || ""), card: String(n.card || ""), nub: true })
    }
    return out.sort(function(a, b) { return rankOf(a) - rankOf(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) })
}
function rankOf(p) { const r = ORDER[p.kind]; return p.nub !== true ? -1 : r === undefined ? 3 : r }
/** What a pin says on the map: the place's own title, or the LNS name. */
export function pinText(p) { return p.title || p.name }
/** Letter size of a pin's words, and whether they stand on their point like a city's name or under a dot like a café's. */
export function pinSize(p) { const r = rankOf(p); return r < 0 || r === 3 ? 14 : r > 4 ? 15 : r === 4 ? 17 : 18 }
export function pinIsArea(p) { return p.nub === true && ORDER[p.kind] !== undefined }
function pinBox(p, x, y) {
    const w = pinText(p).length * pinSize(p) * 0.6 / 2 + 8, top = pinIsArea(p) ? -15 : -8
    return [x - w, y + top, x + w, y + top + (pinIsArea(p) ? 30 : 38)]
}
/** Whether one of the map's own words says what a pin says already, or lies under one. */
export function underPin(word, pins, u) {
    const half = String(word.t).length * (word.k === "place" ? 9 : 6.8) / 2, same = clean(word.t).toLowerCase()
    const area = word.k === "place", y = word.y / u, x = word.x / u
    return pins.some(function(p) {
        const at = p.x !== undefined ? p : toWorld(p.lat, p.lon), b = pinBox(p, at.x / u, at.y / u)
        if (area && Math.abs(at.x / u - x) < 260 && Math.abs(at.y / u - y) < 160) {
            const t = pinText(p).toLowerCase()
            if (t === same || t === same + " city" || same === t + " city") return true
        }
        return b[0] < x + half && b[2] > x - half && b[1] < y + (area ? 12 : 24) && b[3] > y - (area ? 12 : 6)
    })
}
/** The pins with room for their words in the view, the most important first. A chosen one always shows. */
export function pinsInView(pins, chosen, cx, cy, zoom, w, h) {
    const u = unitAt(zoom), out = [], taken = []
    const first = pins.filter(function(p) { return p.name === chosen }).concat(pins.filter(function(p) { return p.name !== chosen }))
    for (let i = 0; i < first.length && out.length < 150; i++) {
        const p = first[i], r = rankOf(p), span = SHOWS[p.kind] || [5, 99]
        if (p.name !== chosen && r >= 0 && (zoom < span[0] || zoom > span[1])) continue
        const at = p.x !== undefined ? p : toWorld(p.lat, p.lon)
        const x = (at.x - cx) / u, y = (at.y - cy) / u
        if (Math.abs(x) > w / 2 + 100 || Math.abs(y) > h / 2 + 50) continue
        const box = pinBox(p, x, y)
        if (p.name !== chosen && taken.some(function(t) { return box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1] })) continue
        taken.push(box)
        out.push(p)
    }
    return out
}
/** Names Wallet sends one step, waits for its block, then sends the next: 15 steps took 25 minutes on 2026-12-25. */
export function stepsTime(steps) {
    const m = Math.max(1, Math.round(Number(steps) * 1.7))
    return m < 2 ? "about a minute" : m < 55 ? "about " + m + " minutes" : m < 80 ? "about an hour" : "about " + (m / 60).toFixed(1).replace(".0", "") + " hours"
}
/** How far a share is. */
export function shareProgress(r) {
    const all = r && Array.isArray(r.items) ? r.items.length : 0
    if (all === 0) return "Sharing the streets…"
    const done = sentOf(r).length
    return "Sharing the streets: " + done + " of " + all + " steps done, " + stepsTime(all - done) + " left. Keep Basecamp open."
}
/** What sharing map blocks costs, in words: about 21 LEZ a byte and 247,000 a block (measured on 450 blocks, 2026-12-24 and 25). */
export function shareCost(bytes, cells) {
    const n = Number(bytes) * 21 + Number(cells) * 247000
    return "about " + (n < 1e6 ? "1 million" : n < 1e7 ? (n / 1e6).toFixed(1) + " million" : Math.round(n / 1e6) + " million") + " LEZ"
}
/** How close to go to a place of this kind. A city's first nine blocks take up half the map at 13.3; at 12 they were a stamp. */
export function zoomFor(kind, other) {
    return { country: 5, state: 6, capital: 13.3, city: 13.3, borough: 13.3, area: 14 }[kind] || other
}
/** Your own pins first, then the nubs that aren't among them. */
export function allPins(own, nubs) {
    // what LEZ says about a saved name goes first: a saved copy has no kind, photos or facts
    const have = {}, there = {}
    for (let i = 0; i < own.length; i++) have[own[i].name] = true
    for (let i = 0; i < nubs.length; i++) if (have[nubs[i].name] && !there[nubs[i].name]) there[nubs[i].name] = nubs[i]
    return own.map(function(p) { return there[p.name] ? Object.assign({}, there[p.name], { mine: p.mine === true, title: there[p.name].title || p.title, about: p.about }) : p })
        .concat(nubs.filter(function(n) { return have[n.name] !== true }))
}
/** Nubs whose name or title starts with what was typed, or has a word that does. */
export function findNubs(nubs, text) {
    const q = clean(text).toLowerCase()
    if (q === "") return []
    const squeezed = q.replace(/[^a-z0-9]/g, "")
    return nubs.filter(function(n) {
        return (squeezed !== "" && n.name.indexOf(squeezed) === 0) || (" " + n.title.toLowerCase()).indexOf(" " + q) >= 0
    }).slice(0, 8)
}
/** What the search shows: the very name first, then the person's own, what the core found anywhere, and the ones on screen. */
export function found(pins, hits, text) {
    const near = findNubs(pins, text), out = [], seen = {}, exact = nameIn(text)
    const more = []
    // one at a time, so they keep the core's order
    for (let i = 0; Array.isArray(hits) && i < hits.length && i < 8; i++) { const p = readNubs([hits[i]])[0]; if (p) more.push(p) }
    const all = near.filter(function(p) { return p.nub !== true || p.mine === true }).concat(more, near)
    const add = function(p) { if (!seen[p.name] && out.length < 8) { seen[p.name] = true; out.push(p) } }
    all.filter(function(p) { return p.name === exact }).forEach(add)
    all.forEach(add)
    return out
}
export function grouped(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",") }
export function coordText(lat, lon) {
    return Math.abs(lat).toFixed(4) + "° " + (lat < 0 ? "S" : "N") + ", " + Math.abs(lon).toFixed(4) + "° " + (lon < 0 ? "W" : "E")
}
/** The facts to list from a nub's card: [{k, v}]. */
export function facts(card, pin) {
    const out = []
    if (pin && pin.lat !== null) out.push({ k: "Coordinates", v: coordText(pin.lat, pin.lon) })
    if (!card) return out
    if (card.population > 0) out.push({ k: "Population", v: grouped(card.population) + (/^\d{4}$/.test(card.population_year) ? " (" + card.population_year + ")" : "") })
    if (card.area_km2 > 0) out.push({ k: "Area", v: card.area_km2 < 100 ? card.area_km2 + " km²" : grouped(card.area_km2) + " km²" })
    if (card.population > 0 && card.area_km2 > 0 && card.population / card.area_km2 >= 1) out.push({ k: "People per km²", v: grouped(card.population / card.area_km2) })
    const more = [["capital", "Capital"], ["currency", "Currency"], ["languages", "Languages"]]
    for (let i = 0; i < more.length; i++) if (clean(card[more[i][0]]) !== "") out.push({ k: more[i][1], v: clean(card[more[i][0]]).slice(0, 120) })
    const rest = Array.isArray(card.facts) ? card.facts : []
    for (let i = 0; i < rest.length && out.length < 40; i++) if (Array.isArray(rest[i]) && clean(rest[i][0]) !== "" && clean(rest[i][1]) !== "") out.push({ k: clean(rest[i][0]).slice(0, 40), v: clean(rest[i][1]).slice(0, 240) })
    return out
}
/** The web page of a place, "" when it has none. The core passes it on for our own cards only. */
export function webPage(card) {
    const l = card ? String(card.link || "") : ""
    return l.length <= 300 && /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9\-._~:\/?#&=%+,]*)?$/.test(l) ? l : ""
}
/** The parts of a place's article that its card carries: [{t, text}]. */
export function sections(card) {
    return (card && Array.isArray(card.sections) ? card.sections : []).filter(function(s) { return Array.isArray(s) && clean(s[0]) !== "" && clean(s[1]) !== "" })
        .slice(0, 8).map(function(s) { return { t: clean(s[0]).slice(0, 60), text: clean(s[1]).slice(0, 1200) } })
}
/** The pictures of a card by role, only ones it really carries. */
export function pictures(card, role) {
    // a real list, and never more than a card can have: the core checks it too
    const out = [], pics = card && Array.isArray(card.pics) ? card.pics : []
    for (let i = 0; i < pics.length && i < 8; i++) {
        const p = pics[i] || {}
        if (p.role === role && /^data:image\/(png|jpeg);base64,/.test(p.src)) out.push({ src: p.src, by: clean(p.by).slice(0, 80), license: clean(p.license).slice(0, 40) })
    }
    return out
}

/// Whether a view ("x0,y0,x1,y1") touches one of the cells ([x, y], zoom 14).
export function touches(view, cells) {
    const v = String(view).split(",").map(Number)
    if (v.length !== 4 || !v.every(isFinite)) return false
    const side = 65536
    return (cells || []).some(function(c) { return c[0] * side < v[2] && (c[0] + 1) * side > v[0] && c[1] * side < v[3] && (c[1] + 1) * side > v[1] })
}

const PLACES = { country: "Country", capital: "Capital city", city: "City", state: "State", borough: "Borough", area: "Neighborhood", sight: "Sight", event: "Event", museum: "Museum", park: "Park" }
/** A place on the map, not somebody: nobody is there to message or pay. */
export function isPlace(pin) { return !!pin && PLACES[pin.kind] !== undefined }
/** The line under a title: the LNS name, and what kind of place it is. */
export function underTitle(pin) {
    // Canada's are kind "state" on LEZ, as installed apps know that one
    const canada = pin.kind === "state" && /-ca$/.test(pin.name)
    const kind = canada ? (/^(yt|yukon|nt|northwestterritories|nu|nunavut)-ca$/.test(pin.name) ? "Territory" : "Province") : PLACES[pin.kind] || (pin.kind && pin.kind !== "other" ? pin.kind.charAt(0).toUpperCase() + pin.kind.slice(1) : "")
    return [pin.title ? pin.name : "", kind].filter(function(t) { return t !== "" }).join(" · ")
}
/** The closest names to a pin, one for each title; whole countries and states only have a middle, so they are left out. */
export function nearby(nubs, pin, max) {
    const w = toWorld(pin.lat, pin.lon), seen = {}
    seen[clean(pin.title).toLowerCase()] = true
    return nubs.filter(function(n) { return n.name !== pin.name && n.kind !== "country" && n.kind !== "state" })
        .map(function(n) { return { n: n, d: Math.hypot(n.x - w.x, n.y - w.y) } })
        .sort(function(a, b) { return a.d - b.d || (a.n.name < b.n.name ? -1 : 1) })
        .filter(function(e) {
            const t = clean(e.n.title || e.n.name).toLowerCase()
            if (seen[t]) return false
            seen[t] = true
            return true
        }).slice(0, max).map(function(e) { return e.n })
}
/** Posts about a place as the core gives them; anything odd in one drops it. */
/** Whether an account is one the wallet gave us. The wallet writes "Public/<id>", the map just the id. */
export function isMine(by, accounts) {
    return (accounts || []).some(function(a) { return String(a).replace(/^Public\//, "") === by })
}
export function readPosts(v, mine) {
    return (Array.isArray(v) ? v : []).filter(function(p) { return p && typeof p.by === "string" && typeof p.text === "string" && Array.isArray(p.photos) }).map(function(p) {
        return { by: p.by, who: p.name ? clean(p.name) : p.by.slice(0, 4) + "…" + p.by.slice(-4), name: clean(p.name), at: Number(p.at) || 0,
                 text: p.text.split("\n").map(clean).join("\n").slice(0, 600), photos: p.photos.filter(function(h) { return /^[0-9a-f]{64}$/.test(h) }).slice(0, 4),
                 mine: isMine(p.by, mine), trusted: p.trusted === true }
    })
}
export function ago(at, now) {
    const s = Math.max(0, now - at)
    if (at <= 0) return ""
    const say = function(n, one) { return n + " " + one + (n === 1 ? "" : "s") + " ago" }
    if (s < 90) return "just now"
    if (s < 5400) return say(Math.round(s / 60), "minute")
    if (s < 129600) return say(Math.round(s / 3600), "hour")
    if (s < 5184000) return say(Math.round(s / 86400), "day")
    if (s < 63072000) return say(Math.round(s / 2592000), "month")
    return say(Math.floor(s / 31536000), "year")
}
/** Photos on the map: {file, by, who, name, x, y, at, caption, mine, trusted}. */
export function readPhotos(list, mine) {
    return (Array.isArray(list) ? list : []).filter(function(p) { return p && /^[0-9a-f]{64}$/.test(p.file) && typeof p.by === "string" && p.x >= 0 && p.x < WORLD && p.y >= 0 && p.y < WORLD }).map(function(p) {
        return { file: p.file, by: p.by, name: clean(p.name), who: p.name ? clean(p.name) : p.by.slice(0, 4) + "…" + p.by.slice(-4), x: p.x, y: p.y, at: Number(p.at) || 0,
                 caption: clean(p.caption).slice(0, 300), mine: isMine(p.by, mine), trusted: p.trusted === true }
    })
}
/** The photos in view with room for their frame, newest first. They show from close by. */
export function photosInView(list, open, cx, cy, zoom, w, h) {
    if (zoom < 11) return open ? list.filter(function(p) { return p.file === open }) : []
    const u = unitAt(zoom), taken = [], out = []
    const l = list.slice().sort(function(a, b) { return (b.file === open) - (a.file === open) || b.at - a.at || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) })
    for (let i = 0; i < l.length && out.length < 60; i++) {
        const x = (l[i].x - cx) / u, y = (l[i].y - cy) / u
        if (Math.abs(x) > w / 2 + 40 || Math.abs(y) > h / 2 + 60) continue
        if (l[i].file !== open && taken.some(function(t) { return Math.abs(t[0] - x) < 48 && Math.abs(t[1] - y) < 48 })) continue
        taken.push([x, y])
        out.push(l[i])
    }
    return out
}
/** A request's state while a post is sent or removed. */
export function postLine(r, removing) {
    const l = requestLine("", r)
    if (l.kind === "working") return { kind: "working", text: removing ? "Removing it…" : "Posting… This takes a minute or two.", over: false }
    if (l.kind === "done") return { kind: "done", text: removing ? "Removed." : "Posted. Everyone can see it now.", over: true }
    return l
}
/** Who made the pictures and the text of a card. */
export function credits(card) {
    if (!card) return ""
    const who = pictures(card, "photo").map(function(p) { return [p.by, p.license].filter(function(t) { return t !== "" }).join(", ") }).filter(function(t) { return t !== "" })
    return (who.length > 0 ? (who.length > 1 ? "Photos: " : "Photo: ") + who.join("; ") + ". " : "") + "Text from Wikipedia (CC BY-SA 4.0), facts from Wikidata."
}

// ── a name for a place on the map ─────────────────────────────────────────────────────
// Its own name, then the name of the area it is in: glou-brooklyn-ny (Jef, 2026-12-24). In New York City the area is
// the borough (brooklyn-ny … statenisland-ny, from the nearest neighborhood point); elsewhere the nearest city or
// capital within 30 km (buffalo-ny, tokyo). When that name is taken, the street goes in: glou-rogers-brooklyn-ny.
const FOLD = { "à": "a", "á": "a", "â": "a", "ã": "a", "ä": "a", "å": "a", "æ": "ae", "ç": "c", "è": "e", "é": "e", "ê": "e", "ë": "e",
    "ì": "i", "í": "i", "î": "i", "ï": "i", "ñ": "n", "ò": "o", "ó": "o", "ô": "o", "õ": "o", "ö": "o", "ø": "o", "œ": "oe",
    "ù": "u", "ú": "u", "û": "u", "ü": "u", "ý": "y", "ÿ": "y", "ß": "ss", "ł": "l", "š": "s", "ž": "z", "č": "c", "ć": "c", "ğ": "g", "ş": "s", "ı": "i" }
const STREET_WORDS = { "street": 1, "st": 1, "avenue": 1, "ave": 1, "av": 1, "road": 1, "rd": 1, "boulevard": 1, "blvd": 1, "place": 1, "pl": 1,
    "lane": 1, "ln": 1, "drive": 1, "dr": 1, "court": 1, "ct": 1, "parkway": 1, "pkwy": 1, "way": 1, "terrace": 1, "ter": 1, "plaza": 1,
    "east": 1, "west": 1, "north": 1, "south": 1, "e": 1, "w": 1, "n": 1, "s": 1, "the": 1 }
/** Words as part of an LNS name: a-z, 0-9 and single hyphens ("Stop & Stor" → "stop-and-stor", "Grüt" → "grut"). */
export function nameWords(text) {
    const s = String(text || "").toLowerCase()
    let t = ""
    for (let i = 0; i < s.length; i++) { const c = s.charAt(i); t += FOLD[c] !== undefined ? FOLD[c] : c }
    return t.replace(/&/g, " and ").replace(/['\u2019`\u00b4]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}
function km(lat1, lon1, lat2, lon2) {
    const x = (lon2 - lon1) * Math.cos((lat1 + lat2) * Math.PI / 360), y = lat2 - lat1
    return Math.sqrt(x * x + y * y) * 111.2
}
/** The LNS name of the area a point is in, or "" far from every listed city. */
export function areaName(lat, lon) {
    // New York City, without New Jersey across the Hudson or the towns past the city line
    const jersey = lat > 40.648 && lon < -74.025
    if (!jersey && lat > 40.49 && lat < 40.917 && lon > -74.26 && lon < -73.69) {
        let b = -1, best = 2.5
        for (let i = 0; i < HOODS.length; i++) { const d = km(lat, lon, HOODS[i][0], HOODS[i][1]); if (d < best) { best = d; b = HOODS[i][2] } }
        if (b >= 0) return BOROUGHS[b]
    }
    let name = "", best = 30
    for (let i = 0; i < CITIES.length; i++) { const d = km(lat, lon, CITIES[i][1], CITIES[i][2]); if (d < best) { best = d; name = CITIES[i][0] } }
    return name
}
/** The street's own word from an address ("406 Rogers Avenue" → "rogers"). */
export function streetWord(address) {
    const words = nameWords(String(address || "").replace(/^\s*\d+[a-z]?(-\d+)?\s+/i, "")).split("-")
    const own = words.filter(function(w) { return w !== "" && !STREET_WORDS[w] })
    return own.join("-")
}
function fitName(own, tail) {
    let o = own
    while (o.length + tail.length > 32) {
        const i = o.lastIndexOf("-")
        o = i > 0 ? o.slice(0, i) : o.slice(0, Math.max(0, 32 - tail.length))
    }
    o = o.replace(/-+$/, "")
    return o !== "" ? o + tail : ""
}
/** The names to offer for a place, best first: glou-brooklyn-ny, glou-rogers-brooklyn-ny, glou-406-rogers-brooklyn-ny. */
export function placeNames(title, address, lat, lon) {
    const own = nameWords(title)
    if (own === "") return []
    const area = areaName(lat, lon), at = area !== "" ? "-" + area : ""
    const m = /^\s*(\d+[a-z]?)\s/i.exec(String(address || ""))
    const num = m ? nameWords(m[1]) : "", street = streetWord(address)
    const tails = []
    if (at !== "") tails.push(at)
    if (street !== "") tails.push("-" + street + at)
    if (street !== "" && num !== "") tails.push("-" + num + "-" + street + at)
    const out = []
    for (let i = 0; i < tails.length; i++) {
        const n = fitName(own, tails[i])
        if (n !== "" && out.indexOf(n) < 0 && nameIn(n) === n) out.push(n)
    }
    return out
}
const KIND_OF = { "pub": "bar", "biergarten": "bar", "nightclub": "bar", "fast food": "restaurant", "food court": "restaurant", "ice cream": "cafe",
    "bakery": "shop", "supermarket": "shop", "convenience": "shop", "guest house": "hotel", "hostel": "hotel", "motel": "hotel",
    "gallery": "museum", "garden": "park", "playground": "park" }
/** The map's kind for what the street map calls a place ("pub" → "bar"); "other" when none fits. */
export function placeKind(what) {
    const k = String(what || "").toLowerCase()
    return KINDS.indexOf(k) >= 0 ? k : (KIND_OF[k] || "other")
}
