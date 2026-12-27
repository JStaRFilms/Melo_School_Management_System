#!/usr/bin/env python3
"""
Melo V2 Bottleneck Audit — Script 01: Agent, Tool, Command, Compaction, Handoff & Model-by-Task Telemetry.
Read-only SQLite query against ~/.takomi-code/userdata/statev2.sqlite filtered strictly to the 305 V2 core threads.
Never logs secrets or student PII.
"""
import csv
import json
import os
import re
import sqlite3
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
PREV_DATA = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data")
os.makedirs(OUT_DIR, exist_ok=True)

DB_PATH = os.path.expanduser("~/.takomi-code/userdata/statev2.sqlite")
WAT = timezone(timedelta(hours=1))


def parse_iso(ts):
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except Exception:
        return None


def dur_sec(s, e):
    ds, de = parse_iso(s), parse_iso(e)
    if ds and de and de >= ds:
        val = (de - ds).total_seconds()
        if val <= 86400:
            return val
    return None


def normalize_repo_path(p):
    if not p or not isinstance(p, str):
        return None
    p = p.strip().strip('"').strip("'")
    # Strip worktree prefixes
    m = re.search(r"Melo_School_Management_System/(?:[^/]+/tmp/[^/]+/|tmp/[^/]+/|v2-foundation-[^/]+/|[^/]+/)?(apps/|packages/|docs/|\.agents/|\.github/|scripts/|AGENTS\.md|CLAUDE\.md|package\.json|turbo\.json|pnpm-workspace\.yaml|README\.md)(.*)$", p)
    if m:
        return (m.group(1) + m.group(2)).split(":")[0].split("#")[0]
    m2 = re.search(r"(?:^|/)(apps/|packages/|docs/|\.agents/|\.github/|scripts/)(.+)$", p)
    if m2:
        return (m2.group(1) + m2.group(2)).split(":")[0].split("#")[0]
    if "/skills/" in p and p.endswith("SKILL.md"):
        m3 = re.search(r"(skills/[^/]+(?:/[^/]+)?/SKILL\.md)$", p)
        if m3:
            return "global:" + m3.group(1)
    for base in ("AGENTS.md", "CLAUDE.md", "turbo.json", "package.json", "pnpm-workspace.yaml", "DEVIATIONS.md", "guidelines.md"):
        if p.endswith("/" + base) or p == base:
            return base
    return None


def classify_command(cmd):
    c = (cmd or "").strip()
    cl = c.lower()
    if not c:
        return "empty_or_setup"
    if "pnpm typecheck" in cl or "turbo typecheck" in cl or "tsc --noemit" in cl or "tsc -p" in cl:
        if "--filter" in cl or "tsc " in cl:
            return "typecheck_targeted"
        return "typecheck_full"
    if "pnpm build" in cl or "turbo build" in cl or "next build" in cl:
        if "--filter" in cl:
            return "build_targeted"
        return "build_full"
    if "pnpm lint" in cl or "turbo lint" in cl or "eslint" in cl:
        return "lint"
    if "vitest" in cl or "pnpm test" in cl or "node --test" in cl or "turbo test" in cl:
        return "unit_integration_test"
    if "playwright" in cl or "qa:roles" in cl or "qa:smoke" in cl or "qa:start" in cl or "qa:doctor" in cl or "qa:report" in cl or "qa:explore" in cl or "qa:workflow" in cl or "qa:feature" in cl or "qa:evidence" in cl or "qa:check" in cl or "scripts/qa/" in cl:
        return "browser_qa_playwright"
    if "convex " in cl or "convex:" in cl:
        return "convex_cli"
    if "vercel" in cl or "deploy-vercel" in cl:
        return "vercel_deploy"
    if "infisical" in cl or "setup:dev" in cl or "setup:qa" in cl:
        return "infisical_env"
    if "pnpm install" in cl or "pnpm i " in cl or "pnpm add" in cl:
        return "pnpm_install"
    if re.match(r"^(?:cd\s+[^\s;&|]+\s*&&\s*)?(git\s|gh\s)", cl):
        if "gh pr" in cl or "gh issue" in cl or "gh api" in cl or "gh run" in cl:
            return "github_cli"
        if "worktree" in cl:
            return "git_worktree"
        if "merge" in cl or "rebase" in cl or "cherry-pick" in cl:
            return "git_merge_rebase"
        return "git_general"
    if re.search(r"\b(rg|grep|find|ls|cat|head|tail|sed|awk|wc|tree|stat|nl)\b", cl):
        return "shell_read_search"
    if "python3" in cl or "node " in cl or "npx " in cl or "pnpm exec" in cl:
        return "script_or_node"
    return "other_shell"


