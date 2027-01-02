import { describe, expect, it } from "vitest";
import { getWorkspaceSections, isWorkspaceSectionActive, resolveWorkspaceSwitchHref } from "../workspace-navigation";

describe("admin curriculum navigation", () => {
  const sections = getWorkspaceSections("admin");

  it("exposes both Curriculum Intelligence destinations", () => {
    expect(sections).toEqual(expect.arrayContaining([
      expect.objectContaining({ href: "/academic/knowledge/curriculum-import", label: "Curriculum Import" }),
      expect.objectContaining({ href: "/academic/knowledge/curriculum-readiness", label: "Curriculum Readiness" }),
    ]));
  });

});

describe("admin School settings navigation", () => {
  it("only matches the settings page being visited", () => {
    const sections = getWorkspaceSections("admin").filter(section => section.task === "School settings");
    for (const path of [
      "/admin/settings",
      "/admin/settings/site",
      "/admin/settings/email-domains",
      "/admin/settings/group-defaults",
      "/admin/settings/admission-numbering",
    ]) {
      expect(sections.filter(section => isWorkspaceSectionActive(section, path)).map(section => section.href)).toEqual([path]);
    }
  });
});

describe("workspace switching origins", () => {

  it("uses each app's HTTPS port on the same Tailscale host", () => {
    const adminOrigin = "https://johnsax.example.ts.net:3402";
    expect(resolveWorkspaceSwitchHref("teacher", adminOrigin)).toBe("https://johnsax.example.ts.net:3401/");
    expect(resolveWorkspaceSwitchHref("portal", adminOrigin)).toBe("https://johnsax.example.ts.net:3403/");
    expect(resolveWorkspaceSwitchHref("admin", "https://johnsax.example.ts.net:3401")).toBe("https://johnsax.example.ts.net:3402/admin/dashboard");
  });
});
