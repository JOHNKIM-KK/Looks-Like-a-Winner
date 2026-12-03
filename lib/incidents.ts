import {
  ENGINE_PX_PER_M,
  STRAIGHT,
  innerRailRadius,
  outerRailRadius,
  presentationOnRadius,
  referenceDistance,
  trackPoint,
  type TrackLogical,
} from "@/game/track";
import { HORSE_LENGTH_M } from "./lanes";
import { mixSeed, mulberry32 } from "./rng";

/** `titan` is the giant eating one horse; `sweep` is the giant running the wrong way and flinging every horse. */
export type DismountCause = "collision" | "titan" | "sweep" | "graze";
export type TitanAction = "eat" | "sweep";
export type FootMode = "run" | "super" | "bike";
export type TrackSpot = { progress: number; lane: number };

export type Dismount = {
  /** Race time the jockey leaves the saddle. */
  time: number;
  cause: DismountCause;
  mode: FootMode;
  /** Where the horse stops (collision), is eaten (titan), is hit (sweep) or leaves the track (graze). */
  horseAt: TrackSpot;
  /** Collision: the other horse. */
  partnerId?: string;
};

/** What the renderer draws for the horse body once the jockey has left. */
export type HorseFate =
  | { kind: "down"; at: TrackSpot }
  | { kind: "eaten"; at: TrackSpot; titanFrom: number; grabAt: number }
  | {
      kind: "graze";
      from: TrackSpot;
      spot: { x: number; y: number };
      walkUntil: number;
    }
  /** Swept: thrown off the track in an arc, lands at `spot` at `landAt`, then lies down. */
  | { kind: "flung"; from: TrackSpot; spot: TrackLogical; landAt: number; spin: 1 | -1 };

export type TitanPlan =
  | { action: "eat"; enterAt: number; grabAt: number; targetId: string; at: TrackSpot }
  | {
      action: "sweep";
      enterAt: number;
      /** Track progress of the giant at `enterAt`. It runs back toward the start at `speed` progress per second. */
      from: number;
      speed: number;
      lane: number;
      firstHitAt: number;
      lastHitAt: number;
    };

/** Track progress of the sweeping giant at `time`. */
export function sweepProgress(plan: { enterAt: number; from: number; speed: number }, time: number) {
  return plan.from - plan.speed * (time - plan.enterAt);
}

export type IncidentPlan = {
  dismounts: Map<string, Dismount>;
  fates: Map<string, HorseFate>;
  titan: TitanPlan | null;
};

export type ForcedIncident = { cause?: DismountCause; mode?: FootMode };

/** Every number the incident system tunes lives here. */
export const INCIDENT_TUNING = {
  /** Fall sheet length, then the get-up before the jockey moves. */
  fallS: 0.42,
  getUpS: 0.35,
  runFactor: 0.72,
  superFactor: 1.15,
  superRampS: 0.5,
  bikeSummonS: 1.5,
  bikeFrom: 0.5,
  bikeTo: 3.0,
  bikeRampS: 7,
  /** A dismount is a gamble: a comeback on a bike or super, or a long run home on foot. */
  modeWeights: { run: 0.3, super: 0.4, bike: 0.3 } satisfies Record<FootMode, number>,
  /** After a sweep everyone is on foot at once, so fewer bikes keep it a mixed race instead of a bike race. */
  sweepModeWeights: { run: 0.4, super: 0.4, bike: 0.2 } satisfies Record<FootMode, number>,
  /** No bike when less than this share of the race is left. */
  bikeMinRemaining: 0.12,
  /** Each roll is independent, so one race can stack every event. */
  collisionChance: 0.7,
  /** Chance of a second collision, given the first. */
  secondCollisionChance: 0.4,
  titanChance: 0.35,
  grazeChance: 0.3,
  /** Incident window and spacing. */
  firstAt: 4,
  minGap: 4,
  leaderCutoff: 0.9,
  collisionEarliest: [10, 32],
  collisionLaneGap: 1.05,
  titanEnter: [15, 33],
  /** Eat: seconds from the giant's entrance to the grab. */
  titanRunInS: 4,
  /** The giant prefers the front runners: each of the top `count` is this many times likelier to be eaten. */
  titanTopBias: { count: 3, weight: 6 },
  /** Share of giant entrances that sweep the whole field instead of eating one horse. */
  sweepShare: 0.35,
  /** Sweep: seconds from the entrance until the giant reaches the leader. */
  sweepRunInS: 3.5,
  /** Ground speed of the giant running against the race. */
  sweepSpeedMps: 10,
  /** No sweep once the leader is past this share; the giant eats one horse instead. */
  sweepLeaderCutoff: 0.68,
  /** A swept horse flies this long, lands this far behind the hit, this far past the rail. */
  sweepFlingS: 0.9,
  sweepFlingBackM: [3, 8],
  sweepFlingOutM: [2.5, 6],
  /** Safety net: a sweep stops looking for riders this long after the entrance. */
  sweepGiveUpS: 15,
  grazeAt: [15, 35],
  grazeTop: [1, 3],
  grazeWalkS: 3,
  /** Spots sit this share of the inner-rail radius off the infield core line. */
  infieldDepth: 0.55,
  infieldSpreadPx: 190,
  infieldCoreHalf: 0.3,
} as const;