def classify_cmd_failure(cmd, out, exit_code):
    cl = (cmd or "").lower()
    ol = (out or "")[-2500:].lower()
    txt = cl + "\n" + ol
    if any(k in ol for k in ["out of memory", "heap out of memory", "enomem", "sigkill", "exit code 137", "cannot allocate memory", "javascript heap out of memory"]) or exit_code == 137:
        return "oom_or_sigkill"
    if any(k in ol for k in ["eaddrinuse", "address already in use", "occupied unrelated port", "port already in use", "listen eaddrinuse"]):
        return "port_conflict"
    if any(k in ol for k in ["merge conflict", "conflict (", "unmerged paths", "cannot rebase", "could not apply", "is already checked out at", "is already used by worktree", "fatal: invalid reference", "non-fast-forward"]):
        return "git_or_worktree_conflict"
    if any(k in ol for k in ["error ts", "found 1 error", "found 2 error", "typecheck failed"]) or ("tsc" in cl and "error ts" in ol):
        return "typecheck_error"
    if any(k in ol for k in ["eslint", "lint error", "prettier", "problems ("]) and ("lint" in cl or "eslint" in cl):
        return "lint_error"
    if any(k in ol for k in ["assertionerror", "fail  ", "tests failed", "test failed", "expected ", "vitest", "not ok "]) and any(k in cl for k in ["test", "vitest", "qa:"]):
        return "test_failure"
    if any(k in ol for k in ["playwright", "browsertype.launch", "page.goto", "net::err_connection_refused", "timeout 30000ms", "qa:doctor", "qa:start", "locator."]):
        return "browser_qa_failure"
    if any(k in ol for k in ["infisical", ".env", "missing env", "unauthorized", "status 401", "status 403", "permission denied", "eacces", "token expired"]):
        return "env_secret_or_auth"
    if any(k in ol for k in ["convex", "schema validation", "validator", "staged index", "deployment"]) and "convex" in txt:
        return "convex_error"
    if any(k in ol for k in ["vercel", "rate limit", "quota", "too many requests", "429"]):
        return "vercel_or_rate_limit"
    if any(k in ol for k in ["err_pnpm", "module not found", "cannot find module", "cannot find package", "enoent: no such file"]):
        return "dependency_or_file_missing"
    if exit_code == 1 and re.search(r"\b(rg|grep|diff|test)\b", cl):
        return "search_no_match_exit1"
    if "git " in cl:
        return "git_other_error"
    return "other_command_error"


