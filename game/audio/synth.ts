/**
 * Every sound in the game, rendered from code. No recorded or downloaded audio: each renderer is
 * original synthesis (oscillators, filtered noise, Karplus-Strong plucks), so there is nothing to license.
 * Renderers are pure and seeded, so a mixdown test hears exactly what the browser plays.
 */
import { mulberry32 } from "@/lib/rng";
import type { AudioId } from "./mix";
import {
  addAt,
  addWrapped,
  biquad,
  edges,
  envelope,
  loopify,
  midiHz,
  normalize,
  samples,
  sawAt,
  smooth,
  type Rng,
} from "./dsp";

/** Render rate. Browsers resample; 32 kHz keeps render time and memory down with no audible loss here. */
export const SYNTH_RATE = 32000;

const TAU = Math.PI * 2;
const noise = (rng: Rng) => rng() * 2 - 1;

// ---------- instruments ----------

type Voice = (out: Float32Array, at: number, hz: number, seconds: number, vel: number, rate: number, rng: Rng) => void;

const pluck: Voice = (out, at, hz, seconds, vel, rate, rng) => {
  const period = Math.max(2, Math.round(rate / hz));
  const line = new Float32Array(period);
  let prev = 0;
  for (let index = 0; index < period; index += 1) {
    prev = prev * 0.5 + noise(rng) * 0.5;
    line[index] = prev;
  }
  const release = Math.floor(seconds * rate);
  const total = release + Math.floor(0.25 * rate);
  let index = 0;
  for (let n = 0; n < total; n += 1) {
    const current = line[index];
    const next = line[(index + 1) % period];
    line[index] = 0.5 * (current + next) * (n < release ? 0.997 : 0.96);
    index = (index + 1) % period;
    const target = at + n;
    if (target >= 0 && target < out.length) out[target] += current * vel;
  }
};

function sawVoice(opts: { attack: number; release: number; cutoff: number; peakCutoff: number; detune: number; tremolo: number; decay?: number }): Voice {
  return (out, at, hz, seconds, vel, rate) => {
    const filter = biquad("lowpass", opts.cutoff, 0.9, rate);
    const total = Math.floor((seconds + opts.release) * rate);
    const ratios = opts.detune > 0 ? [1, 2 ** (opts.detune / 1200), 2 ** (-opts.detune / 1200)] : [1];
    const phases = ratios.map((_, index) => index * 0.37);
    for (let n = 0; n < total; n += 1) {
      const t = n / rate;
      if (n % 32 === 0) {
        const open = smooth(t / Math.max(0.01, opts.attack));
        filter.set(opts.cutoff + (opts.peakCutoff - opts.cutoff) * open * (opts.decay ? Math.exp(-t / opts.decay) : 1));
      }
      let raw = 0;
      for (let voice = 0; voice < ratios.length; voice += 1) {
        const inc = (hz * ratios[voice]) / rate;
        raw += sawAt(phases[voice], inc);
        phases[voice] = (phases[voice] + inc) % 1;
      }
      const body = Math.min(1, t / opts.attack) * (opts.decay ? 0.35 + 0.65 * Math.exp(-t / opts.decay) : 1);
      const tail = t < seconds ? 1 : Math.max(0, 1 - (t - seconds) / opts.release);
      const trem = opts.tremolo > 0 ? 1 - 0.3 * (0.5 + 0.5 * Math.sin(TAU * opts.tremolo * t)) : 1;
      const target = at + n;
      if (target >= 0 && target < out.length) out[target] += (filter.run(raw / ratios.length) * body * tail * trem * vel);
    }
  };
}

const bass = sawVoice({ attack: 0.005, release: 0.06, cutoff: 180, peakCutoff: 900, detune: 0, tremolo: 0, decay: 0.12 });
const brass = sawVoice({ attack: 0.06, release: 0.12, cutoff: 500, peakCutoff: 2600, detune: 6, tremolo: 0 });
const pad = sawVoice({ attack: 0.35, release: 0.4, cutoff: 600, peakCutoff: 1500, detune: 9, tremolo: 0 });
const tremoloPad = sawVoice({ attack: 0.2, release: 0.3, cutoff: 700, peakCutoff: 1900, detune: 9, tremolo: 9.5 });

