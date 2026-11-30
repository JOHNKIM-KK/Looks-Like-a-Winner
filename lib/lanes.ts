import { BEND_M, CHUTE_M, FINISH_HOME_FRACTION, LANE_COUNT, STRAIGHT_M } from "@/game/track";

/** SPEC §8-1 zone ends, in metres along the race. */
export const CHUTE_END_M = CHUTE_M;
export const FIRST_STRAIGHT_END_M = CHUTE_M + STRAIGHT_M;
export const CORNER12_END_M = FIRST_STRAIGHT_END_M + BEND_M;
export const BACK_STRAIGHT_END_M = CORNER12_END_M + STRAIGHT_M;
export const CORNER34_END_M = BACK_STRAIGHT_END_M + BEND_M;
export const FINISH_M = CORNER34_END_M + FINISH_HOME_FRACTION * STRAIGHT_M;

export type LaneZone = "chute" | "firstStraight" | "corner12" | "backStraight" | "corner34" | "home";

export const LANE_ZONES: readonly { zone: LaneZone; end: number }[] = [
  { zone: "chute", end: CHUTE_END_M },
  { zone: "firstStraight", end: FIRST_STRAIGHT_END_M },
  { zone: "corner12", end: CORNER12_END_M },
  { zone: "backStraight", end: BACK_STRAIGHT_END_M },
  { zone: "corner34", end: CORNER34_END_M },
  { zone: "home", end: Number.POSITIVE_INFINITY },
];

export type LaneRule = {
  /** Inward drift toward the rail, lanes per second. */
  railPull: number;
  /** Outward cap while moving out to pass, lanes per second. */
  outRate: number;
  /** A blocked horse may also slip into an open rail-side gap. */
  railGap: boolean;
};

/** SPEC §8-2. */
export const LANE_RULES: Record<LaneZone, LaneRule> = {
  chute: { railPull: 0.6, outRate: 0, railGap: false },
  firstStraight: { railPull: 0.3, outRate: 0.6, railGap: false },
  corner12: { railPull: 0.3, outRate: 0.3, railGap: true },
  backStraight: { railPull: 0.3, outRate: 0.6, railGap: false },
  corner34: { railPull: 0.3, outRate: 0.3, railGap: true },
  home: { railPull: 0, outRate: 0.6, railGap: false },
};

export const MAX_LATERAL_RATE = 0.6;
/** Lanes per second squared. Turns 0 → 0.6 lanes/s over 0.4 s, so a lane change eases in and out. */
export const LATERAL_ACCEL = 1.5;
/** One length (1 마신). */
export const HORSE_LENGTH_M = 2.4;
export const BLOCK_AHEAD_LENGTHS = 1.5;
/** A faster runner starts a pass this far behind a slower one, so it is out before it closes up. */
export const PASS_AHEAD_LENGTHS = 4;
/** A faster runner only drifts toward the rail past slower runners at least this far ahead. */
export const HOLD_AHEAD_LENGTHS = 6;
/** Two horses closer than this sideways share a path. Side-by-side horses never close below it. */
export const LATERAL_OVERLAP = 1.0;
/** SPEC §8-2 floor for any two horses alongside. */
export const MIN_LATERAL_GAP = 0.8;
export const RAIL_LANE = 1;
export const OUTER_LANE = LANE_COUNT;
/** Look this far ahead in time so a lower zone cap is met before the zone starts. */
const ZONE_LOOKAHEAD_S = MAX_LATERAL_RATE / LATERAL_ACCEL;
const EPS = 1e-6;

export function zoneAt(meters: number): LaneZone {
  for (const { zone, end } of LANE_ZONES) {
    if (meters < end) return zone;
  }
  return "home";
}

export type LaneMode = { kind: "settle" } | { kind: "pass"; rival: LaneRunner; target: number };

export type LaneRunner = {
  /** Metres along the race at the start of the step. */
  meters: number;
  /** Speed this horse would run unhindered, m/s. Replaced by the allowed speed after `stepLanes`. */
  speed: number;
  lane: number;
  /** Lanes per second, + is outward. */
  laneVel: number;
  mode: LaneMode;
  /** Finished or moved by a skill: holds its lane and is no obstacle. */
  frozen: boolean;
  /** A body that stays where it fell. Never steered, always an obstacle. */
  fixed: boolean;
};

export function laneRunner(lane: number): LaneRunner {
  return { meters: 0, speed: 0, lane, laneVel: 0, mode: { kind: "settle" }, frozen: false, fixed: false };
}

/** A downed horse. Every runner but its own jockey must steer around it. */
export type LaneObstacle = { body: LaneRunner; owner: LaneRunner };

export function laneObstacle(meters: number, lane: number, owner: LaneRunner): LaneObstacle {
  return { body: { ...laneRunner(lane), meters, fixed: true }, owner };
}