def classify_task_category(title, role_or_label, is_child):
    txt = ((title or "") + " " + (role_or_label or "")).lower()
    if any(k in txt for k in ["sol-loop", "sol review", "review sub-agent", "sol-r", "review ", "code review", "audit ", "security audit", "missed review", "preflight", "council"]):
        if "council" in txt or "architecture" in txt:
            return "Architecture"
        return "Review"
    if any(k in txt for k in ["plan melo", "next architecture", "architect", "blueprint", "schema design", "contract", "ia contract", "decision"]):
        if "plan" in txt or "roadmap" in txt or "orchestrat" in txt or "sync" in txt:
            return "Planning"
        return "Architecture"
    if any(k in txt for k in ["qa", "verify", "playwright", "browser", "e2e", "test suite", "prune", "smoke", "evidence", "uat"]):
        return "QA"
    if any(k in txt for k in ["doop", "design", "mockup", "first bell", "ux ", "ui ", "polish", "dark mode", "theme", "favicon", "website", "www", "sidebar", "navigation", "drawer", "layout", "typography", "visual"]):
        return "UI Work"
    if any(k in txt for k in ["fix ", "fix/", "bug", "debug", "hotfix", "crash", "p0", "p1", "regression", "broken", "compat", "error", "investigate"]):
        return "Debugging"
    if any(k in txt for k in ["doc", "readme", "onboarding", "guide", "deviation", "handoff doc", "changelog"]):
        return "Documentation"
    if any(k in txt for k in ["research", "explore", "survey", "inventory", "discovery", "compare", "check "]):
        if "repo" in txt or "codebase" in txt or "inventory" in txt:
            return "Repo Exploration"
        return "Research"
    if any(k in txt for k in ["release", "promote", "merge", "deploy", "pilot", "preview"]):
        return "Planning"
    return "Implementation"


def pct_stats(vals):
    if not vals:
        return {"count": 0, "sum_s": 0.0, "mean_s": 0.0, "median_s": 0.0, "p90_s": 0.0, "max_s": 0.0}
    sv = sorted(vals)
    p90_idx = min(len(sv) - 1, int(0.9 * len(sv)))
    return {
        "count": len(sv),
        "sum_s": round(sum(sv), 1),
        "mean_s": round(statistics.mean(sv), 2),
        "median_s": round(statistics.median(sv), 2),
        "p90_s": round(sv[p90_idx], 2),
        "max_s": round(sv[-1], 2),
    }


