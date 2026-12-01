/**
 * The WebAudio side: one context for the whole session, created on the first user gesture.
 * It outlives each Phaser game (the game is rebuilt every race), which is why this is not Phaser's sound manager.
 * Decisions about what plays and how loud live in ./mix.
 */
import type { RaceResult } from "@/lib/race";
import {
  AUDIO_PREFS_KEY,
  BUS_GAIN,
  LOOPS,
  SOUNDS,
  dueCues,
  masterGain,
  oneShotRate,
  parsePrefs,
  planRaceAudio,
  raceBeds,
  sceneLoops,
  type AudioId,
  type AudioPrefs,
  type Bus,
  type LoopId,
  type RaceAudioPlan,
  type RaceMoment,
  type Scene,
  type SoundId,
} from "./mix";
import { renderSound } from "./synth";

type AudioLogEntry = { kind: "unlock" | "scene" | "cue" | "ui"; id: string; raceTime?: number; at: number; played: boolean; rate?: number; gain?: number };

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
    /** Dev-only: every cue, scene change and unlock, in order. */
    __audioLog?: AudioLogEntry[];
    /** Dev-only: live master gain and context state, to check mute. */
    __audioState?: () => { state: string; master: number; prefs: AudioPrefs; loops: Record<string, number> };
  }
}

type Voice = { source: AudioBufferSourceNode; gain: GainNode; stopTimer: number | null };

const DEV = process.env.NODE_ENV !== "production";
const RACE_LOOPS = ["raceBase", "raceTension", "crowd", "hoofSingle", "hoofPack", "engine"] as const satisfies readonly LoopId[];
/** Started on one clock edge so the tension layer stays bar-aligned with the base. */
const SYNCED: LoopId[] = ["raceBase", "raceTension"];

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let buses: Record<Bus, GainNode> | null = null;
let muffler: BiquadFilterNode | null = null;
let scene: Scene = "lobby";
let sceneTimer: number | null = null;
let prefs: AudioPrefs | null = null;
const prefListeners = new Set<() => void>();
const rendered = new Map<AudioId, AudioBuffer>();
const queue: AudioId[] = [];
let pumping = false;
const voices = new Map<LoopId, Voice>();
const targets = new Map<LoopId, { gain: number; rate: number }>();
let race: { plan: RaceAudioPlan; clock: number } | null = null;

function log(entry: Omit<AudioLogEntry, "at">) {
  if (!DEV) return;
  (window.__audioLog ??= []).push({ ...entry, at: performance.now() });
}

/** Renders queued sounds one per macrotask so a long loop never stalls a frame for long. */
function want(ids: readonly AudioId[]) {
  for (const id of ids) if (!rendered.has(id) && !queue.includes(id)) queue.push(id);
  if (pumping) return;
  pumping = true;
  const step = () => {
    const id = queue.shift();
    if (!id) {
      pumping = false;
      return;
    }
    const { data, rate } = renderSound(id);
    const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: rate });
    buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    rendered.set(id, buffer);
    refreshLoops();
    window.setTimeout(step, 0);
  };
  window.setTimeout(step, 0);
}

function startVoice(id: LoopId, when: number) {
  if (!ctx || !buses) return;
  const source = ctx.createBufferSource();
  source.buffer = rendered.get(id) ?? null;
  source.loop = true;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  source.connect(gain).connect(buses[LOOPS[id].bus]);
  source.start(when);
  voices.set(id, { source, gain, stopTimer: null });
}

/** Highest target in the loop's sync group: a synced stem keeps running while its partner plays. */
function groupGain(id: LoopId) {
  return Math.max(...(SYNCED.includes(id) ? SYNCED : [id]).map((member) => targets.get(member)?.gain ?? 0));
}

/** Moves every loop toward its target, starting voices whose buffers are ready and stopping silent ones. */
function refreshLoops() {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const [id, target] of targets) {
    let voice = voices.get(id);
    if (!voice && groupGain(id) > 0.001) {
      const group = SYNCED.includes(id) ? SYNCED : [id];
      if (!group.every((member) => rendered.has(member))) continue;
      for (const member of group) if (!voices.has(member)) startVoice(member, now + 0.02);
      voice = voices.get(id);
    }
    if (!voice) continue;
    voice.gain.gain.setTargetAtTime(target.gain * LOOPS[id].gain, now, 0.08);
    voice.source.playbackRate.setTargetAtTime(target.rate, now, 0.05);
    if (groupGain(id) <= 0.001 && voice.stopTimer == null) {
      const silent = voice;
      silent.stopTimer = window.setTimeout(() => {
        if (groupGain(id) > 0.001) {
          silent.stopTimer = null;
          return;
        }
        silent.source.stop();
        silent.source.disconnect();
        if (voices.get(id) === silent) voices.delete(id);
      }, 1200);
    } else if (groupGain(id) > 0.001 && voice.stopTimer != null) {
      window.clearTimeout(voice.stopTimer);
      voice.stopTimer = null;
    }
  }
}