function kick(out: Float32Array, at: number, vel: number, rate: number) {
  let phase = 0;
  for (let n = 0; n < 0.3 * rate; n += 1) {
    const t = n / rate;
    phase += (45 + 75 * Math.exp(-t / 0.03)) / rate;
    const target = at + n;
    if (target < out.length) out[target] += Math.sin(TAU * phase) * Math.exp(-t / 0.12) * vel;
  }
}

function snare(out: Float32Array, at: number, vel: number, rate: number, rng: Rng) {
  const band = biquad("bandpass", 1900, 0.8, rate);
  for (let n = 0; n < 0.2 * rate; n += 1) {
    const t = n / rate;
    const target = at + n;
    if (target < out.length) out[target] += (band.run(noise(rng)) * 1.6 * Math.exp(-t / 0.07) + Math.sin(TAU * 190 * t) * 0.5 * Math.exp(-t / 0.04)) * vel;
  }
}

function hat(out: Float32Array, at: number, vel: number, rate: number, rng: Rng, decay = 0.025) {
  const high = biquad("highpass", 7000, 0.7, rate);
  for (let n = 0; n < decay * 6 * rate; n += 1) {
    const target = at + n;
    if (target < out.length) out[target] += high.run(noise(rng)) * Math.exp(-n / rate / decay) * vel;
  }
}

function timpani(out: Float32Array, at: number, hz: number, vel: number, rate: number) {
  for (let n = 0; n < 1.4 * rate; n += 1) {
    const t = n / rate;
    const target = at + n;
    const tone = Math.sin(TAU * hz * t) + 0.5 * Math.sin(TAU * hz * 1.5 * t) * Math.exp(-t / 0.2);
    if (target < out.length) out[target] += tone * Math.exp(-t / 0.45) * Math.min(1, t / 0.004) * vel;
  }
}

// ---------- sequencer ----------

type Note = readonly [beat: number, beats: number, midi: number, vel: number];

function sequence(out: Float32Array, notes: readonly Note[], voice: Voice, bpm: number, rate: number, rng: Rng) {
  const beat = 60 / bpm;
  for (const [at, beats, midi, vel] of notes) voice(out, Math.round(at * beat * rate), midiHz(midi), beats * beat, vel, rate, rng);
}

function chordNotes(chords: readonly (readonly number[])[], beatsPerChord: number, pattern: readonly [number, number, number][]): Note[] {
  const notes: Note[] = [];
  chords.forEach((chord, index) => {
    for (const [offset, beats, vel] of pattern) for (const midi of chord) notes.push([index * beatsPerChord + offset, beats, midi, vel]);
  });
  return notes;
}

/** Renders `beats` of music, folding the ringing tail back into the head so the buffer loops. */
function renderLoop(bpm: number, beats: number, rate: number, draw: (out: Float32Array, beatSamples: number) => void, loop = true) {
  const length = Math.round((beats * 60 * rate) / bpm);
  const tail = Math.floor(1.5 * rate);
  const scratch = new Float32Array(length + tail);
  draw(scratch, (60 * rate) / bpm);
  if (!loop) return normalize(edges(scratch, rate, 0.01), 0.9);
  const out = scratch.slice(0, length);
  for (let index = 0; index < tail; index += 1) out[index % length] += scratch[length + index];
  return normalize(out, 0.9);
}

