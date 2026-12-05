import type { PDFDocument, PDFImage } from "pdf-lib";

type ImageSource = { bytes: Uint8Array; kind: "png" | "jpeg" };

async function fetchImage(url: string, signal?: AbortSignal): Promise<ImageSource | null> {
  if (typeof window === "undefined") return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 4000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return { bytes, kind: "png" };
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, kind: "jpeg" };
    if (
      String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP" &&
      typeof createImageBitmap === "function"
    ) {
      const bitmap = await createImageBitmap(new Blob([buffer], { type: "image/webp" }));
      try {
        if (controller.signal.aborted) return null;
        const { width, height } = bitmap;
        if (typeof OffscreenCanvas !== "undefined") {
          const canvas = new OffscreenCanvas(width, height);
          const ctx = canvas.getContext("2d");
          if (!ctx) return null;
          ctx.drawImage(bitmap, 0, 0);
          const png = await canvas.convertToBlob({ type: "image/png" });
          return { bytes: new Uint8Array(await png.arrayBuffer()), kind: "png" };
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(bitmap, 0, 0);
        const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (png) return { bytes: new Uint8Array(await png.arrayBuffer()), kind: "png" };
      } finally {
        bitmap.close();
      }
    }
  } catch {
    // Unreachable, unsupported, or invalid images use the printed placeholders.
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
  return null;
}

export function createPdfImageLoader(doc: PDFDocument, signal?: AbortSignal) {
  const sources = new Map<string, Promise<ImageSource | null>>();
  const images = new Map<string, PDFImage | null>();
  return {
    preload(urls: (string | null | undefined)[]) {
      for (const url of urls) {
        if (url && !sources.has(url)) sources.set(url, fetchImage(url, signal));
      }
    },
    async embed(url?: string | null): Promise<PDFImage | null> {
      if (!url) return null;
      if (images.has(url)) return images.get(url) ?? null;
      const source = await sources.get(url);
      let image = null;
      if (source && !signal?.aborted) {
        try {
          image = await (source.kind === "png" ? doc.embedPng(source.bytes) : doc.embedJpg(source.bytes));
        } catch {
          // A matching file signature does not guarantee a valid image.
        }
      }
      images.set(url, image);
      sources.delete(url);
      return image;
    },
  };
}
