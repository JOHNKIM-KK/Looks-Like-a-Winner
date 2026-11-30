/** Small offline DSP kit. Everything renders into mono Float32Arrays, no WebAudio. */

export type Rng = () => number;

export function samples(seconds: number, rate: number) {
  return new Float32Array(Math.ceil(seconds * rate));
}

export function midiHz(midi: number) {
  return 440 * 2 ** ((midi - 69) / 12);
}

export type FilterKind = "lowpass" | "highpass" | "bandpass";

/** RBJ biquad. `set` retunes it without resetting state, so sweeps stay click-free. */
export function biquad(kind: FilterKind, freq: number, q: number, rate: number) {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let a1 = 0;
  let a2 = 0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const set = (hz: number, quality = q) => {
    const w = (2 * Math.PI * Math.min(Math.max(hz, 10), rate * 0.45)) / rate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * quality);
    const a0 = 1 + alpha;
    if (kind === "lowpass") {
      b0 = (1 - cos) / 2 / a0;
      b1 = (1 - cos) / a0;
      b2 = b0;
    } else if (kind === "highpass") {
      b0 = (1 + cos) / 2 / a0;
      b1 = -(1 + cos) / a0;
      b2 = b0;
    } else {
      b0 = alpha / a0;
      b1 = 0;
      b2 = -alpha / a0;
    }
    a1 = (-2 * cos) / a0;
    a2 = (1 - alpha) / a0;
  };
  set(freq);
  const run = (x: number) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
  return { run, set };
}

/** Band-limited sawtooth step (polyBLEP). `phase` in [0, 1), `inc` = hz / rate. */
export function sawAt(phase: number, inc: number) {
  let value = 2 * phase - 1;
  if (phase < inc) {
    const t = phase / inc;
    value -= t + t - t * t - 1;
  } else if (phase > 1 - inc) {
    const t = (phase - 1) / inc;
    value -= t * t + t + t + 1;
  }
  return value;
}

export function envelope(t: number, attack: number, decay: number) {
  if (t < 0) return 0;
  return t < attack ? t / attack : Math.exp(-(t - attack) / decay);
}

export function smooth(value: number) {
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
}

/** Adds `source` into `out` at `offset`, wrapping past the end so a loop stays seamless. */
export function addWrapped(out: Float32Array, source: Float32Array, offset: number, gain = 1) {
  const start = ((Math.round(offset) % out.length) + out.length) % out.length;
  for (let index = 0; index < source.length; index += 1) out[(start + index) % out.length] += source[index] * gain;
}

export function addAt(out: Float32Array, source: Float32Array, offset: number, gain = 1) {
  const start = Math.round(offset);
  const end = Math.min(out.length, start + source.length);
  for (let index = Math.max(0, start); index < end; index += 1) out[index] += source[index - start] * gain;
}

export function peak(data: Float32Array) {
  let max = 0;
  for (const value of data) max = Math.max(max, Math.abs(value));
  return max;
}

/** Scales to an exact peak so every cue's loudness is set by the mix table, not by the renderer. */
export function normalize(data: Float32Array, target = 0.9) {
  const max = peak(data);
  if (max === 0) return data;
  const scale = target / max;
  for (let index = 0; index < data.length; index += 1) data[index] *= scale;
  return data;
}

/** Folds the last `fade` seconds into the head with an equal-power crossfade, so the result loops. */
export function loopify(data: Float32Array, fade: number, rate: number) {
  const overlap = Math.min(Math.floor(fade * rate), Math.floor(data.length / 2));
  const out = data.slice(0, data.length - overlap);
  for (let index = 0; index < overlap; index += 1) {
    const mix = index / overlap;
    out[index] = data[index] * Math.sin((mix * Math.PI) / 2) + data[data.length - overlap + index] * Math.cos((mix * Math.PI) / 2);
  }
  return out;
}

/** Short fade at both ends so a one-shot never starts or stops on a click. */
export function edges(data: Float32Array, rate: number, seconds = 0.004) {
  const span = Math.min(Math.floor(seconds * rate), Math.floor(data.length / 2));
  for (let index = 0; index < span; index += 1) {
    const gain = index / span;
    data[index] *= gain;
    data[data.length - 1 - index] *= gain;
  }
  return data;
}
