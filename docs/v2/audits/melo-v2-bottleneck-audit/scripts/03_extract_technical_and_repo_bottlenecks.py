#!/usr/bin/env python3
"""
Melo V2 Bottleneck Audit — Script 03: Technical, Monorepo, Worktree, Hardware, Contention & Governance Bloat Forensics.
Strictly read-only against origin/v2 and local host metadata.
"""
import json
import os
import re
import subprocess
from collections import Counter, defaultdict
from datetime import datetime

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data")
os.makedirs(OUT_DIR, exist_ok=True)


def run(cmd, cwd=REPO_ROOT):
    p = subprocess.run(cmd, cwd=cwd, shell=True, capture_output=True, text=True)
    return p.stdout


def main():
    # 1. Hardware & disk baseline
    mem_raw = run("free -b")
    mem_lines = [l.split() for l in mem_raw.splitlines() if l.strip()]
    mem_info = {}
    for row in mem_lines:
        if row[0] == "Mem:":
            mem_info["ram_total_gib"] = round(int(row[1]) / (1024**3), 2)
            mem_info["ram_used_gib"] = round(int(row[2]) / (1024**3), 2)
            mem_info["ram_available_gib"] = round(int(row[6]) / (1024**3), 2)
        elif row[0] == "Swap:":
            mem_info["swap_total_gib"] = round(int(row[1]) / (1024**3), 2)
    mem_info["vcpus"] = int(run("nproc").strip() or 0)
    df_row = run("df -B1 /").splitlines()[-1].split()
    mem_info["disk_total_gb"] = round(int(df_row[1]) / (1024**3), 1)
    mem_info["disk_used_gb"] = round(int(df_row[2]) / (1024**3), 1)
    mem_info["disk_avail_gb"] = round(int(df_row[3]) / (1024**3), 1)
    mem_info["disk_used_pct"] = df_row[4]
    state_db_size = os.path.getsize(os.path.expanduser("~/.takomi-code/userdata/statev2.sqlite"))
    mem_info["statev2_sqlite_gb"] = round(state_db_size / (1024**3), 2)

    # 2. Worktree inventory (fast, no deep recursive du across 86 node_modules)
    wt_raw = run("git worktree list --porcelain")
    worktrees = []
    cur_wt = {}
    for line in wt_raw.splitlines():
        if not line.strip():
            if cur_wt:
                worktrees.append(cur_wt)
                cur_wt = {}
        elif line.startswith("worktree "):
            cur_wt["path"] = line[9:].strip()
        elif line.startswith("HEAD "):
            cur_wt["head"] = line[5:].strip()[:8]
        elif line.startswith("branch "):
            cur_wt["branch"] = line[7:].replace("refs/heads/", "").strip()
        elif line == "detached":
            cur_wt["detached"] = True
        elif line.startswith("prunable"):
            cur_wt["prunable"] = True
    if cur_wt:
        worktrees.append(cur_wt)

    wt_with_nm = 0
    wt_with_next = 0
    wt_under_takomi = 0
    wt_under_tmp = 0
    wt_detached = 0
    wt_prunable = 0
    for w in worktrees:
        p = w.get("path", "")
        if ".takomi-code/worktrees" in p:
            wt_under_takomi += 1
        if "/tmp/" in p:
            wt_under_tmp += 1
        if w.get("detached"):
            wt_detached += 1
        if w.get("prunable"):
            wt_prunable += 1
        if os.path.isdir(os.path.join(p, "node_modules")):
            wt_with_nm += 1
        if any(os.path.isdir(os.path.join(p, "apps", a, ".next")) for a in ("admin", "portal", "teacher", "www", "platform", "apply", "sites")):
            wt_with_next += 1

    # Local branches count
    local_branches = [b.strip() for b in run("git branch --format='%(refname:short)'").splitlines() if b.strip()]
    remote_branches = [b.strip() for b in run("git branch -r --format='%(refname:short)'").splitlines() if b.strip()]

    # 3. Monorepo dependency graph on origin/v2
    pkg_files = [
        f for f in run("git ls-tree -r --name-only origin/v2").splitlines()
        if re.match(r"^(apps|packages)/[^/]+/package\.json$", f)
    ]
    workspace_graph = {}
    scripts_summary = {}
    for pf in sorted(pkg_files):
        raw = run(f"git show origin/v2:{pf}")
        try:
            pj = json.loads(raw)
        except Exception:
            continue
        name = pj.get("name", pf)
        deps = {}
        for sec in ("dependencies", "devDependencies", "peerDependencies"):
            for k, v in (pj.get(sec) or {}).items():
                if k.startswith("@school/") or str(v).startswith("workspace:"):
                    deps[k] = v
        workspace_graph[name] = {
            "path": pf,
            "internal_deps": sorted(deps.keys()),
            "scripts": {k: v for k, v in (pj.get("scripts") or {}).items() if k in ("build", "build:dev", "typecheck", "lint", "test", "dev")},
        }

    # Reverse dependency counts (blast radius of editing a package)
    reverse_deps = defaultdict(list)
    for ws, info in workspace_graph.items():
        for dep in info["internal_deps"]:
            reverse_deps[dep].append(ws)

    # 4. File size & complexity hotspots on origin/v2 (TS/TSX/JS/MJS)
    all_v2_files = run("git ls-tree -r -l origin/v2").splitlines()
    code_files = []
    test_counts_by_ws = Counter()
    for line in all_v2_files:
        parts = line.split(None, 4)
        if len(parts) < 5:
            continue
        size_b = int(parts[3]) if parts[3].isdigit() else 0
        path = parts[4]
        if any(skip in path for skip in ["_generated/", "node_modules/", ".next/", "melo-v2-forensic-audit/", "pnpm-lock.yaml"]):
            continue
        if re.search(r"\.(test|spec)\.(ts|tsx|js|mjs)$", path):
            ws = "/".join(path.split("/")[:2]) if path.startswith(("apps/", "packages/")) else "root_scripts"
            test_counts_by_ws[ws] += 1
        if path.endswith((".ts", ".tsx")) and size_b >= 18000:
            content = run(f"git show origin/v2:\"{path}\"")
            loc = content.count("\n") + 1
            code_files.append({"path": path, "bytes": size_b, "loc": loc})

    code_files.sort(key=lambda x: -x["loc"])
    files_gt_1000 = [f for f in code_files if f["loc"] >= 1000]
    files_gt_500 = [f for f in code_files if f["loc"] >= 500]

    # 5. Merge-conflict & concurrent-touch contention hotspots across V2 commits (6a0cc734..origin/v2, excluding PR #200)
    log_raw = run('git log --no-merges --format="COMMIT|%H|%aI|%s" --name-only 6a0cc734..origin/v2')
    file_commits = defaultdict(list)
    cur_commit = None
    for line in log_raw.splitlines():
        if line.startswith("COMMIT|"):
            _, sha, dt, subj = line.split("|", 3)
            cur_commit = (sha[:8], dt, subj)
        elif line.strip() and cur_commit:
            fp = line.strip()
            if not fp.startswith("melo-v2-forensic-audit/"):
                file_commits[fp].append(cur_commit)

    contention_hotspots = []
    for fp, clist in file_commits.items():
        if len(clist) < 8:
            continue
        # Count pairs of commits within 24h on the same file (proxy for parallel-agent merge conflict surface!)
        dts = sorted(datetime.fromisoformat(c[1]) for c in clist)
        within_24h_touches = sum(1 for i in range(1, len(dts)) if (dts[i] - dts[i-1]).total_seconds() <= 86400)
        within_4h_touches = sum(1 for i in range(1, len(dts)) if (dts[i] - dts[i-1]).total_seconds() <= 14400)
        contention_hotspots.append({
            "path": fp,
            "commits": len(clist),
            "consecutive_within_24h": within_24h_touches,
            "consecutive_within_4h": within_4h_touches,
        })
    contention_hotspots.sort(key=lambda x: (-x["consecutive_within_4h"], -x["commits"]))

    # 6. Governance & instruction surface bloat on origin/v2
    gov_files = [
        f for f in run("git ls-tree -r --name-only origin/v2").splitlines()
        if f in ("AGENTS.md", "CLAUDE.md", "packages/convex/_generated/ai/guidelines.md")
        or f.startswith((".agents/skills/", "docs/v2/", "docs/testing/"))
        and f.endswith(".md")
    ]
    gov_inventory = []
    repo_skill_names = set()
    for gf in sorted(gov_files):
        txt = run(f"git show origin/v2:\"{gf}\"")
        lines = txt.count("\n") + 1
        chars = len(txt)
        gov_inventory.append({
            "path": gf,
            "lines": lines,
            "chars": chars,
            "est_tokens": round(chars / 4.0),
        })
        if gf.startswith(".agents/skills/") and gf.endswith("/SKILL.md"):
            parts = gf.split("/")
            if len(parts) >= 4:
                repo_skill_names.add(parts[2])

    # Compare against global skills directory
    global_skills_dir = "/home/dev/.takomi-code/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/config/skills"
    global_skill_names = set(os.listdir(global_skills_dir)) if os.path.isdir(global_skills_dir) else set()
    duplicated_skills = sorted(repo_skill_names & global_skill_names)

    # Mandatory pre-read token load from AGENTS.md alone
    mandatory_read_paths = [
        "AGENTS.md",
        "packages/convex/_generated/ai/guidelines.md",
        "docs/v2/README.md",
        "docs/v2/ARCHITECTURE.md",
        "docs/v2/ADMIN_IA_CONTRACT.md",
        "docs/v2/ROADMAP.md",
        "docs/v2/TEAM_ONBOARDING.md",
        "docs/v2/DEVIATIONS.md",
        "docs/v2/design-explorations/README.md",
        ".agents/skills/verify-melo/SKILL.md",
        ".agents/skills/melo-v2-guard/SKILL.md",
        ".agents/skills/unslop-gpt-ui/SKILL.md",
        "docs/testing/PreviewWorkflow.md",
        "docs/testing/AgentQaAuthority.md",
    ]
    gov_by_path = {g["path"]: g for g in gov_inventory}
    mandatory_tokens = sum(gov_by_path[p]["est_tokens"] for p in mandatory_read_paths if p in gov_by_path)
    mandatory_lines = sum(gov_by_path[p]["lines"] for p in mandatory_read_paths if p in gov_by_path)

    out = {
        "hardware_baseline": mem_info,
        "worktree_sprawl": {
            "total_worktrees": len(worktrees),
            "under_takomi_worktrees": wt_under_takomi,
            "under_repo_tmp": wt_under_tmp,
            "detached_head": wt_detached,
            "prunable": wt_prunable,
            "with_node_modules_dir": wt_with_nm,
            "with_next_build_dir": wt_with_next,
            "local_branches": len(local_branches),
            "remote_branches": len(remote_branches),
        },
        "monorepo_graph": {
            "apps_count": sum(1 for k, v in workspace_graph.items() if v["path"].startswith("apps/")),
            "packages_count": sum(1 for k, v in workspace_graph.items() if v["path"].startswith("packages/")),
            "workspaces": workspace_graph,
            "reverse_dependency_blast_radius": {k: sorted(v) for k, v in sorted(reverse_deps.items(), key=lambda x: -len(x[1]))},
            "turbo_bottlenecks": {
                "build_cache_disabled": True,
                "build_dev_cache_disabled": True,
                "typecheck_depends_on_build": True,
                "root_build_concurrency": 1,
                "root_typecheck_concurrency": 1,
                "vercel_serial_deploy_timeout_min": 120,
            },
        },
        "file_complexity_hotspots": {
            "files_ge_1000_loc": len(files_gt_1000),
            "files_ge_500_loc": len(files_gt_500),
            "top_25_largest_ts_files": code_files[:25],
        },
        "test_files_by_workspace": dict(test_counts_by_ws.most_common()),
        "contention_hotspots_top25": contention_hotspots[:25],
        "governance_bloat": {
            "total_md_files": len(gov_inventory),
            "total_lines": sum(g["lines"] for g in gov_inventory),
            "total_est_tokens": sum(g["est_tokens"] for g in gov_inventory),
            "mandatory_agents_md_reading_chain_files": sum(1 for p in mandatory_read_paths if p in gov_by_path),
            "mandatory_agents_md_reading_chain_lines": mandatory_lines,
            "mandatory_agents_md_reading_chain_tokens": mandatory_tokens,
            "repo_skill_folders": sorted(repo_skill_names),
            "duplicated_with_global_skills": duplicated_skills,
            "top_20_largest_gov_docs": sorted(gov_inventory, key=lambda x: -x["est_tokens"])[:20],
        },
    }

    with open(os.path.join(OUT_DIR, "technical_and_repo_bottlenecks.json"), "w") as f:
        json.dump(out, f, indent=2)

    print("=== TECHNICAL & REPO BOTTLENECKS EXTRACTED ===")
    print("Hardware:", mem_info)
    print("Worktrees:", out["worktree_sprawl"])
    print("Blast radius:", {k: len(v) for k, v in out["monorepo_graph"]["reverse_dependency_blast_radius"].items()})
    print("Large TS files: >=1000 LOC:", len(files_gt_1000), "| >=500 LOC:", len(files_gt_500))
    print("Top 5 largest TS files:", [(f["path"], f["loc"]) for f in code_files[:5]])
    print("Top 8 contention hotspots:", [(c["path"], c["commits"], c["consecutive_within_4h"]) for c in contention_hotspots[:8]])
    print("Governance mandatory reading chain:", mandatory_lines, "lines (~", mandatory_tokens, "tokens); duplicated skills:", duplicated_skills)
    print("Test files by workspace:", dict(test_counts_by_ws.most_common()))


if __name__ == "__main__":
    main()
