import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MeloLoader } from "../MeloLoader";

it("exposes a polite loading status and hides the ornament from assistive technology", () => {
  const html = renderToStaticMarkup(<MeloLoader />);
  expect(html).toContain('class="melo-loader" role="status" aria-live="polite" data-melo-loader="true"');
  expect(html).toContain('class="melo-loader-mark" aria-hidden="true"');
  expect(html).toContain('class="melo-loader-text">Loading…</p>');
});

it("paints full-screen loaders with theme colors and allows reduced motion", () => {
  const html = renderToStaticMarkup(<MeloLoader fullScreen message="Preparing your portal…" />);
  expect(html).toContain('class="melo-loader melo-loader-fullscreen"');
  expect(html).toContain('class="melo-loader-text">Preparing your portal…</p>');
  expect(html).toContain("min-height: 100vh");
  expect(html).toContain("var(--melo-canvas, var(--melo-bg,");
  expect(html).toContain("var(--school-primary,");
  expect(html).toMatch(/\(prefers-reduced-motion: reduce\)\s*\{\s*\.melo-loader-ring\s*\{ animation: none;/);
});