const T = INCIDENT_TUNING;
const RACE_LENGTH_M = referenceDistance() / ENGINE_PX_PER_M;
const FOOT_START = T.fallS + T.getUpS;

function smoothstep(value: number) {
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
}

/** On-foot speed as a share of the horse's normal `speedAt`. */
export function footSpeedFactor(mode: FootMode, sinceDismount: number) {
  const moving = sinceDismount - FOOT_START;
  if (moving <= 0) return 0;
  if (mode === "run") return T.runFactor;
  if (mode === "super")
    return T.superFactor * Math.min(1, moving / T.superRampS);
  const rolling = moving - T.bikeSummonS;
  if (rolling <= 0) return 0;
  return (
    T.bikeFrom + (T.bikeTo - T.bikeFrom) * smoothstep(rolling / T.bikeRampS)
  );
}

/** Debug URL override: `?incident=collision|titan|sweep|graze&mode=run|super|bike`. Unknown values are dropped. */
export function parseForcedIncident(search: string): ForcedIncident | null {
  const params = new URLSearchParams(search);
  const cause = params.get("incident");
  const mode = params.get("mode");
  const forced: ForcedIncident = {};
  if (cause === "collision" || cause === "titan" || cause === "sweep" || cause === "graze")
    forced.cause = cause;
  if (mode === "run" || mode === "super" || mode === "bike") forced.mode = mode;
  return forced.cause || forced.mode ? forced : null;
}

export function rollMode(
  random: () => number,
  progress: number,
  forced?: FootMode,
  table: Record<FootMode, number> = T.modeWeights,
): FootMode {
  if (forced) return forced;
  const weights = { ...table };
  if (1 - progress < T.bikeMinRemaining) weights.bike = 0;
  const total = weights.run + weights.super + weights.bike;
  let pick = random() * total;
  for (const mode of ["run", "super", "bike"] as const) {
    pick -= weights[mode];
    if (pick < 0) return mode;
  }
  return "run";
}

/** One entrant as the director sees it at a step. */
export type FieldEntry = {
  id: string;
  progress: number;
  lane: number;
  /** Still in the saddle. */
  mounted: boolean;
  /** Not finished and not moved by a skill. */
  racing: boolean;
};

export type IncidentSchedule = {
  /** Earliest start of each collision, ascending. */
  collisions: number[];
  titanAt: number | null;
  titanAction: TitanAction;
  graze: { at: number; count: number } | null;
  forced: ForcedIncident | null;
};

function between(random: () => number, range: readonly [number, number]) {
  return range[0] + random() * (range[1] - range[0]);
}