def main():
    threads = json.load(open(os.path.join(PREV_DATA, "takomi_threads.json")))
    runs = json.load(open(os.path.join(PREV_DATA, "takomi_runs.json")))
    subagents = json.load(open(os.path.join(PREV_DATA, "takomi_subagents.json")))
    bindings = json.load(open(os.path.join(PREV_DATA, "takomi_provider_bindings.json")))
    sessions = list(csv.DictReader(open(os.path.join(PREV_DATA, "token_by_session.csv"))))

    v2_threads = {t["thread_id"]: t for t in threads if t["scope"] == "v2_core"}
    v2_tids = list(v2_threads.keys())
    sub_by_child = {s["child_thread_id"]: s for s in subagents if s.get("child_thread_id")}
    v2_runs = [r for r in runs if r["scope"] == "v2_core"]
    run_by_id = {r["run_id"]: r for r in v2_runs}

    # Map native_id -> thread_id for linking token sessions to threads
    nid_to_tid = {}
    for b in bindings:
        if b["scope"] == "v2_core" and b.get("native_id"):
            nid_to_tid[b["native_id"]] = b["thread_id"]

    # Classify every V2 thread into one of the 10 task categories
    thread_task_cat = {}
    for tid, t in v2_threads.items():
        sub = sub_by_child.get(tid, {})
        thread_task_cat[tid] = classify_task_category(t.get("title"), sub.get("role_or_label"), t.get("is_delegated_child"))

    # Query SQLite read-only for all V2 turn_items, runtime_requests, handoffs
    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()
    ph = ",".join("?" * len(v2_tids))

    # 1. Runtime requests (user_input, secret_request, approval)
    rt_rows = cur.execute(
        f"SELECT runtime_request_id, thread_id, kind, status, created_at, resolved_at, payload_json FROM orchestration_v2_projection_runtime_requests WHERE thread_id IN ({ph}) ORDER BY created_at",
        v2_tids
    ).fetchall()

    runtime_requests = []
    rt_wait_secs = defaultdict(list)
    rt_summary = Counter()
    for r in rt_rows:
        pj = json.loads(r["payload_json"]) if r["payload_json"] else {}
        w_s = dur_sec(r["created_at"], r["resolved_at"])
        rt_summary[f"{r['kind']}|{r['status']}"] += 1
        if w_s is not None:
            rt_wait_secs[r["kind"]].append(w_s)
        ans = pj.get("answers")
        ans_preview = ""
        if isinstance(ans, dict):
            ans_preview = " | ".join(str(v)[:100] for v in ans.values())[:180]
        elif ans:
            ans_preview = str(ans)[:180]
        # Never store secret values
        if r["kind"] == "secret_request" or "secret" in (r["kind"] or "").lower():
            ans_preview = "<redacted_secret>"
        runtime_requests.append({
            "id": r["runtime_request_id"],
            "thread_id": r["thread_id"],
            "thread_title": (v2_threads[r["thread_id"]].get("title") or "")[:80],
            "kind": r["kind"],
            "status": r["status"],
            "created_at": r["created_at"],
            "resolved_at": r["resolved_at"],
            "wait_s": round(w_s, 1) if w_s is not None else None,
            "answer_preview": ans_preview,
        })

    # 2. Fast SQLite queries over turn_items for V2 threads (avoid loading huge stdout blobs into Python)
    type_status_counts = Counter()
    for r in cur.execute(
        f"SELECT type, status, COUNT(*) as cnt FROM orchestration_v2_projection_turn_items WHERE thread_id IN ({ph}) GROUP BY type, status",
        v2_tids
    ).fetchall():
        type_status_counts[f"{r['type']}|{r['status']}"] += r["cnt"]

    ti_cur = cur.execute(
        f"""
        SELECT thread_id, run_id, type, status,
               json_extract(payload_json, '$.toolName') as j_tool,
               json_extract(payload_json, '$.title') as j_title,
               json_extract(payload_json, '$.startedAt') as j_start,
               json_extract(payload_json, '$.completedAt') as j_end,
               json_extract(payload_json, '$.exitCode') as j_exit,
               json_extract(payload_json, '$.fileName') as j_fname,
               json_extract(payload_json, '$.driver') as j_driver,
               json_extract(payload_json, '$.beforeTokenCount') as j_before_tok,
               json_extract(payload_json, '$.afterTokenCount') as j_after_tok,
               json_extract(payload_json, '$.strategy') as j_strategy,
               json_extract(payload_json, '$.toProviderInstanceId') as j_to_prov,
               json_extract(payload_json, '$.toModel') as j_to_model,
               json_extract(payload_json, '$.fromProviderInstanceIds') as j_from_provs,
               substr(COALESCE(json_extract(payload_json, '$.input.command'), json_extract(payload_json, '$.input.path'), json_extract(payload_json, '$.input.Path'), json_extract(payload_json, '$.input.file_path'), json_extract(payload_json, '$.input')), 1, 500) as j_inp,
               CASE WHEN type='command_execution' AND (status IN ('failed','error') OR (json_extract(payload_json, '$.exitCode') IS NOT NULL AND json_extract(payload_json, '$.exitCode') != 0))
                    THEN substr(json_extract(payload_json, '$.output'), -2000)
                    WHEN type='error'
                    THEN substr(json_extract(payload_json, '$.failure'), 1, 500)
                    ELSE NULL END as j_err
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id IN ({ph})
          AND type IN ('command_execution', 'dynamic_tool', 'file_change', 'file_search', 'compaction', 'handoff', 'error')
        """,
        v2_tids
    )

    tool_counts = Counter()
    tool_fail_counts = Counter()
    file_read_counts = Counter()
    file_read_threads = defaultdict(set)
    file_edit_counts = Counter()
    file_edit_fail_counts = Counter()
    cmd_cat_counts = Counter()
    cmd_cat_fails = Counter()
    cmd_cat_durs = defaultdict(list)
    cmd_fail_reasons = Counter()
    cmd_slowest = []
    compactions = []
    handoffs_detail = []
    errors_detail = Counter()
    error_samples = defaultdict(list)
    thread_explore_vs_edit = defaultdict(lambda: {"read_search": 0, "edit_write": 0, "bash": 0, "bash_fail": 0, "subagent_call": 0})
    mcp_tool_counts = Counter()
    mcp_tool_fails = Counter()

    for row in ti_cur:
        tid = row["thread_id"]
        ttype = row["type"]
        tstatus = row["status"]

        if ttype == "dynamic_tool":
            tname = row["j_tool"] or row["j_title"] or "unknown"
            tool_counts[tname] += 1
            if tstatus in ("failed", "error"):
                tool_fail_counts[tname] += 1
            tl = tname.lower()
            title = row["j_title"] or ""

            if any(k in tl for k in ["read", "view_file", "grep", "find", "search", "list", "glob"]):
                thread_explore_vs_edit[tid]["read_search"] += 1
            if any(k in tl for k in ["edit", "write", "replace", "patch"]):
                thread_explore_vs_edit[tid]["edit_write"] += 1
            if any(k in tl for k in ["delegate_task", "invoke_subagent", "spawn_agent", "agent"]):
                thread_explore_vs_edit[tid]["subagent_call"] += 1

            if any(k in tl for k in ["doop", "browser_", "preview_", "mcp", "frame", "canvas"]):
                mcp_tool_counts[tname] += 1
                if tstatus in ("failed", "error"):
                    mcp_tool_fails[tname] += 1

            if tl in ("read", "read_file", "view_file", "readfile") or title.startswith("Read "):
                raw_path = row["j_inp"] or (title[5:].strip() if title.startswith("Read ") else None)
                np = normalize_repo_path(raw_path)
                if np:
                    file_read_counts[np] += 1
                    file_read_threads[np].add(tid)

        elif ttype == "file_search":
            thread_explore_vs_edit[tid]["read_search"] += 1

        elif ttype == "file_change":
            thread_explore_vs_edit[tid]["edit_write"] += 1
            fn = normalize_repo_path(row["j_fname"])
            if fn:
                file_edit_counts[fn] += 1
                if tstatus in ("failed", "error"):
                    file_edit_fail_counts[fn] += 1

        elif ttype == "command_execution":
            thread_explore_vs_edit[tid]["bash"] += 1
            cmd = row["j_inp"] or row["j_title"] or ""
            out = row["j_err"] or ""
            exit_code = row["j_exit"]
            cat = classify_command(cmd)
            cmd_cat_counts[cat] += 1
            d_s = dur_sec(row["j_start"], row["j_end"])
            if d_s is not None:
                cmd_cat_durs[cat].append(d_s)
                if d_s >= 60 and cat in ("typecheck_full", "typecheck_targeted", "build_full", "build_targeted", "unit_integration_test", "browser_qa_playwright", "vercel_deploy", "pnpm_install", "lint"):
                    cmd_slowest.append({
                        "cat": cat,
                        "dur_s": round(d_s, 1),
                        "exit_code": exit_code,
                        "status": tstatus,
                        "thread_title": (v2_threads[tid].get("title") or "")[:60],
                        "cmd_preview": re.sub(r"\s+", " ", str(cmd))[:140],
                    })
            is_fail = (tstatus in ("failed", "error")) or (exit_code is not None and exit_code != 0)
            if is_fail:
                thread_explore_vs_edit[tid]["bash_fail"] += 1
                cmd_cat_fails[cat] += 1
                reason = classify_cmd_failure(cmd, str(out), exit_code)
                cmd_fail_reasons[reason] += 1

        elif ttype == "compaction":
            d_s = dur_sec(row["j_start"], row["j_end"])
            compactions.append({
                "thread_id": tid,
                "thread_title": (v2_threads[tid].get("title") or "")[:70],
                "driver": row["j_driver"],
                "before_tokens": row["j_before_tok"],
                "after_tokens": row["j_after_tok"],
                "dur_s": round(d_s, 1) if d_s is not None else None,
                "started_at": row["j_start"],
            })

        elif ttype == "handoff":
            fp = row["j_from_provs"]
            try:
                fp = json.loads(fp) if isinstance(fp, str) else fp
            except Exception:
                pass
            handoffs_detail.append({
                "thread_id": tid,
                "thread_title": (v2_threads[tid].get("title") or "")[:70],
                "from_providers": fp,
                "to_provider": row["j_to_prov"],
                "to_model": row["j_to_model"],
                "strategy": row["j_strategy"],
                "started_at": row["j_start"],
            })

        elif ttype == "error":
            title = row["j_title"] or "unknown_error"
            msg = str(row["j_err"] or "")[:180]
            ml = (title + " " + msg).lower()
            if any(k in ml for k in ["quota", "rate limit", "429", "exhausted", "resets in", "capacity", "overloaded"]):
                ek = "quota_or_rate_limit"
            elif any(k in ml for k in ["timeout", "timed out", "etimedout", "deadline"]):
                ek = "timeout"
            elif any(k in ml for k in ["context", "token limit", "too long", "max_tokens"]):
                ek = "context_limit"
            elif any(k in ml for k in ["provider recovered", "retry", "stream", "network", "econnreset", "socket", "502", "503", "500"]):
                ek = "transient_provider_or_network"
            elif any(k in ml for k in ["auth", "token", "401", "403", "unauthorized"]):
                ek = "auth_error"
            else:
                ek = "other_provider_error"
            errors_detail[ek] += 1
            if len(error_samples[ek]) < 5:
                error_samples[ek].append({"title": title, "msg": msg, "thread": (v2_threads[tid].get("title") or "")[:50]})

    con.close()

    # 3. Model-by-Task-Category matrix (runs + tokens + failure + rework proxy)
    model_task_runs = defaultdict(lambda: {"runs": 0, "ok": 0, "fail": 0, "interrupted": 0, "runtime_s": 0.0, "fail_runtime_s": 0.0})
    task_runs_totals = defaultdict(lambda: {"runs": 0, "ok": 0, "fail": 0, "runtime_s": 0.0, "threads": set()})

    def norm_model(m, prov):
        ml = (m or "").lower()
        if "6.3" in ml or "astra" in ml and "6.3" in ml:
            return "gpt-6.3-astra"
        if "sol" in ml or "6.2-sol" in ml or (prov in ("takomi", "codex", "codex_2") and not ml):
            return "gpt-6.2-sol"
        if "neon" in ml or "gemini" in ml or (prov in ("antigravity", "antigravity_2") and not ml):
            return "gemini-4-neon"
        if "opus" in ml or "claude" in ml or prov == "claudeAgent":
            return "claude-opus-5-5"
        if "astra" in ml:
            return "gpt-6-astra"
        return m or prov or "unknown"

    for r in v2_runs:
        tid = r["thread_id"]
        tcat = thread_task_cat.get(tid, "Implementation")
        mod = norm_model(r.get("model"), r.get("provider"))
        dur = r.get("duration_s") or 0.0
        st = r.get("status")
        d = model_task_runs[(mod, tcat)]
        d["runs"] += 1
        d["runtime_s"] += dur
        if st == "completed":
            d["ok"] += 1
        elif st == "failed":
            d["fail"] += 1
            d["fail_runtime_s"] += dur
        else:
            d["interrupted"] += 1
            d["fail_runtime_s"] += dur

        tt = task_runs_totals[tcat]
        tt["runs"] += 1
        tt["runtime_s"] += dur
        tt["threads"].add(tid)
        if st == "completed":
            tt["ok"] += 1
        elif st == "failed":
            tt["fail"] += 1

    # Map token sessions to (model, task_category)
    model_task_tokens = defaultdict(lambda: {"sessions": 0, "requests": 0, "tokens": 0, "api_cost_usd": 0.0})
    for s in sessions:
        if s["scope"] != "v2_core":
            continue
        sid = s["session_id"]
        tid = nid_to_tid.get(sid)
        tcat = thread_task_cat.get(tid, classify_task_category(s.get("file", ""), "", False))
        mod = norm_model(s.get("primary_model"), s.get("provider"))
        d = model_task_tokens[(mod, tcat)]
        d["sessions"] += 1
        d["requests"] += int(s["requests"])
        d["tokens"] += int(s["total_tokens"])
        d["api_cost_usd"] += float(s["api_cost_usd"])

    # Combine model x task matrix
    all_keys = sorted(set(model_task_runs.keys()) | set(model_task_tokens.keys()))
    model_task_matrix = []
    for (mod, tcat) in all_keys:
        rr = model_task_runs[(mod, tcat)]
        tk = model_task_tokens[(mod, tcat)]
        model_task_matrix.append({
            "model": mod,
            "task_category": tcat,
            "runs": rr["runs"],
            "ok_runs": rr["ok"],
            "fail_runs": rr["fail"],
            "fail_rate_pct": round(100.0 * rr["fail"] / rr["runs"], 1) if rr["runs"] else 0.0,
            "runtime_hrs": round(rr["runtime_s"] / 3600.0, 2),
            "fail_runtime_hrs": round(rr["fail_runtime_s"] / 3600.0, 2),
            "sessions": tk["sessions"],
            "requests": tk["requests"],
            "tokens_m": round(tk["tokens"] / 1e6, 2),
            "api_cost_usd": round(tk["api_cost_usd"], 2),
            "usd_per_run_hr": round(tk["api_cost_usd"] / (rr["runtime_s"] / 3600.0), 2) if rr["runtime_s"] > 60 else None,
        })

    # Exploration ratio summary
    total_reads = sum(v["read_search"] for v in thread_explore_vs_edit.values())
    total_edits = sum(v["edit_write"] for v in thread_explore_vs_edit.values())
    total_bash = sum(v["bash"] for v in thread_explore_vs_edit.values())
    total_bash_fail = sum(v["bash_fail"] for v in thread_explore_vs_edit.values())
    high_explore_zero_edit = sum(1 for v in thread_explore_vs_edit.values() if v["read_search"] >= 15 and v["edit_write"] == 0)

    # Top repeated file reads
    top_read_files = [
        {"path": p, "read_calls": cnt, "distinct_threads": len(file_read_threads[p])}
        for p, cnt in file_read_counts.most_common(50)
    ]

    # Command category timing & failure table
    cmd_table = []
    for cat, cnt in cmd_cat_counts.most_common():
        st = pct_stats(cmd_cat_durs[cat])
        fails = cmd_cat_fails[cat]
        cmd_table.append({
            "category": cat,
            "count": cnt,
            "failures": fails,
            "fail_rate_pct": round(100.0 * fails / cnt, 1) if cnt else 0.0,
            "timed_count": st["count"],
            "total_hrs": round(st["sum_s"] / 3600.0, 2),
            "mean_s": st["mean_s"],
            "median_s": st["median_s"],
            "p90_s": st["p90_s"],
            "max_s": st["max_s"],
        })

    # Failed / long-tail non-completed runs
    non_ok_runs = sorted(
        [r for r in v2_runs if r["status"] != "completed"],
        key=lambda x: -(x.get("duration_s") or 0)
    )
    top_wasted_runs = [
        {
            "run_id": r["run_id"],
            "thread_title": (v2_threads[r["thread_id"]].get("title") or "")[:70],
            "provider": r["provider"],
            "model": r["model"],
            "status": r["status"],
            "duration_min": round((r.get("duration_s") or 0) / 60.0, 1),
            "wat_date": r["wat_date"],
        }
        for r in non_ok_runs[:25]
    ]

    # Handoff transitions
    handoff_transitions = Counter(
        f"{','.join(h['from_providers']) if isinstance(h['from_providers'], list) else h['from_providers']} -> {h['to_provider']} ({h['to_model']})"
        for h in handoffs_detail
    )

    out = {
        "v2_thread_count": len(v2_threads),
        "turn_item_totals": dict(type_status_counts.most_common(40)),
        "exploration_vs_edit": {
            "total_read_search_calls": total_reads,
            "total_edit_write_calls": total_edits,
            "read_to_edit_ratio": round(total_reads / total_edits, 2) if total_edits else None,
            "total_bash_calls": total_bash,
            "total_bash_failures": total_bash_fail,
            "bash_fail_rate_pct": round(100.0 * total_bash_fail / total_bash, 2) if total_bash else 0.0,
            "high_explore_zero_edit_threads": high_explore_zero_edit,
        },
        "top_read_files": top_read_files,
        "top_edited_files_in_turn_items": [{"path": p, "edits": c, "fails": file_edit_fail_counts[p]} for p, c in file_edit_counts.most_common(30)],
        "top_tools": [{"tool": t, "calls": c, "fails": tool_fail_counts[t], "fail_pct": round(100.0 * tool_fail_counts[t] / c, 1)} for t, c in tool_counts.most_common(35)],
        "mcp_tools": [{"tool": t, "calls": c, "fails": mcp_tool_fails[t]} for t, c in mcp_tool_counts.most_common(25)],
        "command_categories": cmd_table,
        "command_failure_reasons": dict(cmd_fail_reasons.most_common()),
        "slowest_commands_top30": sorted(cmd_slowest, key=lambda x: -x["dur_s"])[:30],
        "compactions": {
            "count": len(compactions),
            "total_dur_min": round(sum(c["dur_s"] or 0 for c in compactions) / 60.0, 1),
            "avg_before_tokens": round(statistics.mean([c["before_tokens"] for c in compactions if c["before_tokens"]]), 0) if any(c["before_tokens"] for c in compactions) else None,
            "avg_after_tokens": round(statistics.mean([c["after_tokens"] for c in compactions if c["after_tokens"]]), 0) if any(c["after_tokens"] for c in compactions) else None,
            "events": compactions,
        },
        "handoffs": {
            "count": len(handoffs_detail),
            "transitions": dict(handoff_transitions.most_common(20)),
        },
        "provider_errors": {
            "counts": dict(errors_detail.most_common()),
            "samples": dict(error_samples),
        },
        "runtime_requests": {
            "summary": dict(rt_summary),
            "wait_stats_by_kind": {k: pct_stats(v) for k, v in rt_wait_secs.items()},
            "total_wait_hrs": round(sum(sum(v) for v in rt_wait_secs.values()) / 3600.0, 2),
            "records": runtime_requests,
        },
        "top_wasted_runs": top_wasted_runs,
        "task_category_totals": {
            k: {
                "threads": len(v["threads"]),
                "runs": v["runs"],
                "ok": v["ok"],
                "fail": v["fail"],
                "runtime_hrs": round(v["runtime_s"] / 3600.0, 2),
            }
            for k, v in sorted(task_runs_totals.items(), key=lambda x: -x[1]["runtime_s"])
        },
        "model_task_matrix": model_task_matrix,
    }

    with open(os.path.join(OUT_DIR, "agent_tool_bottlenecks.json"), "w") as f:
        json.dump(out, f, indent=2)

    print("=== AGENT & TOOL BOTTLENECKS EXTRACTED ===")
    print("Explore vs Edit:", out["exploration_vs_edit"])
    print("Compactions:", out["compactions"]["count"], "dur_min:", out["compactions"]["total_dur_min"])
    print("Handoffs:", out["handoffs"]["count"], "Top:", list(out["handoffs"]["transitions"].items())[:5])
    print("Provider errors:", out["provider_errors"]["counts"])
    print("Runtime requests:", out["runtime_requests"]["summary"], "Total wait hrs:", out["runtime_requests"]["total_wait_hrs"])
    print("\nTop 15 most-read files:")
    for f in top_read_files[:15]:
        print(f"  {f['read_calls']:4d} reads ({f['distinct_threads']:3d} threads) | {f['path']}")
    print("\nCommand categories (timed):")
    for c in cmd_table[:15]:
        print(f"  {c['category']:24s}: n={c['count']:5d} fail={c['failures']:4d} ({c['fail_rate_pct']:4.1f}%) | sum={c['total_hrs']:5.2f}h med={c['median_s']:5.1f}s p90={c['p90_s']:6.1f}s max={c['max_s']:6.1f}s")
    print("\nCommand failure reasons:", out["command_failure_reasons"])


if __name__ == "__main__":
    main()
