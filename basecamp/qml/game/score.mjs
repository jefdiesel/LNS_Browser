// Game music: a song score (manings-score/1, PACK_FORMAT.md "AUDS") rendered to mono samples.
// Our own small synth, rendering a score as the format's "Rendering" rules say (the Manings release synth):
// oscillator voices on a 16th-note grid and noise drums.
// A score is data: { bpm, bars, voices: [[baseMidi, pattern, wave, gain]...], drums: "hex", mix: {} }
//   steps: 16 per bar, at least 16 and at most 96 (a longer score is cut, a missing bar count is 1);
//          a step lasts 60 / bpm / 4 seconds
//   pattern: one character per step; 0-9a-z = semitones above baseMidi, "_" holds, "." rests; steps past
//          its end rest, characters past the score's last step are never played
//   wave: 1 saw, 2 triangle, 3 sine, 4 pulse 25 %, anything else square
//   notes: a 5 ms attack and an 8 ms release, inside the note's own steps
//   drums: one hex digit per step, bits 1 kick, 2 snare, 4 hat; a shorter line repeats, a longer one is cut.
//          A drum sounds only in its own step: the kick is a falling sine, the snare and hat noise from one
//          linear congruential generator that steps every sample
//   mix: optional levels 0..4: master; kick, snare, hat; a voice's own level is bass for a saw, danger for a pulse,
//        lead for voice 0, else voice<N> (voice1, voice2, ...); the sum times master is clipped to ±0.8
//   effect (kind 1): stops after its last sounding step plus one, rounded up to a bar
// Pure functions, plain ES2016 (Qt's V4 can load it too). Same score and rate -> the same samples on every machine.