/** Title and lobby: D major, an easy two-step with a picked melody. 104 BPM, 8 bars. */
function lobbyLoop(rate: number) {
  const rng = mulberry32(101);
  const D = [62, 66, 69];
  const Bm = [59, 62, 66];
  const G = [59, 62, 67];
  const A = [61, 64, 69];
  const melody: Note[] = [
    [0, 1, 69, 1], [1, 0.5, 66, 0.8], [1.5, 0.5, 69, 0.8], [2, 1.5, 74, 1], [3.5, 0.5, 71, 0.8],
    [4, 1, 69, 1], [5, 1, 66, 0.8], [6, 1, 62, 0.8], [7, 1, 66, 0.8],
    [8, 0.5, 67, 0.9], [8.5, 0.5, 69, 0.8], [9, 1, 71, 1], [10, 1, 74, 0.9], [11, 1, 71, 0.8],
    [12, 1.5, 69, 1], [13.5, 0.5, 71, 0.8], [14, 1, 73, 0.9], [15, 1, 76, 0.9],
    [16, 1, 78, 1], [17, 0.5, 76, 0.8], [17.5, 0.5, 74, 0.8], [18, 1.5, 69, 1], [19.5, 0.5, 66, 0.8],
    [20, 1, 71, 1], [21, 1, 69, 0.8], [22, 1.5, 66, 0.9], [23.5, 0.5, 64, 0.8],
    [24, 0.5, 62, 0.9], [24.5, 0.5, 64, 0.8], [25, 1, 67, 0.9], [26, 0.5, 69, 0.8], [26.5, 0.5, 71, 0.8], [27, 1, 73, 0.9],
    [28, 2.5, 74, 1], [30.5, 0.5, 69, 0.7],
  ];
  const roots: [number, number][] = [[38, 45], [35, 42], [43, 38], [45, 40], [38, 45], [35, 42], [43, 45], [38, 45]];
  const bassNotes: Note[] = roots.flatMap(([root, fifth], bar) => [
    [bar * 4, 0.9, root, 1] as const,
    [bar * 4 + 2, 0.9, bar === 6 ? 45 : fifth, 0.85] as const,
  ]);
  const strum = (chord: readonly number[], beat: number): Note[] => chord.map((midi, index) => [beat + index * 0.03, 0.45, midi, 0.32] as const);
  const bars = [D, Bm, G, A, D, Bm, G, D];
  const comp: Note[] = bars.flatMap((chord, bar) => [...strum(chord, bar * 4 + 1), ...strum(bar === 6 ? A : chord, bar * 4 + 3)]);
  return renderLoop(104, 32, rate, (out, beat) => {
    sequence(out, melody, pluck, 104, rate, rng);
    sequence(out, comp, pluck, 104, rate, rng);
    sequence(out, bassNotes, bass, 104, rate, rng);
    for (let step = 0; step < 64; step += 1) hat(out, Math.round(step * 0.5 * beat), step % 2 ? 0.05 : 0.09, rate, rng, 0.02);
  });
}

const RACE_BPM = 152;
const RACE_BARS: readonly (readonly number[])[] = [
  [57, 60, 64], [57, 60, 64], [53, 57, 60], [55, 59, 62],
  [57, 60, 64], [57, 60, 64], [53, 57, 60], [52, 56, 59],
];

/** Race base: galloping bass ostinato and a kit. A minor, 152 BPM, 8 bars. */
function raceBaseLoop(rate: number) {
  const rng = mulberry32(202);
  const gallop: Note[] = RACE_BARS.flatMap((chord, bar) => {
    const root = chord[0] - 12;
    return Array.from({ length: 4 }, (_, beat) => [
      [bar * 4 + beat, 0.3, root, 1] as const,
      [bar * 4 + beat + 0.5, 0.2, root, 0.6] as const,
      [bar * 4 + beat + 0.75, 0.2, beat === 3 ? root + 7 : root, 0.7] as const,
    ]).flat();
  });
  return renderLoop(RACE_BPM, 32, rate, (out, beat) => {
    sequence(out, gallop, bass, RACE_BPM, rate, rng);
    for (let step = 0; step < 32; step += 1) {
      const at = Math.round(step * beat);
      if (step % 2 === 0) kick(out, at, 0.9, rate);
      else snare(out, at, 0.45, rate, rng);
    }
    for (let step = 0; step < 64; step += 1) hat(out, Math.round(step * 0.5 * beat), step % 2 ? 0.16 : 0.08, rate, rng);
  });
}

