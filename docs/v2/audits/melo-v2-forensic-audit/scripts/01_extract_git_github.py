#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 01: Git History, Codebase Structure & GitHub PR/Issue Extraction
Read-only against git repo and GitHub API. Outputs frozen datasets to ../data/.
"""
import json
import os
import re
import subprocess
import csv
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
os.makedirs(OUT_DIR, exist_ok=True)

WAT = timezone(timedelta(hours=1))
BASELINE_SHA = "6a0cc73415152e7e2289b67ac693a9e2411ad972"  # Parent of first V2 commit 7d5624f8
FIRST_V2_SHA = "7d5624f8b9c5eb868bb6f31ff57f7145145f1af5"
V2_TIP_REF = "origin/v2"
PR200_MERGE_SHA = "5e4f62595bdf04c43f61c4e7a4ee0cd289ff9756"
PR200_MASTER_PARENT = "7eb1f75fa5487126ca879833aa67becfc5baca5e"
PR200_V2_PARENT = "ebe5a19829217846b54e241fce92bb020f78eec1"


def run(cmd, cwd=REPO_ROOT):
    res = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Command failed ({res.returncode}): {' '.join(cmd)}\n{res.stderr[:500]}")
    return res.stdout


def to_wat(iso_str):
    if not iso_str:
        return None
    dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
    return dt.astimezone(WAT)


def classify_file(path):
    p = path.replace("\\", "/")
    base = os.path.basename(p)
    ext = os.path.splitext(base)[1].lower()

    if base in ("pnpm-lock.yaml", "package-lock.json", "yarn.lock") or p.endswith(".lock"):
        return "lockfile", "lockfile"
    if "/_generated/" in p or base == "next-env.d.ts" or p.startswith("packages/convex/_generated/"):
        return "generated", "generated"
    if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".svg", ".pdf", ".pptx", ".mp4", ".woff", ".woff2", ".ttf", ".zip"):
        return "asset", "binary_or_media"
    if p.startswith("docs/mockups/"):
        return "mockup", "mockup_html"
    if p.startswith("docs/") or p.startswith(".agents/") or p.startswith("deliverables/") or p.startswith("00_Notes/") or ext == ".md":
        return "documentation", "docs"
    if (
        "__tests__" in p
        or ".test." in base
        or ".spec." in base
        or p.startswith("e2e/")
        or p.startswith("scripts/qa")
        or "/qa/" in p
    ):
        return "test", get_area(p)
    if (
        base in ("package.json", "tsconfig.json", "turbo.json", "eslint.config.mjs", ".eslintrc.json", "next.config.mjs", "next.config.ts", "next.config.js", "tailwind.config.ts", "tailwind.config.js", "postcss.config.mjs", "vitest.config.ts", "vitest.config.mjs", "playwright.config.js", "convex.json")
        or p.startswith(".github/")
        or p.startswith("scripts/")
        or base.startswith(".env")
    ):
        return "config_tooling", get_area(p)
    if p.startswith("apps/") or p.startswith("packages/"):
        return "app_source", get_area(p)
    return "other", get_area(p)


def get_area(path):
    parts = path.split("/")
    if len(parts) >= 2 and parts[0] in ("apps", "packages"):
        return f"{parts[0]}/{parts[1]}"
    if parts:
        return parts[0]
    return "root"


def get_lang(path):
    ext = os.path.splitext(path)[1].lower()
    mapping = {
        ".ts": "TypeScript",
        ".tsx": "TSX (React)",
        ".js": "JavaScript",
        ".jsx": "JSX",
        ".mjs": "JavaScript (ESM)",
        ".cjs": "JavaScript (CJS)",
        ".css": "CSS",
        ".html": "HTML",
        ".json": "JSON",
        ".md": "Markdown",
        ".yml": "YAML",
        ".yaml": "YAML",
        ".py": "Python",
        ".sh": "Shell",
    }
    return mapping.get(ext, ext or "none")


def extract_git_commits():
    v2_tip = run(["git", "rev-parse", V2_TIP_REF]).strip()
    master_tip = run(["git", "rev-parse", "origin/master"]).strip()
    preview_tip = run(["git", "rev-parse", "origin/preview"]).strip()
    pilot_tip = run(["git", "rev-parse", "origin/pilot"]).strip()

    # Identify exact commits brought in solely via PR #200 master reconciliation
    # Those are reachable from PR200_MASTER_PARENT, not from PR200_V2_PARENT, and not from BASELINE_SHA
    reconciled_shas = set(
        run(["git", "rev-list", f"{PR200_V2_PARENT}..{PR200_MASTER_PARENT}"]).splitlines()
    )

    # All commits in BASELINE_SHA..origin/v2
    raw = run([
        "git", "log", f"{BASELINE_SHA}..{V2_TIP_REF}", "--reverse",
        "--format=COMMIT_START%n%H%n%P%n%aI%n%cI%n%an%n%ae%n%s",
        "--numstat"
    ])

    commits = []
    blocks = raw.split("COMMIT_START\n")
    for blk in blocks:
        if not blk.strip():
            continue
        lines = blk.splitlines()
        sha = lines[0].strip()
        parents = lines[1].strip().split() if lines[1].strip() else []
        author_date = lines[2].strip()
        commit_date = lines[3].strip()
        author_name = lines[4].strip()
        author_email = lines[5].strip()
        subject = lines[6].strip()

        files = []
        for l in lines[7:]:
            if not l.strip():
                continue
            parts = l.split("\t")
            if len(parts) == 3:
                a_s, d_s, fpath = parts
                is_bin = (a_s == "-" or d_s == "-")
                add = 0 if is_bin else int(a_s)
                dele = 0 if is_bin else int(d_s)
                cat, area = classify_file(fpath)
                files.append({
                    "path": fpath,
                    "add": add,
                    "del": dele,
                    "binary": is_bin,
                    "category": cat,
                    "area": area,
                    "lang": get_lang(fpath),
                })

        is_merge = len(parents) > 1
        is_reconciled_v1 = sha in reconciled_shas or sha == PR200_MERGE_SHA
        is_revert = bool(re.search(r"\brevert\b", subject, re.I))
        pr_match = re.search(r"\(#(\d+)\)", subject)
        pr_num = int(pr_match.group(1)) if pr_match else None
        wat_dt = to_wat(author_date)

        commits.append({
            "sha": sha,
            "short_sha": sha[:8],
            "parents": parents,
            "is_merge": is_merge,
            "is_reconciled_v1_master": is_reconciled_v1,
            "is_revert": is_revert,
            "pr_number": pr_num,
            "author_date": author_date,
            "commit_date": commit_date,
            "wat_date": wat_dt.strftime("%Y-%m-%d") if wat_dt else None,
            "wat_hour": wat_dt.hour if wat_dt else None,
            "author_name": author_name,
            "author_email": author_email,
            "subject": subject,
            "files_count": len(files),
            "gross_add": sum(f["add"] for f in files),
            "gross_del": sum(f["del"] for f in files),
            "files": files,
        })

    # Compute exact net surviving diff:
    # 1) Total baseline..origin/v2 (includes PR #200 reconciled master commits)
    # 2) Pure V2 net diff: merge-base(PR200_MASTER_PARENT, origin/v2) vs origin/v2 PLUS 7d5624f8..ebe5a198
    # Even cleaner: git diff --numstat BASELINE_SHA..V2_TIP_REF gives total net change on v2 since baseline;
    # and git diff --numstat BASELINE_SHA..PR200_MASTER_PARENT gives the exact master-reconciled delta!
    def parse_diff_numstat(rev_a, rev_b):
        out = run(["git", "diff", "--numstat", "--diff-filter=ACDMRT", f"{rev_a}..{rev_b}"])
        status_out = run(["git", "diff", "--name-status", f"{rev_a}..{rev_b}"])
        statuses = {}
        for l in status_out.splitlines():
            if not l.strip():
                continue
            p = l.split("\t")
            st = p[0][0]
            fpath = p[-1]
            statuses[fpath] = st

        rows = []
        for l in out.splitlines():
            if not l.strip():
                continue
            parts = l.split("\t")
            if len(parts) != 3:
                continue
            a_s, d_s, fpath = parts
            # handle rename notation {old => new}
            clean_path = fpath
            if "=>" in fpath:
                m = re.sub(r"\{[^{}]*=>\s*([^{}]*)\}", r"\1", fpath)
                clean_path = m.split("=>")[-1].strip() if "=>" in m else m
            is_bin = (a_s == "-" or d_s == "-")
            add = 0 if is_bin else int(a_s)
            dele = 0 if is_bin else int(d_s)
            cat, area = classify_file(clean_path)
            rows.append({
                "path": clean_path,
                "status": statuses.get(clean_path, "M"),
                "add": add,
                "del": dele,
                "net": add - dele,
                "binary": is_bin,
                "category": cat,
                "area": area,
                "lang": get_lang(clean_path),
            })
        return rows

    total_net_diff = parse_diff_numstat(BASELINE_SHA, V2_TIP_REF)
    master_reconciled_diff = parse_diff_numstat(BASELINE_SHA, PR200_MASTER_PARENT)
    post_pr200_net_diff = parse_diff_numstat(PR200_MERGE_SHA, V2_TIP_REF)
    pre_pr200_v2_diff = parse_diff_numstat(BASELINE_SHA, PR200_V2_PARENT)

    # Aggregate gross churn from TRUE V2 commits (excluding merge commits and excluding reconciled V1 master commits)
    # Note: because GitHub squash-merges PRs onto v2, first-parent non-merge commits OR non-merge commits?
    # Let's check both! First-parent commits on v2 after PR #200 are squash commits (1 parent), while PR #183/#186 etc. might be regular commits.
    first_parent_shas = set(run(["git", "rev-list", "--first-parent", f"{BASELINE_SHA}..{V2_TIP_REF}"]).splitlines())

    def summarize_files(file_rows):
        by_cat = defaultdict(lambda: {"files": 0, "added_files": 0, "modified_files": 0, "deleted_files": 0, "add": 0, "del": 0, "net": 0})
        by_area = defaultdict(lambda: {"files": 0, "add": 0, "del": 0, "net": 0})
        by_lang = defaultdict(lambda: {"files": 0, "add": 0, "del": 0, "net": 0})
        for r in file_rows:
            c = by_cat[r["category"]]
            c["files"] += 1
            st = r.get("status", "M")
            if st == "A": c["added_files"] += 1
            elif st == "D": c["deleted_files"] += 1
            else: c["modified_files"] += 1
            c["add"] += r["add"]
            c["del"] += r["del"]
            c["net"] += r["add"] - r["del"]

            a = by_area[r["area"]]
            a["files"] += 1
            a["add"] += r["add"]
            a["del"] += r["del"]
            a["net"] += r["add"] - r["del"]

            lg = by_lang[r["lang"]]
            lg["files"] += 1
            lg["add"] += r["add"]
            lg["del"] += r["del"]
            lg["net"] += r["add"] - r["del"]
        return {
            "total_files": len(file_rows),
            "files_added": sum(1 for r in file_rows if r.get("status") == "A"),
            "files_modified": sum(1 for r in file_rows if r.get("status") not in ("A", "D")),
            "files_deleted": sum(1 for r in file_rows if r.get("status") == "D"),
            "total_add": sum(r["add"] for r in file_rows),
            "total_del": sum(r["del"] for r in file_rows),
            "total_net": sum(r["add"] - r["del"] for r in file_rows),
            "by_category": dict(by_cat),
            "by_area": dict(by_area),
            "by_lang": dict(by_lang),
        }

    # Gross V2 commit stats (all non-merge, non-reconciled-V1 commits on baseline..origin/v2)
    true_v2_commits = [c for c in commits if not c["is_merge"] and not c["is_reconciled_v1_master"]]
    reconciled_v1_commits = [c for c in commits if not c["is_merge"] and c["is_reconciled_v1_master"]]
    merge_commits = [c for c in commits if c["is_merge"]]

    gross_by_cat = defaultdict(lambda: {"touches": 0, "add": 0, "del": 0})
    gross_by_area = defaultdict(lambda: {"touches": 0, "add": 0, "del": 0})
    gross_by_day = defaultdict(lambda: {"commits": 0, "add": 0, "del": 0, "app_source_add": 0, "app_source_del": 0, "test_add": 0, "test_del": 0, "doc_add": 0})
    file_touch_counts = Counter()

    for c in true_v2_commits:
        day = gross_by_day[c["wat_date"]]
        day["commits"] += 1
        for f in c["files"]:
            file_touch_counts[f["path"]] += 1
            gc = gross_by_cat[f["category"]]
            gc["touches"] += 1
            gc["add"] += f["add"]
            gc["del"] += f["del"]

            ga = gross_by_area[f["area"]]
            ga["touches"] += 1
            ga["add"] += f["add"]
            ga["del"] += f["del"]

            day["add"] += f["add"]
            day["del"] += f["del"]
            if f["category"] == "app_source":
                day["app_source_add"] += f["add"]
                day["app_source_del"] += f["del"]
            elif f["category"] == "test":
                day["test_add"] += f["add"]
                day["test_del"] += f["del"]
            elif f["category"] == "documentation":
                day["doc_add"] += f["add"]

    # Check unmerged V2 local/remote branches
    unmerged_branches = []
    b_out = run(["git", "for-each-ref", "--format=%(refname:short)|%(objectname)|%(committerdate:iso-strict)|%(subject)", "refs/heads/", "refs/remotes/origin/"])
    for l in b_out.splitlines():
        if not l.strip():
            continue
        ref, sha, cdate, subj = l.split("|", 3)
        if "v2" not in ref.lower() and "first-bell" not in ref.lower() and "pilot" not in ref.lower():
            continue
        if ref in ("origin/v2", "v2", "origin/preview", "origin/pilot"):
            continue
        ahead = int(run(["git", "rev-list", "--count", f"{V2_TIP_REF}..{sha}"]).strip())
        if ahead > 0:
            unmerged_branches.append({
                "ref": ref,
                "sha": sha[:8],
                "date": cdate,
                "ahead_of_v2": ahead,
                "subject": subj,
            })

    return {
        "refs": {
            "baseline_sha": BASELINE_SHA,
            "first_v2_sha": FIRST_V2_SHA,
            "v2_tip_sha": v2_tip,
            "master_tip_sha": master_tip,
            "preview_tip_sha": preview_tip,
            "pilot_tip_sha": pilot_tip,
            "pr200_merge_sha": PR200_MERGE_SHA,
        },
        "commit_counts": {
            "total_commits_baseline_to_v2": len(commits),
            "first_parent_commits": len(first_parent_shas),
            "true_v2_non_merge_commits": len(true_v2_commits),
            "reconciled_v1_master_commits": len(reconciled_v1_commits),
            "merge_commits": len(merge_commits),
            "revert_commits": sum(1 for c in true_v2_commits if c["is_revert"]),
        },
        "gross_true_v2": {
            "total_add": sum(c["gross_add"] for c in true_v2_commits),
            "total_del": sum(c["gross_del"] for c in true_v2_commits),
            "by_category": dict(gross_by_cat),
            "by_area": dict(gross_by_area),
            "by_day_wat": dict(sorted(gross_by_day.items())),
            "top_churned_files": file_touch_counts.most_common(40),
        },
        "net_diff_total_baseline_to_v2": summarize_files(total_net_diff),
        "net_diff_master_reconciled_pr200": summarize_files(master_reconciled_diff),
        "net_diff_pre_pr200_v2_only": summarize_files(pre_pr200_v2_diff),
        "net_diff_post_pr200_v2_only": summarize_files(post_pr200_net_diff),
        "unmerged_v2_branches": unmerged_branches,
        "commits_list": [
            {k: v for k, v in c.items() if k != "files"}
            for c in commits
        ],
    }


def extract_codebase_structure(ref):
    """Inspect structural artifacts at a given git ref (read-only via git ls-tree / git show)."""
    files = run(["git", "ls-tree", "-r", "--name-only", ref]).splitlines()

    apps = Counter()
    routes_by_app = defaultdict(list)
    components_by_app = defaultdict(int)
    tests_by_area = Counter()
    convex_files = []
    docs_features = []

    for f in files:
        if f.startswith("apps/"):
            app = f.split("/")[1]
            apps[app] += 1
            if re.search(r"/(page|route)\.(tsx|ts|jsx|js)$", f):
                routes_by_app[app].append(f)
            if f.endswith(".tsx") and ("__tests__" not in f) and (".test." not in f):
                components_by_app[app] += 1
        if f.startswith("packages/convex/") and f.endswith(".ts") and "/_generated/" not in f and "__tests__" not in f and ".test." not in f:
            convex_files.append(f)
        if "__tests__" in f or ".test." in f or ".spec." in f or f.startswith("e2e/"):
            tests_by_area[get_area(f)] += 1
        if f.startswith("docs/features/") and f.endswith(".md"):
            docs_features.append(f)

    # Parse ALL Convex schema files (schema.ts + packages/convex/schema/*.ts) for tables and indexes
    schema_tables = []
    schema_indexes = 0
    schema_search_indexes = 0
    schema_vector_indexes = 0
    schema_modules = {}
    for cf in convex_files:
        if cf == "packages/convex/schema.ts" or cf.startswith("packages/convex/schema/"):
            schema_txt = run(["git", "show", f"{ref}:{cf}"])
            if "defineTable" in schema_txt:
                ts = re.findall(r"^\s*([a-zA-Z0-9_]+)\s*:\s*defineTable\s*\(", schema_txt, re.M)
                schema_tables.extend(ts)
                schema_modules[cf] = ts
                schema_indexes += len(re.findall(r"\.index\s*\(", schema_txt))
                schema_search_indexes += len(re.findall(r"\.searchIndex\s*\(", schema_txt))
                schema_vector_indexes += len(re.findall(r"\.vectorIndex\s*\(", schema_txt))
    schema_tables = sorted(set(schema_tables))

    # Count Convex exported functions across packages/convex/functions/**/*.ts
    convex_exports = Counter()
    cron_jobs = 0
    http_routes = 0
    for cf in convex_files:
        txt = run(["git", "show", f"{ref}:{cf}"])
        for fn_type in ["query", "mutation", "action", "internalQuery", "internalMutation", "internalAction", "httpAction"]:
            cnt = len(re.findall(rf"export\s+const\s+\w+\s*=\s*{fn_type}\s*\(", txt))
            convex_exports[fn_type] += cnt
        if cf.endswith("crons.ts"):
            cron_jobs += len(re.findall(r"crons\.(interval|cron|hourly|daily|weekly|monthly)\s*\(", txt))
        if cf.endswith("http.ts"):
            http_routes += len(re.findall(r"http\.route\s*\(", txt))

    # Count packages/ui files
    ui_pkg_files = [f for f in files if f.startswith("packages/ui/")]
    shared_pkg_files = [f for f in files if f.startswith("packages/shared/")]

    return {
        "ref": ref,
        "total_tracked_files": len(files),
        "files_by_app": dict(apps),
        "routes_count_by_app": {k: len(v) for k, v in routes_by_app.items()},
        "routes_by_app": dict(routes_by_app),
        "tsx_components_by_app": dict(components_by_app),
        "test_files_by_area": dict(tests_by_area),
        "total_test_files": sum(tests_by_area.values()),
        "convex_source_files": len(convex_files),
        "convex_tables_count": len(schema_tables),
        "convex_tables": schema_tables,
        "convex_indexes": schema_indexes,
        "convex_search_indexes": schema_search_indexes,
        "convex_vector_indexes": schema_vector_indexes,
        "convex_exports": dict(convex_exports),
        "convex_cron_jobs": cron_jobs,
        "convex_http_routes": http_routes,
        "packages_ui_files": len(ui_pkg_files),
        "packages_shared_files": len(shared_pkg_files),
        "docs_features_count": len(docs_features),
        "docs_features": docs_features,
    }


def gh_api_paginate(endpoint):
    raw = run(["gh", "api", "--paginate", endpoint])
    items = []
    dec = json.JSONDecoder()
    s = raw.strip()
    idx = 0
    while idx < len(s):
        obj, end = dec.raw_decode(s, idx)
        if isinstance(obj, list):
            items.extend(obj)
        idx = end
        while idx < len(s) and s[idx].isspace():
            idx += 1
    return items


def extract_github_data():
    print("Fetching GitHub PRs (lightweight GraphQL)...")
    prs_raw = run([
        "gh", "pr", "list", "--state", "all", "--limit", "400",
        "--json", "number,title,state,baseRefName,headRefName,createdAt,updatedAt,mergedAt,closedAt,additions,deletions,changedFiles,author,labels,isDraft"
    ])
    prs = sorted(json.loads(prs_raw), key=lambda x: x["number"])

    print("Fetching GitHub Issues...")
    issues_raw = run([
        "gh", "issue", "list", "--state", "all", "--limit", "400",
        "--json", "number,title,state,createdAt,updatedAt,closedAt,author,labels"
    ])
    issues = sorted(json.loads(issues_raw), key=lambda x: x["number"])

    print("Fetching PR inline review comments (REST paginated, since 2026-11-28)...")
    try:
        review_comments = gh_api_paginate("repos/JStaRFilms/Melo_School_Management_System/pulls/comments?since=2026-11-28T00:00:00Z&per_page=100")
    except Exception as e:
        print(f"Warning: review comments fetch failed: {e}")
        review_comments = []

    print("Fetching PR/Issue general comments (REST paginated, since 2026-11-28)...")
    try:
        issue_comments = gh_api_paginate("repos/JStaRFilms/Melo_School_Management_System/issues/comments?since=2026-11-28T00:00:00Z&per_page=100")
    except Exception as e:
        print(f"Warning: issue comments fetch failed: {e}")
        issue_comments = []

    # Summarize inline review comments per PR
    rc_by_pr = defaultdict(lambda: {"total": 0, "kilo": 0, "human": 0, "other_bot": 0})
    for rc in review_comments:
        pr_url = rc.get("pull_request_url", "")
        m = re.search(r"/pulls/(\d+)$", pr_url)
        if not m:
            continue
        pnum = int(m.group(1))
        login = (rc.get("user") or {}).get("login", "")
        d = rc_by_pr[pnum]
        d["total"] += 1
        if "kilo" in login.lower():
            d["kilo"] += 1
        elif login.lower().endswith("[bot]") or "bot" in login.lower():
            d["other_bot"] += 1
        else:
            d["human"] += 1

    # Summarize issue/PR comments per PR/Issue number
    ic_by_num = defaultdict(lambda: {"total": 0, "kilo": 0, "vercel": 0, "human": 0})
    for ic in issue_comments:
        iurl = ic.get("issue_url", "")
        m = re.search(r"/issues/(\d+)$", iurl)
        if not m:
            continue
        num = int(m.group(1))
        login = (ic.get("user") or {}).get("login", "")
        d = ic_by_num[num]
        d["total"] += 1
        if "kilo" in login.lower():
            d["kilo"] += 1
        elif "vercel" in login.lower():
            d["vercel"] += 1
        elif not login.lower().endswith("[bot]"):
            d["human"] += 1

    # Enrich PRs
    enriched_prs = []
    for p in prs:
        num = p["number"]
        base = p.get("baseRefName", "")
        head = p.get("headRefName", "")
        title = p.get("title", "")
        created_wat = to_wat(p.get("createdAt"))
        merged_wat = to_wat(p.get("mergedAt"))

        # Classify V2 scope
        is_v2_direct = (
            base == "v2"
            or "v2" in head.lower()
            or "v2" in title.lower()
            or "first bell" in title.lower()
            or (num >= 200 and base in ("v2", "preview", "pilot", "master", "feat/v2-admin-calm-home"))
        )
        # Note: PR #6 was LessonKnowledgeHub_v2 in April 2026 (V1 era!)
        if p.get("createdAt", "") < "2026-11-28":
            is_v2_direct = False

        rc_stat = rc_by_pr.get(num, {"total": 0, "kilo": 0, "human": 0, "other_bot": 0})
        ic_stat = ic_by_num.get(num, {"total": 0, "kilo": 0, "vercel": 0, "human": 0})

        cycle_mins = None
        if created_wat and merged_wat:
            cycle_mins = round((merged_wat - created_wat).total_seconds() / 60.0, 2)

        enriched_prs.append({
            "number": num,
            "title": title,
            "state": p.get("state"),
            "isDraft": p.get("isDraft"),
            "baseRefName": base,
            "headRefName": head,
            "is_v2": is_v2_direct,
            "createdAt": p.get("createdAt"),
            "created_wat_date": created_wat.strftime("%Y-%m-%d") if created_wat else None,
            "mergedAt": p.get("mergedAt"),
            "merged_wat_date": merged_wat.strftime("%Y-%m-%d") if merged_wat else None,
            "cycle_minutes": cycle_mins,
            "additions": p.get("additions", 0),
            "deletions": p.get("deletions", 0),
            "changedFiles": p.get("changedFiles", 0),
            "author": (p.get("author") or {}).get("login"),
            "labels": [lb.get("name") for lb in (p.get("labels") or [])],
            "comment_count": ic_stat["total"],
            "kilo_comments": ic_stat["kilo"],
            "vercel_comments": ic_stat["vercel"],
            "human_comments": ic_stat["human"],
            "inline_review_comments": rc_stat["total"],
            "inline_kilo_comments": rc_stat["kilo"],
            "inline_human_comments": rc_stat["human"],
        })

    # Enrich Issues
    enriched_issues = []
    for iss in issues:
        created_wat = to_wat(iss.get("createdAt"))
        closed_wat = to_wat(iss.get("closedAt"))
        is_v2_era = (iss.get("createdAt", "") >= "2026-11-28T00:00:00Z") or (
            iss.get("closedAt") is not None and iss.get("closedAt") >= "2026-11-28T00:00:00Z"
        )
        ic_stat = ic_by_num.get(iss["number"], {"total": 0})
        enriched_issues.append({
            "number": iss["number"],
            "title": iss["title"],
            "state": iss["state"],
            "createdAt": iss["createdAt"],
            "created_wat_date": created_wat.strftime("%Y-%m-%d") if created_wat else None,
            "closedAt": iss.get("closedAt"),
            "closed_wat_date": closed_wat.strftime("%Y-%m-%d") if closed_wat else None,
            "is_v2_era": is_v2_era,
            "author": (iss.get("author") or {}).get("login"),
            "labels": [lb.get("name") for lb in (iss.get("labels") or [])],
            "comment_count": ic_stat["total"],
        })

    return enriched_prs, enriched_issues


def main():
    print("1/3 Extracting Git commit & diff metrics...")
    git_data = extract_git_commits()

    print("2/3 Extracting structural codebase comparison (baseline vs origin/v2)...")
    struct_baseline = extract_codebase_structure(BASELINE_SHA)
    struct_v2 = extract_codebase_structure(V2_TIP_REF)

    new_tables = sorted(set(struct_v2["convex_tables"]) - set(struct_baseline["convex_tables"]))
    removed_tables = sorted(set(struct_baseline["convex_tables"]) - set(struct_v2["convex_tables"]))
    new_routes = {
        app: sorted(set(struct_v2["routes_by_app"].get(app, [])) - set(struct_baseline["routes_by_app"].get(app, [])))
        for app in sorted(set(struct_v2["routes_by_app"]) | set(struct_baseline["routes_by_app"]))
    }
    new_docs = sorted(set(struct_v2["docs_features"]) - set(struct_baseline["docs_features"]))

    structure_diff = {
        "baseline": {k: v for k, v in struct_baseline.items() if k not in ("routes_by_app", "convex_tables", "docs_features")},
        "v2_tip": {k: v for k, v in struct_v2.items() if k not in ("routes_by_app", "convex_tables", "docs_features")},
        "delta": {
            "new_convex_tables_count": len(new_tables),
            "new_convex_tables": new_tables,
            "removed_convex_tables": removed_tables,
            "net_indexes": struct_v2["convex_indexes"] - struct_baseline["convex_indexes"],
            "net_convex_source_files": struct_v2["convex_source_files"] - struct_baseline["convex_source_files"],
            "net_convex_exports": {
                k: struct_v2["convex_exports"].get(k, 0) - struct_baseline["convex_exports"].get(k, 0)
                for k in sorted(set(struct_v2["convex_exports"]) | set(struct_baseline["convex_exports"]))
            },
            "net_cron_jobs": struct_v2["convex_cron_jobs"] - struct_baseline["convex_cron_jobs"],
            "net_http_routes": struct_v2["convex_http_routes"] - struct_baseline["convex_http_routes"],
            "net_packages_ui_files": struct_v2["packages_ui_files"] - struct_baseline["packages_ui_files"],
            "net_packages_shared_files": struct_v2["packages_shared_files"] - struct_baseline["packages_shared_files"],
            "net_test_files": struct_v2["total_test_files"] - struct_baseline["total_test_files"],
            "new_routes_by_app": {k: len(v) for k, v in new_routes.items()},
            "new_routes_list": new_routes,
            "new_docs_features": new_docs,
        },
    }

    print("3/3 Extracting GitHub PRs and Issues...")
    prs, issues = extract_github_data()

    # Save JSONs
    with open(os.path.join(OUT_DIR, "git_engineering_output.json"), "w") as f:
        json.dump(git_data, f, indent=2)
    with open(os.path.join(OUT_DIR, "codebase_structure_diff.json"), "w") as f:
        json.dump(structure_diff, f, indent=2)
    with open(os.path.join(OUT_DIR, "github_prs.json"), "w") as f:
        json.dump(prs, f, indent=2)
    with open(os.path.join(OUT_DIR, "github_issues.json"), "w") as f:
        json.dump(issues, f, indent=2)

    # Save CSVs for PRs and daily Git output
    v2_prs = [p for p in prs if p["is_v2"]]
    if v2_prs:
        with open(os.path.join(OUT_DIR, "github_v2_prs.csv"), "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=[k for k in v2_prs[0].keys() if k != "labels"])
            w.writeheader()
            for p in v2_prs:
                row = {k: v for k, v in p.items() if k != "labels"}
                w.writerow(row)

    with open(os.path.join(OUT_DIR, "git_daily_output.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["wat_date", "commits", "gross_add", "gross_del", "app_source_add", "app_source_del", "test_add", "test_del", "doc_add"])
        for d, st in git_data["gross_true_v2"]["by_day_wat"].items():
            w.writerow([d, st["commits"], st["add"], st["del"], st["app_source_add"], st["app_source_del"], st["test_add"], st["test_del"], st["doc_add"]])

    # Print summary
    print("\n=== SUMMARY ===")
    print("Commit counts:", git_data["commit_counts"])
    print("True V2 gross add/del:", git_data["gross_true_v2"]["total_add"], "/", git_data["gross_true_v2"]["total_del"])
    print("Total net diff baseline..v2 add/del/net:",
          git_data["net_diff_total_baseline_to_v2"]["total_add"],
          git_data["net_diff_total_baseline_to_v2"]["total_del"],
          git_data["net_diff_total_baseline_to_v2"]["total_net"])
    print("PR #200 master-reconciled add/del/net:",
          git_data["net_diff_master_reconciled_pr200"]["total_add"],
          git_data["net_diff_master_reconciled_pr200"]["total_del"],
          git_data["net_diff_master_reconciled_pr200"]["total_net"])
    print("New Convex tables:", structure_diff["delta"]["new_convex_tables_count"])
    print("Net Convex exports:", structure_diff["delta"]["net_convex_exports"])
    print("V2 PRs:", len(v2_prs), "| Merged:", sum(1 for p in v2_prs if p["state"] == "MERGED"))
    print("V2-era Issues:", sum(1 for i in issues if i["is_v2_era"]))


if __name__ == "__main__":
    main()