/** Weighted pick that favours the front runners, so the giant can take the leader away. */
function pickEatTarget(mounted: readonly FieldEntry[], random: () => number): FieldEntry {
  const { count, weight } = T.titanTopBias;
  const ranked = [...mounted].sort((a, b) => b.progress - a.progress);
  const weights = ranked.map((_, index) => (index < count ? weight : 1));
  let pick = random() * weights.reduce((sum, value) => sum + value, 0);
  for (const [index, entry] of ranked.entries()) {
    pick -= weights[index] ?? 1;
    if (pick < 0) return entry;
  }
  return ranked[0] as FieldEntry;
}

function round1(value: number) {
  return Number(value.toFixed(1));
}

/** Decides up front which incidents this race may have and when they may start. */
export function planIncidents(
  seed: number,
  forced: ForcedIncident | null = null,
): IncidentSchedule {
  const random = mulberry32(mixSeed(seed, 7000));
  const collisionRoll = random();
  const collisionAt = round1(between(random, T.collisionEarliest));
  const secondRoll = random();
  const secondAt = round1(between(random, T.collisionEarliest));
  const titanRoll = random();
  const titanEnter = round1(between(random, T.titanEnter));
  const grazeRoll = random();
  const grazeAt = round1(between(random, T.grazeAt));
  const grazeCount = Math.floor(
    between(random, [T.grazeTop[0], T.grazeTop[1] + 1]),
  );
  // Rolled last so every earlier roll keeps the value it had before the sweep existed.
  const titanAction: TitanAction = random() < T.sweepShare ? "sweep" : "eat";

  if (forced?.cause) {
    const giant = forced.cause === "titan" || forced.cause === "sweep";
    return {
      collisions: forced.cause === "collision" ? [T.firstAt + 1] : [],
      titanAt: giant ? 7 + (titanEnter % 1) : null,
      titanAction: forced.cause === "sweep" ? "sweep" : "eat",
      graze:
        forced.cause === "graze"
          ? { at: 8 + (grazeAt % 1), count: grazeCount }
          : null,
      forced,
    };
  }
  const collisions: number[] = [];
  if (collisionRoll < T.collisionChance) {
    collisions.push(collisionAt);
    if (secondRoll < T.secondCollisionChance)
      collisions.push(Math.max(collisionAt, secondAt) + T.minGap);
  }
  return {
    collisions,
    titanAt: titanRoll < T.titanChance ? titanEnter : null,
    titanAction,
    graze:
      grazeRoll < T.grazeChance ? { at: grazeAt, count: grazeCount } : null,
    forced,
  };
}

export type IncidentDirector = {
  /** Call once per sim step, before speeds. Returns the dismounts created at `time`. */
  step(
    time: number,
    field: readonly FieldEntry[],
  ): { id: string; dismount: Dismount }[];
  plan(): IncidentPlan;
};

/** Infield spot well inside the inner rail, on the same side of the oval as the horse. */
export function infieldSpot(
  from: TrackSpot,
  index: number,
  random: () => number,
) {
  const at = trackPoint(from.progress, from.lane);
  const core = Math.min(
    Math.max(at.x, -STRAIGHT * T.infieldCoreHalf),
    STRAIGHT * T.infieldCoreHalf,
  );
  const dx = at.x - core;
  const dy = at.y;
  const length = Math.hypot(dx, dy) || 1;
  const depth =
    Math.min(length, innerRailRadius() * T.infieldDepth) *
    (0.9 + random() * 0.2);
  const side = (index - 1) * T.infieldSpreadPx;
  const x = core + (dx / length) * depth + side;
  return {
    x: Math.min(Math.max(x, -STRAIGHT * 0.4), STRAIGHT * 0.4),
    y: (dy / length) * depth,
  };
}

