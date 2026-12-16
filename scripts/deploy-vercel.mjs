#!/usr/bin/env node
/**
 * On-demand Vercel deployer using the Vercel REST API (v9 projects + v13 deployments).
 *
 * Replaces automatic Git webhook builds (disabled via `git.deploymentEnabled: false`
 * in vercel.json so PR pushes never burn Vercel Hobby's 100/day deployment creation cap).
 *
 * Supports:
 *   --target preview|pilot|production
 *   --app    changed|all|<single-app>|<comma,separated,apps>
 *   --ref    optional Git ref/SHA override (defaults to preview / pilot / master)
 *   --base   optional Git base ref/SHA for `--app changed` (defaults to `<ref>^1`)
 *   --dry-run
 *
 * Required env:
 *   VERCEL_TOKEN       Vercel personal access token (never logged)
 * Optional env:
 *   VERCEL_TEAM_ID     Team ID or slug if projects belong to a Vercel team
 *   GITHUB_STEP_SUMMARY  Path to write a Markdown deployment summary table
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const ALL_APPS = [
  "melo-admin",
  "melo-portal",
  "melo-teacher",
  "melo-platform",
  "melo-apply",
  "melo-sites",
  "melo-www",
];

export const APP_DIR_TO_PROJECT = {
  admin: "melo-admin",
  portal: "melo-portal",
  teacher: "melo-teacher",
  platform: "melo-platform",
  apply: "melo-apply",
  sites: "melo-sites",
  www: "melo-www",
};

export const API_TIMEOUT_MS = 30_000;
export const POLL_INTERVAL_MS = 10_000;
export const DEPLOYMENT_WAIT_MS = 15 * 60_000;

export const TARGET_DEFAULT_REF = {
  preview: "preview",
  pilot: "pilot",
  production: "master",
};

const GLOBAL_IMPACT_FILES = new Set([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "turbo.json",
  "tsconfig.json",
  "vercel.json",
]);

function git(repoRoot, args) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function collectWorkspaceDeps(pkgJson) {
  const deps = new Set();
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const map = pkgJson?.[field];
    if (!map || typeof map !== "object") continue;
    for (const name of Object.keys(map)) {
      if (name.startsWith("@school/")) deps.add(name);
    }
  }
  return deps;
}

/**
 * Reads workspace manifests from the same commit used for changed-file routing.
 */
export function buildWorkspaceDependencyGraph(targetSha, repoRoot = REPO_ROOT) {
  const pkgDirToName = new Map();
  const pkgNameToDeps = new Map();
  const appDirToDeps = new Map();
  const paths = git(repoRoot, ["ls-tree", "-r", "-z", "--name-only", targetSha, "--", "apps", "packages"]);
  for (const file of paths.split("\0")) {
    const match = /^(apps|packages)\/([^/]+)\/package\.json$/.exec(file);
    if (!match) continue;
    const [, workspace, dir] = match;
    if (workspace === "apps" && !Object.hasOwn(APP_DIR_TO_PROJECT, dir)) continue;
    const pkg = JSON.parse(git(repoRoot, ["show", `${targetSha}:${file}`]));
    if (workspace === "apps") {
      appDirToDeps.set(dir, collectWorkspaceDeps(pkg));
    } else if (pkg?.name) {
      pkgDirToName.set(dir, pkg.name);
      pkgNameToDeps.set(pkg.name, collectWorkspaceDeps(pkg));
    }
  }

  const appProjectToTransitiveDeps = new Map();
  for (const [appDir, projectName] of Object.entries(APP_DIR_TO_PROJECT)) {
    const direct = appDirToDeps.get(appDir) ?? [];
    const seen = new Set();
    const queue = [...direct];
    while (queue.length > 0) {
      const dep = queue.shift();
      if (seen.has(dep)) continue;
      seen.add(dep);
      for (const next of pkgNameToDeps.get(dep) ?? []) {
        if (!seen.has(next)) queue.push(next);
      }
    }
    appProjectToTransitiveDeps.set(projectName, seen);
  }

  return { pkgDirToName, appProjectToTransitiveDeps };
}

/**
 * Maps a list of repo-relative changed file paths to the subset of Vercel
 * projects in `ALL_APPS` that need rebuilding.
 */
