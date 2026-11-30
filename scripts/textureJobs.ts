import { readFileSync } from "node:fs";
import path from "node:path";
import { SPECS, parseSheet, type EventSheetId } from "../game/eventSheets";
import { HORSE_ANGLES, HORSE_FRAMES, clothOverlayPixels, silksOverlayPixels, type OverlayPaint } from "../game/horseVisual";
import { FOOT_ANGLES } from "../game/jockeyFoot";
import { RIDE_ANGLES } from "../game/jockeyRide";

/** One color sheet the game loads through `loadSheet`, and the layers baked from it. Paths are relative to public/. */
export type TextureJob = {
  color: string;
  lane?: { mask: string; paint: OverlayPaint };
  shadow?: { frameW: number; frameH: number; anchorX: number; anchorY: number; frames: number };
};

/** Every sprite sheet the game loads compressed, read from the same tables the game reads. */
export function textureJobs(publicDir: string): TextureJob[] {
  const list: TextureJob[] = [];
  for (const angles of Object.values(HORSE_ANGLES)) {
    for (const angle of angles) {
      list.push({
        color: `horses/${angle.colorFile}`,
        lane: { mask: `horses/${angle.maskFile}`, paint: clothOverlayPixels },
        shadow: { frameW: angle.frameW, frameH: angle.frameH, anchorX: angle.anchorX, anchorY: angle.anchorY, frames: HORSE_FRAMES },
      });
    }
  }
  for (const angles of Object.values(RIDE_ANGLES)) {
    for (const angle of angles) list.push({ color: `jockey/${angle.colorFile}`, lane: { mask: `jockey/${angle.maskFile}`, paint: silksOverlayPixels } });
  }
  for (const sets of Object.values(FOOT_ANGLES)) {
    for (const angles of Object.values(sets)) for (const angle of angles) list.push({ color: `jockey/${angle.colorFile}` });
  }
  for (const [id, spec] of Object.entries(SPECS)) {
    const dir = spec.dir.replace(/^\//, "");
    const sheet = parseSheet(id as EventSheetId, JSON.parse(readFileSync(path.join(publicDir, dir, `${spec.name}.json`), "utf8")));
    for (const angles of Object.values(sheet.sets)) {
      for (const angle of angles) {
        const lane = spec.overlay && angle.maskFile ? { mask: `${dir}/${angle.maskFile}`, paint: spec.overlay } : undefined;
        list.push({ color: `${dir}/${angle.colorFile}`, lane });
      }
    }
  }
  const seen = new Set<string>();
  return list.filter((job) => !seen.has(job.color) && seen.add(job.color));
}
