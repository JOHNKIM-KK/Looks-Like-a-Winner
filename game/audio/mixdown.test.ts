/**
 * Offline mixdown of whole races through the same tables the engine plays, at full volume and
 * before the limiter. Checks the mix cannot clip and that music sits under the effects.
 * `AUDIO_WAV=<dir>` also writes each mix as a 16-bit WAV to listen to.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fieldHorses } from "@/lib/field";
import type { ForcedIncident } from "@/lib/incidents";
import { mockHorses } from "@/lib/mockHorses";
import { SAMPLE_STEP, simulateRace } from "@/lib/race";
import { peak } from "./dsp";
import { BUS_GAIN, LOOPS, SOUNDS, oneShotRate, planRaceAudio, raceBeds, type AudioId, type Bus, type LoopId } from "./mix";
import { AUDIO_IDS, SYNTH_RATE, renderSound } from "./synth";

const RATE = SYNTH_RATE;
const BLOCK = 256;
const cache = new Map<AudioId, { data: Float32Array; rate: number }>();
const timings: Record<string, number> = {};
function sound(id: AudioId) {
  let data = cache.get(id);
  if (!data) {
    const started = performance.now();
    data = renderSound(id);
    timings[id] = Math.round(performance.now() - started);
    cache.set(id, data);
  }
  return data;
}

/** Plays `data` from `offset` at `rate`, looping if asked, into `out` scaled by `gain`. */
function addVoice(out: Float32Array, data: Float32Array, start: number, end: number, gain: number, rate: number, cursor: number, loop: boolean) {
  let read = cursor;
  for (let n = start; n < end; n += 1) {
    if (!loop && read >= data.length - 1) break;
    const index = Math.floor(read) % data.length;
    out[n] += data[index] * gain;
    read += rate;
  }
  return loop ? read % data.length : read;
}

function rms(data: Float32Array, from = 0, to = data.length) {
  let sum = 0;
  for (let index = from; index < to; index += 1) sum += data[index] * data[index];
  return Math.sqrt(sum / Math.max(1, to - from));
}

function writeWav(file: string, data: Float32Array) {
  const bytes = Buffer.alloc(44 + data.length * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + data.length * 2, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(data.length * 2, 40);
  data.forEach((value, index) => bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + index * 2));
  fs.writeFileSync(file, bytes);
}

function mixRace(force: ForcedIncident) {
  const seed = 7;
  const race = simulateRace(fieldHorses(mockHorses, seed), seed, { force });
  const plan = planRaceAudio(race);
  const seconds = plan.winnerAt + 4;
  const length = Math.ceil(seconds * RATE);
  const buses: Record<Bus, Float32Array> = { music: new Float32Array(length), crowd: new Float32Array(length), sfx: new Float32Array(length) };
  const cursors = new Map<LoopId, number>();
  const leadAt = (time: number) => Math.max(...race.horses.map((horse) => horse.samples[Math.min(horse.samples.length - 1, Math.floor(time / SAMPLE_STEP))] ?? 0));
  for (let start = 0; start < length; start += BLOCK) {
    const end = Math.min(length, start + BLOCK);
    const raceTime = start / RATE;
    const beds = raceBeds(plan, { raceTime, started: true, leadProgress: Math.min(1, leadAt(raceTime)), playback: 1, nearHorses: 6 });
    for (const id of ["raceBase", "raceTension", "crowd", "hoofSingle", "hoofPack", "engine"] as const) {
      const level = beds[id];
      if (level.gain <= 0 && !cursors.has(id)) continue;
      const { data, rate } = sound(id);
      cursors.set(id, addVoice(buses[LOOPS[id].bus], data, start, end, level.gain * LOOPS[id].gain, level.rate * (rate / RATE), cursors.get(id) ?? 0, true));
    }
  }
  for (const cue of plan.cues) {
    const at = Math.round(cue.at * RATE);
    const { data, rate } = sound(cue.sound);
    addVoice(buses[SOUNDS[cue.sound].bus], data, at, length, SOUNDS[cue.sound].gain * cue.gain, oneShotRate(cue.sound, 1) * (rate / RATE), 0, false);
  }
  const mix = new Float32Array(length);
  for (const bus of Object.keys(buses) as Bus[]) {
    for (let index = 0; index < length; index += 1) buses[bus][index] *= BUS_GAIN[bus];
    for (let index = 0; index < length; index += 1) mix[index] += buses[bus][index];
  }
  return { plan, buses, mix };
}

const CASES: Record<string, ForcedIncident> = {
  collision: { cause: "collision", mode: "super" },
  titan: { cause: "titan", mode: "run" },
  "graze-bike": { cause: "graze", mode: "bike" },
  sweep: { cause: "sweep" },
};

describe("offline mixdown", () => {
  it("every renderer stays under full scale and loops have no seam jump", () => {
    for (const id of AUDIO_IDS) {
      const { data } = sound(id);
      expect(peak(data), id).toBeLessThanOrEqual(0.9001);
      expect(data.length, id).toBeGreaterThan(0);
    }
    for (const id of Object.keys(LOOPS) as LoopId[]) {
      const { data } = sound(id);
      const seam = Math.abs(data[0] - data[data.length - 1]);
      expect(seam, id).toBeLessThan(0.35);
    }
    console.log("render ms at", RATE, "Hz:", JSON.stringify(timings));
  });

  for (const [name, force] of Object.entries(CASES)) {
    it(`${name}: no clipping at full volume and music under the effects`, () => {
      const { plan, buses, mix } = mixRace(force);
      const incidentWindows = plan.cues.filter((cue) => cue.sound !== "bell" && cue.sound !== "gate" && SOUNDS[cue.sound].bus === "sfx" && SOUNDS[cue.sound].duck > 0);
      let musicDuring = 0;
      let sfxDuring = 0;
      for (const cue of incidentWindows) {
        const from = Math.round(cue.at * RATE);
        const to = Math.min(mix.length, from + Math.round(0.4 * RATE));
        musicDuring = Math.max(musicDuring, rms(buses.music, from, to));
        sfxDuring = Math.max(sfxDuring, rms(buses.sfx, from, to));
      }
      const top = peak(mix);
      const stats = {
        peak: top.toFixed(3),
        peakAt: (mix.findIndex((value) => Math.abs(value) === top) / RATE).toFixed(2),
        winnerAt: plan.winnerAt.toFixed(2),
        cuesNearPeak: plan.cues.filter((cue) => Math.abs(cue.at - mix.findIndex((value) => Math.abs(value) === top) / RATE) < 1.2).map((cue) => `${cue.sound}@${cue.at.toFixed(2)}`),
        mixRms: rms(mix).toFixed(3),
        musicRms: rms(buses.music).toFixed(3),
        crowdRms: rms(buses.crowd).toFixed(3),
        sfxRms: rms(buses.sfx).toFixed(3),
        musicDuringCues: musicDuring.toFixed(3),
        sfxDuringCues: sfxDuring.toFixed(3),
      };
      console.log(name, JSON.stringify(stats));
      expect(peak(mix)).toBeLessThan(1);
      expect(sfxDuring).toBeGreaterThan(musicDuring * 1.5);
      expect(rms(buses.music)).toBeGreaterThan(0.02);
      const dir = process.env.AUDIO_WAV;
      if (dir) {
        fs.mkdirSync(dir, { recursive: true });
        writeWav(path.join(dir, `${name}.wav`), mix);
      }
    });
  }
});
