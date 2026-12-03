import { describe, it } from "vitest";
import { fieldHorses } from "../lib/field";
import { mockHorses } from "../lib/mockHorses";
import { simulateRace } from "../lib/race";

/** `INCIDENT_STATS=1 npx vitest run scripts/incident-stats` prints how often each incident fires over seeds 1-300. */
describe.runIf(process.env.INCIDENT_STATS === "1")("incident stats", () => {
  it("prints", () => {
    const seeds = 300;
    const causes: Record<string, number> = { collision: 0, titan: 0, sweep: 0, graze: 0 };
    const racesWith: Record<string, number> = { collision: 0, titan: 0, sweep: 0, graze: 0 };
    const finish: Record<string, number[]> = { run: [], super: [], bike: [] };
    const winnerMode: Record<string, number> = { none: 0, run: 0, super: 0, bike: 0 };
    const sweep = {
      modes: { run: 0, super: 0, bike: 0 } as Record<string, number>,
      winnerMode: { run: 0, super: 0, bike: 0 } as Record<string, number>,
      enterAt: [] as number[],
      hitSpanS: [] as number[],
      leaderAtEntry: [] as number[],
      bikesPerRace: [] as number[],
      supersPerRace: [] as number[],
      slowest: 0,
    };
    const gap: number[] = [];
    const leaderLock: number[] = [];
    const lastLock: number[] = [];
    let anyIncident = 0;
    const eventsPerRace: Record<number, number> = {};
    let slowest = 0;
    for (let seed = 1; seed <= seeds; seed += 1) {
      const race = simulateRace(fieldHorses(mockHorses, seed), seed);
      const down = race.horses.filter((horse) => horse.dismount);
      if (down.length > 0) anyIncident += 1;
      const events = new Set(down.map((horse) => (horse.dismount?.cause === "sweep" ? "sweep" : `${horse.dismount?.cause}@${horse.dismount?.time}`))).size;
      eventsPerRace[events] = (eventsPerRace[events] ?? 0) + 1;
      for (const cause of new Set(down.map((horse) => horse.dismount?.cause ?? ""))) racesWith[cause] = (racesWith[cause] ?? 0) + 1;
      for (const horse of down) {
        const d = horse.dismount;
        if (!d) continue;
        causes[d.cause] = (causes[d.cause] ?? 0) + 1;
        finish[d.mode]?.push(horse.finishTime);
      }
      const winner = race.ranking[0];
      const mode = winner?.dismount?.mode ?? "none";
      winnerMode[mode] = (winnerMode[mode] ?? 0) + 1;
      if (race.titan?.action === "sweep") {
        const swept = race.horses.filter((horse) => horse.dismount?.cause === "sweep");
        for (const horse of swept) sweep.modes[horse.dismount!.mode] += 1;
        sweep.winnerMode[mode] = (sweep.winnerMode[mode] ?? 0) + 1;
        sweep.enterAt.push(race.titan.enterAt);
        sweep.hitSpanS.push(race.titan.lastHitAt - race.titan.firstHitAt);
        const index = Math.round(race.titan.enterAt / 0.1);
        sweep.leaderAtEntry.push(Math.max(...race.horses.map((horse) => horse.samples[index] ?? 0)));
        sweep.bikesPerRace.push(swept.filter((horse) => horse.dismount!.mode === "bike").length);
        sweep.supersPerRace.push(swept.filter((horse) => horse.dismount!.mode === "super").length);
        sweep.slowest = Math.max(sweep.slowest, ...race.horses.map((horse) => horse.finishTime));
      }
      leaderLock.push(lockedFor(race.horses, "first"));
      lastLock.push(lockedFor(race.horses, "last"));
      const first = race.ranking[0]?.finishTime ?? 0;
      gap.push(Math.max(...race.horses.map((horse) => horse.finishTime)) - first);
      slowest = Math.max(slowest, ...race.horses.map((horse) => horse.finishTime));
    }
    const mean = (list: number[]) => (list.length ? (list.reduce((a, b) => a + b, 0) / list.length).toFixed(2) : "n/a");
    const range = (list: number[]) => (list.length ? `${Math.min(...list).toFixed(2)}..${Math.max(...list).toFixed(2)}` : "n/a");
    console.log(
      JSON.stringify(
        {
          seeds,
          racesWithAnyIncident: anyIncident,
          racesWithCause: racesWith,
          eventsPerRace,
          dismountsByCause: causes,
          onFootCountByMode: Object.fromEntries(Object.entries(finish).map(([k, v]) => [k, v.length])),
          avgFinishByMode: Object.fromEntries(Object.entries(finish).map(([k, v]) => [k, mean(v)])),
          winnerByMode: winnerMode,
          avgLastMinusFirst: mean(gap),
          tension: {
            leaderLockedSecondsBeforeWin: mean(leaderLock),
            lastLockedSecondsBeforeLastFinish: mean(lastLock),
            leaderChangeInFinal10s: `${((leaderLock.filter((s) => s < 10).length / seeds) * 100).toFixed(0)}%`,
            lastChangeInFinal10s: `${((lastLock.filter((s) => s < 10).length / seeds) * 100).toFixed(0)}%`,
          },
          slowestFinish: slowest.toFixed(2),
          sweep: {
            races: sweep.enterAt.length,
            modesRolled: sweep.modes,
            winnerByMode: sweep.winnerMode,
            enterAt: range(sweep.enterAt),
            leaderAtEntry: range(sweep.leaderAtEntry),
            hitSpanS: `${range(sweep.hitSpanS)} mean ${mean(sweep.hitSpanS)}`,
            bikesPerRace: `${range(sweep.bikesPerRace)} mean ${mean(sweep.bikesPerRace)}`,
            supersPerRace: `${range(sweep.supersPerRace)} mean ${mean(sweep.supersPerRace)}`,
            slowestFinish: sweep.slowest.toFixed(2),
          },
        },
        null,
        2,
      ),
    );
  });
});

type Runner = { id: string; samples: readonly number[]; finishTime: number };

/**
 * Seconds before the place is decided (the winner crossing for "first", the last finisher crossing for "last")
 * that its holder last changed. Smaller means the place stayed open longer.
 */
function lockedFor(horses: readonly Runner[], place: "first" | "last") {
  const byFinish = [...horses].sort((a, b) => a.finishTime - b.finishTime);
  const final = (place === "first" ? byFinish[0] : byFinish.at(-1)) as Runner;
  const end = Math.round(final.finishTime / 0.1);
  const holderAt = (index: number) => {
    const order = [...horses].sort((a, b) => {
      const pa = Math.min(1, a.samples[index] ?? 1);
      const pb = Math.min(1, b.samples[index] ?? 1);
      return pb - pa || a.finishTime - b.finishTime;
    });
    return (place === "first" ? order[0] : order.at(-1))?.id;
  };
  let lastChange = 0;
  for (let index = 0; index < end; index += 1) if (holderAt(index) !== final.id) lastChange = index + 1;
  return (end - lastChange) * 0.1;
}
