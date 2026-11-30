import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { GPU_FORMATS, bakedFile, compressedFile } from "../game/textureFiles";
import { textureJobs } from "./textureJobs";

const PUBLIC = path.resolve(__dirname, "../public");

/** Canvas size from a webp's RIFF header (VP8, VP8L or VP8X). */
function webpSize(file: string) {
  const bytes = readFileSync(path.join(PUBLIC, file));
  const chunk = bytes.toString("latin1", 12, 16);
  if (chunk === "VP8X") return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
}

function ktxHeader(file: string) {
  const ktx = gunzipSync(readFileSync(path.join(PUBLIC, file)));
  return { magic: ktx.toString("latin1", 1, 7), internalFormat: ktx.readUInt32LE(28), width: ktx.readUInt32LE(36), height: ktx.readUInt32LE(40) };
}

const files = textureJobs(PUBLIC).flatMap((job) => [
  job.color,
  ...(job.lane ? [bakedFile(job.color, "lane")] : []),
  ...(job.shadow ? [bakedFile(job.color, "shadow")] : []),
]);

describe("compressed sprite sheets (regenerate with `node scripts/compress-textures.mts`)", () => {
  it("covers every sheet the game loads", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it.each(files)("%s has a webp fallback and a current KTX per GPU format", (file) => {
    expect(existsSync(path.join(PUBLIC, file))).toBe(true);
    const { width, height } = webpSize(file);
    for (const format of GPU_FORMATS) {
      const header = ktxHeader(compressedFile(file, format));
      expect(header).toEqual({ magic: "KTX 11", internalFormat: format.internalFormat, width: Math.ceil(width / 4) * 4, height: Math.ceil(height / 4) * 4 });
    }
  });
});