function setLoop(id: LoopId, gain: number, rate = 1) {
  const current = targets.get(id);
  if (current && Math.abs(current.gain - gain) < 0.005 && Math.abs(current.rate - rate) < 0.005) return false;
  targets.set(id, { gain, rate });
  return true;
}

function play(id: SoundId, gain: number, rate: number, raceTime?: number) {
  const buffer = rendered.get(id);
  const played = Boolean(ctx && buses && buffer);
  log({ kind: id === "click" ? "ui" : "cue", id, raceTime, played, rate, gain });
  if (!ctx || !buses || !buffer) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const level = ctx.createGain();
  level.gain.value = SOUNDS[id].gain * gain;
  source.connect(level).connect(buses[SOUNDS[id].bus]);
  source.onended = () => source.disconnect();
  source.start();
}

function applyScene() {
  if (sceneTimer != null) window.clearTimeout(sceneTimer);
  sceneTimer = null;
  let changed = setLoop("lobby", 0);
  if (scene !== "race") {
    changed = setLoop("raceBase", 0) || changed;
    changed = setLoop("raceTension", 0) || changed;
  }
  const wanted = sceneLoops(scene);
  const apply = () => {
    for (const [id, gain] of Object.entries(wanted) as [LoopId, number][]) setLoop(id, gain);
    refreshLoops();
  };
  if (scene === "result") {
    play("sting", 1, 1);
    sceneTimer = window.setTimeout(apply, 2600);
  } else apply();
  if (changed) refreshLoops();
}

export function getAudioPrefs(): AudioPrefs {
  prefs ??= parsePrefs(window.localStorage.getItem(AUDIO_PREFS_KEY));
  return prefs;
}

export function setAudioPrefs(next: AudioPrefs) {
  prefs = next;
  window.localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify(next));
  if (ctx && master) master.gain.setTargetAtTime(masterGain(next), ctx.currentTime, 0.03);
  for (const listener of prefListeners) listener();
}

export function subscribeAudioPrefs(listener: () => void) {
  prefListeners.add(listener);
  return () => prefListeners.delete(listener);
}

/** Call from a user gesture. Creates and resumes the context; nothing makes a sound before this. */
export function unlockAudio() {
  if (ctx) {
    if (ctx.state === "suspended") void ctx.resume();
    return;
  }
  const Context = window.AudioContext ?? window.webkitAudioContext;
  if (!Context) return;
  const context = new Context();
  ctx = context;
  void ctx.resume();
  master = ctx.createGain();
  master.gain.value = masterGain(getAudioPrefs());
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 3;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  master.connect(limiter).connect(ctx.destination);
  muffler = ctx.createBiquadFilter();
  muffler.type = "lowpass";
  muffler.frequency.value = 18000;
  muffler.connect(master);
  const bus = (name: Bus, into: AudioNode) => {
    const node = context.createGain();
    node.gain.value = BUS_GAIN[name];
    node.connect(into);
    return node;
  };
  buses = { music: bus("music", muffler), crowd: bus("crowd", muffler), sfx: bus("sfx", master) };
  log({ kind: "unlock", id: ctx.state, played: true });
  if (DEV) {
    window.__audioState = () => ({
      state: ctx?.state ?? "none",
      master: master?.gain.value ?? 0,
      prefs: getAudioPrefs(),
      loops: Object.fromEntries([...voices].map(([id, voice]) => [id, voice.gain.gain.value])),
    });
  }
  want(["click", "lobby", "sting"]);
  applyScene();
}

export function setAudioScene(next: Scene) {
  if (next === scene) return;
  scene = next;
  log({ kind: "scene", id: next, played: Boolean(ctx) });
  if (ctx) applyScene();
}

export function playUiClick() {
  if (ctx) play("click", 1, 1);
}

/** Plans this race's cues and renders only the sounds it uses. */
export function prepareRaceAudio(result: RaceResult) {
  const plan = planRaceAudio(result);
  race = { plan, clock: -1 };
  want(plan.needs);
}

/** Per frame from the race scene. Fires due cues and moves the beds. */
export function raceAudioFrame(moment: RaceMoment) {
  if (!race) return;
  if (moment.started) {
    const rate = (sound: SoundId) => oneShotRate(sound, moment.playback);
    for (const cue of dueCues(race.plan.cues, race.clock, moment.raceTime)) play(cue.sound, cue.gain, rate(cue.sound), moment.raceTime);
    race.clock = moment.raceTime;
  }
  if (!ctx || !muffler) return;
  const beds = raceBeds(race.plan, moment);
  let changed = false;
  for (const id of RACE_LOOPS) {
    const music = id === "raceBase" || id === "raceTension";
    const level = music && scene !== "race" ? { gain: 0, rate: 1 } : beds[id];
    changed = setLoop(id, level.gain, level.rate) || changed;
  }
  if (changed) refreshLoops();
  muffler.frequency.setTargetAtTime(beds.muffle ? 900 : 18000, ctx.currentTime, 0.12);
}

export function endRaceAudio() {
  race = null;
  for (const id of RACE_LOOPS) setLoop(id, 0);
  if (muffler && ctx) muffler.frequency.setTargetAtTime(18000, ctx.currentTime, 0.1);
  refreshLoops();
}
