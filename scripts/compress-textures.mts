/**
 * Regenerates every GPU-compressed sprite sheet and every offline-baked layer from the webp sources in public/.
 *
 *   node scripts/compress-textures.mts            # all sheets
 *   node scripts/compress-textures.mts horses/wide # only color sheets whose path contains the filter
 *
 * Needs `basisu` (brew install basis_universal), `dwebp` and `cwebp` (brew install webp) on PATH.
 *
 * Per color sheet it writes gzipped KTX1 files `<name>.astc.ktx.gz` and `<name>.bc7.ktx.gz` (GPU_FORMATS) beside the webp,
 * encoded once as UASTC LDR 4x4 and transcoded to each format. Hosts do not gzip `image/ktx`, so the game gunzips them.
 * Sheets with a mask also get `<name with _lane_>.webp` (lossless fallback) and its compressed copies: the
 * lane-tint overlay the game used to bake on the CPU at load. Horse sheets get `_shadow_` sheets the same way.
 * Compressed data is premultiplied, because Phaser blends premultiplied and cannot premultiply a compressed upload.
 * Every image is padded to a multiple of 4 (the block size); frames are addressed in pixels, so the pad is never drawn.
 * Compressed images are stored bottom row first, the order Phaser's flipped image uploads use (see gpuReady).
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, deflateSync, gzipSync } from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
/** UASTC LDR 4x4 effort, 0..4. On straight_color_a2, 3 scored 41.66 dB RGB PSNR as ASTC; 4 added 0.06 dB for 12x the time. */
const UASTC_LEVEL = "3";

type Next<T> = (value: string, context: T) => unknown;
type Hooks = {
  resolve(specifier: string, context: object, next: Next<object>): unknown;
  load(url: string, context: object, next: Next<object>): unknown;
};
// Node 22.15+ API, newer than the @types/node this repo pins.
const { registerHooks } = nodeModule as unknown as { registerHooks(hooks: Hooks): void };

// The game modules import extensionless .ts files, "@/" paths and plain JSON; teach Node those three.
registerHooks({
  resolve(specifier, context, next) {
    const local = specifier.startsWith("@/") ? pathToFileURL(path.join(ROOT, specifier.slice(2))).href : specifier;
    if ((local.startsWith(".") || local.startsWith("file:")) && !path.extname(local)) {
      try {
        return next(`${local}.ts`, context);
      } catch {
        return next(local, context);
      }
    }
    return next(local, context);
  },
  load(url, context, next) {
    if (url.endsWith(".json")) {
      return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
    }
    return next(url, context);
  },
});

const { textureJobs } = await import("./textureJobs");
const { bakeShadowSheet } = await import("../game/shadowSheet");
const { GPU_FORMATS, bakedFile, compressedFile } = await import("../game/textureFiles");

type Job = import("./textureJobs").TextureJob;
type Rgba = { width: number; height: number; pixels: Uint8ClampedArray };
const jobs = () => textureJobs(PUBLIC);

function decodeWebp(file: string): Rgba {
  const pam = execFileSync("dwebp", ["-quiet", "-pam", path.join(PUBLIC, file), "-o", "-"], { maxBuffer: 1 << 28 });
  const end = pam.indexOf("ENDHDR\n");
  const header = pam.subarray(0, end).toString("latin1");
  const field = (name: string) => Number(new RegExp(`${name} (\\d+)`).exec(header)?.[1]);
  if (field("DEPTH") !== 4) throw new Error(`${file}: expected RGBA PAM`);
  const width = field("WIDTH");
  const height = field("HEIGHT");
  return { width, height, pixels: new Uint8ClampedArray(pam.subarray(end + 7, end + 7 + width * height * 4)) };
}

function pngBytes({ width, height, pixels }: Rgba) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) raw.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * Premultiplied, padded with transparent texels to whole 4x4 blocks, and stored bottom row first:
 * Phaser uploads images with UNPACK_FLIP_Y_WEBGL and computes frame UVs for that storage, but
 * compressedTexImage2D ignores the flag. Flipping the padded image keeps v = 1 - y / paddedHeight right.
 */
