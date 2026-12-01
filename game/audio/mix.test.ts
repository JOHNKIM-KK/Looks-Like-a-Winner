import { describe, expect, it } from "vitest";
import { fieldHorses } from "@/lib/field";
import { INCIDENT_TUNING, type ForcedIncident } from "@/lib/incidents";
import { mockHorses } from "@/lib/mockHorses";
import { simulateRace } from "@/lib/race";
import {
  DEFAULT_PREFS,
  dueCues,
  masterGain,
  musicDuck,
  oneShotRate,
  parsePrefs,
  planRaceAudio,
  raceBeds,
  type RaceMoment,
} from "./mix";

const SEED = 7;
const race = (force?: ForcedIncident, incidents = true) => simulateRace(fieldHorses(mockHorses, SEED), SEED, { force, incidents });
const FOOT_START = INCIDENT_TUNING.fallS + INCIDENT_TUNING.getUpS;
const INCIDENT_SOUNDS = ["thud", "whinny", "gasp", "titanStep", "titanRoar", "chomp", "graze", "whoosh", "bikePop", "engine"];
const moment = (overrides: Partial<RaceMoment>): RaceMoment => ({ raceTime: 10, started: true, leadProgress: 0.3, playback: 1, nearHorses: 6, ...overrides });
const cueAt = (plan: ReturnType<typeof planRaceAudio>, sound: string) => plan.cues.filter((cue) => cue.sound === sound).map((cue) => cue.at);

describe("race cue plan", () => {
  it("a race without incidents plays the gate, the cheer and no incident sound", () => {
    const result = race(undefined, false);
    const plan = planRaceAudio(result);
    expect(plan.cues.map((cue) => [cue.sound, cue.at])).toEqual([
      ["bell", 0],
      ["gate", 0],
      ["cheer", result.ranking[0].finishTime],
    ]);
    expect(plan.needs.filter((id) => INCIDENT_SOUNDS.includes(id))).toEqual([]);
  });

  it("a collision thuds on the dismount and the horse whinnies right after", () => {
    const result = race({ cause: "collision", mode: "run" });
    const fall = result.horses.find((horse) => horse.dismount?.cause === "collision")!.dismount!;
    const plan = planRaceAudio(result);
    expect(cueAt(plan, "thud")).toContain(fall.time);
    expect(cueAt(plan, "whinny").some((at) => at > fall.time && at < fall.time + 0.2)).toBe(true);
    expect(plan.needs).toEqual(expect.arrayContaining(["thud", "whinny"]));
    expect(plan.needs).not.toContain("titanRoar");
    expect(plan.needs).not.toContain("engine");
  });

  /** Footsteps before the impact: heard before the giant is on, each louder than the last, from near silence to full. */
  const expectCrescendo = (plan: ReturnType<typeof planRaceAudio>, enterAt: number, impact: number) => {
    const approach = plan.cues.filter((cue) => cue.sound === "titanStep" && cue.at < impact);
    expect(approach.length).toBeGreaterThan(6);
    expect(approach[0]!.at).toBeLessThan(enterAt);
    expect(approach[0]!.gain).toBeLessThan(0.05);
    expect(approach.at(-1)!.gain).toBeGreaterThan(0.8);
    for (let index = 1; index < approach.length; index += 1) expect(approach[index]!.gain).toBeGreaterThan(approach[index - 1]!.gain);
  };

  it("the giant's footsteps swell from silence to a stomp, it grabs, bites, then roars", () => {
    const result = race({ cause: "titan", mode: "run" });
    if (result.titan?.action !== "eat") throw new Error("forced titan race has no eating giant");
    const { enterAt, grabAt } = result.titan;
    const plan = planRaceAudio(result);
    expectCrescendo(plan, enterAt, grabAt);
    expect(plan.cues.find((cue) => cue.sound === "titanStep" && cue.at === grabAt)?.gain).toBe(1);
    expect(cueAt(plan, "chomp")).toEqual([grabAt + 0.8]);
    const roar = cueAt(plan, "titanRoar");
    expect(roar).toHaveLength(1);
    expect(roar[0]).toBeGreaterThan(grabAt + 0.8);
  });

  it("the sweeping giant swells the same way, thuds through the field, and roars once it is through", () => {
    const result = race({ cause: "sweep" });
    if (result.titan?.action !== "sweep") throw new Error("forced sweep race has no sweep");
    const { enterAt, firstHitAt, lastHitAt } = result.titan;
    const plan = planRaceAudio(result);
    expectCrescendo(plan, enterAt, firstHitAt);
    const thuds = cueAt(plan, "thud");
    expect(thuds[0]).toBe(firstHitAt);
    expect(thuds.length).toBeGreaterThan(1);
    expect(thuds.every((at) => at <= lastHitAt)).toBe(true);
    expect(cueAt(plan, "titanRoar")).toEqual([lastHitAt + 1.1]);
    expect(plan.incidents).toContain(firstHitAt);
  });

  it("a grazing horse munches softly and a summoned bike pops when the jockey gets up", () => {
    const result = race({ cause: "graze", mode: "bike" });
    const dismount = result.horses.find((horse) => horse.dismount?.cause === "graze")!.dismount!;
    const plan = planRaceAudio(result);
    expect(cueAt(plan, "graze")[0]).toBe(dismount.time);
    expect(cueAt(plan, "bikePop")).toContain(dismount.time + FOOT_START);
    expect(plan.needs).toContain("engine");
  });

  it("leaders that graze and summon bikes on one instant pop once, not stacked", () => {
    const result = race({ cause: "graze", mode: "bike" });
    const bikers = result.horses.filter((horse) => horse.dismount?.mode === "bike");
    expect(bikers.length).toBeGreaterThan(1);
    expect(cueAt(planRaceAudio(result), "bikePop")).toHaveLength(new Set(bikers.map((horse) => horse.dismount!.time)).size);
  });

  it("super mode whooshes when the jockey starts running", () => {
    const result = race({ cause: "collision", mode: "super" });
    const dismount = result.horses.find((horse) => horse.dismount?.mode === "super")!.dismount!;
    expect(cueAt(planRaceAudio(result), "whoosh")).toContain(dismount.time + FOOT_START);
  });
});

