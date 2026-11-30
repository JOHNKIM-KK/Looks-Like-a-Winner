/**
 * File names of the GPU-compressed sprite sheets that `scripts/compress-textures.mts` writes beside each webp.
 * The loader takes the first format whose exact internal format the GPU supports, else the webp,
 * so the list order is the preference order.
 */
export const GPU_FORMATS = [
  { name: "ASTC", basisu: "ASTC", internalFormat: 0x93b0, suffix: ".astc.ktx.gz" },
  { name: "BPTC", basisu: "BC7", internalFormat: 0x8e8c, suffix: ".bc7.ktx.gz" },
] as const;

export type GpuFormat = (typeof GPU_FORMATS)[number];

/** Layers baked offline from a sheet's color and mask: the lane-tint overlay and the ground shadow. */
export type BakedLayer = "lane" | "shadow";

/** `straight_color_a0.webp` -> `straight_lane_a0.webp`. */
export function bakedFile(colorFile: string, layer: BakedLayer) {
  if (!colorFile.includes("_color_")) throw new Error(`not a color sheet: ${colorFile}`);
  return colorFile.replace("_color_", `_${layer}_`);
}

/** `straight_color_a0.webp` -> `straight_color_a0.astc.ktx.gz`. */
export function compressedFile(webpFile: string, format: GpuFormat) {
  return webpFile.replace(/\.webp$/, format.suffix);
}
