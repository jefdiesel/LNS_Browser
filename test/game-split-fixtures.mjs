// Take split-pack files apart and write them again, for hostile and
// cumulative-limit tests (test/game-split.test.mjs). The writer follows the handheld project's
// pipeline/core/split.ts byte for byte; the test checks that by rewriting the real starter files.
import { u32, sectionAt } from "./game-helpers.mjs"

const u16 = (b, o) => b[o] | (b[o + 1] << 8)
const str = (b, o) => { let e = o; while (b[e]) e++; return new TextDecoder().decode(b.subarray(o, e)) }
const items = (b, tag) => { const at = sectionAt(b, tag), off = u32(b, at + 4), n = u32(b, at + 12); return Array.from({ length: n }, (_, i) => u32(b, off + 4 * i)) }
const sub = (b, o, n) => b.slice(o, o + n)
const imageBytes = (w, h, bpp) => (w * h * bpp + 7) >> 3

/** A level file as editable parts. */
export function levelParts(b) {
  const pal = items(b, "PALS")[0], til = items(b, "TILS")[0], lvl = items(b, "LVLS")[0], meta = items(b, "META")[0], lnk = items(b, "LNKS")[0]
  const tw = u16(b, til), th = u16(b, til + 2), tc = u16(b, til + 4), bpp = b[til + 8]
  const w = u16(b, lvl + 8), h = u16(b, lvl + 10), n = u16(b, lvl + 30), np = u16(b, lvl + 52)
  const ne = u32(b, lnk + 36), eo = u32(b, lnk + 40), na = u32(b, lnk + 44), ao = u32(b, lnk + 48)
  const nl = u32(b, meta + 16), lo = u32(b, meta + 20)
  return {
    flags: u32(b, 12),
    palette: sub(b, pal, 4 + 2 * u16(b, pal)),
    tileset: { w: tw, h: th, count: tc, bpp, flags: sub(b, u32(b, til + 12), tc), pixels: sub(b, u32(b, til + 16), tc * imageBytes(tw, th, bpp)) },
    head: sub(b, lvl, 136), name: str(b, u32(b, lvl)), biome: str(b, u32(b, lvl + 4)), key: str(b, u32(b, lvl + 132)),
    width: w, height: h,
    layers: [0, 1, 2].map((k) => sub(b, u32(b, lvl + 32 + 4 * k), w * h * 2)),
    entities: Array.from({ length: n }, (_, k) => sub(b, u32(b, lvl + 44) + 24 * k, 24)),
    points: sub(b, u32(b, lvl + 48), 4 * np),
    meta: { name: str(b, u32(b, meta)), author: str(b, u32(b, meta + 4)), created: str(b, u32(b, meta + 8)), generator: str(b, u32(b, meta + 12)), licenses: Array.from({ length: nl }, (_, i) => str(b, u32(b, lo + 4 * i))) },
    kind: u32(b, lnk), artSha: sub(b, lnk + 4, 32),
    exits: Array.from({ length: ne }, (_, i) => ({ entity: u16(b, eo + 12 * i), to: str(b, u32(b, eo + 12 * i + 4)), arrival: str(b, u32(b, eo + 12 * i + 8)) })),
    arrivals: Array.from({ length: na }, (_, i) => ({ entity: u16(b, ao + 8 * i), name: str(b, u32(b, ao + 8 * i + 4)) })),
  }
}

class W {
  constructor() { this.buf = new Uint8Array(1 << 16); this.pos = 0 }
  ensure(n) { if (this.pos + n <= this.buf.length) return; let len = this.buf.length; while (len < this.pos + n) len *= 2; const nb = new Uint8Array(len); nb.set(this.buf); this.buf = nb }
  u8(v) { this.ensure(1); this.buf[this.pos++] = v & 255 }
  u16(v) { this.u8(v); this.u8(v >>> 8) }
  u32(v) { this.u16(v & 0xffff); this.u16(v >>> 16) }
  bytes(b) { this.ensure(b.length); this.buf.set(b, this.pos); this.pos += b.length }
  align() { while (this.pos % 4) this.u8(0); return this.pos }
  reserve(n) { const at = this.pos; this.ensure(n); this.pos += n; return at }
  p16(at, v) { this.buf[at] = v & 255; this.buf[at + 1] = (v >>> 8) & 255 }
  p32(at, v) { this.p16(at, v & 0xffff); this.p16(at + 2, v >>> 16) }
  done() { return this.buf.slice(0, this.pos) }
}
const TAGS = ["STRS", "PALS", "TILS", "SPRS", "LVLS", "AUDS", "META", "LNKS", "PLYR"]

