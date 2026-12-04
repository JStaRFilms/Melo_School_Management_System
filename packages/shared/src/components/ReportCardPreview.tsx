"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ReportCardSheet, type ReportCardSheetData } from "./ReportCardSheet";

interface ReportCardPreviewProps {
  reportCard: ReportCardSheetData;
  backHref: string;
  hideToolbar?: boolean;
  previewScale?: number;
}

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PX_PER_MM = 96 / 25.4;
const A4_WIDTH_PX = A4_WIDTH_MM * PX_PER_MM;
const A4_HEIGHT_PX = A4_HEIGHT_MM * PX_PER_MM;
const DEFAULT_PREVIEW_SCALE = 0.65;
const useMeasureLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function ReportCardPreview({
  reportCard,
  backHref,
  hideToolbar = false,
  previewScale,
}: ReportCardPreviewProps) {
  const container = useRef<HTMLDivElement>(null);
  const sheetContainer = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);
  const [contentHeight, setContentHeight] = useState<number>(A4_HEIGHT_PX);
  useMeasureLayoutEffect(() => {
    if (previewScale !== undefined || !container.current) return;
    const element = container.current;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) setAvailableWidth(width);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [previewScale]);

  useMeasureLayoutEffect(() => {
    const element = sheetContainer.current;
    if (!element) return;
    const measureHeight = () => {
      const measured = Math.max(A4_HEIGHT_PX, element.scrollHeight, element.offsetHeight);
      if (Number.isFinite(measured) && measured > 0) {
        setContentHeight(measured);
      }
    };
    measureHeight();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureHeight);
    observer?.observe(element);
    window.addEventListener("resize", measureHeight);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measureHeight); };
  }, [reportCard]);

  // Default portal previews fit their container horizontally while expanding vertically
  // so long multi-subject report cards never clip.
  const scale = previewScale ?? Math.min(DEFAULT_PREVIEW_SCALE, (availableWidth ?? A4_WIDTH_PX) / A4_WIDTH_PX);
  const previewWidth = A4_WIDTH_PX * scale;
  const previewHeight = Math.max(A4_HEIGHT_PX, contentHeight) * scale;

  return (
    <div ref={container} className="rc-preview-container w-full">
      <div
        className="rc-print-root mx-auto"
        style={{
          width: previewWidth,
          minHeight: A4_HEIGHT_PX * scale,
          height: previewHeight,
          overflow: "visible",
          borderRadius: 8,
          boxShadow: "0 10px 25px -5px rgba(0,0,0,0.15), 0 8px 10px -6px rgba(0,0,0,0.1)",
        }}
      >
        <div
          ref={sheetContainer}
          style={{
            width: A4_WIDTH_PX,
            minHeight: A4_HEIGHT_PX,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        >
          <ReportCardSheet reportCard={reportCard} backHref={backHref} hideToolbar={hideToolbar} />
        </div>
      </div>
    </div>
  );
}
