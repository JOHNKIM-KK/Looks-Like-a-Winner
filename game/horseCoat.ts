import type Phaser from "phaser";
import { HORSE_ANGLES, HORSE_FRAMES, type AngleSetName } from "./horseVisual";
import { RIDE_ANGLES } from "./jockeyRide";
import { SHADOW_TEXEL, shadowCells, shadowFrameName, shadowOrigin } from "./shadowSheet";
import { loadSheet } from "./sheetLoader";
import { addRowFrames } from "./spriteFrames";
import { bakedFile } from "./textureFiles";

const SETS = ["straight", "corner", "wide"] as const;

/** Queues every gallop sheet with its baked lane overlay and shadow, and every riding-jockey sheet with its silks overlay. */
export function preloadHorseCoats(load: Phaser.Loader.LoaderPlugin) {
  for (const set of SETS) {
    for (const angle of HORSE_ANGLES[set]) {
      loadSheet(load, `horse-color-${set}-${angle.index}`, `/horses/${angle.colorFile}`);
      loadSheet(load, `horse-cloth-${set}-${angle.index}`, `/horses/${bakedFile(angle.colorFile, "lane")}`);
      loadSheet(load, `horse-shadow-${set}-${angle.index}`, `/horses/${bakedFile(angle.colorFile, "shadow")}`);
    }
    for (const angle of RIDE_ANGLES[set]) {
      loadSheet(load, `ride-color-${set}-${angle.index}`, `/jockey/${angle.colorFile}`);
      loadSheet(load, `ride-silks-${set}-${angle.index}`, `/jockey/${bakedFile(angle.colorFile, "lane")}`);
    }
  }
}

/** Lane colors come from a sprite tint over a shared overlay, so texture memory must not grow with the field. */
export type HorseCoatLibrary = {
  horseKey(set: AngleSetName, angleIndex: number): string;
  /** Saddle cloth and number plate overlay. Tint it with the lane color, unshaded, so farShade does not darken it. */
  clothKey(set: AngleSetName, angleIndex: number): string;
  rideKey(set: AngleSetName, angleIndex: number): string;
  /** Jockey silks overlay. Tint it with the lane color times the body shade. */
  silksKey(set: AngleSetName, angleIndex: number): string;
  /** Shadow sheet, frame and origin; draw it at `SHADOW_TEXEL` times the horse scale. */
  shadow(set: AngleSetName, angleIndex: number, frame: number, flip: boolean): { key: string; frame: string; originX: number; originY: number; scale: number };
};

/** Names the frames of every preloaded sheet. */
export function createHorseCoatLibrary(scene: Phaser.Scene): HorseCoatLibrary {
  const frame = (key: string, frameW: number, frameH: number) => addRowFrames(scene.textures.get(key), HORSE_FRAMES, frameW, frameH);
  for (const set of SETS) {
    for (const angle of HORSE_ANGLES[set]) {
      frame(`horse-color-${set}-${angle.index}`, angle.frameW, angle.frameH);
      frame(`horse-cloth-${set}-${angle.index}`, angle.frameW, angle.frameH);
      const shadow = scene.textures.get(`horse-shadow-${set}-${angle.index}`);
      if (shadow.key !== "__MISSING") for (const cell of shadowCells(angle, HORSE_FRAMES)) shadow.add(cell.name, 0, cell.x, cell.y, cell.width, cell.height);
    }
    for (const angle of RIDE_ANGLES[set]) {
      frame(`ride-color-${set}-${angle.index}`, angle.frameW, angle.frameH);
      frame(`ride-silks-${set}-${angle.index}`, angle.frameW, angle.frameH);
    }
  }

  return {
    horseKey: (set, angleIndex) => `horse-color-${set}-${angleIndex}`,
    clothKey: (set, angleIndex) => `horse-cloth-${set}-${angleIndex}`,
    rideKey: (set, angleIndex) => `ride-color-${set}-${angleIndex}`,
    silksKey: (set, angleIndex) => `ride-silks-${set}-${angleIndex}`,
    shadow(set, angleIndex, frameIndex, flip) {
      const angle = HORSE_ANGLES[set][angleIndex];
      const origin = angle ? shadowOrigin(angle) : { x: 0.5, y: 1 };
      return { key: `horse-shadow-${set}-${angleIndex}`, frame: shadowFrameName(frameIndex, flip), originX: origin.x, originY: origin.y, scale: SHADOW_TEXEL };
    },
  };
}
