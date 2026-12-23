// Game music: a song score (manings-score/1, PACK_FORMAT.md "AUDS") rendered to one loop of mono samples.
// Our own small synth, written from the score format: oscillator voices on a 16th-note grid and noise drums.
// A score is data: { bpm, bars, voices: [[baseMidi, pattern, wave, gain]...], drums: "hex", mix: {} }
//   pattern: one character per 16th note; 0-9a-z = semitones above baseMidi, "_" holds, "." rests
//   wave: 1 saw, 2 triangle, 3 sine, 4 pulse 25 %, anything else square
//   drums: one hex digit per step, bits 1 kick, 2 snare, 4 hat
//   mix: optional levels 0..4: master; kick, snare, hat; a voice's own level is bass for a saw, danger for a pulse,
//        lead for voice 0, else voice<N> (voice1, voice2, ...)
// Pure functions, plain ES2016 (Qt's V4 can load it too). Same score and rate -> the same samples on every machine.

export const SCORE_LIMITS = { textBytes: 4096, minBpm: 30, maxBpm: 2000, maxBars: 32, maxVoices: 8, maxSamples: 4 * 1024 * 1024 }
const MIX_KEYS = ["master", "lead", "bass", "danger", "kick", "snare", "hat", "voice1", "voice2", "voice3", "voice4", "voice5", "voice6", "voice7"]

function digit(c) {
    const k = c.charCodeAt(0)
    if (k >= 48 && k <= 57) return k - 48
    if (k >= 97 && k <= 122) return k - 87
    return -1
}

/** Score text (or bytes) -> { ok: true, score } or { ok: false, why }. Checks every field against the format and its limits. */
export function parseScore(input) {
    let text = input
    if (input && typeof input !== "string") {
        if (input.length > SCORE_LIMITS.textBytes) return { ok: false, why: "score larger than " + SCORE_LIMITS.textBytes + " bytes" }
        text = ""
        for (let i = 0; i < input.length; i++) {
            if (input[i] > 126 || (input[i] < 32 && input[i] !== 9 && input[i] !== 10 && input[i] !== 13)) return { ok: false, why: "score is not plain text" }
            text += String.fromCharCode(input[i])
        }
    }
    if (typeof text !== "string" || !text) return { ok: false, why: "no score" }
    if (text.length > SCORE_LIMITS.textBytes) return { ok: false, why: "score larger than " + SCORE_LIMITS.textBytes + " bytes" }
    let j
    try { j = JSON.parse(text) } catch (e) { return { ok: false, why: "score is not JSON" } }
    if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, why: "score is not an object" }
    const bpm = j.bpm, bars = j.bars
    if (typeof bpm !== "number" || !(bpm >= SCORE_LIMITS.minBpm && bpm <= SCORE_LIMITS.maxBpm)) return { ok: false, why: "bpm out of range" }
    if (typeof bars !== "number" || bars !== Math.floor(bars) || bars < 1 || bars > SCORE_LIMITS.maxBars) return { ok: false, why: "bars out of range" }
    const steps = bars * 16
    const voicesIn = Array.isArray(j.voices) ? j.voices : []
    if (voicesIn.length > SCORE_LIMITS.maxVoices) return { ok: false, why: "more than " + SCORE_LIMITS.maxVoices + " voices" }
    const voices = []
    for (let v = 0; v < voicesIn.length; v++) {
        const x = voicesIn[v]
        if (!Array.isArray(x) || x.length < 4) return { ok: false, why: "voice " + v + " is not [baseMidi, pattern, wave, gain]" }
        const base = x[0], pat = x[1], wave = x[2], gain = x[3]
        if (typeof base !== "number" || base !== Math.floor(base) || base < 0 || base > 127) return { ok: false, why: "voice " + v + " base note out of range" }
        if (typeof pat !== "string" || pat.length !== steps) return { ok: false, why: "voice " + v + " pattern is not " + steps + " steps" }
        for (let s = 0; s < pat.length; s++) {
            const c = pat.charAt(s)
            if (c !== "_" && c !== "." && digit(c) < 0) return { ok: false, why: "voice " + v + " pattern has " + JSON.stringify(c) }
            if (c !== "_" && c !== "." && base + digit(c) > 127) return { ok: false, why: "voice " + v + " note above 127" }
        }
        if (typeof wave !== "number" || wave !== Math.floor(wave)) return { ok: false, why: "voice " + v + " wave is not a whole number" }
        if (typeof gain !== "number" || !(gain >= 0 && gain <= 1)) return { ok: false, why: "voice " + v + " gain out of range" }
        voices.push({ base: base, pattern: pat, wave: wave, gain: gain })
    }
    let drums = ""
    if (j.drums !== undefined) {
        // the set's one-bar effects keep a 64-step drum line: steps past the song's end are ignored, missing ones rest
        if (typeof j.drums !== "string" || j.drums.length > SCORE_LIMITS.maxBars * 16) return { ok: false, why: "drums too long" }
        if (!/^[0-9a-fA-F]*$/.test(j.drums)) return { ok: false, why: "drums are not hex" }
        drums = j.drums.toLowerCase().slice(0, steps)
        while (drums.length < steps) drums += "0"
    }
    const mix = {}
    for (let k = 0; k < MIX_KEYS.length; k++) mix[MIX_KEYS[k]] = 1
    if (j.mix !== undefined) {
        if (!j.mix || typeof j.mix !== "object" || Array.isArray(j.mix)) return { ok: false, why: "mix is not an object" }
        for (let k = 0; k < MIX_KEYS.length; k++) {
            const m = j.mix[MIX_KEYS[k]]
            if (m === undefined) continue
            if (typeof m !== "number" || !(m >= 0 && m <= 4)) return { ok: false, why: "mix " + MIX_KEYS[k] + " out of range" }
            mix[MIX_KEYS[k]] = m
        }
    }
    return { ok: true, score: { bpm: bpm, bars: bars, steps: steps, voices: voices, drums: drums, mix: mix } }
}

