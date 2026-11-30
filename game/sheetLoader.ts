import Phaser from "phaser";
import { GPU_FORMATS, compressedFile, type GpuFormat } from "./textureFiles";

declare global {
  interface Window {
    /** Dev-only: the compressed format sprite sheets load as, or "IMG" for the webp fallback. */
    __textureFormat?: string;
  }
}

type Renderer = Phaser.Renderer.Canvas.CanvasRenderer | Phaser.Renderer.WebGL.WebGLRenderer | null;

/** First listed format whose exact internal format the GPU takes; null means the webp. */
function pickFormat(renderer: Renderer): GpuFormat | null {
  if (typeof DecompressionStream === "undefined" || !(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return null;
  return GPU_FORMATS.find((format) => renderer.supportsCompressedTexture(format.name, format.internalFormat)) ?? null;
}

async function gunzip(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  // A host may already have decoded it (Content-Encoding: gzip); KTX data never starts with the gzip magic.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** A gzipped KTX1 sheet, uploaded as-is: no decode and no premultiply, the pipeline premultiplied it. */
class CompressedSheetFile extends Phaser.Loader.FileTypes.BinaryFile {
  constructor(
    loader: Phaser.Loader.LoaderPlugin,
    key: string,
    private readonly format: GpuFormat,
    url: string,
  ) {
    super(loader, key, url);
  }

  onProcess() {
    this.state = Phaser.Loader.FILE_PROCESSING;
    gunzip(this.xhrLoader?.response as ArrayBuffer).then(
      (buffer) => {
        this.data = buffer;
        this.onProcessComplete();
      },
      () => this.onProcessError(),
    );
  }

  addToCache() {
    const texture = Phaser.Textures.Parsers.KTXParser(this.data as ArrayBuffer) as unknown as { internalFormat: number; format?: string } | undefined;
    if (!texture) return;
    const renderer = this.loader.systems.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
    texture.format = renderer.getCompressedTextureName(this.format.name, texture.internalFormat);
    this.loader.textureManager.addCompressedTexture(this.key, texture as unknown as Phaser.Types.Textures.CompressedTextureData);
  }
}

/** Queues a sprite sheet: its compressed copy when the GPU takes one, else the webp. */
export function loadSheet(load: Phaser.Loader.LoaderPlugin, key: string, webpUrl: string) {
  const format = pickFormat(load.systems.renderer);
  if (process.env.NODE_ENV !== "production") window.__textureFormat = format?.name ?? "IMG";
  if (format) load.addFile(new CompressedSheetFile(load, key, format, compressedFile(webpUrl, format)));
  else load.image(key, webpUrl);
}
