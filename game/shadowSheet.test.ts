import { describe, expect, it } from "vitest";
import { SHADOW_TEXEL, bakeShadowSheet, shadowCells, shadowOrigin } from "./shadowSheet";

const angle = { frameW: 40, frameH: 30, anchorX: 20, anchorY: 28 };
const frames = 12;

/** A sheet of `frames` frames, each opaque only in a block standing on the anchor. */
function standingBlocks() {
  const width = angle.frameW * frames;
  const color = new Uint8ClampedArray(width * angle.frameH * 4);
  for (let frame = 0; frame < frames; frame += 1) {
    for (let y = 10; y <= angle.anchorY; y += 1) {
      for (let x = angle.anchorX - 3; x <= angle.anchorX + 3; x += 1) color[(y * width + frame * angle.frameW + x) * 4 + 3] = 255;
    }
  }
  return { color, width };
}

describe("shadow sheet", () => {
  it("gives every frame and mirror state its own cell inside the sheet", () => {
    const sheet = bakeShadowSheet(new Uint8ClampedArray(angle.frameW * frames * angle.frameH * 4), angle.frameW * frames, angle, frames);
    const cells = shadowCells(angle, frames);
    expect(new Set(cells.map((cell) => cell.name)).size).toBe(frames * 2);
    for (const cell of cells) {
      expect(cell.x + cell.width).toBeLessThanOrEqual(sheet.width);
      expect(cell.y + cell.height).toBeLessThanOrEqual(sheet.height);
      for (const other of cells) {
        if (other === cell) continue;
        const apart = cell.x + cell.width <= other.x || other.x + other.width <= cell.x || cell.y + cell.height <= other.y || other.y + other.height <= cell.y;
        expect(apart).toBe(true);
      }
    }
  });

  it("casts the shadow from the horse's ground point down and to the right, in both mirror states", () => {
    const { color, width } = standingBlocks();
    const sheet = bakeShadowSheet(color, width, angle, frames);
    const origin = shadowOrigin(angle);
    for (const cell of shadowCells(angle, frames).filter((c) => c.frame === 0)) {
      const alphaAt = (x: number, y: number) => sheet.pixels[((cell.y + y) * sheet.width + cell.x + x) * 4 + 3] ?? 0;
      const groundX = Math.floor(origin.x * cell.width);
      const groundY = Math.floor(origin.y * cell.height);
      expect(alphaAt(groundX, groundY)).toBeGreaterThan(30);
      const sheared = Math.floor(groundX + (10 * 0.3 * 2.5) / SHADOW_TEXEL);
      expect(alphaAt(sheared, groundY + 1)).toBeGreaterThan(0);
      expect(alphaAt(cell.width - 1, 0)).toBe(0);
    }
  });
});