/** Race tension layer, same length and tempo as the base: tremolo strings, brass stabs, a rising line. */
function raceTensionLoop(rate: number) {
  const rng = mulberry32(303);
  const strings = chordNotes(RACE_BARS, 4, [[0, 3.9, 0.22]]);
  const stabs = chordNotes(RACE_BARS.map((chord) => [chord[0] - 12, chord[2] - 12]), 4, [[0, 0.35, 0.5], [2.5, 0.35, 0.4]]);
  const line: Note[] = [
    [16, 1.5, 69, 0.6], [17.5, 0.5, 72, 0.6], [18, 2, 76, 0.7],
    [20, 1.5, 74, 0.6], [21.5, 0.5, 72, 0.6], [22, 2, 71, 0.65],
    [24, 1, 72, 0.65], [25, 1, 74, 0.7], [26, 1, 76, 0.75], [27, 1, 77, 0.8],
    [28, 2, 76, 0.85], [30, 2, 80, 0.9],
  ];
  const arp: Note[] = RACE_BARS.flatMap((chord, bar) =>
    Array.from({ length: 16 }, (_, step) => [bar * 4 + step * 0.25, 0.2, chord[step % 3] + 12, step % 4 === 0 ? 0.3 : 0.18] as const),
  );
  return renderLoop(RACE_BPM, 32, rate, (out, beat) => {
    sequence(out, strings, tremoloPad, RACE_BPM, rate, rng);
    sequence(out, stabs, brass, RACE_BPM, rate, rng);
    sequence(out, line, brass, RACE_BPM, rate, rng);
    sequence(out, arp, pluck, RACE_BPM, rate, rng);
    for (let step = 0; step < 16; step += 1) snare(out, Math.round((28 + step * 0.25) * beat), 0.08 + step * 0.02, rate, rng);
  });
}

/** Result sting: an A major brass flourish over timpani. Plays once. */
function stingOneShot(rate: number) {
  const rng = mulberry32(404);
  const flourish: Note[] = [
    [0, 0.5, 69, 0.8], [0.5, 0.5, 73, 0.8], [1, 0.5, 76, 0.85],
    [1.5, 3, 81, 1], [1.5, 3, 76, 0.6], [1.5, 3, 73, 0.6], [1.5, 3, 69, 0.6],
  ];
  return renderLoop(140, 5, rate, (out, beat) => {
    sequence(out, flourish, brass, 140, rate, rng);
    sequence(out, [[1.5, 3, 57, 0.5], [1.5, 3, 64, 0.4]], pad, 140, rate, rng);
    timpani(out, 0, midiHz(45), 0.7, rate);
    timpani(out, Math.round(1.5 * beat), midiHz(45), 0.9, rate);
    hat(out, Math.round(1.5 * beat), 0.35, rate, rng, 0.6);
  }, false);
}

// ---------- crowd ----------

const VOWELS: readonly [number, number][] = [[730, 1090], [530, 1840], [270, 2290], [570, 840], [300, 870], [660, 1720]];

type CrowdSpec = {
  seconds: number;
  voices: number;
  pitch: [number, number];
  vowels: readonly number[];
  syllableS: [number, number];
  level: (t: number) => number;
  glide?: (t: number) => number;
};

function crowd(spec: CrowdSpec, rate: number, rng: Rng) {
  const out = samples(spec.seconds, rate);
  for (let voice = 0; voice < spec.voices; voice += 1) {
    const f0 = spec.pitch[0] + rng() * (spec.pitch[1] - spec.pitch[0]);
    const first = biquad("bandpass", 600, 5, rate);
    const second = biquad("bandpass", 1500, 7, rate);
    let phase = rng();
    let f1 = 600;
    let f2 = 1500;
    let target = VOWELS[spec.vowels[0]];
    let gate = 0;
    let open = rng() < 0.7;
    let nextChange = rng() * spec.syllableS[1];
    const wobble = rng() * TAU;
    for (let n = 0; n < out.length; n += 1) {
      const t = n / rate;
      if (t >= nextChange) {
        target = VOWELS[spec.vowels[Math.floor(rng() * spec.vowels.length)]];
        open = rng() < 0.72;
        nextChange = t + spec.syllableS[0] + rng() * (spec.syllableS[1] - spec.syllableS[0]);
      }
      if (n % 64 === 0) {
        f1 += (target[0] - f1) * 0.25;
        f2 += (target[1] - f2) * 0.25;
        first.set(f1);
        second.set(f2);
      }
      gate += ((open ? 1 : 0) - gate) * 0.002;
      const hz = f0 * (spec.glide?.(t) ?? 1) * (1 + 0.03 * Math.sin(TAU * 4.5 * t + wobble));
      const inc = hz / rate;
      const source = 0.7 * sawAt(phase, inc) + 0.3 * noise(rng);
      phase = (phase + inc) % 1;
      out[n] += (first.run(source) + 0.6 * second.run(source)) * gate * spec.level(t);
    }
  }
  return out;
}

