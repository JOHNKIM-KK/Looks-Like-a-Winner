import Phaser from "phaser";
import {
  SPECS,
  eventKey,
  jsonKey,
  overlayKey,
  parseSheet,
  type EventSheet,
  type EventSheetId,
  type EventSheets,
  type RawSheet,
} from "./eventSheets";
import { loadSheet } from "./sheetLoader";
import { addRowFrames } from "./spriteFrames";
import { bakedFile } from "./textureFiles";

function runLoader(scene: Phaser.Scene, queue: () => void): Promise<void> {
  return new Promise((resolve) => {
    queue();
    scene.load.once(Phaser.Loader.Events.COMPLETE, () => resolve());
    scene.load.start();
  });
}

/** Loads the sheets and their lane overlays, baked offline by scripts/compress-textures.mts. */
export async function loadEventSheets(scene: Phaser.Scene, ids: readonly EventSheetId[]): Promise<EventSheets> {
  const sheets: EventSheets = {};
  if (ids.length === 0) return sheets;
  await runLoader(scene, () => {
    for (const id of ids) scene.load.json(jsonKey(id), `${SPECS[id].dir}/${SPECS[id].name}.json`);
  });
  for (const id of ids) {
    const raw = scene.cache.json.get(jsonKey(id)) as RawSheet | undefined;
    scene.cache.json.remove(jsonKey(id));
    if (raw) sheets[id] = parseSheet(id, raw);
  }
  const loaded = Object.values(sheets);
  await runLoader(scene, () => {
    for (const sheet of loaded) {
      const { dir } = SPECS[sheet.id];
      for (const set of ["straight", "corner"] as const) {
        for (const angle of sheet.sets[set]) {
          loadSheet(scene.load, eventKey(sheet.id, set, angle.index), `${dir}/${angle.colorFile}`);
          const lane = overlayKey(sheet.id, set, angle.index);
          if (lane && angle.maskFile) loadSheet(scene.load, lane, `${dir}/${bakedFile(angle.colorFile, "lane")}`);
        }
      }
    }
  });
  for (const sheet of loaded) {
    for (const set of ["straight", "corner"] as const) {
      for (const angle of sheet.sets[set]) {
        addRowFrames(scene.textures.get(eventKey(sheet.id, set, angle.index)), sheet.frames, angle.frameW, angle.frameH);
        const lane = overlayKey(sheet.id, set, angle.index);
        if (lane) addRowFrames(scene.textures.get(lane), sheet.frames, angle.frameW, angle.frameH);
      }
    }
  }
  return sheets;
}

function eventTextureKeys(sheet: EventSheet) {
  const keys: string[] = [];
  for (const set of ["straight", "corner"] as const) {
    for (const angle of sheet.sets[set]) {
      keys.push(eventKey(sheet.id, set, angle.index));
      const lane = overlayKey(sheet.id, set, angle.index);
      if (lane) keys.push(lane);
    }
  }
  return keys;
}

export function removeEventTextures(scene: Phaser.Scene, sheets: EventSheets) {
  for (const sheet of Object.values(sheets)) {
    for (const key of eventTextureKeys(sheet)) if (scene.textures.exists(key)) scene.textures.remove(key);
  }
}

/** GPU bytes the sheet holds: 1 per texel for a compressed texture (4x4 blocks of 16 bytes), 4 for RGBA. */
export function eventTextureBytes(scene: Phaser.Scene, sheet: EventSheet) {
  let bytes = 0;
  for (const key of eventTextureKeys(sheet)) {
    if (!scene.textures.exists(key)) continue;
    const source = scene.textures.get(key).source[0];
    if (source) bytes += source.width * source.height * (source.compressionAlgorithm ? 1 : 4);
  }
  return bytes;
}

