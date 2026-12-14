#!/usr/bin/env node
/**
 * On-demand Vercel deployer using the Vercel REST API (v9 projects + v13 deployments).
 *
 * Replaces automatic Git webhook builds (disabled via `git.deploymentEnabled: false`
 * in vercel.json so PR pushes never burn Vercel Hobby's 100/day deployment creation cap).
 *
 * Required env:
 *   VERCEL_TOKEN       Vercel personal access token (never logged)
 * Optional env:
 *   VERCEL_TEAM_ID     Team ID or slug if projects belong to a Vercel team
 *   GITHUB_STEP_SUMMARY  Path to write a Markdown deployment summary table
 */

import fs from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const ALL_APPS = [
  "melo-admin",
  "melo-portal",
  "melo-teacher",
  "melo-platform",
  "melo-apply",
  "melo-sites",
  "melo-www",
];

export const TARGET_DEFAULT_REF = {
  preview: "preview",
  pilot: "pilot",
  production: "master",
};

export function resolveDeployPlan({ target, app, ref }) {
  if (!Object.hasOwn(TARGET_DEFAULT_REF, target)) {
    throw new Error(`Unsupported target "${target}". Expected one of: preview, pilot, production.`);
  }
  const resolvedRef = (ref ?? "").trim() || TARGET_DEFAULT_REF[target];

  if (target === "pilot") {
    if (app !== "all" && app !== "melo-admin") {
      throw new Error(`Target "pilot" only allows "melo-admin" (or "all", which resolves to melo-admin). Got "${app}".`);
    }
    return {
      target,
      vercelTarget: undefined,
      ref: resolvedRef,
      projects: ["melo-admin"],
    };
  }

  if (app === "all") {
    return {
      target,
      vercelTarget: target === "production" ? "production" : undefined,
      ref: resolvedRef,
      projects: [...ALL_APPS],
    };
  }

  if (!ALL_APPS.includes(app)) {
    throw new Error(`Unsupported app "${app}". Expected "all" or one of: ${ALL_APPS.join(", ")}.`);
  }

  return {
    target,
    vercelTarget: target === "production" ? "production" : undefined,
    ref: resolvedRef,
    projects: [app],
  };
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
    signal: AbortSignal.timeout(30_000),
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

export async function deployProject({ projectName, ref, vercelTarget, token, teamId, dryRun = false, fetchFn }) {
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

  const deadline = Date.now() + 15 * 60_000;
  let latest = created;
  while (Date.now() < deadline) {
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
    await new Promise((r) => setTimeout(r, 10_000));
    const pollUrl = `https://api.vercel.com/v13/deployments/${encodeURIComponent(deploymentId)}${teamQuery(teamId)}`;
    latest = await api(pollUrl, token);
  }

  throw new Error(`Timed out waiting for deployment ${deploymentId} ("${projectName}") to finish.`);
}

export function parseArgs(argv) {
  const out = { target: "", app: "all", ref: "", dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--target") out.target = argv[++i] ?? "";
    else if (arg === "--app") out.app = argv[++i] ?? "all";
    else if (arg === "--ref") out.ref = argv[++i] ?? "";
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

  if (!token) {
    throw new Error("Missing VERCEL_TOKEN environment variable.");
  }

  console.log(`Deploy plan: target=${plan.target}, ref=${plan.ref}, projects=${plan.projects.join(", ")}${args.dryRun ? " (DRY RUN)" : ""}`);

  const results = [];
  for (const projectName of plan.projects) {
    console.log(`\n--> Deploying ${projectName} (ref=${plan.ref}, target=${plan.target})...`);
    const result = await deployProject({
      projectName,
      ref: plan.ref,
      vercelTarget: plan.vercelTarget,
      token,
      teamId,
      dryRun: args.dryRun,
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

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
