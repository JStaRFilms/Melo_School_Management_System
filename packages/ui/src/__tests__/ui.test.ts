import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AppShell,
  ContextBar,
  DomainNav,
  MELO_V2_BRAND,
  MetricCard,
  PAYMENT_STATUS_META,
  PageHeader,
  StatusBadge,
  resolveThemeMode,
} from "../index";

describe("@school/ui foundation tokens and contracts", () => {
  it("exports Melo V2 Forest & Cream brand palette", () => {
    expect(MELO_V2_BRAND).toEqual({
      forest: "#173731",
      pine: "#146D59",
      lime: "#D5EC7D",
      cream: "#FAF6EB",
    });
  });

  it("resolves light, dark, and system theme preferences deterministically", () => {
    expect(resolveThemeMode("light", true)).toBe("light");
    expect(resolveThemeMode("dark", false)).toBe("dark");
    expect(resolveThemeMode("system", true)).toBe("dark");
    expect(resolveThemeMode("system", false)).toBe("light");
  });

  it("pairs payment statuses with distinct accessible border patterns and text labels", () => {
    expect(PAYMENT_STATUS_META.paid).toEqual({
      label: "Paid",
      tone: "success",
      borderStyle: "solid",
    });
    expect(PAYMENT_STATUS_META.part_paid).toEqual({
      label: "Part-paid",
      tone: "warning",
      borderStyle: "dashed",
    });
    expect(PAYMENT_STATUS_META.unpaid).toEqual({
      label: "Unpaid",
      tone: "error",
      borderStyle: "dotted",
    });
  });

  it("keeps eight context destinations in one scrollable navigation with one current item", () => {
    const tabs = Array.from({ length: 8 }, (_, index) => ({ id: `page-${index}`, label: `Page ${index + 1}`, active: index === 4 }));
    const html = renderToStaticMarkup(createElement(ContextBar, { scopeLabel: "Class context", tabs }));
    expect(html.match(/<nav\b/g)).toHaveLength(1);
    expect(html).toMatch(/<nav[^>]*aria-label="Class context views"[^>]*overflow-x-auto/);
    expect(html.match(/<button\b/g)).toHaveLength(8);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*aria-current="page"[^>]*><span>Page 5<\/span>/);
  });

  it("exports all 6 lean Option A shell primitives", () => {
    expect(typeof AppShell).toBe("function");
    expect(typeof ContextBar).toBe("function");
    expect(typeof DomainNav).toBe("function");
    expect(typeof MetricCard).toBe("function");
    expect(typeof PageHeader).toBe("function");
    expect(typeof StatusBadge).toBe("function");
  });
});