function gpuReady({ width, height, pixels }: Rgba): Rgba {
  const paddedW = Math.ceil(width / 4) * 4;
  const paddedH = Math.ceil(height / 4) * 4;
  const out = new Uint8ClampedArray(paddedW * paddedH * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const src = (y * width + x) * 4;
      const dst = ((paddedH - 1 - y) * paddedW + x) * 4;
      const alpha = pixels[src + 3] ?? 0;
      out[dst] = Math.round(((pixels[src] ?? 0) * alpha) / 255);
      out[dst + 1] = Math.round(((pixels[src + 1] ?? 0) * alpha) / 255);
      out[dst + 2] = Math.round(((pixels[src + 2] ?? 0) * alpha) / 255);
      out[dst + 3] = alpha;
    }
  }
  return { width: paddedW, height: paddedH, pixels: out };
}

function writeLosslessWebp(image: Rgba, file: string, scratch: string) {
  const png = path.join(scratch, `${path.basename(file)}.png`);
  writeFileSync(png, pngBytes(image));
  execFileSync("cwebp", ["-quiet", "-lossless", "-z", "9", png, "-o", path.join(PUBLIC, file)]);
}

function writeCompressed(image: Rgba, webpFile: string, scratch: string) {
  const base = path.join(scratch, path.basename(webpFile, ".webp"));
  writeFileSync(`${base}.png`, pngBytes(gpuReady(image)));
  execFileSync("basisu", ["-uastc", "-uastc_level", UASTC_LEVEL, "-linear", "-ktx2", "-file", `${base}.png`, "-output_file", `${base}.ktx2`], { maxBuffer: 1 << 26 });
  for (const format of GPU_FORMATS) {
    const ktx = `${base}_${format.basisu}.ktx`;
    execFileSync("basisu", ["-export_ktx", format.basisu, "-linear", "-file", `${base}.ktx2`, "-output_file", ktx], { maxBuffer: 1 << 26 });
    writeFileSync(path.join(PUBLIC, compressedFile(webpFile, format)), gzipSync(readFileSync(ktx), { level: 9 }));
  }
}

function run(job: Job) {
  const scratch = mkdtempSync(path.join(tmpdir(), "compress-textures-"));
  try {
    const color = decodeWebp(job.color);
    writeCompressed(color, job.color, scratch);
    if (job.lane) {
      const mask = decodeWebp(job.lane.mask);
      if (mask.width !== color.width || mask.height !== color.height) throw new Error(`${job.lane.mask}: size differs from ${job.color}`);
      const lane: Rgba = { width: color.width, height: color.height, pixels: new Uint8ClampedArray(color.pixels.length) };
      job.lane.paint(color.pixels, mask.pixels, lane.pixels);
      const file = bakedFile(job.color, "lane");
      writeLosslessWebp(lane, file, scratch);
      writeCompressed(lane, file, scratch);
    }
    if (job.shadow) {
      const shadow = bakeShadowSheet(color.pixels, color.width, job.shadow, job.shadow.frames);
      const file = bakedFile(job.color, "shadow");
      writeLosslessWebp(shadow, file, scratch);
      writeCompressed(shadow, file, scratch);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const ONE = "--one";
if (process.argv[2] === ONE) {
  const job = jobs().find((candidate) => candidate.color === process.argv[3]);
  if (!job) throw new Error(`no sheet ${process.argv[3]}`);
  run(job);
} else {
  // basisu is multithreaded per image; a few sheets at once keeps every core busy. Each sheet runs in a child
  // process because the encoders are called synchronously.
  const queue = jobs().filter((job) => job.color.includes(process.argv[2] ?? ""));
  const slots = Math.max(1, availableParallelism());
  const started = Date.now();
  let next = 0;
  let failures = 0;
  await Promise.all(
    Array.from({ length: slots }, async () => {
      while (next < queue.length) {
        const job = queue[next++]!;
        const code = await new Promise<number>((resolve) => {
          spawn(process.execPath, [fileURLToPath(import.meta.url), ONE, job.color], { stdio: "inherit" }).on("exit", (exit) => resolve(exit ?? 1));
        });
        if (code !== 0) failures += 1;
        console.log(`${code === 0 ? "ok" : "FAILED"} ${job.color}`);
      }
    }),
  );
  console.log(`${queue.length} sheets in ${((Date.now() - started) / 1000).toFixed(0)}s, ${failures} failed`);
  if (failures > 0) process.exit(1);
}