function crowdBed(rate: number) {
  const rng = mulberry32(505);
  const seconds = 7;
  const out = crowd({ seconds, voices: 22, pitch: [100, 260], vowels: [0, 1, 2, 3, 4, 5], syllableS: [0.12, 0.32], level: () => 1 }, rate, rng);
  const room = biquad("lowpass", 700, 0.7, rate);
  for (let n = 0; n < out.length; n += 1) out[n] += room.run(noise(rng)) * 0.9;
  return normalize(loopify(out, 1.2, rate), 0.9);
}

function cheer(rate: number) {
  const rng = mulberry32(606);
  const seconds = 4.2;
  const level = (t: number) => smooth(t / 0.35) * (t < 2 ? 1 : Math.exp(-(t - 2) / 0.8));
  const out = crowd({ seconds, voices: 26, pitch: [180, 420], vowels: [0, 5, 1], syllableS: [0.3, 0.9], level }, rate, rng);
  for (let clap = 0; clap < 140; clap += 1) {
    const at = (0.25 + rng() * 2.8) * rate;
    const band = biquad("bandpass", 1300 + rng() * 1400, 1.2, rate);
    const burst = samples(0.03, rate);
    for (let n = 0; n < burst.length; n += 1) burst[n] = band.run(noise(rng)) * Math.exp(-n / rate / 0.008) * 6;
    addAt(out, burst, at, level(at / rate) * 0.5);
  }
  for (let whistle = 0; whistle < 3; whistle += 1) {
    const at = (0.4 + whistle * 0.7 + rng() * 0.2) * rate;
    const base = 2100 + rng() * 600;
    const tone = samples(0.55, rate);
    let phase = 0;
    for (let n = 0; n < tone.length; n += 1) {
      const t = n / rate;
      phase += (base * (1 + 0.25 * Math.sin(Math.PI * (t / 0.55)))) / rate;
      tone[n] = Math.sin(TAU * phase) * Math.sin(Math.PI * (t / 0.55)) * 0.25;
    }
    addAt(out, tone, at);
  }
  return normalize(edges(out, rate, 0.05), 0.9);
}

function gasp(rate: number) {
  const rng = mulberry32(707);
  const level = (t: number) => smooth(t / 0.1) * Math.exp(-t / 0.55);
  const out = crowd({ seconds: 1.8, voices: 22, pitch: [150, 330], vowels: [3, 4], syllableS: [2, 3], level, glide: (t) => 1 - 0.18 * smooth(t / 1.2) }, rate, rng);
  return normalize(edges(out, rate, 0.05), 0.9);
}

// ---------- hooves ----------

function hoofHit(rate: number, rng: Rng) {
  const out = samples(0.12, rate);
  const body = biquad("bandpass", 300 + rng() * 120, 1, rate);
  const grit = biquad("highpass", 2500, 0.7, rate);
  const hz = 80 + rng() * 30;
  for (let n = 0; n < out.length; n += 1) {
    const t = n / rate;
    out[n] = Math.sin(TAU * hz * t) * Math.exp(-t / 0.03) + body.run(noise(rng)) * 2.2 * Math.exp(-t / 0.025) + grit.run(noise(rng)) * 0.25 * Math.exp(-t / 0.006);
  }
  return out;
}

const STRIDE_S = 0.42;
const STRIDES = 6;
/** Four-beat gallop: hind, hind, fore, fore, then the airborne beat. */
const FOOTFALLS: readonly [number, number][] = [[0, 0.8], [0.075, 0.9], [0.18, 0.75], [0.255, 1]];

