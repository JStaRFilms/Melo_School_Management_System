#!/usr/bin/env python3
"""
Melo V2 Bottleneck Audit — Reproducible Operational Baseline Snapshot Script (Deliverable #12 Companion).
Strictly read-only. Re-run in 30 days to measure real operational deltas against the 2026-12-21 baseline.
"""
import json
import os
import re
import subprocess
from datetime import datetime, timezone

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"


def run(cmd):
    p = subprocess.run(cmd, cwd=REPO_ROOT, shell=True, capture_output=True, text=True)
    return p.stdout.strip()


def main():
    mem_lines = [l.split() for l in run("free -b").splitlines() if l.strip()]
    ram_gib = avail_gib = swap_gib = 0.0
    for row in mem_lines:
        if row[0] == "Mem:":
            ram_gib = round(int(row[1]) / (1024**3), 2)
            avail_gib = round(int(row[6]) / (1024**3), 2)
        elif row[0] == "Swap:":
            swap_gib = round(int(row[1]) / (1024**3), 2)

    df_row = run("df -B1 /").splitlines()[-1].split()
    disk_pct = df_row[4]
    wt_cnt = len([l for l in run("git worktree list").splitlines() if l.strip()])
    local_br = len([l for l in run("git branch --format='%(refname:short)'").splitlines() if l.strip()])
    remote_br = len([l for l in run("git branch -r --format='%(refname:short)'").splitlines() if l.strip()])
    ci_files = [f for f in run("git ls-tree -r --name-only origin/v2 .github/workflows").splitlines() if f.endswith((".yml", ".yaml"))]
    turbo = json.loads(run("git show origin/v2:turbo.json") or "{}")
    agents_md = run("git show origin/v2:AGENTS.md")
    db_path = os.path.expanduser("~/.takomi-code/userdata/statev2.sqlite")
    db_gib = round(os.path.getsize(db_path) / (1024**3), 2) if os.path.exists(db_path) else 0.0

    snap = {
        "captured_at_utc": datetime.now(timezone.utc).isoformat(),
        "baseline_reference_date": "2026-12-21",
        "metrics": {
            "host_ram_gib": {"current": ram_gib, "baseline_2026_12_21": 11.68, "target": ">=32.0"},
            "host_ram_available_gib": {"current": avail_gib, "baseline_2026_12_21": 3.74, "target": ">=16.0"},
            "host_swap_gib": {"current": swap_gib, "baseline_2026_12_21": 0.0, "target": ">=8.0"},
            "host_disk_used_pct": {"current": disk_pct, "baseline_2026_12_21": "72%", "target": "<55%"},
            "statev2_sqlite_gib": {"current": db_gib, "baseline_2026_12_21": 2.93, "target": "<1.5"},
            "active_worktrees": {"current": wt_cnt, "baseline_2026_12_21": 86, "target": "<=10"},
            "local_branches": {"current": local_br, "baseline_2026_12_21": 372, "target": "<=25"},
            "remote_branches": {"current": remote_br, "baseline_2026_12_21": 305, "target": "<=40"},
            "github_ci_workflows_on_v2": {"current": len(ci_files), "baseline_2026_12_21": 1, "target": ">=2 (incl. ci-pr.yml)"},
            "turbo_build_cache_enabled": {"current": turbo.get("tasks", {}).get("build", {}).get("cache", True), "baseline_2026_12_21": False, "target": True},
            "turbo_typecheck_depends_on_build": {"current": "build" in (turbo.get("tasks", {}).get("typecheck", {}).get("dependsOn") or []), "baseline_2026_12_21": True, "target": False},
            "agents_md_lines": {"current": agents_md.count("\n") + 1, "baseline_2026_12_21": 92, "target": "<=120 (tiered routing)"},
        },
    }
    print(json.dumps(snap, indent=2))


if __name__ == "__main__":
    main()
