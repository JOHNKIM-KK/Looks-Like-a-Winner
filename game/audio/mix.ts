/**
 * Which sound plays when, and how loud. Pure: the WebAudio engine and the mixdown test both read it.
 * Race cues are planned once from the precomputed race, so every cue lands on a known race time.
 */
import { segmentEnds } from "@/game/track";
import { INCIDENT_TUNING, footSpeedFactor, type DismountCause, type FootMode, type HorseFate, type TitanPlan } from "@/lib/incidents";
import { smooth } from "./dsp";

export type Bus = "music" | "crowd" | "sfx";

export type LoopId = "lobby" | "raceBase" | "raceTension" | "crowd" | "hoofSingle" | "hoofPack" | "engine";
export type SoundId =
  | "sting"
  | "bell"
  | "gate"
  | "click"
  | "thud"
  | "whinny"
  | "gasp"
  | "titanStep"
  | "titanRoar"
  | "chomp"
  | "graze"
  | "whoosh"
  | "bikePop"
  | "cheer";
export type AudioId = LoopId | SoundId;

/** Bus levels before the player's volume. Music sits well under effects. */
export const BUS_GAIN: Record<Bus, number> = { music: 0.3, crowd: 0.26, sfx: 0.8 };

/** Loop bus and level at full bed gain. Hooves and the bike sit on the effects bus but well under one-shots. */
export const LOOPS: Record<LoopId, { bus: Bus; gain: number }> = {
  lobby: { bus: "music", gain: 1 },
  raceBase: { bus: "music", gain: 1 },
  raceTension: { bus: "music", gain: 0.8 },
  crowd: { bus: "crowd", gain: 1 },
  hoofSingle: { bus: "sfx", gain: 0.3 },
  hoofPack: { bus: "sfx", gain: 0.35 },
  engine: { bus: "sfx", gain: 0.3 },
};

type SoundSpec = {
  bus: Bus;
  gain: number;
  /** Pitches down with the presentation clock during slow-mo. */
  slowMo: boolean;
  /** How far the music ducks under it, 0..1. */
  duck: number;
};

export const SOUNDS: Record<SoundId, SoundSpec> = {
  sting: { bus: "sfx", gain: 0.5, slowMo: false, duck: 0 },
  bell: { bus: "sfx", gain: 0.45, slowMo: false, duck: 0.3 },
  gate: { bus: "sfx", gain: 0.4, slowMo: false, duck: 0.3 },
  click: { bus: "sfx", gain: 0.22, slowMo: false, duck: 0 },
  thud: { bus: "sfx", gain: 0.75, slowMo: true, duck: 0.5 },
  whinny: { bus: "sfx", gain: 0.45, slowMo: true, duck: 0.4 },
  gasp: { bus: "crowd", gain: 1, slowMo: true, duck: 0 },
  titanStep: { bus: "sfx", gain: 0.62, slowMo: true, duck: 0.5 },
  titanRoar: { bus: "sfx", gain: 0.6, slowMo: true, duck: 0.6 },
  chomp: { bus: "sfx", gain: 0.65, slowMo: true, duck: 0.5 },
  graze: { bus: "sfx", gain: 0.3, slowMo: false, duck: 0 },
  whoosh: { bus: "sfx", gain: 0.45, slowMo: true, duck: 0.25 },
  bikePop: { bus: "sfx", gain: 0.45, slowMo: false, duck: 0.25 },
  cheer: { bus: "crowd", gain: 1.6, slowMo: false, duck: 0.35 },
};

/** What the planner needs from a race. Structural, so tests can hand-build one. */
export type RaceAudioSource = {
  horses: readonly {
    finishTime: number;
    dismount: { time: number; cause: DismountCause; mode: FootMode } | null;
    fate: HorseFate | null;
  }[];
  ranking: readonly { finishTime: number }[];
  titan: TitanPlan | null;
};

export type RaceCue = { at: number; sound: SoundId; gain: number };

export type BikeRun = { dismountAt: number; until: number };

export type RaceAudioPlan = {
  cues: RaceCue[];
  bikes: BikeRun[];
  winnerAt: number;
  /** Race times of incident cues: the crowd swells after each. */
  incidents: number[];
  /** Exactly what this race plays. Incident sounds load only when their incident happens. */
  needs: AudioId[];
};