function hooves(rate: number, horses: number, seed: number) {
  const rng = mulberry32(seed);
  const out = samples(STRIDE_S * STRIDES, rate);
  const hits = Array.from({ length: 6 }, () => hoofHit(rate, rng));
  for (let horse = 0; horse < horses; horse += 1) {
    const offset = horses === 1 ? 0 : rng() * STRIDE_S;
    const level = horses === 1 ? 1 : 0.6 + rng() * 0.4;
    for (let stride = 0; stride < STRIDES; stride += 1) {
      for (const [at, vel] of FOOTFALLS) {
        const jitter = horses === 1 ? 0 : (rng() - 0.5) * 0.012;
        addWrapped(out, hits[Math.floor(rng() * hits.length)], (stride * STRIDE_S + offset + at + jitter) * rate, vel * level);
      }
    }
  }
  return normalize(out, 0.9);
}

// ---------- engine ----------

const ENGINE_FIRE_HZ = 40;

/** One second of a single-cylinder two-stroke at idle, an exact whole number of firings so it loops. */
function engineLoop(rate: number) {
  const rng = mulberry32(808);
  const settle = samples(1, rate);
  const length = settle.length;
  const raw = new Float32Array(length * 2);
  const low = biquad("lowpass", 2400, 0.8, rate);
  for (let n = 0; n < raw.length; n += 1) {
    const cycle = ((n / rate) * ENGINE_FIRE_HZ) % 1;
    const pulse = Math.exp(-cycle * 7) * (Math.sin(TAU * cycle * 3) + 0.6 * Math.sin(TAU * cycle * 7.3)) + noise(rng) * 0.35 * Math.exp(-cycle * 5);
    raw[n] = Math.tanh(low.run(pulse) * 2.2);
  }
  return normalize(raw.slice(length), 0.9);
}

// ---------- one-shots ----------

function oneShot(seconds: number, rate: number, draw: (t: number, n: number) => number) {
  const out = samples(seconds, rate);
  for (let n = 0; n < out.length; n += 1) out[n] = draw(n / rate, n);
  return normalize(edges(out, rate), 0.9);
}

/** Inharmonic partials of a struck bell: frequency ratio, level, decay per second. */
const BELL_PARTIALS = [[1, 0.5, 4], [2.32, 0.3, 6], [4.25, 0.18, 9], [6.63, 0.1, 13], [9.38, 0.06, 18]] as const;

function bell(rate: number) {
  return oneShot(1.4, rate, (t) => {
    let value = 0;
    for (const [ratio, level, decay] of BELL_PARTIALS) value += Math.sin(TAU * 880 * ratio * t) * level * Math.exp(-t * decay);
    return value;
  });
}

/** The stall doors crashing open: resonant metal clanks spread over 90 ms, over a low thump. */
function gate(rate: number) {
  const rng = mulberry32(909);
  const out = samples(0.6, rate);
  for (let clank = 0; clank < 7; clank += 1) {
    const at = rng() * 0.09 * rate;
    const hit = samples(0.4, rate);
    const modes = [700 + rng() * 300, 1600 + rng() * 400, 2800 + rng() * 600].map((hz) => biquad("bandpass", hz, 18, rate));
    for (let n = 0; n < hit.length; n += 1) {
      const excite = n < 0.003 * rate ? noise(rng) : 0;
      hit[n] = modes.reduce((sum, mode) => sum + mode.run(excite), 0) * Math.exp(-n / rate / 0.12);
    }
    addAt(out, hit, at, 0.6 + rng() * 0.4);
  }
  for (let n = 0; n < out.length; n += 1) out[n] += Math.sin(TAU * 70 * (n / rate)) * Math.exp(-n / rate / 0.06) * 0.02;
  return normalize(edges(out, rate), 0.9);
}

function click(rate: number) {
  const rng = mulberry32(1001);
  return oneShot(0.045, rate, (t) => Math.sin(TAU * 1500 * t) * Math.exp(-t / 0.007) + noise(rng) * 0.15 * Math.exp(-t / 0.002));
}

function thud(rate: number) {
  const rng = mulberry32(1102);
  const low = biquad("lowpass", 420, 0.8, rate);
  let phase = 0;
  return oneShot(0.7, rate, (t) => {
    phase += (38 + 50 * Math.exp(-t / 0.05)) / rate;
    return Math.tanh((Math.sin(TAU * phase) * Math.exp(-t / 0.22) + low.run(noise(rng)) * 2.5 * Math.exp(-t / 0.09)) * 1.6);
  });
}

