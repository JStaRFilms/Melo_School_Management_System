import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_APPS,
  buildWorkspaceDependencyGraph,
  deployProject,
  detectAffectedApps,
  parseArgs,
  resolveDeployPlan,
} from "./deploy-vercel.mjs";

test("resolveDeployPlan resolves single-app production deploy cleanly", () => {
  const plan = resolveDeployPlan({ target: "production", app: "melo-portal", ref: "" });
  assert.deepEqual(plan, {
    target: "production",
    vercelTarget: "production",
    ref: "master",
    projects: ["melo-portal"],
  });
});

test("resolveDeployPlan resolves all-apps preview deploy with preview target omitted", () => {
  const plan = resolveDeployPlan({ target: "preview", app: "all", ref: "" });
  assert.equal(plan.target, "preview");
  assert.equal(plan.vercelTarget, undefined);
  assert.equal(plan.ref, "preview");
  assert.deepEqual(plan.projects, ALL_APPS);
});

test("resolveDeployPlan allows all apps, single apps, and comma-separated lists on pilot", () => {
  const allPilot = resolveDeployPlan({ target: "pilot", app: "all", ref: "" });
  assert.deepEqual(allPilot.projects, ALL_APPS);
  assert.equal(allPilot.ref, "pilot");
  assert.equal(allPilot.vercelTarget, undefined);

  const singlePilot = resolveDeployPlan({ target: "pilot", app: "melo-portal", ref: "" });
  assert.deepEqual(singlePilot.projects, ["melo-portal"]);

  const multiPilot = resolveDeployPlan({
    target: "pilot",
    app: "melo-portal, melo-teacher, melo-portal",
    ref: "",
  });
  assert.deepEqual(multiPilot.projects, ["melo-portal", "melo-teacher"]);
});

test("resolveDeployPlan changed mode selects only affected apps using live workspace graph", () => {
  const graph = buildWorkspaceDependencyGraph();

  // Docs/scripts only -> 0 apps
  const docsOnly = resolveDeployPlan({
    target: "preview",
    app: "changed",
    changedFiles: ["AGENTS.md", "docs/v2/README.md", "scripts/deploy-vercel.mjs"],
    graph,
  });
  assert.deepEqual(docsOnly.projects, []);

  // Direct app edits -> only those apps
  const twoApps = resolveDeployPlan({
    target: "preview",
    app: "changed",
    changedFiles: ["apps/admin/app/billing/page.tsx", "apps/platform/app/commercial/page.tsx"],
    graph,
  });
  assert.deepEqual(twoApps.projects, ["melo-admin", "melo-platform"]);

  // packages/convex -> apps depending on @school/convex (excludes sites and www)
  const convexChange = detectAffectedApps(["packages/convex/functions/billing.ts"], graph);
  assert.deepEqual(convexChange, ["melo-admin", "melo-portal", "melo-teacher", "melo-platform", "melo-apply"]);

  // packages/shared -> excludes www
  const sharedChange = detectAffectedApps(["packages/shared/src/workspace-route-registry.ts"], graph);
  assert.deepEqual(sharedChange, [
    "melo-admin",
    "melo-portal",
    "melo-teacher",
    "melo-platform",
    "melo-apply",
    "melo-sites",
  ]);

  // packages/ui -> all 7 apps
  const uiChange = detectAffectedApps(["packages/ui/src/tokens.css"], graph);
  assert.deepEqual(uiChange, ALL_APPS);

  // Root lockfile -> all 7 apps
  const rootChange = detectAffectedApps(["pnpm-lock.yaml"], graph);
  assert.deepEqual(rootChange, ALL_APPS);
});

test("resolveDeployPlan rejects invalid targets and apps", () => {
  assert.throws(() => resolveDeployPlan({ target: "staging", app: "all" }), /Unsupported target/);
  assert.throws(() => resolveDeployPlan({ target: "preview", app: "unknown-app" }), /Unsupported app/);
  assert.throws(() => resolveDeployPlan({ target: "pilot", app: "melo-admin,bogus" }), /Unsupported app/);
});

test("parseArgs parses flags cleanly including --base and default changed app", () => {
  assert.deepEqual(parseArgs(["--target", "preview"]), {
    target: "preview",
    app: "changed",
    ref: "",
    base: "",
    dryRun: false,
  });

  assert.deepEqual(
    parseArgs(["--target", "production", "--app", "melo-portal", "--ref", "master", "--base", "abc123", "--dry-run"]),
    {
      target: "production",
      app: "melo-portal",
      ref: "master",
      base: "abc123",
      dryRun: true,
    },
  );
});

test("deployProject builds expected gitSource payload and bypasses ignored build step", async () => {
  const calls = [];
  const fakeApi = async (url, token, init) => {
    calls.push({ url, token, init });
    if (url.includes("/v9/projects/")) {
      return { id: "prj_123", link: { type: "github", repoId: 987654 } };
    }
    if (url.includes("/v13/deployments?")) {
      return { id: "dpl_abc", readyState: "READY", url: "melo-portal.vercel.app" };
    }
    throw new Error(`Unexpected call: ${url}`);
  };

  const result = await deployProject({
    projectName: "melo-portal",
    ref: "master",
    vercelTarget: "production",
    token: "test-token",
    fetchFn: fakeApi,
  });

  assert.equal(result.deploymentId, "dpl_abc");
  assert.equal(result.state, "READY");
  assert.equal(result.url, "https://melo-portal.vercel.app");
  assert.equal(calls.length, 2);
  const body = JSON.parse(calls[1].init.body);
  assert.equal(body.project, "prj_123");
  assert.equal(body.target, "production");
  assert.deepEqual(body.gitSource, { type: "github", repoId: 987654, ref: "master" });
  assert.deepEqual(body.projectSettings, { commandForIgnoringBuildStep: "exit 1" });
});
