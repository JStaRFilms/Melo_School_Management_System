import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import {
  ALL_APPS,
  API_TIMEOUT_MS,
  DEPLOYMENT_WAIT_MS,
  POLL_INTERVAL_MS,
  buildWorkspaceDependencyGraph,
  deployProject,
  detectAffectedApps,
  parseArgs,
  resolveDeployPlan,
} from "./deploy-vercel.mjs";

let repoRoot;
let baseSha;
let targetSha;

before(() => {
  repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "melo-deploy-test-"));
  const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  const manifest = (dir, data) => {
    fs.mkdirSync(path.join(repoRoot, dir), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, dir, "package.json"), JSON.stringify(data));
  };
  git("init", "-q", "-b", "dispatch");
  git("config", "user.name", "Deploy Test");
  git("config", "user.email", "deploy-test@example.invalid");
  git("config", "commit.gpgSign", "false");
  manifest("apps/portal", { dependencies: { "@school/bridge": "workspace:*" } });
  manifest("packages/bridge", { name: "@school/bridge", dependencies: { "@school/util": "workspace:*" } });
  manifest("packages/util", { name: "@school/util", version: "1.0.0" });
  git("add", ".");
  git("commit", "-qm", "Base manifests");
  baseSha = git("rev-parse", "HEAD");
  manifest("packages/util", { name: "@school/util", version: "1.0.1" });
  git("commit", "-qam", "Change shared utility");
  targetSha = git("rev-parse", "HEAD");
  for (const ref of ["preview", "pilot", "master"]) {
    git("update-ref", `refs/remotes/origin/${ref}`, targetSha);
  }
  git("update-ref", "refs/remotes/origin/base", baseSha);
  git("branch", "local-target", targetSha);
  git("reset", "--hard", baseSha);
  manifest("apps/portal", {});
  manifest("packages/util", { name: "@school/renamed" });
  git("commit", "-qam", "Different dependencies on dispatch branch");
});

after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));

test("resolveDeployPlan resolves single-app production deploy cleanly", () => {
  const plan = resolveDeployPlan({ target: "production", app: "melo-portal", repoRoot });
  assert.deepEqual(plan, {
    target: "production",
    vercelTarget: "production",
    ref: "master",
    sha: targetSha,
    projects: ["melo-portal"],
  });
});

test("resolveDeployPlan resolves all-apps preview deploy with preview target omitted", () => {
  const plan = resolveDeployPlan({ target: "preview", app: "all", repoRoot });
  assert.equal(plan.target, "preview");
  assert.equal(plan.vercelTarget, undefined);
  assert.equal(plan.ref, "preview");
  assert.deepEqual(plan.projects, ALL_APPS);
});

test("resolveDeployPlan allows all apps, single apps, and comma-separated lists on pilot", () => {
  const allPilot = resolveDeployPlan({ target: "pilot", app: "all", repoRoot });
  assert.deepEqual(allPilot.projects, ALL_APPS);
  assert.equal(allPilot.ref, "pilot");
  assert.equal(allPilot.vercelTarget, undefined);

  const singlePilot = resolveDeployPlan({ target: "pilot", app: "melo-portal", repoRoot });
  assert.deepEqual(singlePilot.projects, ["melo-portal"]);

  const multiPilot = resolveDeployPlan({
    target: "pilot",
    app: "melo-portal, melo-teacher, melo-portal",
    repoRoot,
  });
  assert.deepEqual(multiPilot.projects, ["melo-portal", "melo-teacher"]);
});

test("changed mode resolves remote-only refs and uses the target commit's transitive dependencies", () => {
  const options = { target: "preview", app: "changed", repoRoot };
  for (const [ref, base, expectedRef] of [
    ["preview", "", "preview"],
    ["origin/preview", "base", "preview"],
    ["local-target", "origin/base", "local-target"],
    [targetSha, baseSha, targetSha],
  ]) {
    const plan = resolveDeployPlan({ ...options, ref, base });
    assert.equal(plan.ref, expectedRef);
    assert.equal(plan.sha, targetSha);
    assert.equal(plan.changedFileCount, 1);
    assert.deepEqual(plan.projects, ["melo-portal"]);
  }
});

test("changed mode reports actionable errors for invalid target and base refs", () => {
  const options = { target: "preview", app: "changed", repoRoot };
  assert.throws(() => resolveDeployPlan({ ...options, ref: "--not-a-ref" }), /Cannot resolve --ref "--not-a-ref".*Fetch/);
  assert.throws(() => resolveDeployPlan({ ...options, base: "missing-base" }), /Cannot resolve --base "missing-base".*Fetch/);
});

test("detectAffectedApps maps changes using the workspace graph", () => {
  const graph = buildWorkspaceDependencyGraph("HEAD");
  assert.deepEqual(detectAffectedApps(["AGENTS.md", "scripts/deploy-vercel.mjs"], graph), []);
  assert.deepEqual(
    detectAffectedApps(["apps/admin/app/billing/page.tsx", "apps/platform/app/commercial/page.tsx"], graph),
    ["melo-admin", "melo-platform"],
  );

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

test("workflow timeout leaves room for all sequential deployments and job setup", () => {
  const workflow = fs.readFileSync(new URL("../.github/workflows/deploy-vercel.yml", import.meta.url), "utf8");
  const jobMinutes = Number(/^    timeout-minutes: (\d+)$/m.exec(workflow)?.[1]);
  const stepMinutes = Number(/^      - name: Run on-demand Vercel deploy\n(?:        #[^\n]*\n)*        timeout-minutes: (\d+)$/m.exec(workflow)?.[1]);
  // Lookup, create, and one last poll can each use a full request timeout.
  const worstCaseMs = ALL_APPS.length * (DEPLOYMENT_WAIT_MS + POLL_INTERVAL_MS + 3 * API_TIMEOUT_MS);
  assert.ok(stepMinutes * 60_000 > worstCaseMs, "the deploy step must outlast all seven apps");
  assert.ok(jobMinutes >= stepMinutes + 5, "the job must leave five minutes for checkout and setup");
});

test("deployProject pins the Git commit and bypasses the ignored build step", async () => {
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
    sha: targetSha,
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
  assert.deepEqual(body.gitSource, { type: "github", repoId: 987654, ref: "master", sha: targetSha });
  assert.deepEqual(body.projectSettings, { commandForIgnoringBuildStep: "exit 1" });
});