describe("cue clock", () => {
  it("fires every cue exactly once however the frames fall, including the gate at zero", () => {
    const plan = planRaceAudio(race({ cause: "titan", mode: "bike" }));
    const fired: string[] = [];
    let clock = -1;
    for (let time = 0; time < plan.winnerAt + 1; time += 0.013 + (time % 0.05)) {
      fired.push(...dueCues(plan.cues, clock, time).map((cue) => `${cue.sound}@${cue.at}`));
      clock = time;
    }
    expect(fired).toEqual(plan.cues.map((cue) => `${cue.sound}@${cue.at}`));
  });
});

describe("race beds", () => {
  const plan = planRaceAudio(race({ cause: "graze", mode: "bike" }));

  it("the tension layer is silent mid-race and full on the final straight", () => {
    expect(raceBeds(plan, moment({ leadProgress: 0.3 })).raceTension.gain).toBe(0);
    expect(raceBeds(plan, moment({ raceTime: plan.winnerAt - 1, leadProgress: 0.97 })).raceTension.gain).toBeGreaterThan(0.9);
  });

  it("the crowd swells toward the finish", () => {
    const mid = raceBeds(plan, moment({ raceTime: 2, leadProgress: 0.3 })).crowd.gain;
    const late = raceBeds(plan, moment({ raceTime: plan.winnerAt - 0.5, leadProgress: 0.98 })).crowd.gain;
    expect(late).toBeGreaterThan(mid + 0.3);
  });

  it("the crowd swells after an incident", () => {
    const collision = planRaceAudio(race({ cause: "collision", mode: "run" }));
    const at = collision.incidents[0];
    const before = raceBeds(collision, moment({ raceTime: at - 0.5, leadProgress: 0.3 })).crowd.gain;
    const after = raceBeds(collision, moment({ raceTime: at + 0.6, leadProgress: 0.3 })).crowd.gain;
    expect(after).toBeGreaterThan(before + 0.2);
  });

  it("hoofbeats follow the horses on screen: none before the start, one clear horse, then a pack", () => {
    expect(raceBeds(plan, moment({ started: false })).hoofPack.gain + raceBeds(plan, moment({ started: false })).hoofSingle.gain).toBe(0);
    const one = raceBeds(plan, moment({ nearHorses: 1 }));
    expect(one.hoofSingle.gain).toBeGreaterThan(one.hoofPack.gain);
    const eight = raceBeds(plan, moment({ nearHorses: 8 }));
    expect(eight.hoofPack.gain).toBeGreaterThan(eight.hoofSingle.gain);
    expect(eight.hoofPack.gain + eight.hoofSingle.gain).toBeGreaterThan(one.hoofPack.gain + one.hoofSingle.gain);
  });

  it("slow-mo slows the hooves and muffles the music", () => {
    const slow = raceBeds(plan, moment({ playback: 0.35 }));
    expect(slow.hoofPack.rate).toBeLessThan(1);
    expect(slow.muffle).toBe(1);
    expect(raceBeds(plan, moment({ playback: 1 })).muffle).toBe(0);
  });

  it("the bike engine is silent until it is summoned, then revs up with its speed ramp", () => {
    const bike = plan.bikes[0];
    const rolling = bike.dismountAt + FOOT_START + INCIDENT_TUNING.bikeSummonS;
    expect(raceBeds(plan, moment({ raceTime: bike.dismountAt + 0.2 })).engine.gain).toBe(0);
    const early = raceBeds(plan, moment({ raceTime: rolling + 0.5 })).engine;
    const late = raceBeds(plan, moment({ raceTime: Math.min(rolling + 6, bike.until - 0.1) })).engine;
    expect(early.gain).toBeGreaterThan(0);
    expect(late.rate).toBeGreaterThan(early.rate + 0.5);
  });
});

describe("ducking and slow-mo pitch", () => {
  const plan = planRaceAudio(race({ cause: "collision", mode: "run" }));
  const hit = plan.incidents[0];

  it("music dips under a collision and recovers", () => {
    expect(musicDuck(plan.cues, hit + 0.1)).toBeLessThan(0.6);
    expect(musicDuck(plan.cues, hit + 2)).toBe(1);
  });

  it("incident sounds pitch down in slow-mo; soft sounds and fast-forward do not", () => {
    expect(oneShotRate("thud", 0.35)).toBeLessThan(0.8);
    expect(oneShotRate("thud", 0.35)).toBeGreaterThanOrEqual(0.7);
    expect(oneShotRate("graze", 0.35)).toBe(1);
    expect(oneShotRate("thud", 2)).toBe(1);
  });
});

describe("audio prefs", () => {
  it("defaults to sound on at half volume", () => {
    expect(parsePrefs(null)).toEqual({ muted: false, volume: 0.5 });
    expect(masterGain(DEFAULT_PREFS)).toBe(0.5);
  });

  it("reads back what was saved and silences when muted", () => {
    const saved = parsePrefs(JSON.stringify({ muted: true, volume: 0.8 }));
    expect(saved).toEqual({ muted: true, volume: 0.8 });
    expect(masterGain(saved)).toBe(0);
  });

  it("falls back on garbage and clamps the volume", () => {
    expect(parsePrefs("{nope")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ volume: 7 })).volume).toBe(1);
  });
});
