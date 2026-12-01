import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

/**
 * Forces each giant action with the debug URL and records it the way a viewer sees it.
 * 1. Timing pass at normal speed: when the inset is up, in race and wall seconds, against the giant's impact.
 * 2. Capture pass in slow motion: full frames at offsets from the impact, then one strip per action
 *    with the main view on top and the inset crop under it.
 * Run `next dev -p 3160`, then `node scripts/capture-giant.mjs`. ONLY=eat|sweep, SEED, FIELD (horses, default 8), BASE_URL, OUT, FRAMES override the defaults.
 */
const base = process.env.BASE_URL ?? "http://localhost:3160";
const seed = process.env.SEED ?? "7";
const outDir = process.env.OUT ?? path.resolve("docs/giant-impact");
const frameDir = process.env.FRAMES ?? path.join(outDir, "frames");
const fieldSize = Number(process.env.FIELD ?? 8);
fs.mkdirSync(frameDir, { recursive: true });

const cases = [
  { name: "eat", query: "incident=titan&mode=run", cause: "titan", runIn: 4, offsets: [-4.2, -3, -1.6, -0.6, 0.15, 0.5, 0.85, 1.6, 2.6, 4, 5.4] },
  { name: "sweep", query: "incident=sweep", cause: "sweep", runIn: 3.5, offsets: [-3.6, -2.4, -1.2, -0.4, 0.1, 0.4, 0.8, 1.4, 2.4, 4, 6] },
];
const only = process.env.ONLY;
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });

async function openRace(item) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on("pageerror", (error) => console.log("pageerror:", error.message));
  page.on("console", (msg) => msg.type() === "error" && console.log("console error:", msg.text()));
  await page.addInitScript(() => {
    window.__insetLog = [];
    const tick = (now) => {
      const el = document.querySelector('[data-testid="event-inset"]');
      const shown = Boolean(el && el.style.display !== "none" && Number(el.style.opacity || 0) > 0.01);
      window.__insetLog.push([now, window.__raceCamera?.raceTime ?? 0, shown, el?.textContent ?? ""]);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${base}/?seed=${seed}&${item.query}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.getByRole("button", { name: "출발" }).click();
  // A full field, so the sweep has a pack to plough through.
  for (let added = 2; added < fieldSize; added += 1) await page.getByTestId("setup-plus").click();
  console.log("  field", await page.getByTestId("entrant-count").textContent());
  await page.getByRole("button", { name: "라인업 보기" }).click();
  await page.getByTestId("lineup-start").click();
  await page.waitForFunction(() => (window.__raceCamera?.raceTime ?? 0) > 0.2, null, { timeout: 60000 });
  await page.waitForFunction(() => (window.__raceIncidents?.length ?? 0) > 0, null, { timeout: 30000 });
  const incidents = await page.evaluate(() => window.__raceIncidents);
  const hits = incidents.filter((entry) => entry.cause === item.cause).map((entry) => entry.time);
  return { page, incidents, impact: Math.min(...hits), lastHit: Math.max(...hits) };
}

const report = {};
for (const item of cases) {
  if (only && item.name !== only) continue;

  // Timing at normal speed.
  const timing = await openRace(item);
  await timing.page.waitForFunction((t) => (window.__raceCamera?.raceTime ?? 0) >= t, timing.lastHit + 9, { timeout: 120000, polling: 100 });
  const log = await timing.page.evaluate(() => window.__insetLog);
  const shown = log.filter(([, t, on]) => on && t > timing.impact - 8 && t < timing.lastHit + 9);
  const runs = [];
  for (const entry of shown) {
    const last = runs.at(-1);
    if (last && entry[0] - last.to[0] < 100) last.to = entry;
    else runs.push({ from: entry, to: entry });
  }
  const main = runs.sort((a, b) => b.to[0] - b.from[0] - (a.to[0] - a.from[0]))[0];
  report[item.name] = {
    impact: timing.impact,
    lastHit: timing.lastHit,
    giantEntersAt: Number((timing.impact - item.runIn).toFixed(2)),
    insetRace: main ? [Number(main.from[1].toFixed(2)), Number(main.to[1].toFixed(2))] : null,
    insetRaceS: main ? Number((main.to[1] - main.from[1]).toFixed(2)) : 0,
    insetWallS: main ? Number(((main.to[0] - main.from[0]) / 1000).toFixed(2)) : 0,
    labels: [...new Set(shown.map((entry) => entry[3]))],
    dismounts: timing.incidents.filter((entry) => entry.cause === item.cause).map((entry) => `${entry.number}:${entry.mode}@${entry.time}`),
  };
  console.log(item.name, JSON.stringify(report[item.name]));
  await timing.page.close();

  // Slow-motion frames.
  const shots = await openRace(item);
  await shots.page.waitForFunction((t) => (window.__raceCamera?.raceTime ?? 0) >= t, shots.impact + item.offsets[0] - 0.8, { timeout: 120000, polling: 16 });
  await shots.page.evaluate(() => { window.__raceTimeScale = 0.15; });
  const frames = [];
  for (const offset of item.offsets) {
    await shots.page.waitForFunction((t) => (window.__raceCamera?.raceTime ?? 0) >= t, shots.impact + offset, { timeout: 240000, polling: 16 });
    const tag = `${offset >= 0 ? "+" : ""}${offset.toFixed(2)}`;
    const file = path.join(frameDir, `${item.name}_t${tag}.png`);
    await shots.page.screenshot({ path: file });
    const box = await shots.page.evaluate(() => {
      const el = document.querySelector('[data-testid="event-inset"]');
      if (!el || el.style.display === "none") return null;
      const rect = el.getBoundingClientRect();
      return rect.width > 10 ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null;
    });
    let insetFile = null;
    if (box) {
      insetFile = path.join(frameDir, `${item.name}_t${tag}_inset.png`);
      await shots.page.screenshot({ path: insetFile, clip: box });
    }
    const comment = await shots.page.evaluate(() => document.querySelector('[data-testid="race-comment"]')?.textContent ?? "");
    frames.push({ tag, file, insetFile, comment });
    console.log("  shot", path.basename(file), insetFile ? "+inset" : "no inset");
  }
  await shots.page.close();

  // One strip: main view on top, inset under it, offsets from the impact as labels.
  const strip = await browser.newPage({ viewport: { width: 2400, height: 400 } });
  const cell = (frame) => `
    <div class="cell">
      <div class="tag">t${frame.tag}s</div>
      <img src="data:image/png;base64,${fs.readFileSync(frame.file).toString("base64")}">
      ${frame.insetFile ? `<img src="data:image/png;base64,${fs.readFileSync(frame.insetFile).toString("base64")}">` : `<div class="none">inset off</div>`}
    </div>`;
  await strip.setContent(`<html><body style="margin:0;background:#111;color:#eee;font:14px sans-serif">
    <div style="padding:8px 10px;font-size:18px">${item.name}: offsets from the impact (race s). Top: main view. Bottom: inset.</div>
    <div style="display:grid;grid-template-columns:repeat(${Math.min(6, frames.length)},1fr);gap:6px;padding:6px">${frames.map(cell).join("")}</div>
    <style>.cell img{width:100%;display:block;margin-bottom:4px}.tag{padding:2px 0}.none{color:#888;padding:20px 0;text-align:center}</style>
  </body></html>`);
  await strip.screenshot({ path: path.join(outDir, `${item.name}_strip.png`), fullPage: true });
  await strip.close();
}
fs.writeFileSync(path.join(outDir, "timing.json"), `${JSON.stringify(report, null, 2)}\n`);
await browser.close();
