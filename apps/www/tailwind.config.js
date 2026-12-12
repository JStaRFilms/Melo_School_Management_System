/** @type {import('tailwindcss').Config} */
module.exports = {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- This Tailwind config uses CommonJS.
  presets: [require("@school/ui/tailwind-preset")],
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
    "./remotion/**/*.{js,ts,jsx,tsx,mdx}",
    "../../packages/ui/src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // These variables are defined only on the /old archive wrapper.
      colors: {
        archive: {
          ink: "rgb(var(--archive-ink) / <alpha-value>)",
          paper: "rgb(var(--archive-paper) / <alpha-value>)",
          stone: "rgb(var(--archive-stone) / <alpha-value>)",
          ash: "rgb(var(--archive-ash) / <alpha-value>)",
          muted: "rgb(var(--archive-muted) / <alpha-value>)",
          gold: "rgb(var(--archive-gold) / <alpha-value>)",
          border: "rgb(var(--archive-border) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ["DM Sans", "sans-serif"],
        serif: ["Instrument Serif", "Georgia", "serif"],
      },
      maxWidth: {
        content: "72rem",
      },
      boxShadow: {
        soft: "0 1px 3px rgba(0,0,0,0.04), 0 8px 32px rgba(0,0,0,0.06)",
        lift: "0 4px 24px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.04)",
        "archive-glow": "0 0 48px rgb(var(--archive-gold) / 0.15)",
      },
      borderRadius: {
        "2xl": "1rem",
        "3xl": "1.5rem",
      },
    },
  },
  plugins: [],
};
