// @vitest-environment node
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { expect, it } from "vitest";
import { WORKSPACE_ROUTE_REGISTRY } from "@school/shared";

function adminPagePaths(directory: string, segments: string[] = []): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.isDirectory()) {
      const hidden = entry.name.startsWith("@") || /^\(.+\)$/.test(entry.name);
      return adminPagePaths(join(directory, entry.name), hidden ? segments : [...segments, entry.name]);
    }
    return entry.name === "page.tsx" ? [`/${segments.join("/")}`] : [];
  });
}

it("has an explicit registry entry for every Admin App Router page", () => {
  const directory = fileURLToPath(new URL("../app/", import.meta.url));
  const registered = new Set(WORKSPACE_ROUTE_REGISTRY
    .filter(route => route.workspace !== "teacher" && route.page !== false)
    .map(route => route.path));
  const missing = adminPagePaths(directory).filter(path => !registered.has(path));
  expect(missing.sort(), "Unregistered Admin pages").toEqual([]);
});
