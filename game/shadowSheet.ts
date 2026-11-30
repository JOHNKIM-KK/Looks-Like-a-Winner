import { SHADOW_ALPHA, shadowColorRgb, shadowLayout } from "./horseVisual";

/**
 * Baked ground shadows, one sheet per horse angle: frames left to right in rows of
 * `SHADOW_COLUMNS`, the unmirrored rows first, then the mirrored rows. The shadow keeps
 * falling to the lower right when the horse is mirrored, so a mirrored frame is its own cast.
 */
export const SHADOW_COLUMNS = 6;
/** Horse-sheet pixels per shadow texel. The cast is blurred, so half resolution drawn at 2x looks the same. */
export const SHADOW_TEXEL = 2;

type ShadowAngle = { frameW: number; frameH: number; anchorX: number; anchorY: number };

export type ShadowCell = { name: string; frame: number; flip: boolean; x: number; y: number; width: number; height: number };

export function shadowFrameName(frame: number, flip: boolean) {
  return `${flip ? "m" : "r"}${frame}`;
}

function cellSize(angle: ShadowAngle) {
  const layout = shadowLayout(angle.frameW, angle.frameH, angle.anchorX, angle.anchorY);
  return { layout, width: Math.ceil(layout.width / SHADOW_TEXEL), height: Math.ceil(layout.height / SHADOW_TEXEL) };
}

/** Every cell of the sheet, in shadow texels, for both mirror states. */
export function shadowCells(angle: ShadowAngle, frames: number): ShadowCell[] {
  const { width, height } = cellSize(angle);
  const rowsPerFlip = Math.ceil(frames / SHADOW_COLUMNS);
  const cells: ShadowCell[] = [];
  for (const flip of [false, true]) {
    for (let frame = 0; frame < frames; frame += 1) {
      const row = Math.floor(frame / SHADOW_COLUMNS) + (flip ? rowsPerFlip : 0);
      cells.push({ name: shadowFrameName(frame, flip), frame, flip, x: (frame % SHADOW_COLUMNS) * width, y: row * height, width, height });
    }
  }
  return cells;
}

/** Where the horse's ground point sits in a cell, as a sprite origin. */
export function shadowOrigin(angle: ShadowAngle) {
  const { layout, width, height } = cellSize(angle);
  return { x: layout.groundX / (width * SHADOW_TEXEL), y: layout.groundY / (height * SHADOW_TEXEL) };
}

/**
 * Straight-alpha RGBA shadow sheet cast from a row sheet's alpha: each frame squashed,
 * sheared down-screen, blurred, then averaged down to `SHADOW_TEXEL`, in the shadow colour.
 */
export function bakeShadowSheet(color: Uint8ClampedArray, sheetWidth: number, angle: ShadowAngle, frames: number) {
  const { layout, width: cellW, height: cellH } = cellSize(angle);
  const sheetW = cellW * Math.min(frames, SHADOW_COLUMNS);
  const sheetH = cellH * Math.ceil(frames / SHADOW_COLUMNS) * 2;
  const pixels = new Uint8ClampedArray(sheetW * sheetH * 4);
  const [red, green, blue] = shadowColorRgb();
  const fullW = cellW * SHADOW_TEXEL;
  const fullH = cellH * SHADOW_TEXEL;
  for (const cell of shadowCells(angle, frames)) {
    const alpha = new Float32Array(fullW * fullH);
    const frameX = cell.frame * angle.frameW;
    for (let y = 0; y < angle.frameH; y += 1) {
      for (let x = 0; x < angle.frameW; x += 1) {
        const sampleX = cell.flip ? angle.frameW - 1 - x : x;
        const coverage = color[(y * sheetWidth + frameX + sampleX) * 4 + 3] ?? 0;
        if (coverage < 8) continue;
        const drop = Math.max(0, (angle.anchorY - y) * layout.squash);
        const destX = Math.round(layout.groundX + (x - angle.anchorX) + layout.shear * drop);
        const destY = Math.round(layout.groundY + drop);
        if (destX < 0 || destY < 0 || destX >= layout.width || destY >= layout.height) continue;
        const index = destY * fullW + destX;
        alpha[index] = Math.max(alpha[index] ?? 0, coverage / 255);
      }
    }
    boxBlur(alpha, fullW, fullH, layout.blur);
    for (let y = 0; y < cellH; y += 1) {
      for (let x = 0; x < cellW; x += 1) {
        let sum = 0;
        for (let dy = 0; dy < SHADOW_TEXEL; dy += 1) {
          for (let dx = 0; dx < SHADOW_TEXEL; dx += 1) sum += alpha[(y * SHADOW_TEXEL + dy) * fullW + x * SHADOW_TEXEL + dx] ?? 0;
        }
        const out = ((cell.y + y) * sheetW + cell.x + x) * 4;
        pixels[out] = red;
        pixels[out + 1] = green;
        pixels[out + 2] = blue;
        pixels[out + 3] = Math.round(Math.min(1, (sum / SHADOW_TEXEL ** 2) * SHADOW_ALPHA) * 255);
      }
    }
  }
  return { width: sheetW, height: sheetH, pixels };
}

function boxBlur(alpha: Float32Array, width: number, height: number, radius: number) {
  if (radius <= 0) return;
  const tmp = new Float32Array(alpha.length);
  const window = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) sum += alpha[y * width + clampIndex(x, width)] ?? 0;
    for (let x = 0; x < width; x += 1) {
      tmp[y * width + x] = sum / window;
      sum -= alpha[y * width + clampIndex(x - radius, width)] ?? 0;
      sum += alpha[y * width + clampIndex(x + radius + 1, width)] ?? 0;
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) sum += tmp[clampIndex(y, height) * width + x] ?? 0;
    for (let y = 0; y < height; y += 1) {
      alpha[y * width + x] = sum / window;
      sum -= tmp[clampIndex(y - radius, height) * width + x] ?? 0;
      sum += tmp[clampIndex(y + radius + 1, height) * width + x] ?? 0;
    }
  }
}

function clampIndex(index: number, size: number) {
  return index < 0 ? 0 : index >= size ? size - 1 : index;
}