const T = INCIDENT_TUNING;
const FOOT_START_S = T.fallS + T.getUpS;
/** Matches `TITAN_GRAB_S` and `GRAB_BITE_S` in fallenHorse.ts: the grab lasts 1 s and bites at 0.8 s. */
const GRAB_S = 1;
const BITE_S = 0.8;
const TITAN_LEAVE_S = 1.2;
const TITAN_STEP_S = 0.55;
/** The giant is heard this long before it comes on screen. */
const STEP_PREROLL_S = 1.6;
/** Footsteps quicken from this interval to the last as the giant closes in. */
const STEP_FIRST_S = 0.66;
const STEP_LAST_S = 0.44;
/** The first footstep sits this far under the impact, in dB. Each step after is louder, the last few near full. */
const STEP_FLOOR_DB = -34;
/** The roar comes after the impact, once the giant has its prey, rather than opening the approach. */
const ROAR_AFTER_S = 1.0;

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

/** Footsteps from out of earshot to the impact: a dB ramp, so each step is clearly louder than the last. */
function approachSteps(enterAt: number, impact: number): RaceCue[] {
  const start = enterAt - STEP_PREROLL_S;
  const span = impact - start;
  const steps: RaceCue[] = [];
  for (let at = start; at < impact - 0.2; ) {
    const k = (at - start) / span;
    steps.push({ at: round3(at), sound: "titanStep", gain: Math.pow(10, (STEP_FLOOR_DB * Math.pow(1 - k, 1.5)) / 20) });
    at += STEP_FIRST_S + (STEP_LAST_S - STEP_FIRST_S) * k;
  }
  return steps;
}

const RACE_BASE: AudioId[] = ["raceBase", "raceTension", "crowd", "hoofSingle", "hoofPack", "bell", "gate", "cheer", "sting"];

export function planRaceAudio(race: RaceAudioSource): RaceAudioPlan {
  const cues: RaceCue[] = [
    { at: 0, sound: "bell", gain: 1 },
    { at: 0, sound: "gate", gain: 1 },
  ];
  const incidents: number[] = [];
  const bikes: BikeRun[] = [];
  const winnerAt = race.ranking[0]?.finishTime ?? 0;
  if (winnerAt > 0) cues.push({ at: winnerAt, sound: "cheer", gain: 1 });

  for (const horse of race.horses) {
    const dismount = horse.dismount;
    if (!dismount) continue;
    if (dismount.cause === "collision") {
      incidents.push(dismount.time);
      cues.push({ at: dismount.time, sound: "thud", gain: 1 }, { at: dismount.time + 0.05, sound: "whinny", gain: 1 }, { at: dismount.time + 0.1, sound: "gasp", gain: 1 });
    }
    if (dismount.cause === "graze") {
      cues.push({ at: dismount.time, sound: "graze", gain: 1 });
      if (horse.fate?.kind === "graze") cues.push({ at: horse.fate.walkUntil, sound: "graze", gain: 0.8 });
    }
    const moving = dismount.time + FOOT_START_S;
    if (dismount.mode === "super") cues.push({ at: moving, sound: "whoosh", gain: 1 });
    if (dismount.mode === "bike") {
      cues.push({ at: moving, sound: "bikePop", gain: 1 });
      bikes.push({ dismountAt: dismount.time, until: horse.finishTime > 0 ? horse.finishTime : Infinity });
    }
  }

  const titan = race.titan;
  if (titan) {
    const impact = titan.action === "eat" ? titan.grabAt : titan.firstHitAt;
    incidents.push(impact);
    cues.push(...approachSteps(titan.enterAt, impact), { at: impact + 0.1, sound: "gasp", gain: 1 });
    let leaveAt = impact;
    if (titan.action === "eat") {
      cues.push({ at: impact, sound: "titanStep", gain: 1 }, { at: impact + 0.05, sound: "whinny", gain: 0.9 }, { at: impact + BITE_S, sound: "chomp", gain: 1 });
      cues.push({ at: impact + ROAR_AFTER_S, sound: "titanRoar", gain: 1 });
      leaveAt = impact + GRAB_S + 0.2;
    } else {
      // Each horse it hits lands a thud; they stand in for its footsteps until it is through the field.
      for (const horse of race.horses) {
        if (horse.dismount?.cause !== "sweep") continue;
        cues.push({ at: horse.dismount.time, sound: "thud", gain: 0.8 }, { at: horse.dismount.time + 0.05, sound: "whinny", gain: 0.6 });
      }
      cues.push({ at: titan.lastHitAt + 1.1, sound: "titanRoar", gain: 1 });
      leaveAt = titan.lastHitAt + STEP_LAST_S;
    }
    for (let step = 0; step * TITAN_STEP_S < TITAN_LEAVE_S; step += 1) {
      cues.push({ at: round3(leaveAt + step * TITAN_STEP_S), sound: "titanStep", gain: 0.7 - step * 0.2 });
    }
  }

  const merged = mergeCues(cues);
  const needs = new Set<AudioId>(RACE_BASE);
  for (const cue of merged) needs.add(cue.sound);
  if (bikes.length > 0) needs.add("engine");
  return { cues: merged, bikes, winnerAt, incidents: incidents.sort((a, b) => a - b), needs: [...needs] };
}

