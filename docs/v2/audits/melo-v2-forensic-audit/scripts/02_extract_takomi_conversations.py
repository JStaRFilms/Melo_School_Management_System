#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 02: Takomi Code Conversations, Human Messages & Agent Execution Tree
Read-only SQLite access (?mode=ro) against ~/.takomi-code/userdata/statev2.sqlite.
Strictly separates genuine human messages from automated delegation/system prompts and excludes audit threads.
"""
import csv
import json
import os
import re
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
os.makedirs(OUT_DIR, exist_ok=True)

DB_PATH = os.path.expanduser("~/.takomi-code/userdata/statev2.sqlite")
WAT = timezone(timedelta(hours=1))

MELO_PROJECT_ID = "8c4906ed-941b-4c36-b866-318b585bdf89"
EXTRA_MELO_V2_THREADS = {
    "8baa7c74-a722-4c80-91bf-a35d249c4239",  # Melo Admin Navigation Redesign (No project)
}
# V2 kickoff timestamp in UTC (Plan Melo's Next Architecture created 2026-11-28T23:56:34.934Z = 2026-11-29 00:56:34 WAT)
V2_START_UTC = "2026-11-28T23:56:00Z"
# Exclude the audit's own threads created at 2026-12-21T16:41Z+
AUDIT_CUTOFF_UTC = "2026-12-21T16:30:00Z"

DELEGATION_PREFIXES = (
    "[T3 Code:",
    "[Takomi Code:",
    "Act as the review sub-agent",
    "You are a member of a 3-model Architecture Council",
    "You are implementing Milestone",
    "You are doing a READ-ONLY product",
    "You are an independent",
    "Review only. Do not edit",
    "Subagent task:",
    "<SYSTEM_MESSAGE>",
)


def parse_iso(ts):
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except Exception:
        return None


def to_wat_date(ts):
    dt = parse_iso(ts)
    return dt.astimezone(WAT).strftime("%Y-%m-%d") if dt else None


def is_automated_prompt(text, thread_id, creation_source, created_by):
    if thread_id.startswith("thread:delegated-task:"):
        return True
    if created_by and created_by not in ("user", "human"):
        return True
    if creation_source and creation_source in ("delegation", "delegate_task", "scheduled_task", "system", "subagent", "workflow"):
        return True
    t = (text or "").lstrip()
    for pref in DELEGATION_PREFIXES:
        if t.startswith(pref):
            return True
    return False


def classify_thread_scope(tid, title, created_at, payload, parent_map):
    """
    Classify each Melo thread into:
      - audit_excluded: this audit's own threads
      - v1_pre_v2: created before V2 kickoff (2026-11-28T23:56Z)
      - v2_core: clearly V2 planning, design, implementation, QA, review, release, or child of a v2_core thread
      - v1_parallel_maintenance: created during Nov 29 - Dec 4 specifically for V1 master fixes (e.g. #169-#199, Sites RSC, PostHog, Report Card V1)
    """
    tl = (title or "").lower()
    if "forensic audit" in tl or (created_at and created_at >= AUDIT_CUTOFF_UTC):
        return "audit_excluded"
    if created_at and created_at < V2_START_UTC:
        return "v1_pre_v2"

    # Check explicit V1 maintenance markers during Nov 29 - Dec 4 overlap window
    branch = (payload.get("branch") or "").lower() if isinstance(payload, dict) else ""
    wt = (payload.get("worktreePath") or "").lower() if isinstance(payload, dict) else ""

    v2_signals = any(k in (tl + " " + branch + " " + wt) for k in [
        "v2", "first bell", "plan melo", "next architecture", "architecture council",
        "navigation redesign", "forest & cream", "forest-cream", "finance", "ledger",
        "kobo", "billing", "collections", "gate", "attendance", "admissions capacity",
        "waitlist", "payroll", "maintenance", "cover desk", "timetable", "split billing",
        "mode b", "pilot", "feature flag", "module flag", "commercial", "opex",
        "monthly costs", "purchases", "observability pulse", "result opens",
        "student drawer", "4tier", "one-off bill", "sponsor", "waiver", "arrears",
        "opening balance", "clearance", "doop", "melo design", "agent control",
        "bulk cert", "360", "ux audit", "ux polish", "student editor", "relationshipfield",
        "family", "billing guide", "billing email", "query payload", "test suite purge",
        "prune", "class setup", "multi-class", "subscription record", "fee plan",
        "branch scope", "staff permissions", "melo_v2", "melo-v2", "sol-loop-v2",
        "sol-review", "melo-2", "melo-3", "council-v2", "design thread", "frontend build",
    ])
    if v2_signals:
        return "v2_core"

    # After Dec 4 2026, all Melo threads (after PR #200 reconciled master) are V2-track unless clearly V1
    if created_at and created_at >= "2026-12-05T00:00:00Z":
        return "v2_core"

    # Between Nov 29 and Dec 4 without explicit V2 signal: check for V1-master maintenance keywords
    v1_overlap_signals = any(k in (tl + " " + branch + " " + wt) for k in [
        "fix/sites", "olive public images", "sites duplicate reads", "sites react caching",
        "#169", "#170", "#171", "#173", "#175", "#176", "#177", "#178", "#179", "#180", "#181",
        "posthog", "archived-identity", "report card & results redesign", "milestone 1",
        "milestone 2", "milestone 3", "exam recording setup", "re-certification",
        "parent email engine", "reconcile preview", "student and staff lifecycle",
        "individual result release", "branch-split", "convex-io", "infisical", "vmi3718003",
        "cross-school", "student counts", "student archive", "invite & claim",
    ])
    if v1_overlap_signals:
        return "v1_parallel_maintenance"

    # Check parent thread
    pid = parent_map.get(tid)
    if pid == "0b29b38a-c546-48db-8ec7-435258e8d39e":
        return "v2_core"

    return "v2_core" if created_at >= "2026-12-03T00:00:00Z" else "v1_parallel_maintenance"


def estimate_tokens_from_chars(chars):
    return round(chars / 4.0)


def main():
    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    # 1. Fetch all Melo threads + cross-project Melo V2 threads
    rows = cur.execute("""
        SELECT t.*, p.title as project_title
        FROM orchestration_v2_projection_threads t
        LEFT JOIN projection_projects p ON t.project_id = p.project_id
        WHERE t.project_id = ?
           OR t.thread_id = '8baa7c74-a722-4c80-91bf-a35d249c4239'
           OR lower(coalesce(t.title, '')) LIKE '%melo v2%'
        ORDER BY t.created_at
    """, (MELO_PROJECT_ID,)).fetchall()

    # Build parent-child map from subagents table first
    sub_rows = cur.execute("SELECT * FROM orchestration_v2_projection_subagents").fetchall()
    parent_by_child = {}
    children_by_parent = defaultdict(list)
    subagents_by_parent = defaultdict(list)
    for s in sub_rows:
        ctid = s["child_thread_id"]
        ptid = s["thread_id"]
        if ctid:
            parent_by_child[ctid] = ptid
            children_by_parent[ptid].append(ctid)
        subagents_by_parent[ptid].append(dict(s))

    # Also capture any child threads of Melo threads even if their project_id was null/other
    melo_tids = {r["thread_id"] for r in rows}
    queue = list(melo_tids)
    while queue:
        curr = queue.pop()
        for ch in children_by_parent.get(curr, []):
            if ch not in melo_tids:
                melo_tids.add(ch)
                queue.append(ch)

    # Re-fetch full thread set
    ph = ",".join("?" * len(melo_tids))
    thread_rows = cur.execute(
        f"SELECT t.*, p.title as project_title FROM orchestration_v2_projection_threads t LEFT JOIN projection_projects p ON t.project_id = p.project_id WHERE t.thread_id IN ({ph}) ORDER BY t.created_at",
        list(melo_tids)
    ).fetchall()

    threads = {}
    for r in thread_rows:
        tid = r["thread_id"]
        pj = json.loads(r["payload_json"]) if r["payload_json"] else {}
        scope = classify_thread_scope(tid, r["title"], r["created_at"], pj, parent_by_child)
        threads[tid] = {
            "thread_id": tid,
            "project_id": r["project_id"],
            "project_title": r["project_title"],
            "title": r["title"],
            "default_provider": r["default_provider"],
            "provider_instance_id": r["provider_instance_id"],
            "model_selection": pj.get("modelSelection"),
            "branch": pj.get("branch"),
            "worktree_path": pj.get("worktreePath"),
            "created_by": pj.get("createdBy"),
            "creation_source": pj.get("creationSource"),
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
            "wat_date": to_wat_date(r["created_at"]),
            "parent_thread_id": parent_by_child.get(tid),
            "is_delegated_child": tid.startswith("thread:delegated-task:") or (tid in parent_by_child),
            "scope": scope,
        }

    # Propagate scope down parent -> child (if parent is v2_core and child isn't audit_excluded, child is v2_core)
    changed = True
    while changed:
        changed = False
        for tid, t in threads.items():
            ptid = t["parent_thread_id"]
            if ptid and ptid in threads and t["scope"] != "audit_excluded":
                pscope = threads[ptid]["scope"]
                if pscope in ("v2_core", "v1_parallel_maintenance", "v1_pre_v2") and t["scope"] != pscope:
                    t["scope"] = pscope
                    changed = True

    scope_counts = Counter(t["scope"] for t in threads.values())
    print("Thread scopes:", dict(scope_counts))

    # 2. Extract provider_threads & provider_sessions mapping for ALL Melo threads (needed for token attribution!)
    pt_rows = cur.execute(
        f"SELECT * FROM orchestration_v2_projection_provider_threads WHERE thread_id IN ({ph})",
        list(melo_tids)
    ).fetchall()
    ps_rows = cur.execute(
        f"SELECT * FROM orchestration_v2_projection_provider_sessions WHERE thread_id IN ({ph})",
        list(melo_tids)
    ).fetchall()

    provider_bindings = []
    for pt in pt_rows:
        tid = pt["thread_id"]
        ptid_str = pt["provider_thread_id"] or ""
        pj = json.loads(pt["payload_json"]) if pt["payload_json"] else {}
        # Extract native session/conversation UUID if present
        native_id = None
        m = re.search(r"native-thread:([0-9a-fA-F-]{36})$", ptid_str)
        if m:
            native_id = m.group(1)
        elif pj.get("nativeThreadId"):
            native_id = pj.get("nativeThreadId")
        elif pj.get("providerThreadId"):
            native_id = pj.get("providerThreadId")
        provider_bindings.append({
            "thread_id": tid,
            "scope": threads[tid]["scope"],
            "driver": pt["driver"],
            "provider": pt["provider"],
            "provider_instance_id": pt["provider_instance_id"],
            "provider_thread_id": ptid_str,
            "provider_session_id": pt["provider_session_id"],
            "native_id": native_id,
            "status": pt["status"],
            "first_run_ordinal": pt["first_run_ordinal"],
            "last_run_ordinal": pt["last_run_ordinal"],
            "updated_at": pt["updated_at"],
        })

    # 3. Extract Runs & Provider Turns for timeline & concurrency
    run_rows = cur.execute(
        f"SELECT run_id, thread_id, ordinal, provider, provider_instance_id, status, requested_at, completed_at, payload_json FROM orchestration_v2_projection_runs WHERE thread_id IN ({ph}) ORDER BY requested_at",
        list(melo_tids)
    ).fetchall()

    runs = []
    for r in run_rows:
        tid = r["thread_id"]
        if threads[tid]["scope"] == "audit_excluded":
            continue
        pj = json.loads(r["payload_json"]) if r["payload_json"] else {}
        start_dt = parse_iso(r["requested_at"])
        end_dt = parse_iso(r["completed_at"])
        dur_s = round((end_dt - start_dt).total_seconds(), 2) if (start_dt and end_dt and end_dt >= start_dt) else None
        runs.append({
            "run_id": r["run_id"],
            "thread_id": tid,
            "scope": threads[tid]["scope"],
            "ordinal": r["ordinal"],
            "provider": r["provider"],
            "provider_instance_id": r["provider_instance_id"],
            "model": (pj.get("modelSelection") or {}).get("model") or pj.get("model"),
            "status": r["status"],
            "requested_at": r["requested_at"],
            "completed_at": r["completed_at"],
            "duration_s": dur_s,
            "wat_date": to_wat_date(r["requested_at"]),
            "is_delegated_child": threads[tid]["is_delegated_child"],
        })

    # 4. Extract Messages (separate genuine human messages vs automated delegation prompts vs assistant)
    msg_rows = cur.execute(
        f"SELECT message_id, thread_id, run_id, node_id, role, created_at, updated_at, payload_json FROM orchestration_v2_projection_messages WHERE thread_id IN ({ph}) ORDER BY created_at",
        list(melo_tids)
    ).fetchall()

    human_messages_v2 = []
    human_messages_all_melo = []
    msg_summary = defaultdict(Counter)

    for m in msg_rows:
        tid = m["thread_id"]
        scope = threads[tid]["scope"]
        if scope == "audit_excluded":
            continue
        pj = json.loads(m["payload_json"]) if m["payload_json"] else {}
        text = pj.get("text") or ""
        role = m["role"]
        created_by = pj.get("createdBy")
        creation_source = pj.get("creationSource")
        attachments = pj.get("attachments") or []

        msg_summary[scope][f"role_{role}"] += 1
        if role == "user":
            auto = is_automated_prompt(text, tid, creation_source, created_by)
            if auto:
                msg_summary[scope]["user_automated_delegation"] += 1
            else:
                msg_summary[scope]["user_genuine_human"] += 1
                words = len(re.findall(r"\S+", text))
                chars = len(text)
                rec = {
                    "message_id": m["message_id"],
                    "thread_id": tid,
                    "thread_title": threads[tid]["title"],
                    "scope": scope,
                    "created_at": m["created_at"],
                    "wat_date": to_wat_date(m["created_at"]),
                    "wat_hour": parse_iso(m["created_at"]).astimezone(WAT).hour if parse_iso(m["created_at"]) else None,
                    "words": words,
                    "chars": chars,
                    "est_tokens": estimate_tokens_from_chars(chars),
                    "attachment_count": len(attachments),
                    "attachment_names": [a.get("name") for a in attachments if isinstance(a, dict)],
                    "text": text,
                }
                human_messages_all_melo.append(rec)
                if scope == "v2_core":
                    human_messages_v2.append(rec)

    # 5. Extract Subagents, Context Handoffs, Context Transfers, Runtime Requests, Plans, Turn Items summary
    subagents_v2 = []
    for ptid, slist in subagents_by_parent.items():
        if ptid not in threads or threads[ptid]["scope"] == "audit_excluded":
            continue
        for s in slist:
            ctid = s.get("child_thread_id")
            st_dt = parse_iso(s.get("started_at"))
            en_dt = parse_iso(s.get("completed_at"))
            dur_s = round((en_dt - st_dt).total_seconds(), 2) if (st_dt and en_dt and en_dt >= st_dt) else None
            pj = json.loads(s["payload_json"]) if s.get("payload_json") else {}
            subagents_v2.append({
                "subagent_id": s["subagent_id"],
                "parent_thread_id": ptid,
                "parent_title": threads[ptid]["title"],
                "parent_scope": threads[ptid]["scope"],
                "child_thread_id": ctid,
                "child_title": threads[ctid]["title"] if ctid in threads else None,
                "provider": s["provider"],
                "provider_instance_id": s["provider_instance_id"],
                "driver": s["driver"],
                "origin": s["origin"],
                "status": s["status"],
                "started_at": s["started_at"],
                "completed_at": s["completed_at"],
                "duration_s": dur_s,
                "wat_date": to_wat_date(s["started_at"]),
                "role_or_label": pj.get("role") or pj.get("label") or pj.get("title"),
            })

    # Context handoffs & transfers & runtime requests
    handoffs = [
        dict(r) for r in cur.execute(
            f"SELECT context_handoff_id, thread_id, strategy, status, updated_at FROM orchestration_v2_projection_context_handoffs WHERE thread_id IN ({ph})",
            list(melo_tids)
        ).fetchall()
        if threads[r["thread_id"]]["scope"] != "audit_excluded"
    ]
    for h in handoffs:
        h["scope"] = threads[h["thread_id"]]["scope"]

    transfers = [
        dict(r) for r in cur.execute(
            f"SELECT context_transfer_id, source_thread_id, target_thread_id, type, status, source_provider, target_provider, updated_at FROM orchestration_v2_projection_context_transfers WHERE source_thread_id IN ({ph}) OR target_thread_id IN ({ph})",
            list(melo_tids) + list(melo_tids)
        ).fetchall()
    ]
    for tr in transfers:
        src_s = threads.get(tr["source_thread_id"], {}).get("scope")
        tgt_s = threads.get(tr["target_thread_id"], {}).get("scope")
        tr["scope"] = src_s or tgt_s or "unknown"

    rt_reqs = [
        dict(r) for r in cur.execute(
            f"SELECT runtime_request_id, thread_id, kind, status, created_at, resolved_at FROM orchestration_v2_projection_runtime_requests WHERE thread_id IN ({ph})",
            list(melo_tids)
        ).fetchall()
        if threads[r["thread_id"]]["scope"] != "audit_excluded"
    ]
    for rq in rt_reqs:
        rq["scope"] = threads[rq["thread_id"]]["scope"]

    # Turn items summary (tool calls, errors, compactions, etc.) grouped by scope and type/status
    ti_rows = cur.execute(
        f"SELECT thread_id, type, status, COUNT(*) as cnt FROM orchestration_v2_projection_turn_items WHERE thread_id IN ({ph}) GROUP BY thread_id, type, status",
        list(melo_tids)
    ).fetchall()
    turn_items_by_scope = defaultdict(lambda: defaultdict(int))
    for r in ti_rows:
        sc = threads[r["thread_id"]]["scope"]
        if sc == "audit_excluded":
            continue
        turn_items_by_scope[sc][f"{r['type']}|{r['status']}"] += r["cnt"]

    # Plans count
    plan_rows = cur.execute(
        f"SELECT thread_id, kind, status, COUNT(*) as cnt FROM orchestration_v2_projection_plans WHERE thread_id IN ({ph}) GROUP BY thread_id, kind, status",
        list(melo_tids)
    ).fetchall()
    plans_by_scope = defaultdict(lambda: defaultdict(int))
    for r in plan_rows:
        sc = threads[r["thread_id"]]["scope"]
        if sc == "audit_excluded":
            continue
        plans_by_scope[sc][f"{r['kind']}|{r['status']}"] += r["cnt"]

    con.close()

    # Save outputs
    with open(os.path.join(OUT_DIR, "takomi_threads.json"), "w") as f:
        json.dump(list(threads.values()), f, indent=2)
    with open(os.path.join(OUT_DIR, "takomi_provider_bindings.json"), "w") as f:
        json.dump(provider_bindings, f, indent=2)
    with open(os.path.join(OUT_DIR, "takomi_runs.json"), "w") as f:
        json.dump(runs, f, indent=2)
    with open(os.path.join(OUT_DIR, "takomi_subagents.json"), "w") as f:
        json.dump(subagents_v2, f, indent=2)
    with open(os.path.join(OUT_DIR, "human_messages_v2.json"), "w") as f:
        json.dump(human_messages_v2, f, indent=2)

    # Compact CSV of genuine human messages (for rapid analysis)
    with open(os.path.join(OUT_DIR, "human_messages_v2.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["message_id", "thread_id", "thread_title", "created_at", "wat_date", "wat_hour", "words", "chars", "est_tokens", "attachment_count", "preview_200"])
        for hm in human_messages_v2:
            w.writerow([
                hm["message_id"], hm["thread_id"], hm["thread_title"], hm["created_at"],
                hm["wat_date"], hm["wat_hour"], hm["words"], hm["chars"], hm["est_tokens"],
                hm["attachment_count"], hm["text"].replace("\n", " ")[:200]
            ])

    summary = {
        "thread_counts_by_scope": dict(scope_counts),
        "message_counts_by_scope": {k: dict(v) for k, v in msg_summary.items()},
        "human_v2_totals": {
            "messages": len(human_messages_v2),
            "words": sum(h["words"] for h in human_messages_v2),
            "chars": sum(h["chars"] for h in human_messages_v2),
            "est_prompt_tokens": sum(h["est_tokens"] for h in human_messages_v2),
            "attachments": sum(h["attachment_count"] for h in human_messages_v2),
            "distinct_threads_with_human_msgs": len({h["thread_id"] for h in human_messages_v2}),
        },
        "runs_by_scope": dict(Counter(r["scope"] for r in runs)),
        "runs_v2_by_status": dict(Counter(r["status"] for r in runs if r["scope"] == "v2_core")),
        "runs_v2_by_provider": dict(Counter(r["provider"] for r in runs if r["scope"] == "v2_core")),
        "subagents_by_scope": dict(Counter(s["parent_scope"] for s in subagents_v2)),
        "subagents_v2_by_provider_origin": dict(Counter(f"{s['provider']}|{s['origin']}" for s in subagents_v2 if s["parent_scope"] == "v2_core")),
        "subagents_v2_by_status": dict(Counter(s["status"] for s in subagents_v2 if s["parent_scope"] == "v2_core")),
        "handoffs_by_scope": dict(Counter(h["scope"] for h in handoffs)),
        "transfers_by_scope": dict(Counter(t["scope"] for t in transfers)),
        "runtime_requests_by_scope": dict(Counter(r["scope"] for r in rt_reqs)),
        "runtime_requests_v2_by_kind_status": dict(Counter(f"{r['kind']}|{r['status']}" for r in rt_reqs if r["scope"] == "v2_core")),
        "turn_items_by_scope": {k: dict(v) for k, v in turn_items_by_scope.items()},
        "plans_by_scope": {k: dict(v) for k, v in plans_by_scope.items()},
    }
    with open(os.path.join(OUT_DIR, "takomi_conversations_summary.json"), "w") as f:
        json.dump(summary, f, indent=2)

    print("\n=== TAKOMI CONVERSATIONS SUMMARY ===")
    print(json.dumps(summary["thread_counts_by_scope"], indent=2))
    print("Human V2 totals:", summary["human_v2_totals"])
    print("Message counts:", summary["message_counts_by_scope"])
    print("V2 Runs:", summary["runs_v2_by_provider"], summary["runs_v2_by_status"])
    print("V2 Subagents:", summary["subagents_v2_by_provider_origin"], summary["subagents_v2_by_status"])
    print("Handoffs/Transfers/RuntimeReqs:", summary["handoffs_by_scope"], summary["transfers_by_scope"], summary["runtime_requests_by_scope"])


if __name__ == "__main__":
    main()
