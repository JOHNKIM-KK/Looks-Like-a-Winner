import { chromium } from "playwright";

/**
 * Drives the real app and checks the audio cues through the dev-only `window.__audioLog`:
 * nothing before the first gesture, each incident cue at its race time, the cheer at the winner's
 * finish, the result sting, no console errors, and that the mute toggle zeroes the master gain and persists.
 * For the giant it also checks the footsteps before the impact: every step louder than the last, from near silence to near full.
 * Run `next dev -p 3160`, then `node scripts/verify-audio.mjs`. ONLY=<case> runs one case.
 */
const base = process.env.BASE_URL ?? "http://localhost:3160";
const seed = process.env.SEED ?? "7";
const speed = Number(process.env.SPEED ?? 2);
/** Cue lands within one coarse frame of its planned race time. */
const TOLERANCE = 0.06 * speed + 0.05;

const firstOf = (i, cause) => Math.min(...i.filter((x) => x.cause === cause).map((x) => x.time));
const lastOf = (i, cause) => Math.max(...i.filter((x) => x.cause === cause).map((x) => x.time));
const cases = [
  { name: "collision", query: "incident=collision&mode=super", expect: (i) => i.filter((x) => x.cause === "collision").flatMap((x) => [["thud", x.time], ["whinny", x.time + 0.05], ["whoosh", x.time + 0.77]]) },
  {
    name: "titan",
    query: "incident=titan&mode=run",
    impact: (i) => firstOf(i, "titan"),
    expect: (i) => i.filter((x) => x.cause === "titan").flatMap((x) => [["whinny", x.time + 0.05], ["chomp", x.time + 0.8], ["titanRoar", x.time + 1.0]]),
  },
  {
    name: "sweep",
    query: "incident=sweep",
    impact: (i) => firstOf(i, "sweep"),
    expect: (i) => [["thud", firstOf(i, "sweep")], ["gasp", firstOf(i, "sweep") + 0.1], ["titanRoar", lastOf(i, "sweep") + 1.1]],
  },
  { name: "graze-bike", query: "incident=graze&mode=bike", expect: (i) => i.filter((x) => x.cause === "graze").flatMap((x) => [["graze", x.time], ["bikePop", x.time + 0.77]]) },
];
const only = process.env.ONLY;
let failures = 0;
const check = (ok, label, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
};