export function detectAffectedApps(changedFiles, graph) {
  const affected = new Set();
  for (const rawFile of changedFiles) {
    const file = rawFile.replace(/\\/g, "/").trim();
    if (!file) continue;

    if (GLOBAL_IMPACT_FILES.has(file)) {
      return [...ALL_APPS];
    }

    const parts = file.split("/");
    if (parts[0] === "apps" && parts[1]) {
      const project = APP_DIR_TO_PROJECT[parts[1]];
      if (project) affected.add(project);
      continue;
    }

    if (parts[0] === "packages" && parts[1]) {
      if (parts[1] === "typescript-config") {
        return [...ALL_APPS];
      }
      const pkgName = graph.pkgDirToName.get(parts[1]);
      if (!pkgName) {
        // Unknown package directory: conservatively rebuild all apps.
        return [...ALL_APPS];
      }
      for (const [projectName, deps] of graph.appProjectToTransitiveDeps.entries()) {
        if (deps.has(pkgName)) affected.add(projectName);
      }
    }
  }

  return ALL_APPS.filter((app) => affected.has(app));
}

function resolveGitCommit(ref, flag, repoRoot) {
  // Prefer the fetched branch over a potentially stale local branch of the same name.
  let candidates = [ref];
  if (ref.startsWith("origin/")) {
    candidates = [`refs/remotes/${ref}`];
  } else if (!ref.startsWith("refs/") && !/^[0-9a-f]{40}(?:$|[~^])/i.test(ref)) {
    candidates = [`refs/remotes/origin/${ref}`, `refs/heads/${ref}`, ref];
  }
  for (const candidate of candidates) {
    try {
      return git(repoRoot, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${candidate}^{commit}`]).trim();
    } catch (error) {
      if (error.status !== 1) throw error;
    }
  }
  throw new Error(`Cannot resolve ${flag} "${ref}" to a Git commit. Fetch the branch and its history, or pass a known branch name or full commit SHA.`);
}

export function resolveDeployPlan({ target, app, ref, base = "", repoRoot = REPO_ROOT }) {
  if (!Object.hasOwn(TARGET_DEFAULT_REF, target)) {
    throw new Error(`Unsupported target "${target}". Expected one of: preview, pilot, production.`);
  }
  const requestedRef = (ref ?? "").trim() || TARGET_DEFAULT_REF[target];
  const vercelTarget = target === "production" ? "production" : undefined;
  const rawApp = (app ?? "").trim();

  if (!rawApp) {
    throw new Error(`Missing --app value. Expected "changed", "all", or one/more of: ${ALL_APPS.join(", ")}.`);
  }

  const plan = {
    target,
    vercelTarget,
    ref: requestedRef.replace(/^(?:refs\/heads\/|(?:refs\/remotes\/)?origin\/)/, ""),
  };
  if (rawApp === "changed") {
    const sha = resolveGitCommit(requestedRef, "--ref", repoRoot);
    const baseSha = resolveGitCommit(base.trim() || `${sha}^1`, "--base", repoRoot);
    const files = git(repoRoot, ["diff", "--name-only", "-z", baseSha, sha, "--"]).split("\0").filter(Boolean);
    const graph = buildWorkspaceDependencyGraph(sha, repoRoot);
    return { ...plan, sha, projects: detectAffectedApps(files, graph), changedFileCount: files.length };
  }

  const projects = rawApp === "all"
    ? [...ALL_APPS]
    : [...new Set(rawApp.split(",").map((item) => item.trim()).filter(Boolean))];
  const invalid = projects.find((name) => !ALL_APPS.includes(name));
  if (invalid || projects.length === 0) {
    throw new Error(`Unsupported app "${invalid ?? app}". Expected "changed", "all", or one/more of: ${ALL_APPS.join(", ")}.`);
  }
  return { ...plan, sha: resolveGitCommit(requestedRef, "--ref", repoRoot), projects };
}

function teamQuery(teamId, prefix = "?") {
  return teamId ? `${prefix}teamId=${encodeURIComponent(teamId)}` : "";
}

async function vercelJson(url, token, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 400) };
  }
  if (!res.ok) {
    const msg = body?.error?.message || body?.message || `HTTP ${res.status}`;
    throw new Error(`Vercel API error (${res.status}) for ${url}: ${msg}`);
  }
  return body;
}

export async function deployProject({ projectName, ref, sha, vercelTarget, token, teamId, dryRun = false, fetchFn }) {
  const api = fetchFn ?? vercelJson;
  const projectUrl = `https://api.vercel.com/v9/projects/${encodeURIComponent(projectName)}${teamQuery(teamId)}`;
  const project = await api(projectUrl, token);

  const repoId = project?.link?.repoId;
  const linkType = project?.link?.type || "github";
  if (!repoId) {
    throw new Error(`Project "${projectName}" has no linked Git repository (link.repoId missing).`);
  }

  const payload = {
    name: projectName,
    project: project.id,
    ...(vercelTarget ? { target: vercelTarget } : {}),
    gitSource: {
      type: linkType,
      repoId,
      ref,
      sha,
    },
    // Explicitly bypass any legacy Ignored Build Step since this deploy was intentionally requested.
    projectSettings: {
      commandForIgnoringBuildStep: "exit 1",
    },
  };

  if (dryRun) {
    return {
      projectName,
      deploymentId: "dry-run",
      url: "(dry-run)",
      state: "DRY_RUN",
      payload,
    };
  }

  const createUrl = `https://api.vercel.com/v13/deployments?forceNew=1&skipAutoDetectionConfirmation=1${teamQuery(teamId, "&")}`;
  const created = await api(createUrl, token, {
    method: "POST",
    body: JSON.stringify(payload),
  });

  const deploymentId = created.id || created.uid;
  if (!deploymentId) {
    throw new Error(`Vercel did not return a deployment ID for "${projectName}".`);
  }

  const deadline = performance.now() + DEPLOYMENT_WAIT_MS;
  let latest = created;
  while (performance.now() < deadline) {
    const state = latest.readyState || latest.status || "QUEUED";
    if (state === "READY") {
      return {
        projectName,
        deploymentId,
        url: latest.url ? `https://${latest.url}` : "(unknown)",
        state,
      };
    }
    if (state === "ERROR" || state === "CANCELED") {
      throw new Error(
        `Deployment ${deploymentId} for "${projectName}" finished with state ${state}${latest.errorMessage ? `: ${latest.errorMessage}` : ""}`,
      );
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    const pollUrl = `https://api.vercel.com/v13/deployments/${encodeURIComponent(deploymentId)}${teamQuery(teamId)}`;
    latest = await api(pollUrl, token);
  }

  throw new Error(`Timed out waiting for deployment ${deploymentId} ("${projectName}") to finish.`);
}

export function parseArgs(argv) {
  const out = { target: "", app: "changed", ref: "", base: "", dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--target") out.target = argv[++i] ?? "";
    else if (arg === "--app") out.app = argv[++i] ?? "changed";
    else if (arg === "--ref") out.ref = argv[++i] ?? "";
    else if (arg === "--base") out.base = argv[++i] ?? "";
    else if (arg === "--dry-run") out.dryRun = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const plan = resolveDeployPlan(args);
  const token = process.env.VERCEL_TOKEN?.trim();
  const teamId = process.env.VERCEL_TEAM_ID?.trim() || undefined;

  if (plan.projects.length === 0) {
    console.log(
      `No workspace apps affected for target=${plan.target}, ref=${plan.ref} (${plan.changedFileCount ?? 0} changed files). Skipping Vercel deployments.`,
    );
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      fs.appendFileSync(
        summaryPath,
        `### Vercel On-Demand Deploy (${plan.target} · \`${plan.ref}\`)\n\nNo workspace apps were affected by this diff; 0 deployments created.\n`,
      );
    }
    return;
  }

  if (!token) {
    throw new Error("Missing VERCEL_TOKEN environment variable.");
  }

  console.log(
    `Deploy plan: target=${plan.target}, ref=${plan.ref}, projects=${plan.projects.join(", ")}${args.dryRun ? " (DRY RUN)" : ""}`,
  );

  const results = [];
  for (const projectName of plan.projects) {
    console.log(`\n--> Deploying ${projectName} (ref=${plan.ref}, target=${plan.target})...`);
    const result = await deployProject({
      projectName,
      ref: plan.ref,
      sha: plan.sha,
      vercelTarget: plan.vercelTarget,
      token,
      teamId,
      dryRun: args.dryRun,
    }).catch((error) => {
      throw new Error(`${projectName}: ${error.message}`);
    });
    console.log(`    ${result.projectName}: ${result.state} (${result.deploymentId}) -> ${result.url}`);
    results.push(result);
  }

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    const lines = [
      `### Vercel On-Demand Deploy (${plan.target} · \`${plan.ref}\`)`,
      "",
      "| Project | Status | Deployment ID | URL |",
      "| --- | --- | --- | --- |",
      ...results.map((r) => `| \`${r.projectName}\` | ${r.state} | \`${r.deploymentId}\` | ${r.url} |`),
      "",
    ];
    fs.appendFileSync(summaryPath, lines.join("\n"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
