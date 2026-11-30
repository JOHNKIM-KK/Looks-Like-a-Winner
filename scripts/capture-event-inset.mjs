import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

/**
 * Forces each incident with the debug URL and screenshots the whole screen so the
 * picture-in-picture inset can be checked against the HUD. Also reports fps over the
 * window around the first incident with the inset switched off and on, same seed.
 * INSET_OFF=1 takes the shots with the inset off, for comparing the main view.
 * Run `next dev -p 3100`, then `node scripts/capture-event-inset.mjs`.
 * SKIP_FPS=1 skips the fps runs. ONLY=<case>, VIEWPORT=<w>x<h>, SLOW=<time scale>, BASE_URL, SEED, OUT override the defaults.
 */
const base = process.env.BASE_URL ?? "http://localhost:3100";
const seed = process.env.SEED ?? "7";
const outDir = process.env.OUT ?? path.resolve("docs/pip");
const [vw, vh] = (process.env.VIEWPORT ?? "1600x900").split("x").map(Number);
const touch = process.env.TOUCH === "1";
fs.mkdirSync(outDir, { recursive: true });

const cases = [
  { name: "collision", query: "incident=collision&mode=run", offsets: [-0.4, 0.3, 1.2, 3.0] },
  { name: "titan", query: "incident=titan&mode=run", offsets: [-1.0, 0.3, 0.8, 2.5] },
  { name: "graze-bike", query: "incident=graze&mode=bike", offsets: [0.4, 2.0, 2.6, 4.5] },
];
const only = process.env.ONLY;

/** Frames per second and the game loop's JavaScript ms per frame (mean, p95) over a race-time window. */
const timing = (log, from, to) => {
  const inside = log.filter(([, t]) => t >= from && t < to);
  if (inside.length < 3) return null;
  const js = inside.map(([, , ms]) => ms).sort((a, b) => a - b);
  return {
    fps: (((inside.length - 1) / (inside.at(-1)[0] - inside[0][0])) * 1000).toFixed(1),
    js: (js.reduce((sum, ms) => sum + ms, 0) / js.length).toFixed(2),
    p95: js[Math.floor(js.length * 0.95)].toFixed(2),
  };
};

// UNCAP=1 lifts the 60 fps vsync cap so a slower frame shows up as lower fps.
const uncap = process.env.UNCAP === "1" ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"] : [];
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", ...uncap] });
async function openRace(item, { perf, insetOff }) {
  const page = await browser.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: touch ? 2 : 1, hasTouch: touch, isMobile: touch });
  page.on("pageerror", (error) => console.log("pageerror:", error.message));
  page.on("console", (msg) => msg.type() === "error" && console.log("console error:", msg.text()));
  await page.addInitScript((off) => {
    window.__raceInsetOff = off;
    window.__fpsLog = [];
    // Time inside every other animation-frame callback: Phaser's update and render submission.
    const native = window.requestAnimationFrame.bind(window);
    let js = 0;
    window.requestAnimationFrame = (callback) =>
      native((time) => {
        const began = performance.now();
        callback(time);
        js += performance.now() - began;
      });
    const tick = (now) => {
      window.__fpsLog.push([now, window.__raceCamera?.raceTime ?? 0, js]);
      js = 0;
      native(tick);
    };
    native(tick);
  }, insetOff);
  await page.goto(`${base}/?seed=${seed}${perf ? "&perf=1" : ""}&${item.query}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.getByRole("button", { name: "출발" }).click();
  await page.getByRole("button", { name: "라인업 보기" }).click();
  await page.getByTestId("lineup-start").click();
  await page.waitForFunction(() => (window.__raceCamera?.raceTime ?? 0) > 0.2, null, { timeout: 60000 });
  await page.waitForFunction(() => (window.__raceIncidents?.length ?? 0) > 0, null, { timeout: 30000 });
  return page;
}

for (const item of cases) {
  if (only && item.name !== only) continue;
  let t0 = 0;
  const rates = {};
  let gpu = "";
  // Same seed, same window, inset off then on. Real time, so the window holds the busiest frames.
  for (const insetOff of process.env.SKIP_FPS === "1" ? [] : [true, false]) {
    const page = await openRace(item, { perf: true, insetOff });
    const incidents = await page.evaluate(() => window.__raceIncidents);
    t0 = Math.min(...incidents.map((entry) => entry.time));
    if (insetOff) console.log(item.name, JSON.stringify(incidents));
    await page.waitForFunction((t) => (window.__raceCamera?.raceTime ?? 0) >= t, t0 + 3.5, { timeout: 120000, polling: 50 });
    const log = await page.evaluate(() => window.__fpsLog);
    rates[insetOff ? "off" : "on"] = timing(log, t0 - 0.5, t0 + 3.5);
    gpu ||= await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown";
    });
    await page.close();
  }
  if (rates.on) console.log("  incident window, inset off:", JSON.stringify(rates.off), "on:", JSON.stringify(rates.on), "|", gpu);

  const shots = await openRace(item, { perf: false, insetOff: process.env.INSET_OFF === "1" });
  t0 = Math.min(...(await shots.evaluate(() => window.__raceIncidents)).map((entry) => entry.time));
  await shots.waitForFunction((t) => (window.__raceCamera?.raceTime ?? 0) >= t, t0 + item.offsets[0] - 0.8, { timeout: 120000, polling: 16 });
  await shots.evaluate((scale) => { window.__raceTimeScale = scale; }, Number(process.env.SLOW ?? 0.15));
  const tag = `${vw}x${vh}`;
  for (const offset of item.offsets) {
    await shots.waitForFunction((t) => (window.__raceCamera?.raceTime ?? 0) >= t, t0 + offset, { timeout: 240000, polling: 16 });
    const file = path.join(outDir, `${item.name}_${tag}${process.env.INSET_OFF === "1" ? "_off" : ""}_t${offset >= 0 ? "+" : ""}${offset.toFixed(1)}.png`);
    await shots.screenshot({ path: file });
    const inset = await shots.evaluate(() => {
      const el = document.querySelector('[data-testid="event-inset"]');
      return el && el.style.display !== "none" ? { label: el.textContent, opacity: el.style.opacity } : null;
    });
    console.log("  shot", path.basename(file), JSON.stringify(inset));
  }
  await shots.close();
}
await browser.close();