const browser = await chromium.launch({ headless: true, args: ["--autoplay-policy=user-gesture-required"] });
for (const item of cases) {
  if (only && item.name !== only) continue;
  console.log(`\n== ${item.name}`);
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => msg.type() === "error" && errors.push(msg.text()));
  await page.addInitScript(() => {
    window.__contexts = 0;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(...args) {
        super(...args);
        window.__contexts += 1;
      }
    };
  });
  await page.goto(`${base}/?seed=${seed}&${item.query}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.getByRole("button", { name: "출발" }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => ({ contexts: window.__contexts, log: window.__audioLog?.length ?? 0 }));
  check(before.contexts === 0 && before.log === 0, "no audio before the first gesture", JSON.stringify(before));

  await page.getByRole("button", { name: "출발" }).click();
  await page.waitForTimeout(800);
  const lobby = await page.evaluate(() => window.__audioState?.());
  check(lobby?.state === "running" && (lobby.loops.lobby ?? 0) > 0.1, "first click unlocks and starts the lobby loop", JSON.stringify(lobby));

  await page.getByRole("button", { name: "라인업 보기" }).click();
  await page.getByTestId("lineup-start").click();
  await page.waitForFunction(() => (window.__raceCamera?.raceTime ?? 0) > 0.2, null, { timeout: 90000 });
  await page.evaluate((scale) => { window.__raceTimeScale = scale; }, speed);
  const incidents = await page.evaluate(() => window.__raceIncidents);
  const winnerAt = await page.evaluate(() => window.__raceWinnerAt);

  let tensionMid = null;
  let tensionLate = null;
  let hoovesPeak = 0;
  let enginePeak = 0;
  let crowdMid = null;
  let crowdLate = 0;
  while (true) {
    const state = await page.evaluate(() => ({ t: window.__raceCamera?.raceTime ?? 0, loops: window.__audioState?.().loops ?? {} }));
    hoovesPeak = Math.max(hoovesPeak, (state.loops.hoofPack ?? 0) + (state.loops.hoofSingle ?? 0));
    enginePeak = Math.max(enginePeak, state.loops.engine ?? 0);
    crowdMid ??= state.t > winnerAt * 0.35 ? state.loops.crowd ?? 0 : null;
    crowdLate = Math.max(crowdLate, state.t < winnerAt + 1 ? state.loops.crowd ?? 0 : 0);
    if (tensionMid == null && state.t > winnerAt * 0.35) tensionMid = state.loops.raceTension ?? 0;
    if (state.t > winnerAt - 1.5 && state.t < winnerAt) tensionLate = state.loops.raceTension ?? 0;
    const sting = await page.evaluate(() => window.__audioLog.some((e) => e.id === "sting"));
    if (sting) break;
    await page.waitForTimeout(150);
  }
  const log = await page.evaluate(() => window.__audioLog);
  const cues = log.filter((entry) => entry.kind === "cue");
  const firstCue = log.findIndex((entry) => entry.kind === "cue");
  check(log[0]?.kind === "unlock" && firstCue > 0, "unlock precedes every cue");
  for (const [sound, at] of [["bell", 0], ["gate", 0], ...item.expect(incidents), ["cheer", winnerAt]]) {
    const hit = cues.find((cue) => cue.id === sound && (at == null || Math.abs(cue.raceTime - at) <= TOLERANCE + 0.15));
    check(Boolean(hit?.played), `${sound} fired${at == null ? "" : ` at ${at.toFixed(2)}`}`, hit ? `logged raceTime ${hit.raceTime.toFixed(2)} rate ${hit.rate.toFixed(2)}` : "missing");
  }
  if (item.impact) {
    const impact = item.impact(incidents);
    const steps = cues.filter((cue) => cue.id === "titanStep" && cue.raceTime < impact - TOLERANCE);
    const gains = steps.map((cue) => cue.gain);
    const rising = gains.every((gain, index) => index === 0 || gain > gains[index - 1]);
    check(
      steps.length > 6 && rising && gains[0] < 0.05 && gains.at(-1) > 0.8,
      "giant footsteps rise step by step from near silence to near full before the impact",
      `${steps.length} steps, gains ${gains.map((gain) => gain.toFixed(3)).join(" ")}`,
    );
  }
  const unplayed = cues.filter((cue) => !cue.played).map((cue) => cue.id);
  check(unplayed.length === 0, "every cue had its buffer ready", unplayed.join(","));
  check(log.some((e) => e.kind === "scene" && e.id === "result") && log.some((e) => e.id === "sting" && e.played), "result scene plays the sting");
  check(tensionMid != null && tensionLate != null && tensionLate > tensionMid + 0.3, "tension layer rises on the final straight", `mid ${tensionMid?.toFixed(2)} late ${tensionLate?.toFixed(2)}`);
  check(hoovesPeak > 0.05, "hoofbeats ran", hoovesPeak.toFixed(2));
  check(crowdLate > (crowdMid ?? 1) + 0.2, "crowd swells toward the finish", `mid ${crowdMid?.toFixed(2)} peak ${crowdLate.toFixed(2)}`);
  const bikes = incidents.some((x) => x.mode === "bike");
  check(bikes ? enginePeak > 0.1 : enginePeak === 0, bikes ? "bike engine ran" : "no engine without a bike", enginePeak.toFixed(2));
  const slowHit = cues.find((cue) => cue.id === "thud" || cue.id === "whinny");
  if (slowHit) check(slowHit.rate < 1, `${slowHit.id} on the hit frame plays in slow-mo`, slowHit.rate.toFixed(2));

  // Next's dev-only indicator shares the bottom-left corner the toggle moves to under the results board.
  await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
  await page.getByTestId("audio-toggle").click();
  await page.waitForTimeout(400);
  const muted = await page.evaluate(() => ({ master: window.__audioState().master, saved: localStorage.getItem("gemi.audio.v1") }));
  check(muted.master < 0.01 && JSON.parse(muted.saved).muted === true, "mute zeroes master and saves", JSON.stringify(muted));
  await page.reload({ waitUntil: "networkidle" });
  await page.getByTestId("audio-toggle").waitFor({ timeout: 60000 });
  const pressed = await page.getByTestId("audio-toggle").getAttribute("aria-pressed");
  check(pressed === "true", "mute persists across reload");
  await page.getByTestId("audio-toggle").click();
  await page.waitForTimeout(400);
  const unmuted = await page.evaluate(() => window.__audioState?.().master ?? -1);
  check(Math.abs(unmuted - 0.5) < 0.02, "unmute restores the default level", unmuted.toFixed(3));
  check(errors.length === 0, "no console errors", errors.join(" | "));
  await page.close();
}
await browser.close();
console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
