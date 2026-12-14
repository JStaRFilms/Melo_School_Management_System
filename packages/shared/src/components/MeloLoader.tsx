import React from "react";

export function MeloLoader({ message = "Loading…", fullScreen = false }: { message?: string; fullScreen?: boolean }) {
  return (
    <div
      className={fullScreen ? "melo-loader melo-loader-fullscreen" : "melo-loader"}
      role="status"
      aria-live="polite"
      data-melo-loader="true"
    >
      <style>{meloLoaderCSS}</style>
      <span className="melo-loader-mark" aria-hidden="true">
        <span className="melo-loader-ring" />
        <span className="melo-loader-emblem">M</span>
      </span>
      <p className="melo-loader-text">{message}</p>
    </div>
  );
}

const meloLoaderCSS = `
.melo-loader {
  --loader-brand: var(--school-primary, var(--melo-brand, var(--melo-brand-primary, #146d59)));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  min-height: 350px;
  width: 100%;
  padding: 2rem;
  background: var(--melo-canvas, transparent);
  color: var(--melo-text-muted, var(--melo-fg-muted, light-dark(#52605b, #9eb2aa)));
  font-family: var(--melo-font-ui, Manrope, system-ui, sans-serif);
  text-align: center;
}
:where(.dark, [data-theme="dark"]) .melo-loader {
  color-scheme: dark;
}
.melo-loader-fullscreen {
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--melo-canvas, var(--melo-bg, light-dark(#faf6eb, #0f1a17)));
}
.melo-loader-mark {
  position: relative;
  display: grid;
  width: 3.5rem;
  aspect-ratio: 1;
  place-items: center;
}
.melo-loader-ring {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border: 2px solid var(--school-primary-soft, var(--school-primary-surface, var(--melo-surface-subtle, rgba(20, 109, 89, 0.12))));
  border-top-color: var(--loader-brand);
  border-radius: 50%;
  animation: melo-loader-spin 1.3s linear infinite;
}
.melo-loader-emblem {
  display: grid;
  width: 2.5rem;
  aspect-ratio: 1;
  place-items: center;
  border-radius: 0.75rem;
  background: var(--loader-brand);
  color: var(--school-primary-contrast, var(--melo-brand-contrast, #faf6eb));
  font-size: 1.125rem;
  font-weight: 800;
  line-height: 1;
}
.melo-loader-text {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
}
@keyframes melo-loader-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .melo-loader-ring { animation: none; }
}
`;