/** Seconds of travel a runner looks ahead for a fixed body, enough to change a lane before reaching it. */
const OBSTACLE_LOOKAHEAD_S = 4;
/** A runner that neighbours keep from clearing a fixed body crawls at this share of its pace instead of stopping, so a jam cannot deadlock. */
const OBSTACLE_CRAWL = 0.3;

/**
 * One simulator step. Front runners resolve first, so a follower sees the
 * lane and speed its leader actually takes this step. Mutates lane, laneVel,
 * mode and speed (natural in, allowed out).
 */
export function stepLanes(field: LaneRunner[], dt: number, obstacles: readonly LaneObstacle[] = []) {
  const order = field.filter((runner) => !runner.frozen).sort((a, b) => b.meters - a.meters);
  const advanced = new Map<LaneRunner, number>();
  for (const me of order) {
    const seen = obstacles.length === 0 ? order : [...order, ...obstacles.filter((obstacle) => obstacle.owner !== me).map((obstacle) => obstacle.body)];
    steer(me, seen, dt);
    me.speed = allowedSpeed(me, seen, advanced, dt);
    advanced.set(me, me.meters + me.speed * dt);
  }
}

/** How far ahead `me` must react to `other`. A fixed body needs room for a lane change at speed. */
function reach(me: LaneRunner, other: LaneRunner, lengths = BLOCK_AHEAD_LENGTHS) {
  const metres = lengths * HORSE_LENGTH_M;
  return other.fixed ? Math.max(metres, me.speed * OBSTACLE_LOOKAHEAD_S) : metres;
}

function steer(me: LaneRunner, field: LaneRunner[], dt: number) {
  const rule = LANE_RULES[zoneAt(me.meters)];
  const next = LANE_RULES[zoneAt(me.meters + me.speed * ZONE_LOOKAHEAD_S)];
  me.mode = nextMode(me, field, rule);
  // A fixed body cannot wait for a zone that allows lane changes.
  const dodging = me.mode.kind === "pass" && me.mode.rival.fixed;
  const outCap = dodging ? MAX_LATERAL_RATE : Math.min(MAX_LATERAL_RATE, rule.outRate, next.outRate);
  const inCap = dodging ? MAX_LATERAL_RATE : Math.min(MAX_LATERAL_RATE, rule.railPull, next.railPull);

  const target = me.mode.kind === "pass" ? me.mode.target : settleLane(me, field);
  const gap = target - me.lane;
  const want = Math.sign(gap) * Math.min(gap > 0 ? outCap : inCap, stoppable(Math.abs(gap), dt));

  const step = LATERAL_ACCEL * dt;
  let vel = me.laneVel + Math.max(-step, Math.min(step, want - me.laneVel));
  vel = Math.max(-inCap, Math.min(outCap, vel));
  if (vel * gap > 0) vel = Math.sign(vel) * Math.min(Math.abs(vel), Math.abs(gap) / dt);
  const side = Math.sign(vel);
  if (side !== 0) {
    const room = sideRoom(me, field, side);
    vel = side * Math.min(Math.abs(vel), stoppable(room, dt));
  }
  me.lane += vel * dt;
  me.laneVel = vel;
}

/** Fastest lateral speed that can still brake to rest within `distance` lanes, stepping at `dt`. */
function stoppable(distance: number, dt: number) {
  const half = (LATERAL_ACCEL * dt) / 2;
  return Math.min(distance / dt, Math.sqrt(2 * LATERAL_ACCEL * distance + half * half) - half);
}

function nextMode(me: LaneRunner, field: LaneRunner[], rule: LaneRule): LaneMode {
  const mode = me.mode;
  if (mode.kind === "pass") {
    const rival = mode.rival;
    const gap = rival.meters - me.meters;
    const cleared = gap <= -HORSE_LENGTH_M;
    const lost = gap > 2 * reach(me, rival, PASS_AHEAD_LENGTHS) || (gap > 0 && me.speed <= rival.speed && !rival.fixed);
    const outward = mode.target > me.lane;
    if (rival.frozen || cleared || lost || (outward && rule.outRate === 0 && !rival.fixed)) return { kind: "settle" };
    const target = mode.target > rival.lane ? Math.min(OUTER_LANE, Math.max(mode.target, rival.lane + LATERAL_OVERLAP)) : Math.max(RAIL_LANE, Math.min(mode.target, rival.lane - LATERAL_OVERLAP));
    return { kind: "pass", rival, target };
  }
  const front = blocker(me, field, PASS_AHEAD_LENGTHS);
  if (!front || me.speed <= front.speed + EPS) return mode;
  const inside = front.lane - LATERAL_OVERLAP;
  if ((rule.railGap || front.fixed) && inside >= RAIL_LANE && sideRoom(me, field, -1) >= me.lane - inside - EPS) {
    return { kind: "pass", rival: front, target: inside };
  }
  const outside = front.lane + LATERAL_OVERLAP;
  const room = sideRoom(me, field, 1);
  if ((rule.outRate > 0 || front.fixed) && outside <= OUTER_LANE && room >= outside - me.lane - EPS) {
    const clear = clearLane(me, field, outside);
    return { kind: "pass", rival: front, target: clear <= OUTER_LANE && room >= clear - me.lane - EPS ? clear : outside };
  }
  return mode;
}