/** Same sound within this many race seconds plays once. Several leaders can graze, or a pair collide, on one instant. */
const MERGE_S = 0.15;
/**
 * Wider windows for the sounds a sweep fires once per horse, a tenth of a second apart: a run of
 * them reads as a volley rather than a wall, and stays under full scale.
 */
const MERGE_WIDE_S: Partial<Record<SoundId, number>> = { thud: 0.3, whinny: 0.45, whoosh: 0.45, bikePop: 0.45 };

/** Sorted, with same-sound cues that land together folded into the loudest, so identical buffers never stack in phase. */
function mergeCues(cues: readonly RaceCue[]): RaceCue[] {
  const out: RaceCue[] = [];
  for (const cue of [...cues].sort((a, b) => a.at - b.at)) {
    const window = MERGE_WIDE_S[cue.sound] ?? MERGE_S;
    const twin = out.find((kept) => kept.sound === cue.sound && cue.at - kept.at < window);
    if (twin) twin.gain = Math.max(twin.gain, cue.gain);
    else out.push({ ...cue });
  }
  return out;
}

/** Cues whose time falls in (after, upTo]. Start the clock below zero so the gate cues at 0 fire. */
export function dueCues(cues: readonly RaceCue[], after: number, upTo: number): RaceCue[] {
  return cues.filter((cue) => cue.at > after && cue.at <= upTo);
}

/** One-shot playback rate: slow-mo pitches incident sounds down, never below 0.7. Fast-forward stays at 1. */
export function oneShotRate(sound: SoundId, playback: number) {
  if (!SOUNDS[sound].slowMo || playback >= 1) return 1;
  return 0.6 + 0.4 * Math.max(0.25, playback);
}

export type RaceMoment = {
  raceTime: number;
  started: boolean;
  /** Leader's track progress, 0..1. */
  leadProgress: number;
  /** Race seconds per wall second. Below 1 is slow-mo, 2 is the post-finish fast-forward. */
  playback: number;
  /** Galloping horses on screen. */
  nearHorses: number;
};

export type LoopLevel = { gain: number; rate: number };

export type RaceBeds = {
  raceBase: LoopLevel;
  raceTension: LoopLevel;
  crowd: LoopLevel;
  hoofSingle: LoopLevel;
  hoofPack: LoopLevel;
  engine: LoopLevel;
  /** 0 = open, 1 = music and crowd muffled for slow-mo. */
  muffle: number;
};

const FINAL_STRAIGHT = segmentEnds().corner34Exit;

/** 0 before the far turn, rising through the last turn to 1 on the final straight. */
function tension(leadProgress: number) {
  return smooth((leadProgress - (FINAL_STRAIGHT - 0.12)) / 0.14);
}

