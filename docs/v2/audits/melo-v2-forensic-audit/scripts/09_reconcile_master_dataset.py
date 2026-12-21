#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 09: Master Reconciliation Script
Reconciles:
  - Exact PR #200 master-reconciliation diff (PR200^1 ebe5a198..5e4f6259) by file category directly from Git
  - Specialist 1's 100% exhaustive 13-category human message audit (687 unique / 702 frozen, 54,742 pure words)
  - Specialist 2's 21-module 167/167 PR functional & 10-stage readiness ledger
  - Specialist 3's backend (+65 tables, +185 indexes, +334 exports, 9 staged indexes)
  - Specialist 4's frontend (62 unmigrated dark-mode files, 5.16x UI churn, Doop 1,473 frames)
  - Specialist 5's local review reclassification (103 genuine reviews, 86.8% R1 blocker rate, 57.7% post-merge Kilo comments, 15-25% avoidable waste)
Outputs data/master_reconciled_audit.json and updates git_engineering_output.json with exact PR #200 diff.
"""
import json
import os
import re
import subprocess
from collections import defaultdict

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
DATA_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")

PR200_V2_PARENT = "ebe5a19829217846b54e241fce92bb020f78eec1"
PR200_MERGE_SHA = "5e4f62595bdf04c43f61c4e7a4ee0cd289ff9756"


def classify_file(path):
    p = path.replace("\\", "/")
    base = os.path.basename(p)
    ext = os.path.splitext(base)[1].lower()
    if base in ("pnpm-lock.yaml", "package-lock.json", "yarn.lock") or p.endswith(".lock"):
        return "lockfile"
    if "/_generated/" in p or base == "next-env.d.ts" or p.startswith("packages/convex/_generated/"):
        return "generated"
    if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".svg", ".pdf", ".pptx", ".mp4", ".woff", ".woff2", ".ttf", ".zip"):
        return "asset"
    if p.startswith("docs/mockups/"):
        return "mockup"
    if p.startswith("docs/") or p.startswith(".agents/") or p.startswith("deliverables/") or p.startswith("00_Notes/") or ext == ".md":
        return "documentation"
    if "__tests__" in p or ".test." in base or ".spec." in base or p.startswith("e2e/") or p.startswith("scripts/qa") or "/qa/" in p:
        return "test"
    if base in ("package.json", "tsconfig.json", "turbo.json", "eslint.config.mjs", ".eslintrc.json", "next.config.mjs", "next.config.ts", "next.config.js", "tailwind.config.ts", "tailwind.config.js", "postcss.config.mjs", "vitest.config.ts", "vitest.config.mjs", "playwright.config.js", "convex.json") or p.startswith(".github/") or p.startswith("scripts/") or base.startswith(".env"):
        return "config_tooling"
    if p.startswith("apps/") or p.startswith("packages/"):
        return "app_source"
    return "other"


def exact_pr200_diff():
    out = subprocess.check_output(
        ["git", "diff", "--numstat", "--diff-filter=ACDMRT", f"{PR200_V2_PARENT}..{PR200_MERGE_SHA}"],
        cwd=REPO_ROOT, text=True
    )
    by_cat = defaultdict(lambda: {"files": 0, "add": 0, "del": 0, "net": 0})
    tot_files = tot_add = tot_del = 0
    for l in out.splitlines():
        if not l.strip():
            continue
        parts = l.split("\t")
        if len(parts) != 3:
            continue
        a_s, d_s, fpath = parts
        clean_path = re.sub(r"\{[^{}]*=>\s*([^{}]*)\}", r"\1", fpath) if "=>" in fpath else fpath
        if "=>" in clean_path:
            clean_path = clean_path.split("=>")[-1].strip()
        add = 0 if a_s == "-" else int(a_s)
        dele = 0 if d_s == "-" else int(d_s)
        cat = classify_file(clean_path)
        c = by_cat[cat]
        c["files"] += 1
        c["add"] += add
        c["del"] += dele
        c["net"] += add - dele
        tot_files += 1
        tot_add += add
        tot_del += dele
    return {
        "range": f"{PR200_V2_PARENT[:8]}..{PR200_MERGE_SHA[:8]}",
        "total_files": tot_files,
        "total_add": tot_add,
        "total_del": tot_del,
        "total_net": tot_add - tot_del,
        "by_category": dict(by_cat),
    }


def main():
    git_path = os.path.join(DATA_DIR, "git_engineering_output.json")
    git = json.load(open(git_path))
    pr200_exact = exact_pr200_diff()
    git["net_diff_pr200_exact_only"] = pr200_exact
    # Replace net_diff_master_reconciled_pr200 with exact PR #200 diff (and preserve old range under legacy key for auditability)
    git["net_diff_baseline_to_pr200_merge"] = git["net_diff_master_reconciled_pr200"]
    git["net_diff_master_reconciled_pr200"] = pr200_exact
    json.dump(git, open(git_path, "w"), indent=2)

    tok = json.load(open(os.path.join(DATA_DIR, "token_accounting_summary.json")))
    tl = json.load(open(os.path.join(DATA_DIR, "timeline_concurrency_summary.json")))
    econ = json.load(open(os.path.join(DATA_DIR, "economics_and_monte_carlo.json")))
    struct = json.load(open(os.path.join(DATA_DIR, "codebase_structure_diff.json")))
    deep = json.load(open(os.path.join(DATA_DIR, "agent_tree_and_deep_metrics.json")))
    tak = json.load(open(os.path.join(DATA_DIR, "takomi_conversations_summary.json")))

    # Reconciled 13-category human classification from Specialist 1 (100% exhaustive inspection of all 702 records)
    human_reconciled = {
        "frozen_records": 702,
        "unique_human_messages": 687,
        "duplicate_import_rows": 10,
        "non_human_relay_rows": 5,
        "unique_threads_with_human_msgs": 35,
        "pure_human_words_frozen": 54742,
        "pure_human_words_dedup": 52819,
        "inline_citation_comment_words_recovered": 7995,
        "categories": [
            {"category": "Design direction", "msgs": 157, "pct_msgs": 22.4, "words": 22692, "pct_words": 41.5, "group": "Productive"},
            {"category": "Agent management", "msgs": 125, "pct_msgs": 17.8, "words": 4373, "pct_words": 8.0, "group": "Overhead"},
            {"category": "Business logic", "msgs": 81, "pct_msgs": 11.5, "words": 7850, "pct_words": 14.3, "group": "Productive"},
            {"category": "Environment troubleshooting", "msgs": 62, "pct_msgs": 8.8, "words": 1417, "pct_words": 2.6, "group": "Overhead"},
            {"category": "Architecture", "msgs": 45, "pct_msgs": 6.4, "words": 2757, "pct_words": 5.0, "group": "Productive"},
            {"category": "Debugging", "msgs": 41, "pct_msgs": 5.8, "words": 4121, "pct_words": 7.5, "group": "Productive"},
            {"category": "Quality assurance", "msgs": 41, "pct_msgs": 5.8, "words": 3232, "pct_words": 5.9, "group": "Productive"},
            {"category": "Administrative overhead", "msgs": 36, "pct_msgs": 5.1, "words": 2268, "pct_words": 4.1, "group": "Overhead"},
            {"category": "Code review", "msgs": 32, "pct_msgs": 4.6, "words": 769, "pct_words": 1.4, "group": "Productive"},
            {"category": "Permission management", "msgs": 31, "pct_msgs": 4.4, "words": 672, "pct_words": 1.2, "group": "Overhead"},
            {"category": "Product vision", "msgs": 23, "pct_msgs": 3.3, "words": 3513, "pct_words": 6.4, "group": "Productive"},
            {"category": "Repeated explanation", "msgs": 17, "pct_msgs": 2.4, "words": 1015, "pct_words": 1.9, "group": "Overhead"},
            {"category": "Other", "msgs": 11, "pct_msgs": 1.6, "words": 63, "pct_words": 0.1, "group": "Overhead"},
        ],
        "productive_msgs": 420,
        "productive_msgs_pct_frozen": 59.8,
        "productive_msgs_pct_dedup": 61.1,
        "productive_words": 44934,
        "productive_words_pct_frozen": 82.1,
        "productive_words_pct_dedup": 85.1,
        "overhead_msgs_frozen": 282,
        "overhead_msgs_dedup": 267,
        "behavioral_counts": {
            "initial_assignments": 36,
            "follow_ups": 666,
            "approvals": 130,
            "corrections": 115,
            "clarifications": 121,
            "rejected_implementations": 50,
            "rejected_implementations_dedup": 47,
            "design_changes": 96,
            "edge_cases_introduced": 37,
            "post_impl_requirements": 35,
            "repeated_instructions_total": 71,
            "repeated_instructions_substantive": 30,
            "mechanical_continue_nudges": 41,
            "blocked_agent_interventions": 69,
            "agent_confusion_resolutions": 36,
            "disagreements_with_agents": 54,
            "agent_successfully_challenged_john": 15,
            "unnecessary_permission_or_secret_prompts": 10,
            "agent_restarts_or_redirects": 38,
            "context_handoffs": 49,
            "meaningful_product_decisions_est": 52,
        },
    }

    # Reconciled 21-module feature readiness distribution (Specialist 2)
    feature_modules = [
        {"id": "M01", "name": "First Bell Design System, @school/ui & Shell", "prs": 18, "stage": 5, "stage_label": "Automatically tested", "master": "14/18", "pilot": "18/18", "effort_mid": 260},
        {"id": "M02", "name": "Immutable Kobo Finance Ledger & Payment Integrity", "prs": 6, "stage": 5, "stage_label": "Automatically tested", "master": "6/6", "pilot": "6/6", "effort_mid": 130},
        {"id": "M03", "name": "Billing, Multi-Class Runs, One-Offs, Waivers & Sponsors", "prs": 14, "stage": 5, "stage_label": "Automatically tested", "master": "10/14", "pilot": "14/14", "effort_mid": 300},
        {"id": "M04", "name": "Collections Boss View, Paging & Oldest-First Checkout", "prs": 9, "stage": 5, "stage_label": "Automatically tested", "master": "9/9 (flag OFF)", "pilot": "9/9", "effort_mid": 175},
        {"id": "M05", "name": "Mode B Split Billing, Paystack Subaccounts & Settlement Sync", "prs": 11, "stage": 5, "stage_label": "Automatically tested", "master": "10/11", "pilot": "11/11", "effort_mid": 260},
        {"id": "M06", "name": "Billing Emails, Notice Reviews & Guardian Preferences", "prs": 2, "stage": 5, "stage_label": "Automatically tested", "master": "1/2", "pilot": "2/2", "effort_mid": 82},
        {"id": "M07", "name": "Gate Attendance, Offline IndexedDB Replay & Clearance", "prs": 4, "stage": 5, "stage_label": "Automatically tested", "master": "4/4 (flag OFF)", "pilot": "4/4", "effort_mid": 165},
        {"id": "M08", "name": "Admissions Seat Capacity, Waitlists & Forecasting", "prs": 4, "stage": 5, "stage_label": "Automatically tested", "master": "4/4 (flag OFF)", "pilot": "4/4", "effort_mid": 95},
        {"id": "M09", "name": "Monday Ops: Timetables, Staff Attendance & Auto-Cover", "prs": 4, "stage": 5, "stage_label": "Automatically tested", "master": "4/4 (flag OFF)", "pilot": "4/4", "effort_mid": 152},
        {"id": "M10", "name": "Agent Control Pilot (Class Cover HTTP API #151)", "prs": 2, "stage": 5, "stage_label": "Automatically tested", "master": "2/2 (flag OFF)", "pilot": "2/2", "effort_mid": 90},
        {"id": "M11", "name": "Operating Costs (OpEx), Maintenance/Vendors & Payroll", "prs": 2, "stage": 5, "stage_label": "Automatically tested", "master": "2/2 (flag OFF)", "pilot": "2/2", "effort_mid": 140},
        {"id": "M12", "name": "Result Opens, Reminders, Bulk Cert, Signatures & Midterm CA", "prs": 11, "stage": 5, "stage_label": "Automatically tested", "master": "11/11", "pilot": "11/11", "effort_mid": 190},
        {"id": "M13", "name": "Admin Search, Home Pulse, 360 Profiles & Student Editor", "prs": 6, "stage": 5, "stage_label": "Automatically tested", "master": "4/6", "pilot": "6/6", "effort_mid": 165},
        {"id": "M14", "name": "Module Feature Flags, Governance & Security Hardening", "prs": 6, "stage": 5, "stage_label": "Automatically tested", "master": "6/6", "pilot": "6/6", "effort_mid": 120},
        {"id": "M15", "name": "Staff Permissions Redesign & Multi-Branch Scoping", "prs": 5, "stage": 5, "stage_label": "Automatically tested", "master": "5/5", "pilot": "5/5", "effort_mid": 130},
        {"id": "M16", "name": "Forest & Cream apps/www Rebuild & Invoice Handoff", "prs": 6, "stage": 6, "stage_label": "Browser verified", "master": "6/6 (#241 live)", "pilot": "6/6", "effort_mid": 142},
        {"id": "M17", "name": "Tenant Favicons & Printable Billing Document Refresh", "prs": 2, "stage": 5, "stage_label": "Automatically tested", "master": "1/2", "pilot": "2/2", "effort_mid": 60},
        {"id": "M18", "name": "Convex Query/Payload Slimming & Persistent Shell Cache", "prs": 3, "stage": 5, "stage_label": "Automatically tested", "master": "2/3", "pilot": "3/3", "effort_mid": 78},
        {"id": "M19", "name": "QA Evidence Harness, Click-Ripple GIFs & Test Pruning", "prs": 10, "stage": 6, "stage_label": "Browser verified", "master": "9/10", "pilot": "10/10", "effort_mid": 108},
        {"id": "M20", "name": "On-Demand Vercel Deploy Pipeline & Build Fixes", "prs": 11, "stage": 7, "stage_label": "Integration verified", "master": "11/11", "pilot": "11/11", "effort_mid": 90},
        {"id": "M21", "name": "Release Promotion & Branch Sync Train", "prs": 31, "stage": 8, "stage_label": "Release Ops / Pilot Sync", "master": "7 master PRs", "pilot": "14 pilot / 10 prev", "effort_mid": 75},
    ]

    # Reconciled local review & defect summary (Specialist 5)
    reviews_defects_reconciled = {
        "local_review_threads_raw_csv": 117,
        "local_review_threads_genuine": 103,
        "code_review_passes": 87,
        "distinct_review_targets": 38,
        "round1_blocker_or_changes_count": 33,
        "round1_blocker_or_changes_pct": 86.8,
        "round1_clean_pass_count": 5,
        "round1_clean_pass_pct": 13.2,
        "dedicated_audits_count": 11,
        "architecture_council_threads": 5,
        "kilo_density_local_reviewed_per_kloc": 0.91,
        "kilo_density_unreviewed_per_kloc": 1.90,
        "kilo_density_reduction_pct": 52.1,
        "kilo_inline_comments_total": 227,
        "kilo_inline_on_under_5min_pr": 131,
        "kilo_inline_on_under_5min_pct": 57.7,
        "median_pr_cycle_minutes": 4.8,
        "prs_merged_under_5min_pct": 50.9,
        "pr_taxonomy_128_eng": {
            "core_feature_redesign_perf_qa": 80,
            "avoidable_mistakes_regressions": 19,
            "legitimate_product_iteration": 16,
            "env_build_tooling_fixes": 10,
            "test_churn_pruning": 3,
            "release_branch_promotions": 39,
        },
        "avoidable_token_waste_pct_range": [14.8, 25.4],
        "avoidable_token_waste_pct_mid": 20.1,
        "avoidable_token_waste_usd_range": [264, 454],
        "avoidable_token_waste_usd_mid": 360,
        "pure_v2_app_source_rewrite_rate_pct": 13.3,
    }

    master = {
        "audit_metadata": {
            "audit_date_wat": "2026-12-21",
            "timezone": "Africa/Lagos (WAT, UTC+1)",
            "v2_kickoff_meeting_wat": "2026-11-28T15:02:00+01:00",
            "v2_first_ai_planning_wat": "2026-11-29T00:56:34+01:00",
            "v2_first_commit_wat": "2026-11-29T16:02:05+01:00",
            "v2_last_release_wat": "2026-12-21T15:42:34+01:00",
            "baseline_sha": "6a0cc73415152e7e2289b67ac693a9e2411ad972",
            "v2_tip_sha": "9be35e008d2748286f511b9068e429c23c7f50ce",
        },
        "git_reconciled": {
            "pr200_exact_delta": pr200_exact,
            "total_baseline_to_v2_net": git["net_diff_total_baseline_to_v2"],
            "gross_true_v2": git["gross_true_v2"],
            "pure_v2_surviving_net_lines": git["net_diff_total_baseline_to_v2"]["total_net"] - pr200_exact["total_net"],
            "commit_counts": git["commit_counts"],
        },
        "structure_delta": struct["delta"],
        "tokens": tok,
        "timeline": tl,
        "economics": econ,
        "deep_metrics": deep,
        "takomi_summary": tak,
        "human_reconciled": human_reconciled,
        "feature_modules": feature_modules,
        "reviews_defects_reconciled": reviews_defects_reconciled,
        "doop_design": {
            "canvas_id": "yDCUiwC-AF",
            "canvas_name": "Melo Design",
            "pages": 57,
            "frames": 1473,
            "date_range_wat": "2026-12-03 to 2026-12-16",
            "dark_mode_unmigrated_files": {"admin": 34, "teacher": 28, "platform": 7, "portal": 5},
        },
    }

    with open(os.path.join(DATA_DIR, "master_reconciled_audit.json"), "w") as f:
        json.dump(master, f, indent=2)

    print("=== MASTER RECONCILIATION COMPLETE ===")
    print("PR #200 Exact Delta:", pr200_exact["total_add"], "/", pr200_exact["total_del"], "net:", pr200_exact["total_net"], "files:", pr200_exact["total_files"])
    print("Pure V2 Surviving Net Lines:", master["git_reconciled"]["pure_v2_surviving_net_lines"])
    print("Total PRs in 21 modules:", sum(m["prs"] for m in feature_modules))
    print("Total Human Msgs in 13 cats:", sum(c["msgs"] for c in human_reconciled["categories"]))


if __name__ == "__main__":
    main()
