import assert from "node:assert/strict";
import test from "node:test";
import { ALL_APPS, deployProject, parseArgs, resolveDeployPlan } from "./deploy-vercel.mjs";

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

test("resolveDeployPlan restricts pilot strictly to melo-admin", () => {
  const plan = resolveDeployPlan({ target: "pilot", app: "all", ref: "" });
  assert.deepEqual(plan.projects, ["melo-admin"]);
  assert.equal(plan.ref, "pilot");
  assert.equal(plan.vercelTarget, undefined);
  assert.throws(
    () => resolveDeployPlan({ target: "pilot", app: "melo-portal", ref: "" }),
    /only allows "melo-admin"/,
  );
});

test("resolveDeployPlan rejects invalid targets and apps", () => {
  assert.throws(() => resolveDeployPlan({ target: "staging", app: "all" }), /Unsupported target/);
  assert.throws(() => resolveDeployPlan({ target: "preview", app: "unknown-app" }), /Unsupported app/);
});

test("parseArgs parses flags cleanly", () => {
  assert.deepEqual(parseArgs(["--target", "production", "--app", "melo-portal", "--ref", "master", "--dry-run"]), {
    target: "production",
    app: "melo-portal",
    ref: "master",
    dryRun: true,
  });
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
