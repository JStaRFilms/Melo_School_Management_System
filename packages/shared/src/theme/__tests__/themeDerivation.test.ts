import { describe, expect, it } from "vitest";
import {
  CONTRAST_DARK_TEXT,
  CONTRAST_LIGHT_TEXT,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_PRIMARY_COLOR,
  MELO_BRAND_PALETTE,
  PROTECTED_SEMANTIC_TOKENS,
  PROTECTED_SEMANTIC_TOKENS_DARK,
  assertThemeDoesNotOverwriteSemanticTokens,
  calculateContrastRatio,
  calculateLuminance,
  deriveSchoolTheme,
  getContrastSafeText,
  gradeBadgeColors,
  hexToRgb,
  isWcagAABody,
  normalizeThemeColor,
} from "../themeDerivation";

const opaquePairs = [
  ["--school-primary", "--school-primary-contrast"],
  ["--school-primary-hover", "--school-primary-hover-contrast"],
  ["--school-primary-pressed", "--school-primary-pressed-contrast"],
  ["--school-accent", "--school-accent-contrast"],
  ["--school-accent-hover", "--school-accent-hover-contrast"],
  ["--school-accent-pressed", "--school-accent-pressed-contrast"],
  ["--school-selection", "--school-selection-contrast"],
  ["--school-progress", "--school-progress-contrast"],
] as const;

it.each(["#15803d", "#1d4ed8", "#b91c1c", "#7c2d12", "#ca8a04", "#000000", "#ffffff", "#777777"])(
  "keeps grade colour %s as the opaque badge fill with AA text contrast",
  (color) => {
    const colors = gradeBadgeColors(color);
    if (!colors) throw new Error("Expected badge colours");
    expect(colors.background).toBe(color);
    expect(calculateContrastRatio(colors.foreground, colors.background)).toBeGreaterThanOrEqual(4.5);
  },
);

describe("two-base school theme derivation", () => {



  it.each([
    ["default", undefined, undefined],
    ["light", "#f8fafc", "#fde68a"],
    ["dark", "#172554", "#164e63"],
    ["custom", "#7c3aed", "#db2777"],
  ])("derives AA opaque foreground pairs for %s bases", (_name, primary, accent) => {
    const tokens = deriveSchoolTheme(primary, accent);
    for (const [background, foreground] of opaquePairs) {
      expect(calculateContrastRatio(tokens[background], tokens[foreground])).toSatisfy(isWcagAABody);
    }
    expect(tokens["--school-primary-surface"]).toContain("rgba(");
    expect(tokens["--school-accent-surface"]).toContain("rgba(");
    expect(tokens["--school-primary-surface-contrast"]).toBe(CONTRAST_DARK_TEXT);
    expect(tokens["--school-accent-surface-contrast"]).toBe(CONTRAST_DARK_TEXT);
  });



  it("supports V2 dark-mode derivation and exports Forest & Cream brand palette", () => {
    expect(MELO_BRAND_PALETTE).toEqual({
      forest: "#173731",
      pine: "#146d59",
      lime: "#d5ec7d",
      cream: "#faf6eb",
    });

    const darkTokens = deriveSchoolTheme("#173731", "#1d4ed8", "dark");
    expect(darkTokens["--school-primary-surface-contrast"]).toBe(CONTRAST_LIGHT_TEXT);
    expect(darkTokens["--school-accent-surface-contrast"]).toBe(CONTRAST_LIGHT_TEXT);
    expect(
      calculateContrastRatio(darkTokens["--school-primary-foreground"], "#162420"),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      calculateContrastRatio(darkTokens["--school-accent-foreground"], "#162420"),
    ).toBeGreaterThanOrEqual(4.5);
    expect(assertThemeDoesNotOverwriteSemanticTokens(darkTokens)).toBe(true);
    expect(
      calculateContrastRatio(
        PROTECTED_SEMANTIC_TOKENS_DARK.success.text,
        PROTECTED_SEMANTIC_TOKENS_DARK.success.bg,
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });
});
