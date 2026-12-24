// Minimal HPK1 v3 writer for tests (a game file and an art bundle). Not the real writer; it writes only what the tests need.
import { createHash } from "node:crypto"
export const sha = (b) => createHash("sha256").update(b).digest("hex")
const TAGS = ["STRS", "PALS", "TILS", "SPRS", "LVLS", "AUDS", "META", "LNKS", "PLYR", "IMPT"]

function W(cap) {
  const buf = new Uint8Array(cap), dv = new DataView(buf.buffer)
  const w = {
    buf, pos: 16 + 16 * 10,
    u8(v) { buf[w.pos++] = v & 255 }, u16(v) { dv.setUint16(w.pos, v & 0xffff, true); w.pos += 2 }, i16(v) { dv.setInt16(w.pos, v, true); w.pos += 2 },
    u32(v) { dv.setUint32(w.pos, v >>> 0, true); w.pos += 4 }, bytes(a) { buf.set(a, w.pos); w.pos += a.length },
    align() { while (w.pos & 3) w.pos++ }, put32(at, v) { dv.setUint32(at, v >>> 0, true) }, put16(at, v) { dv.setUint16(at, v & 0xffff, true) },
    secs: [],
  }
  return w
}
// sections: array of 10 functions(w, startOffset) -> count. Each writes its own item table.
function finish(w, flags, version = 3) {
  const size = w.pos
  const b = w.buf.subarray(0, size)
  b.set([0x48, 0x50, 0x4B, 0x31], 0)
  new DataView(b.buffer).setUint16(4, version, true)
  new DataView(b.buffer).setUint16(6, 10, true)
  w.put32(8, size); w.put32(12, flags)
  for (let i = 0; i < 10; i++) {
    const at = 16 + 16 * i, s = w.secs[i]
    for (let k = 0; k < 4; k++) b[at + k] = TAGS[i].charCodeAt(k)
    w.put32(at + 4, s.off); w.put32(at + 8, s.size); w.put32(at + 12, s.count)
  }
  return new Uint8Array(b)
}
function strs(w, list) {
  const off = w.pos, map = {}
  for (const s of list) { map[s] = w.pos; w.bytes(new TextEncoder().encode(s)); w.u8(0) }
  w.align()
  w.secs[0] = { off, size: w.pos - off, count: list.length }
  return map
}
/** section k with items: each item a function(w) writing its record (4-aligned) */
function section(w, k, items) {
  w.align()
  const off = w.pos, n = items.length
  w.pos += 4 * n
  for (let i = 0; i < n; i++) { w.align(); w.put32(off + 4 * i, w.pos); items[i](w) }
  w.align()
  w.secs[k] = { off, size: w.pos - off, count: n }
}
function meta(S) {
  return (w) => { const at = w.pos; w.u32(S["name"]); w.u32(S["author"]); w.u32(S[""]); w.u32(S["gen"]); w.u32(0); w.u32(at) }
}

/** A bundle: one palette (count colours, 8 bpp), `sprites` records (each { w, h, frames, boxX, dur }) all drawing the same pixel blob. */
export function bundle(opt) {
  const n = opt.sprites.length, pixBytes = opt.pixBytes
  const w = W(n * 40 + pixBytes + 4096 + 65536)
  const S = strs(w, ["", "name", "author", "gen", "spr"])
  section(w, 1, [(w) => { w.u16(opt.palCount || 256); w.u16(0); for (let i = 0; i < (opt.palCount || 256); i++) w.u16(i ? (i * 257) & 0xffff : 0) }])
  section(w, 2, [])
  // pixels + durations go after every section (outside them: only file range is checked)
  const recs = []
  const fixups = []
  section(w, 3, opt.sprites.map((s, i) => (w) => {
    w.u32(S["spr"]); w.u16(s.w); w.u16(s.h); w.u16(s.frames || 1); w.u16(0); w.u8(8); w.u8(0); w.u16(0)
    w.i16(s.boxX || 0); w.i16(0); w.u16(s.w); w.u16(s.h)
    fixups.push(w.pos); w.u32(0); w.u32(0)
  }))
  section(w, 4, []); section(w, 5, []); section(w, 6, [meta(S)]); section(w, 7, []); section(w, 8, []); section(w, 9, [])
  w.align()
  const durAt = w.pos
  for (let i = 0; i < 4096; i++) w.u16(100)
  w.align()
  const pixAt = w.pos
  for (let i = 0; i < pixBytes; i++) w.buf[w.pos + i] = (i * 31 + 7) & 255
  w.pos += pixBytes
  for (let i = 0; i < fixups.length; i++) { w.put32(fixups[i], durAt + 2 * (opt.sprites[i].durShift || 0)); w.put32(fixups[i] + 4, pixAt) }
  if (opt.salt !== undefined) { w.align(); w.u32(opt.salt) }
  return finish(w, 4)
}

/** A game file listing `bundles` (sha hex), importing `imports` (hash hex), one look whose strips are imports 0, effects [{name, data}] */
export function game(opt) {
  const w = W(1 << 20)
  const effects = opt.effects || []
  const S = strs(w, ["", "name", "author", "gen", "start", "Polo"].concat(effects.map((e) => e.name)))
  section(w, 1, []); section(w, 2, []); section(w, 3, []); section(w, 4, [])
  const dataFix = []
  section(w, 5, effects.map((e) => (w) => { w.u32(S[e.name]); dataFix.push(w.pos); w.u32(0); w.u32(e.data.length); w.u16(1); w.u16(0) }))
  section(w, 6, [meta(S)])
  section(w, 7, [(w) => {
    const at = w.pos
    w.u32(1); w.u32(S["start"]); for (let i = 0; i < 16; i++) w.u8(i); w.u32(opt.bundles.length); w.u32(at + 32)
    for (const h of opt.bundles) for (let i = 0; i < 32; i++) w.u8(parseInt(h.slice(2 * i, 2 * i + 2), 16))
  }])
  section(w, 8, [(w) => { w.u16(1); w.u16(1); w.u16(0); w.u16(0); w.u32(S["Polo"]); w.u16(0); w.u16(0); w.u16(0); w.u16(0) }])
  section(w, 9, [(w) => { w.u32(opt.imports.length); for (const h of opt.imports) { for (let i = 0; i < 32; i++) w.u8(parseInt(h.slice(2 * i, 2 * i + 2), 16)); w.u32(0) } }])
  w.align()
  for (let i = 0; i < effects.length; i++) { w.put32(dataFix[i], w.pos); w.bytes(effects[i].data); w.align() }
  return finish(w, 1)
}
