"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { A4 } from "../report-card-pdf/layout";

export const A4_CSS_WIDTH = A4[0] * 96 / 72;

export function ReportCardPdfCanvasPreview({ bytes, pageCount, zoom }: {
  bytes: Uint8Array; pageCount: number; zoom: number;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const handleError = useCallback(() => setUnavailable(true), []);
  useEffect(() => {
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    setPdf(null);
    setUnavailable(false);
    async function load() {
      try {
        if (typeof CanvasRenderingContext2D === "undefined") throw new Error("Canvas is unavailable");
        // PDF.js is already bundled. Load the emitted module without bundling it again in Next.
        const moduleUrl = new URL("pdfjs-dist/build/pdf.mjs", import.meta.url);
        const { getDocument, GlobalWorkerOptions }: typeof import("pdfjs-dist") =
          await import(/* webpackIgnore: true */ moduleUrl.href);
        if (!active) return;
        if (!GlobalWorkerOptions.workerSrc) {
          GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        }
        // PDF.js can transfer the input buffer to its worker. Keep export bytes intact.
        task = getDocument({ data: bytes.slice(), useSystemFonts: true, isEvalSupported: false });
        const document = await task.promise;
        if (active) setPdf(document);
      } catch {
        if (active) setUnavailable(true);
      }
    }
    void load();
    return () => {
      active = false;
      if (task) void task.destroy().catch(() => {});
    };
  }, [bytes]);

  if (unavailable) {
    return <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700">
      Preview is unavailable in this browser. You can still download or print the PDF.
    </p>;
  }
  return <div aria-label="A4 PDF preview" aria-busy={!pdf} className="overflow-x-auto bg-slate-100 p-3">
    {!pdf && <p role="status" className="p-2 text-sm text-slate-600">Loading page preview…</p>}
    <div className="mx-auto grid w-max gap-4">
      {Array.from({ length: pageCount }, (_, index) => (
        <PageCanvas key={index} number={index + 1} pdf={pdf} zoom={zoom} onError={handleError} />
      ))}
    </div>
  </div>;
}

function PageCanvas({ pdf, number, zoom, onError }: {
  pdf: PDFDocumentProxy | null; number: number; zoom: number; onError: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      setVisible(entries.some((entry) => entry.isIntersecting));
    }, { rootMargin: "350px" });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!visible || !canvas || !pdf) return;
    let active = true;
    let render: RenderTask | undefined;
    async function draw(target: HTMLCanvasElement, document: PDFDocumentProxy) {
      try {
        const page = await document.getPage(number);
        if (!active) return;
        const context = target.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable");
        const viewport = page.getViewport({ scale: (96 / 72) * zoom });
        const pixelRatio = Math.min(2.5, window.devicePixelRatio || 1);
        target.width = Math.ceil(viewport.width * pixelRatio);
        target.height = Math.ceil(viewport.height * pixelRatio);
        render = page.render({
          canvas: target, canvasContext: context, viewport,
          transform: [pixelRatio, 0, 0, pixelRatio, 0, 0],
        });
        await render.promise;
      } catch {
        if (active) onError();
      }
    }
    void draw(canvas, pdf);
    return () => {
      active = false;
      render?.cancel();
      // Keep a large batch from retaining a full-resolution bitmap for every page.
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [number, onError, pdf, visible, zoom]);

  return <canvas ref={ref} role="img" aria-label={`PDF page ${number}`} className="block bg-white shadow-sm"
    style={{ width: A4_CSS_WIDTH * zoom, height: A4[1] * 96 / 72 * zoom }} />;
}