/** Music gain multiplier after loud cues: holds the dip 0.3 s, then recovers over 1.2 s of race time. */
export function musicDuck(cues: readonly RaceCue[], raceTime: number) {
  let dip = 0;
  for (const cue of cues) {
    const age = raceTime - cue.at;
    if (age < 0 || age > 1.5) continue;
    const shape = age < 0.3 ? 1 : 1 - (age - 0.3) / 1.2;
    dip = Math.max(dip, SOUNDS[cue.sound].duck * cue.gain * shape);
  }
  return 1 - dip;
}

function bikeLevel(bikes: readonly BikeRun[], raceTime: number): LoopLevel {
  let best: LoopLevel = { gain: 0, rate: 1 };
  for (const bike of bikes) {
    const since = raceTime - bike.dismountAt;
    const rolling = since - FOOT_START_S - T.bikeSummonS;
    if (rolling < -0.2 || raceTime > bike.until + 1.5) continue;
    const speed = footSpeedFactor("bike", since);
    const rev = Math.max(0, (speed - T.bikeFrom) / (T.bikeTo - T.bikeFrom));
    const fade = raceTime > bike.until ? 1 - (raceTime - bike.until) / 1.5 : Math.min(1, (rolling + 0.2) / 0.3);
    const level = { gain: (0.55 + 0.45 * rev) * fade, rate: 0.75 + 1.5 * rev };
    if (level.gain > best.gain) best = level;
  }
  return best;
}

export function raceBeds(plan: RaceAudioPlan, moment: RaceMoment): RaceBeds {
  const { raceTime, started, playback } = moment;
  const rise = started ? tension(moment.leadProgress) : 0;
  const afterWin = plan.winnerAt > 0 && started && raceTime >= plan.winnerAt ? raceTime - plan.winnerAt : -1;
  const settle = afterWin < 0 ? 1 : 1 - 0.65 * smooth(afterWin / 1.5);
  const duck = musicDuck(plan.cues, raceTime);

  let swell = 0;
  for (const at of plan.incidents) {
    const age = raceTime - at;
    if (age >= 0 && age < 4) swell = Math.max(swell, age < 0.5 ? age / 0.5 : 1 - (age - 0.5) / 3.5);
  }
  const finishRoar = afterWin < 0 ? rise : 1 - 0.5 * smooth(afterWin / 8);
  const crowdGain = Math.min(1, (started ? 0.4 : 0.25) + 0.5 * finishRoar + 0.35 * swell);

  const near = started ? moment.nearHorses : 0;
  const pack = smooth((near - 1) / 4);
  const hoofLevel = Math.min(1, Math.sqrt(near / 5));
  const hoofRate = Math.min(1.25, Math.max(0.5, playback));

  return {
    raceBase: { gain: (started ? 0.8 + 0.2 * rise : 0.55) * settle * duck, rate: 1 },
    raceTension: { gain: rise * settle * duck, rate: 1 },
    crowd: { gain: crowdGain, rate: 1 },
    hoofSingle: { gain: hoofLevel * (1 - pack) * 0.8, rate: hoofRate },
    hoofPack: { gain: hoofLevel * pack, rate: hoofRate },
    engine: bikeLevel(plan.bikes, raceTime),
    muffle: started && playback < 0.9 ? 1 : 0,
  };
}

export type AudioPrefs = { muted: boolean; volume: number };

export const AUDIO_PREFS_KEY = "gemi.audio.v1";
/** Sound is on at a modest level until the player says otherwise. */
export const DEFAULT_PREFS: AudioPrefs = { muted: false, volume: 0.5 };

export function parsePrefs(raw: string | null): AudioPrefs {
  if (!raw) return DEFAULT_PREFS;
  try {
    const value = JSON.parse(raw) as Partial<AudioPrefs>;
    const volume = typeof value.volume === "number" && Number.isFinite(value.volume) ? Math.min(1, Math.max(0, value.volume)) : DEFAULT_PREFS.volume;
    return { muted: value.muted === true, volume };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function masterGain(prefs: AudioPrefs) {
  return prefs.muted ? 0 : prefs.volume;
}

export type Scene = "lobby" | "race" | "result";

/** Loop levels each scene asks for outside the race beds. */
export function sceneLoops(scene: Scene): Partial<Record<LoopId, number>> {
  if (scene === "lobby") return { lobby: 1 };
  if (scene === "result") return { lobby: 0.7 };
  return {};
}