/** First lane from `from` outward with no slower runner ahead in it. */
function clearLane(me: LaneRunner, field: LaneRunner[], from: number) {
  let lane = from;
  for (let moved = true; moved && lane <= OUTER_LANE; ) {
    moved = false;
    for (const other of field) {
      if (!slowerAhead(me, other) || Math.abs(other.lane - lane) >= LATERAL_OVERLAP - EPS) continue;
      lane = other.lane + LATERAL_OVERLAP;
      moved = true;
    }
  }
  return lane;
}

/**
 * Lane I drift toward while settled: the rail, but held one lane outside any
 * slower runner ahead on my inside, so I keep a clear run instead of tucking in behind it.
 */
function settleLane(me: LaneRunner, field: LaneRunner[]) {
  let lane = RAIL_LANE;
  for (const other of field) {
    if (!slowerAhead(me, other) || other.lane >= me.lane + LATERAL_OVERLAP) continue;
    lane = Math.max(lane, other.lane + LATERAL_OVERLAP);
  }
  return Math.min(me.lane, lane);
}

function slowerAhead(me: LaneRunner, other: LaneRunner) {
  const ahead = other.meters - me.meters;
  return other !== me && ahead > 0 && ahead <= reach(me, other, HOLD_AHEAD_LENGTHS) && other.speed < me.speed - EPS;
}

/** Nearest horse ahead within `lengths` sharing my path. */
function blocker(me: LaneRunner, field: LaneRunner[], lengths = BLOCK_AHEAD_LENGTHS) {
  let best: LaneRunner | undefined;
  for (const other of field) {
    const ahead = other.meters - me.meters;
    if (other === me || ahead <= 0 || ahead > reach(me, other, lengths)) continue;
    if (Math.abs(other.lane - me.lane) >= LATERAL_OVERLAP) continue;
    if (!best || ahead < best.meters - me.meters) best = other;
  }
  return best;
}

/**
 * Lanes I may still move toward `side` (+1 out, −1 in). Horses alongside or
 * up to 1.5 lengths ahead on that side keep me one lane off. Zero means the
 * change is forbidden.
 */
function sideRoom(me: LaneRunner, field: LaneRunner[], side: number) {
  let room = side > 0 ? OUTER_LANE - me.lane : me.lane - RAIL_LANE;
  for (const other of field) {
    if (other === me) continue;
    const across = (other.lane - me.lane) * side;
    // A fixed body only stops me drifting into its lane. Crossing out of an overlap is how I get around it.
    if (across <= 0 || (other.fixed && across < LATERAL_OVERLAP)) continue;
    const ahead = other.meters - me.meters;
    if (ahead <= EPS - HORSE_LENGTH_M || ahead > BLOCK_AHEAD_LENGTHS * HORSE_LENGTH_M) continue;
    room = Math.min(room, across - LATERAL_OVERLAP);
  }
  return Math.max(0, room);
}

function boxedIn(me: LaneRunner, field: LaneRunner[], body: LaneRunner) {
  const out = body.lane + LATERAL_OVERLAP - me.lane;
  const inward = me.lane - (body.lane - LATERAL_OVERLAP);
  return sideRoom(me, field, 1) < out - EPS && sideRoom(me, field, -1) < inward - EPS;
}

function allowedSpeed(me: LaneRunner, field: LaneRunner[], advanced: Map<LaneRunner, number>, dt: number) {
  let speed = me.speed;
  const front = blocker(me, field);
  if (front && advanced.has(front)) speed = Math.min(speed, front.speed);
  for (const other of field) {
    if (!other.fixed || other.meters <= me.meters || Math.abs(other.lane - me.lane) >= LATERAL_OVERLAP - 1e-3) continue;
    speed = Math.min(speed, Math.max(boxedIn(me, field, other) ? me.speed * OBSTACLE_CRAWL : 0, (other.meters - HORSE_LENGTH_M - me.meters) / dt));
  }
  for (const [other, reached] of advanced) {
    if (Math.abs(other.lane - me.lane) >= LATERAL_OVERLAP) continue;
    speed = Math.min(speed, (reached - HORSE_LENGTH_M - me.meters) / dt);
  }
  return Math.max(0, speed);
}