export function createDirector(
  seed: number,
  schedule: IncidentSchedule,
): IncidentDirector {
  const random = mulberry32(mixSeed(seed, 7100));
  const plan: IncidentPlan = {
    dismounts: new Map(),
    fates: new Map(),
    titan: null,
  };
  const forcedMode = schedule.forced?.mode;
  const forcedCause = schedule.forced?.cause;
  let collisionsDone = 0;
  let titanDone = schedule.titanAt === null;
  let grazeDone = schedule.graze === null;
  let giant:
    | { action: "eat"; enterAt: number; grabAt: number; targetId: string }
    | { action: "sweep"; enterAt: number; from: number; speed: number; lane: number; passed: Set<string>; hits: number[] }
    | null = null;
  let lastStep = { time: 0, leader: 0 };
  let lastIncident = -Infinity;

  /** Thrown back and off the track, into the infield or past the outer rail. */
  function fling(from: TrackSpot, time: number, inward: boolean): HorseFate {
    const back = between(random, T.sweepFlingBackM) / RACE_LENGTH_M;
    const out = between(random, T.sweepFlingOutM) * ENGINE_PX_PER_M;
    const radius = inward ? innerRailRadius() - out : outerRailRadius() + out;
    const spot = presentationOnRadius(Math.max(0, from.progress - back), radius);
    return { kind: "flung", from, spot, landAt: time + T.sweepFlingS, spin: inward ? -1 : 1 };
  }

  function leave(
    entry: FieldEntry,
    time: number,
    cause: DismountCause,
    partnerId?: string,
  ): Dismount {
    const horseAt = { progress: entry.progress, lane: entry.lane };
    const dismount: Dismount = {
      time,
      cause,
      mode: rollMode(random, entry.progress, forcedMode, cause === "sweep" ? T.sweepModeWeights : T.modeWeights),
      horseAt,
      ...(partnerId ? { partnerId } : {}),
    };
    plan.dismounts.set(entry.id, dismount);
    lastIncident = time;
    return dismount;
  }

  function nearPair(field: readonly FieldEntry[], relaxed: boolean) {
    let best: { a: FieldEntry; b: FieldEntry; cost: number } | null = null;
    for (let i = 0; i < field.length; i += 1) {
      for (let j = i + 1; j < field.length; j += 1) {
        const a = field[i] as FieldEntry;
        const b = field[j] as FieldEntry;
        const lanes = Math.abs(a.lane - b.lane);
        const gapM = Math.abs(a.progress - b.progress) * RACE_LENGTH_M;
        const touching = lanes < T.collisionLaneGap && gapM < HORSE_LENGTH_M;
        if (!relaxed && !touching) continue;
        const cost = lanes + gapM / HORSE_LENGTH_M;
        if (!best || cost < best.cost) best = { a, b, cost };
      }
    }
    return best;
  }

  return {
    step(time, field) {
      const born: { id: string; dismount: Dismount }[] = [];
      const mounted = field.filter(
        (entry) => entry.mounted && entry.racing && entry.progress < 1,
      );
      const leader = field.reduce(
        (best, entry) => Math.max(best, entry.progress),
        0,
      );
      const open =
        leader <= T.leaderCutoff &&
        time >= T.firstAt &&
        time - lastIncident >= T.minGap;

      /** A pending giant owns the screen from its entrance until the grab, or until the sweep has hit every rider. */
      const titanSoon =
        !titanDone &&
        schedule.titanAt !== null &&
        time + T.minGap >= schedule.titanAt;
      const grazeSoon =
        !grazeDone &&
        schedule.graze !== null &&
        Math.abs(time - schedule.graze.at) < T.minGap;

      const leaderRate =
        time > lastStep.time ? (leader - lastStep.leader) / (time - lastStep.time) : 0;
      lastStep = { time, leader };

      if (!titanDone && schedule.titanAt !== null) {
        if (giant === null && time >= schedule.titanAt) {
          if (mounted.length === 0 || leader > T.leaderCutoff) {
            titanDone = true;
          } else if (schedule.titanAction === "sweep" && leader <= T.sweepLeaderCutoff) {
            const speed = T.sweepSpeedMps / RACE_LENGTH_M;
            giant = {
              action: "sweep",
              enterAt: time,
              from: leader + T.sweepRunInS * (speed + leaderRate),
              speed,
              lane: mounted.reduce((sum, entry) => sum + entry.lane, 0) / mounted.length,
              passed: new Set(),
              hits: [],
            };
          } else {
            const target = pickEatTarget(mounted, random);
            giant = { action: "eat", enterAt: time, grabAt: time + T.titanRunInS, targetId: target.id };
          }
        }
        if (giant?.action === "eat" && time + 1e-6 >= giant.grabAt) {
          const { enterAt, targetId } = giant;
          const target = field.find((entry) => entry.id === targetId);
          if (target && target.mounted && target.racing) {
            const dismount = leave(target, time, "titan");
            plan.fates.set(target.id, { kind: "eaten", at: dismount.horseAt, titanFrom: enterAt, grabAt: time });
            plan.titan = { action: "eat", enterAt, grabAt: time, targetId, at: dismount.horseAt };
            born.push({ id: target.id, dismount });
          }
          titanDone = true;
        }
        if (giant?.action === "sweep") {
          const sweep = giant;
          const at = sweepProgress(sweep, time);
          // A horse the giant reaches mid-skill is hit as soon as the skill lets go of it.
          for (const entry of field)
            if (entry.mounted && entry.progress < 1 && entry.progress >= at) sweep.passed.add(entry.id);
          for (const entry of field) {
            if (!sweep.passed.has(entry.id) || !entry.mounted || !entry.racing) continue;
            const dismount = leave(entry, time, "sweep");
            plan.fates.set(entry.id, fling(dismount.horseAt, time, entry.lane < sweep.lane));
            born.push({ id: entry.id, dismount });
            sweep.hits.push(time);
          }
          const hit = new Set(born.map((entry) => entry.id));
          const left = field.some((entry) => entry.mounted && entry.progress < 1 && !hit.has(entry.id));
          if (!left || time - sweep.enterAt > T.sweepGiveUpS) {
            const [firstHitAt, lastHitAt] = [sweep.hits[0], sweep.hits.at(-1)];
            if (firstHitAt !== undefined && lastHitAt !== undefined)
              plan.titan = { action: "sweep", enterAt: sweep.enterAt, from: sweep.from, speed: sweep.speed, lane: sweep.lane, firstHitAt, lastHitAt };
            titanDone = true;
          }
        }
      }

      const graze = schedule.graze;
      if (
        graze &&
        !grazeDone &&
        open &&
        !titanSoon &&
        born.length === 0 &&
        time >= graze.at
      ) {
        const top = [...mounted]
          .sort((a, b) => b.progress - a.progress)
          .slice(0, graze.count);
        top.forEach((entry, index) => {
          const dismount = leave(entry, time, "graze");
          const spot = infieldSpot(dismount.horseAt, index, random);
          plan.fates.set(entry.id, {
            kind: "graze",
            from: dismount.horseAt,
            spot,
            walkUntil: time + T.grazeWalkS,
          });
          born.push({ id: entry.id, dismount });
        });
        grazeDone = true;
      }

      const nextCollision = schedule.collisions[collisionsDone];
      const wantsCollision =
        nextCollision !== undefined && time >= nextCollision;
      if (
        wantsCollision &&
        open &&
        !titanSoon &&
        !grazeSoon &&
        born.length === 0
      ) {
        const pair = nearPair(mounted, forcedCause === "collision");
        if (pair) {
          const aFalls = random() < 0.5;
          const [faller, partner] = aFalls
            ? [pair.a, pair.b]
            : [pair.b, pair.a];
          const dismount = leave(faller, time, "collision", partner.id);
          plan.fates.set(faller.id, { kind: "down", at: dismount.horseAt });
          born.push({ id: faller.id, dismount });
          collisionsDone += 1;
        }
      }
      return born;
    },
    plan: () => plan,
  };
}