const MIN_STEPS = 16, MAX_STEPS = 96
// maxSamples: the longest score the limits allow (96 steps at 30 bpm = 48 s) at the highest rate (96 kHz)
export const SCORE_LIMITS = { textBytes: 4096, minBpm: 30, maxBpm: 2000, maxBars: 32, maxVoices: 8, minSteps: MIN_STEPS, maxSteps: MAX_STEPS, maxGain: 4, maxSamples: 48 * 96000 }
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
    const bpm = j.bpm
    const bars = j.bars === undefined ? 1 : j.bars
    if (typeof bpm !== "number" || !(bpm >= SCORE_LIMITS.minBpm && bpm <= SCORE_LIMITS.maxBpm)) return { ok: false, why: "bpm out of range" }
    if (typeof bars !== "number" || bars !== Math.floor(bars) || bars < 1 || bars > SCORE_LIMITS.maxBars) return { ok: false, why: "bars out of range" }
    const steps = Math.max(MIN_STEPS, Math.min(MAX_STEPS, bars * 16))
    const maxLen = SCORE_LIMITS.maxBars * 16
    const voicesIn = Array.isArray(j.voices) ? j.voices : []
    if (voicesIn.length > SCORE_LIMITS.maxVoices) return { ok: false, why: "more than " + SCORE_LIMITS.maxVoices + " voices" }
    const voices = []
    for (let v = 0; v < voicesIn.length; v++) {
        const x = voicesIn[v]
        if (!Array.isArray(x) || x.length < 4) return { ok: false, why: "voice " + v + " is not [baseMidi, pattern, wave, gain]" }
        const base = x[0], pat = x[1], wave = x[2], gain = x[3]
        if (typeof base !== "number" || base !== Math.floor(base) || base < 0 || base > 127) return { ok: false, why: "voice " + v + " base note out of range" }
        if (typeof pat !== "string" || pat.length > maxLen) return { ok: false, why: "voice " + v + " pattern is not a string of at most " + maxLen + " steps" }
        for (let s = 0; s < pat.length; s++) {
            const c = pat.charAt(s)
            if (c !== "_" && c !== "." && digit(c) < 0) return { ok: false, why: "voice " + v + " pattern has " + JSON.stringify(c) }
            if (c !== "_" && c !== "." && base + digit(c) > 127) return { ok: false, why: "voice " + v + " note above 127" }
        }
        if (typeof wave !== "number" || wave !== Math.floor(wave)) return { ok: false, why: "voice " + v + " wave is not a whole number" }
        if (typeof gain !== "number" || !(gain >= 0 && gain <= SCORE_LIMITS.maxGain)) return { ok: false, why: "voice " + v + " gain out of range" }
        voices.push({ base: base, pattern: pat, wave: wave, gain: gain })
    }
    let drums = ""
    if (j.drums !== undefined) {
        if (typeof j.drums !== "string" || j.drums.length > maxLen) return { ok: false, why: "drums too long" }
        if (!/^[0-9a-fA-F]*$/.test(j.drums)) return { ok: false, why: "drums are not hex" }
        drums = j.drums.toLowerCase()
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

/** Steps a score plays: all of them for a song; for an effect, up to its last sounding step plus one, rounded up to a bar. */
export function scoreSteps(score, effect) {
    if (!effect) return score.steps
    let last = -1
    for (let v = 0; v < score.voices.length; v++) {
        const p = score.voices[v].pattern
        for (let i = 0; i < p.length; i++) if (p.charAt(i) !== ".") last = Math.max(last, i)
    }
    for (let i = 0; i < score.drums.length; i++) if (score.drums.charAt(i) !== "0") last = Math.max(last, i)
    return Math.min(score.steps, Math.max(MIN_STEPS, Math.ceil((last + 2) / 16) * 16))
}

function osc(wave, phase) {
    const t = phase % 1
    if (wave === 1) return 2 * t - 1                    // saw
    if (wave === 2) return 1 - 4 * Math.abs(t - 0.5)    // triangle
    if (wave === 3) return Math.sin(2 * Math.PI * t)    // sine
    if (wave === 4) return t < 0.25 ? 1 : -1            // pulse 25 %
    return t < 0.5 ? 1 : -1                             // square
}

/** The notes of one voice: [{ start, len, midi }] in steps ("_" extends the note before it, "." ends it; past the pattern's end it rests). */
export function voiceNotes(v, steps) {
    const notes = []
    let cur = null
    for (let s = 0; s < steps; s++) {
        const c = s < v.pattern.length ? v.pattern.charAt(s) : "."
        if (c === "_") { if (cur) cur.len++; continue }
        if (c === ".") { cur = null; continue }
        cur = { start: s, len: 1, midi: v.base + digit(c) }
        notes.push(cur)
    }
    return notes
}

/**
 * The score as mono samples: { ok: true, samples: Float32Array (-0.8..0.8), rate, seconds } or { ok: false, why }.
 * rate: samples a second (8000..96000). A song is one loop: steps × 60 / bpm / 4 seconds, rounded up to a sample.
 * opts (optional): { effect: true } trims it as an effect (scoreSteps); { maxSeconds } renders at most that long.
 */
export function renderScore(score, rate, opts) {
    const w = scoreRenderer(score, rate, opts)
    if (!w.ok) return w
    w.render(w.samples.length)
    return { ok: true, samples: w.samples, rate: w.rate, seconds: w.seconds }
}

/**
 * The same samples as renderScore, made a slice at a time (a player can spread a long song over several frames):
 * { ok: true, samples, rate, seconds, done, render(n) } or { ok: false, why }. render(n) makes up to n more
 * samples into `samples` and returns true once all are made (then `done` is true).
 */
export function scoreRenderer(score, rate, opts) {
    const o = opts || {}
    const r = Math.floor(rate)
    if (!(r >= 8000 && r <= 96000)) return { ok: false, why: "rate out of range" }
    const step = 60 / score.bpm / 4, steps = scoreSteps(score, !!o.effect)
    let total = Math.ceil(step * steps * r)
    if (typeof o.maxSeconds === "number" && o.maxSeconds > 0) total = Math.min(total, Math.ceil(o.maxSeconds * r))
    if (total > SCORE_LIMITS.maxSamples) return { ok: false, why: "song longer than " + SCORE_LIMITS.maxSamples + " samples" }
    const mix = score.mix
    // each voice: the note sounding at each step (or null), its frequency and its level
    const voices = []
    for (let v = 0; v < score.voices.length; v++) {
        const voice = score.voices[v]
        const gain = voice.gain * (voice.wave === 1 ? mix.bass : voice.wave === 4 ? mix.danger : v === 0 ? mix.lead : mix["voice" + v])
        const at = []
        for (let s = 0; s < steps; s++) at.push(null)
        const notes = voiceNotes(voice, steps)
        for (let n = 0; n < notes.length; n++) {
            const nt = notes[n]
            const note = { from: nt.start * step, to: (nt.start + nt.len) * step, freq: 440 * Math.pow(2, (nt.midi - 69) / 12) }
            for (let s = nt.start; s < nt.start + nt.len; s++) at[s] = note
        }
        voices.push({ at: at, wave: voice.wave, gain: gain })
    }
    const drums = score.drums || "0"
    const out = new Float32Array(total)
    let seed = 0x12345678, k = 0
    const w = { ok: true, samples: out, rate: r, seconds: total / r, done: total === 0, render: null }
    w.render = function(count) {
        const end = Math.min(total, k + Math.max(0, Math.floor(count)))
        for (; k < end; k++) {
            const t = k / r, n = Math.min(steps - 1, Math.floor(t / step)), local = t - n * step
            const hit = Math.max(0, digit(drums.charAt(n % drums.length)))
            let x = 0
            for (let v = 0; v < voices.length; v++) {
                const vo = voices[v], note = vo.at[n]
                if (!note) continue
                const env = Math.max(0, Math.min((t - note.from) / 0.005, (note.to - t) / 0.008, 1))
                x += osc(vo.wave, note.freq * t) * env * vo.gain
            }
            if ((hit & 1) && local < 0.11) x += Math.sin(2 * Math.PI * (115 * local - 310 * local * local)) * Math.exp(-28 * local) * 0.2 * mix.kick
            seed = (Math.imul(seed, 1664525) + 1013904223) | 0 // the noise runs every sample, drum or not
            const noise = ((seed >>> 0) / 4294967296) * 2 - 1
            if ((hit & 2) && local < 0.1) x += noise * Math.exp(-38 * local) * 0.1 * mix.snare
            if ((hit & 4) && local < 0.035) x += noise * Math.exp(-105 * local) * 0.014 * mix.hat
            const y = x * mix.master
            out[k] = y > 0.8 ? 0.8 : (y < -0.8 ? -0.8 : y)
        }
        w.done = k >= total
        return w.done
    }
    return w
}