/** A whinny: a bright voice that leaps up, then trills down, through two horse-throat formants. */
function whinny(rate: number) {
  const rng = mulberry32(1203);
  const first = biquad("bandpass", 1100, 3, rate);
  const second = biquad("bandpass", 2500, 4, rate);
  const breath = biquad("bandpass", 3200, 1.5, rate);
  const seconds = 1.45;
  let phase = 0;
  let trill = 0;
  return oneShot(seconds, rate, (t) => {
    const contour = t < 0.09 ? 620 + 520 * smooth(t / 0.09) : 1140 * Math.pow(420 / 1140, smooth((t - 0.09) / 1.25));
    const trillHz = 17 - 8 * Math.min(1, t / 1.3);
    trill += trillHz / rate;
    const wave = Math.sin(TAU * trill);
    const hz = contour * (1 + 0.07 * wave);
    const inc = hz / rate;
    const source = sawAt(phase, inc) * (1 + 0.35 * Math.sin(TAU * phase * 0.5));
    phase = (phase + inc) % 1;
    const amp = Math.min(1, t / 0.03) * (t > seconds - 0.35 ? (seconds - t) / 0.35 : 1) * (0.55 + 0.45 * (0.5 + 0.5 * wave));
    return (first.run(source) + 0.7 * second.run(source) + breath.run(noise(rng)) * 0.25) * amp;
  });
}

/**
 * A giant's footfall: a sub thump dropping from 74 to 34 Hz, an octave above it so laptop and phone
 * speakers still hear the weight, a dull impact burst, a crack of grit, and a long ground rumble.
 */
function titanStep(rate: number) {
  const rng = mulberry32(1304);
  const impact = biquad("lowpass", 220, 0.7, rate);
  const rumble = biquad("lowpass", 90, 0.7, rate);
  const grit = biquad("bandpass", 900, 1.2, rate);
  let phase = 0;
  let octave = 0;
  return oneShot(1.6, rate, (t) => {
    const hz = 34 + 40 * Math.exp(-t / 0.06);
    phase += hz / rate;
    octave += (hz * 2.02) / rate;
    const sub = Math.sin(TAU * phase) * Math.exp(-t / 0.45);
    const punch = Math.sin(TAU * octave) * 0.7 * Math.exp(-t / 0.12);
    const hit = impact.run(noise(rng)) * 6 * Math.exp(-t / 0.07);
    const ground = rumble.run(noise(rng)) * 4 * Math.exp(-t / 0.7);
    const crack = grit.run(noise(rng)) * 1.5 * Math.exp(-t / 0.012);
    return Math.tanh((sub + punch + hit + ground + crack) * 2.2);
  });
}

function titanRoar(rate: number) {
  const rng = mulberry32(1405);
  const formants = [biquad("bandpass", 480, 4, rate), biquad("bandpass", 1050, 5, rate), biquad("bandpass", 2300, 6, rate)];
  const seconds = 2.3;
  let phase = 0;
  let drift = 0;
  return oneShot(seconds, rate, (t) => {
    drift += (noise(rng) * 0.4 - drift) * 0.002;
    const hz = (95 - 25 * smooth(t / seconds)) * (1 + drift * 0.2);
    const inc = hz / rate;
    const source = sawAt(phase, inc) + noise(rng) * 0.5;
    phase = (phase + inc) % 1;
    const voiced = formants[0].run(source) + 0.8 * formants[1].run(source) + 0.4 * formants[2].run(source);
    const amp = smooth(t / 0.3) * (t > 0.9 ? Math.exp(-(t - 0.9) / 0.55) : 1);
    return Math.tanh((voiced * 2.5 + Math.sin(TAU * 46 * t) * 0.5) * amp * 1.8);
  });
}

