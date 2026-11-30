import { describe, test, vi } from "vitest";
import { ENGINE_PX_PER_M, referenceDistance } from "../game/track";
import { lineupField } from "../lib/entrantSetup";
import { CHUTE_END_M, FIRST_STRAIGHT_END_M, zoneAt, type LaneRunner, type LaneZone } from "../lib/lanes";
import { SAMPLE_STEP, simulateRace } from "../lib/race";

/**
 * Blocking, overtakes and early pack spread. Off by default:
 * `MEASURE=1 npx vitest run scripts/overtake-stats.test.ts`.
 */
const SEEDS = Number(process.env.SEEDS ?? 300);
const SIZES = [2, 4, 8, 12];
/** Capped by more than this below its natural speed counts as blocked. */
const BLOCKED_MPS = 0.2;
const RACE_LENGTH_M = referenceDistance() / ENGINE_PX_PER_M;

const blocked = new Map<LaneZone, number>();

vi.mock("../lib/lanes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/lanes")>();
  return {
    ...actual,
    stepLanes(field: LaneRunner[], dt: number, obstacles?: Parameters<typeof actual.stepLanes>[2]) {
      const natural = new Map(field.filter((runner) => !runner.frozen).map((runner) => [runner, runner.speed]));
      actual.stepLanes(field, dt, obstacles);
      for (const [runner, speed] of natural) {
        if (speed - runner.speed <= BLOCKED_MPS) continue;
        const zone = actual.zoneAt(runner.meters);
        blocked.set(zone, (blocked.get(zone) ?? 0) + dt);
      }
    },
  };
});

function overtakes(samples: number[][]) {
  let count = 0;
  const length = Math.min(...samples.map((row) => row.length));
  for (let index = 1; index < length; index += 1) {
    for (const a of samples) {
      for (const b of samples) {
        if (a === b || a[index] >= 1 || b[index] >= 1) continue;
        if (a[index - 1] < b[index - 1] && a[index] > b[index]) count += 1;
      }
    }
  }
  return count;
}

/** Leader minus last, in metres, at the sample the leader first reaches `meters`. */
function spreadAt(samples: number[][], meters: number) {
  const mark = meters / RACE_LENGTH_M;
  const length = Math.min(...samples.map((row) => row.length));
  for (let index = 0; index < length; index += 1) {
    const column = samples.map((row) => row[index]);
    if (Math.max(...column) >= mark) return (Math.max(...column) - Math.min(...column)) * RACE_LENGTH_M;
  }
  return 0;
}

describe.skipIf(!process.env.MEASURE)("overtake stats", () => {
  test(
    "blocking, overtakes and early spread",
    () => {
      const lines: string[] = [];
      for (const size of SIZES) {
        blocked.clear();
        let passes = 0;
        let chute = 0;
        let straight = 0;
        let raceTime = 0;
        const names = Array.from({ length: size }, () => "");
        for (let seed = 1; seed <= SEEDS; seed += 1) {
          const field = lineupField(names, seed, seed);
          const race = simulateRace(field, seed);
          passes += overtakes(race.horses.map((horse) => horse.samples));
          const calm = simulateRace(field, seed, { incidents: false }).horses.map((horse) => horse.samples);
          chute += spreadAt(calm, CHUTE_END_M);
          straight += spreadAt(calm, FIRST_STRAIGHT_END_M);
          raceTime += Math.max(...race.horses.map((horse) => horse.finishTime));
        }
        const total = [...blocked.values()].reduce((sum, value) => sum + value, 0);
        const zones = [...blocked.entries()].map(([zone, seconds]) => `${zone} ${(seconds / SEEDS).toFixed(2)}`).join(", ");
        lines.push(
          `N=${size}: blocked ${(total / SEEDS).toFixed(2)} s/race (${zones}), overtakes ${(passes / SEEDS).toFixed(2)}/race, ` +
            `spread chute end ${(chute / SEEDS).toFixed(2)} m, first straight end ${(straight / SEEDS).toFixed(2)} m, last finish ${(raceTime / SEEDS).toFixed(2)} s`,
        );
      }
      console.log(`seeds 1..${SEEDS}, step ${SAMPLE_STEP}s, blocked = allowed speed more than ${BLOCKED_MPS} m/s under natural\n${lines.join("\n")}`);
    },
    600_000,
  );
});