/** Write a level file from parts (the layout of pipeline/core/split.ts; head bytes 30-31 and 52-53 follow the arrays). */
export function writeLevel(p) {
  const w = new W()
  for (const c of "HPK1") w.u8(c.charCodeAt(0))
  w.u16(2); w.u16(9); const sizeAt = w.reserve(4); w.u32(p.flags === undefined ? 2 : p.flags)
  const table = w.reserve(16 * 9)
  const section = (i, start, count) => { const at = table + 16 * i; for (let k = 0; k < 4; k++) w.buf[at + k] = TAGS[i].charCodeAt(k); w.p32(at + 4, start); w.p32(at + 8, w.pos - start); w.p32(at + 12, count) }
  const itemTable = (count) => { w.align(); const at = w.reserve(4 * count); return (i) => w.p32(at + 4 * i, w.align()) }
  const m = p.meta
  const all = new Set([m.name, m.author, m.created, m.generator, p.name, p.biome, p.key, ...p.exits.flatMap((x) => [x.to, x.arrival]), ...p.arrivals.map((a) => a.name), ...m.licenses])
  const strings = new Map()
  let start = w.align()
  for (const s of all) { strings.set(s, w.pos); w.bytes(new TextEncoder().encode(s)); w.u8(0) }
  section(0, start, all.size)
  const S = (s) => strings.get(s)
  start = w.align(); let mark = itemTable(1); mark(0); w.bytes(p.palette); section(1, start, 1)
  start = w.align(); mark = itemTable(1); mark(0)
  { const t = p.tileset, at = w.pos; w.u16(t.w); w.u16(t.h); w.u16(t.count); w.u16(0); w.u8(t.bpp); w.u8(0); w.u8(0); w.u8(0); w.u32(0); w.u32(0); w.u32(0); w.p32(at + 12, w.pos); w.bytes(t.flags); w.p32(at + 16, w.align()); w.bytes(t.pixels) }
  section(2, start, 1)
  start = w.align(); itemTable(0); section(3, start, 0)
  start = w.align(); mark = itemTable(1); mark(0)
  {
    const at = w.pos
    w.bytes(p.head)
    w.p32(at, S(p.name)); w.p32(at + 4, S(p.biome)); w.p16(at + 8, p.width); w.p16(at + 10, p.height); w.p16(at + 18, 0); w.p16(at + 30, p.entities.length); w.p16(at + 52, p.points.length / 4); w.p32(at + 132, S(p.key))
    for (let k = 0; k < 3; k++) { w.p32(at + 32 + 4 * k, w.align()); w.bytes(p.layers[k]) }
    w.p32(at + 44, w.align()); for (const e of p.entities) w.bytes(e)
    w.p32(at + 48, w.align()); w.bytes(p.points)
  }
  section(4, start, 1)
  start = w.align(); itemTable(0); section(5, start, 0)
  start = w.align(); mark = itemTable(1); mark(0)
  w.u32(S(m.name)); w.u32(S(m.author)); w.u32(S(m.created)); w.u32(S(m.generator)); w.u32(m.licenses.length)
  { const la = w.reserve(4); w.p32(la, w.align()); for (const l of m.licenses) w.u32(S(l)) }
  section(6, start, 1)
  start = w.align(); mark = itemTable(1); mark(0)
  w.u32(p.kind === undefined ? 2 : p.kind); w.bytes(p.artSha); w.u32(p.exits.length); const eAt = w.reserve(4); w.u32(p.arrivals.length); const aAt = w.reserve(4)
  w.p32(eAt, w.align()); for (const x of p.exits) { w.u16(x.entity); w.u16(0); w.u32(S(x.to)); w.u32(S(x.arrival)) }
  w.p32(aAt, w.align()); for (const a of p.arrivals) { w.u16(a.entity); w.u16(0); w.u32(S(a.name)) }
  section(7, start, 1)
  start = w.align(); itemTable(0); section(8, start, 0) // PLYR: a level file holds none
  w.align()
  w.p32(sizeAt, w.pos)
  return w.done()
}

/** An entity record (24 B): type, sprite, x, y, box, a, b, speed, sprite2. */
export function entity(type, x, y, opt) {
  const o = opt || {}
  const e = new Uint8Array(24), dv = new DataView(e.buffer)
  e[0] = type; dv.setUint16(2, o.sprite === undefined ? 0xffff : o.sprite, true); dv.setInt16(4, x, true); dv.setInt16(6, y, true)
  dv.setInt16(8, 0, true); dv.setInt16(10, 0, true); dv.setUint16(12, o.w || 16, true); dv.setUint16(14, o.h || 16, true)
  dv.setInt16(16, o.a === undefined ? 0 : o.a, true); dv.setInt16(18, o.b === undefined ? 0 : o.b, true); dv.setInt16(20, 0, true); dv.setUint16(22, 0xffff, true)
  return e
}

/** A copy of `base` resized to w x h tiles (empty layers; the spawn and every other entity kept). */
export function resized(base, w, h) {
  return Object.assign({}, base, { width: w, height: h, layers: [0, 1, 2].map(() => new Uint8Array(w * h * 2)) })
}