function chomp(rate: number) {
  const rng = mulberry32(1506);
  const out = samples(0.9, rate);
  for (const start of [0, 0.2]) {
    const band = biquad("bandpass", 1800, 1, rate);
    for (let tick = 0; tick < 12; tick += 1) {
      const at = (start + rng() * 0.12) * rate;
      const burst = samples(0.01, rate);
      for (let n = 0; n < burst.length; n += 1) burst[n] = band.run(noise(rng)) * Math.exp(-n / rate / 0.003) * 3;
      addAt(out, burst, at, 0.5 + rng() * 0.5);
    }
    const thump = samples(0.18, rate);
    for (let n = 0; n < thump.length; n += 1) thump[n] = Math.sin(TAU * 85 * (n / rate)) * Math.exp(-n / rate / 0.05);
    addAt(out, thump, start * rate, 0.8);
  }
  const squelch = biquad("bandpass", 1500, 4, rate);
  for (let n = Math.floor(0.38 * rate); n < out.length; n += 1) {
    const t = n / rate - 0.38;
    if (n % 32 === 0) squelch.set(1500 * Math.pow(0.25, t / 0.4));
    out[n] += squelch.run(noise(rng)) * 1.5 * Math.sin(Math.PI * Math.min(1, t / 0.45));
  }
  return normalize(edges(out, rate), 0.9);
}

/** A grazing horse: a soft snort and a few munches. Meant to sit quietly under the race. */
function graze(rate: number) {
  const rng = mulberry32(1607);
  const out = samples(1.8, rate);
  const snort = biquad("bandpass", 650, 1.5, rate);
  for (let n = 0; n < 0.3 * rate; n += 1) out[n] += snort.run(noise(rng)) * 2 * envelope(n / rate, 0.03, 0.08);
  for (const start of [0.45, 0.82, 1.18, 1.52]) {
    const band = biquad("bandpass", 2300, 2, rate);
    for (let tick = 0; tick < 6; tick += 1) {
      const burst = samples(0.008, rate);
      for (let n = 0; n < burst.length; n += 1) burst[n] = band.run(noise(rng)) * Math.exp(-n / rate / 0.002) * 2;
      addAt(out, burst, (start + rng() * 0.08) * rate, 0.6);
    }
  }
  return normalize(edges(out, rate), 0.9);
}

function whoosh(rate: number) {
  const rng = mulberry32(1708);
  const band = biquad("bandpass", 400, 2, rate);
  const seconds = 0.75;
  return oneShot(seconds, rate, (t, n) => {
    if (n % 16 === 0) band.set(400 * Math.pow(3800 / 400, t / seconds));
    return band.run(noise(rng)) * Math.sin((Math.PI * t) / seconds) ** 2;
  });
}

/** Cartoon summon: a rising pop, a puff, three sparkle pings. */
function bikePop(rate: number) {
  const rng = mulberry32(1809);
  const puff = biquad("lowpass", 900, 0.7, rate);
  let phase = 0;
  return oneShot(0.6, rate, (t) => {
    phase += (250 + 1150 * smooth(t / 0.06)) / rate;
    const pop = Math.sin(TAU * phase) * Math.exp(-t / 0.08);
    const air = puff.run(noise(rng)) * 1.5 * Math.exp(-t / 0.15);
    let sparkle = 0;
    [2093, 2637, 3136].forEach((hz, index) => {
      const local = t - 0.06 * (index + 1);
      if (local > 0) sparkle += Math.sin(TAU * hz * local) * Math.exp(-local / 0.12) * 0.35;
    });
    return pop + air + sparkle;
  });
}

const RENDER: Record<AudioId, (rate: number) => Float32Array> = {
  lobby: lobbyLoop,
  raceBase: raceBaseLoop,
  raceTension: raceTensionLoop,
  crowd: crowdBed,
  hoofSingle: (rate) => hooves(rate, 1, 2001),
  hoofPack: (rate) => hooves(rate, 8, 2002),
  engine: engineLoop,
  sting: stingOneShot,
  bell,
  gate,
  click,
  thud,
  whinny,
  gasp,
  titanStep,
  titanRoar,
  chomp,
  graze,
  whoosh,
  bikePop,
  cheer,
};

/** Crowd voices carry nothing above 8 kHz, so they render at half rate: half the main-thread time. */
const CROWD_RATE = SYNTH_RATE / 2;
const HALF_RATE: ReadonlySet<AudioId> = new Set(["crowd", "cheer", "gasp"]);

export function renderSound(id: AudioId): { data: Float32Array; rate: number } {
  const rate = HALF_RATE.has(id) ? CROWD_RATE : SYNTH_RATE;
  return { data: RENDER[id](rate), rate };
}

export const AUDIO_IDS = Object.keys(RENDER) as AudioId[];
