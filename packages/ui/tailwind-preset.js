/**
 * Shared Tailwind preset for Melo V2 (`@school/ui`).
 *
 * - Enables `darkMode: "class"` across every app.
 * - Exposes Forest & Cream brand tokens + semantic light/dark surface tokens.
 * - Keeps protected semantic status tokens separate from school tenant colors.
 */
/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        "melo-brand": {
          forest: "#173731",
          pine: "#146D59",
          lime: "#D5EC7D",
          cream: "#FAF6EB",
        },
        ui: {
          bg: "var(--melo-bg)",
          surface: "var(--melo-surface)",
          "surface-subtle": "var(--melo-surface-subtle)",
          fg: "var(--melo-fg)",
          "fg-muted": "var(--melo-fg-muted)",
          border: "var(--melo-border)",
          accent: "var(--school-primary, var(--melo-brand-primary))",
          "accent-fg": "var(--school-primary-foreground, var(--melo-brand-primary))",
          "accent-contrast": "var(--school-primary-contrast, var(--melo-brand-contrast))",
          highlight: "var(--school-accent, var(--melo-brand-accent))",
        },
        status: {
          "success-bg": "var(--melo-status-success-bg)",
          "success-fg": "var(--melo-status-success-fg)",
          "success-border": "var(--melo-status-success-border)",
          "warning-bg": "var(--melo-status-warning-bg)",
          "warning-fg": "var(--melo-status-warning-fg)",
          "warning-border": "var(--melo-status-warning-border)",
          "error-bg": "var(--melo-status-error-bg)",
          "error-fg": "var(--melo-status-error-fg)",
          "error-border": "var(--melo-status-error-border)",
          "info-bg": "var(--melo-status-info-bg)",
          "info-fg": "var(--melo-status-info-fg)",
          "info-border": "var(--melo-status-info-border)",
        },
      },
    },
  },
};