function osc(wave, ph) { // ph in [0, 1)
    if (wave === 1) return 2 * ph - 1
    if (wave === 2) return ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph
    if (wave === 3) return Math.sin(2 * Math.PI * ph)
    if (wave === 4) return ph < 0.25 ? 1 : -1
    return ph < 0.5 ? 1 : -1
}

/** The notes of one voice: [{ start, len, midi }] in steps ("_" extends the note before it, "." ends it). */
export function voiceNotes(v, steps) {
    const notes = []
    let cur = null
    for (let s = 0; s < steps; s++) {
        const c = v.pattern.charAt(s)
        if (c === "_") { if (cur) cur.len++; continue }
        if (c === ".") { cur = null; continue }
        cur = { start: s, len: 1, midi: v.base + digit(c) }
        notes.push(cur)
    }
    return notes
}

/**
 * One loop of the song: { ok: true, samples: Float32Array (mono, -1..1), rate, seconds } or { ok: false, why }.
 * rate: samples a second (8000..96000). The loop's length is bars × 16 steps of 60 / bpm / 4 seconds.
 */
export function renderScore(score, rate) {
    const r = Math.floor(rate)
    if (!(r >= 8000 && r <= 96000)) return { ok: false, why: "rate out of range" }
    const stepLen = Math.max(1, Math.round(r * 60 / score.bpm / 4))
    const total = stepLen * score.steps
    if (total > SCORE_LIMITS.maxSamples) return { ok: false, why: "song longer than " + SCORE_LIMITS.maxSamples + " samples" }
    const out = new Float32Array(total)
    const mix = score.mix
    const attack = Math.round(r * 0.004), release = Math.round(r * 0.03)
    for (let v = 0; v < score.voices.length; v++) {
        const voice = score.voices[v]
        const level = voice.gain * (voice.wave === 1 ? mix.bass : voice.wave === 4 ? mix.danger : v === 0 ? mix.lead : mix["voice" + v])
        if (level <= 0) continue
        const notes = voiceNotes(voice, score.steps)
        for (let n = 0; n < notes.length; n++) {
            const note = notes[n]
            const f = 440 * Math.pow(2, (note.midi - 69) / 12)
            const inc = f / r
            const a = note.start * stepLen, len = note.len * stepLen
            const end = Math.min(total, a + len)
            let ph = 0
            for (let i = a; i < end; i++) {
                const t = i - a
                let env = t < attack ? t / attack : 1
                const left = end - i
                if (left < release) env *= left / release
                env *= 0.6 + 0.4 * Math.exp(-t / (r * 0.25)) // a little brighter at the start of each note
                out[i] += level * env * osc(voice.wave, ph)
                ph += inc
                if (ph >= 1) ph -= Math.floor(ph)
            }
        }
    }
    if (score.drums) {
        let seed = 0x2545f491
        const noise = function() { seed = (Math.imul(seed, 1103515245) + 12345) | 0; return ((seed >>> 16) & 0x7fff) / 16384 - 1 }
        const kickLen = Math.round(r * 0.16), snareLen = Math.round(r * 0.14), hatLen = Math.round(r * 0.05)
        for (let s = 0; s < score.steps; s++) {
            const bits = digit(score.drums.charAt(s))
            if (bits <= 0) continue
            const a = s * stepLen
            if (bits & 1) {
                let ph = 0
                for (let t = 0; t < kickLen && a + t < total; t++) {
                    const f = 45 + 105 * Math.exp(-t / (r * 0.03))
                    ph += f / r
                    out[a + t] += 0.5 * mix.kick * Math.exp(-t / (r * 0.06)) * Math.sin(2 * Math.PI * ph)
                }
            }
            if (bits & 2) {
                for (let t = 0; t < snareLen && a + t < total; t++) {
                    const tone = Math.sin(2 * Math.PI * 185 * t / r)
                    out[a + t] += 0.22 * mix.snare * Math.exp(-t / (r * 0.045)) * (0.75 * noise() + 0.25 * tone)
                }
            }
            if (bits & 4) {
                let prev = 0
                for (let t = 0; t < hatLen && a + t < total; t++) {
                    const x = noise(), hp = x - prev // a crude high-pass: hats are bright
                    prev = x
                    out[a + t] += 0.06 * mix.hat * Math.exp(-t / (r * 0.012)) * hp
                }
            }
        }
    }
    const g = 0.7 * mix.master
    for (let i = 0; i < total; i++) {
        const x = out[i] * g
        out[i] = x > 1 ? 1 : (x < -1 ? -1 : x)
    }
    return { ok: true, samples: out, rate: r, seconds: total / r }
}
