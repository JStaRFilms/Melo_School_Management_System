#!/usr/bin/env python3
"""
Melo V2 Bottleneck Audit — Script 02: Human Bottlenecks, Wait Latency, Repeated Instructions & Product Discovery Loops.
Reads frozen V2 datasets in melo-v2-forensic-audit/data/ (read-only).
"""
import csv
import json
import os
import re
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
PREV_DATA = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data")
os.makedirs(OUT_DIR, exist_ok=True)
WAT = timezone(timedelta(hours=1))


def parse_iso(ts):
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except Exception:
        return None


# Recurring friction / repeated-instruction themes observed in Melo V2
REPEAT_THEMES = {
    "continue_stall_nudge": r"\b(continue where you left|continue|keep going|carry on|go ahead and finish|are you stuck|did it stall|resume)\b",
    "branch_and_deploy_rules": r"\b(pilot|preview|master|v2 branch|wrong branch|skip vercel|build vercel|vercel|quota|deploy)\b",
    "provider_or_model_switch": r"\b(sol|codex|codex_2|opus|neon|antigravity|quota|rate limit|switch|credit|burn|provider)\b",
    "doop_and_ui_slop": r"\b(doop|mockup|slop|first bell|forest|cream|dark mode|token|ugly|terrible|hate|jesus christ|spacing|whitespace|contrast)\b",
    "env_infisical_ram_ports": r"\b(infisical|env|secret|api key|ram|memory|oom|killed|port|dev server|localhost|worktree|lock|setup:dev|setup:qa)\b",
    "qa_and_r2_evidence": r"\b(qa|playwright|browser|gif|r2|screenshot|verify-melo|deviation|dev-00|waiver|skip browser)\b",
    "billing_mode_b_rules": r"\b(mode b|paystack|split|kobo|partial|proportional|oldest-first|arrears|sponsor|waiver|discount|double|service fee)\b",
    "test_bloat_and_scope": r"\b(test|prune|delete|overengineer|too many|bloat|redundant|already|again|told you|i said)\b",
    "approval_and_merge": r"\b(approve|approved|i approve|merge|go ahead|proceed|ship it|lgtm|yes do it)\b",
}


def cluster_human_time(timestamps, threshold_min, entry_min=2.0):
    if not timestamps:
        return {"sessions": 0, "strict_min": 0.0, "with_entry_min": 0.0}
    ts = sorted(timestamps)
    sessions = []
    cur_start = ts[0]
    cur_end = ts[0]
    for t in ts[1:]:
        gap = (t - cur_end).total_seconds() / 60.0
        if gap <= threshold_min:
            cur_end = t
        else:
            sessions.append((cur_start, cur_end))
            cur_start = t
            cur_end = t
    sessions.append((cur_start, cur_end))
    strict_min = sum((e - s).total_seconds() / 60.0 for s, e in sessions)
    with_entry = strict_min + len(sessions) * entry_min
    return {"sessions": len(sessions), "strict_min": round(strict_min, 1), "with_entry_min": round(with_entry, 1)}


def main():
    human_msgs = json.load(open(os.path.join(PREV_DATA, "human_messages_v2.json")))
    runs = json.load(open(os.path.join(PREV_DATA, "takomi_runs.json")))
    threads = json.load(open(os.path.join(PREV_DATA, "takomi_threads.json")))
    prs = json.load(open(os.path.join(PREV_DATA, "github_prs.json")))
    local_reviews = list(csv.DictReader(open(os.path.join(PREV_DATA, "local_reviews_v2.csv"))))

    t_by_id = {t["thread_id"]: t for t in threads}
    v2_runs = [r for r in runs if r["scope"] == "v2_core"]

    # Deduplicate the 10 MSI import duplicates (exact same created_at + text)
    seen = set()
    unique_msgs = []
    dup_count = 0
    for m in human_msgs:
        key = (m["created_at"], m["text"])
        if key in seen:
            dup_count += 1
            continue
        seen.add(key)
        unique_msgs.append(m)

    # Theme frequency & cross-thread repetition
    theme_hits = defaultdict(lambda: {"msgs": 0, "threads": set(), "words": 0, "samples": []})
    for m in unique_msgs:
        txt = m["text"] or ""
        tl = txt.lower()
        for th, pat in REPEAT_THEMES.items():
            if re.search(pat, tl):
                d = theme_hits[th]
                d["msgs"] += 1
                d["threads"].add(m["thread_id"])
                d["words"] += m["words"]
                if len(d["samples"]) < 5 and len(txt.strip()) >= 15:
                    d["samples"].append({
                        "date": m["wat_date"],
                        "thread": (m["thread_title"] or "")[:50],
                        "preview": re.sub(r"\s+", " ", txt)[:160],
                    })

    # Compute wait-on-human latency across root threads:
    # For each thread with human messages, match completed run -> next human message in same thread!
    runs_by_thread = defaultdict(list)
    for r in v2_runs:
        runs_by_thread[r["thread_id"]].append(r)
    for tid in runs_by_thread:
        runs_by_thread[tid].sort(key=lambda x: x["requested_at"] or "")

    msgs_by_thread = defaultdict(list)
    for m in unique_msgs:
        msgs_by_thread[m["thread_id"]].append(m)
    for tid in msgs_by_thread:
        msgs_by_thread[tid].sort(key=lambda x: x["created_at"] or "")

    wait_gaps_active = []      # 0.25m to 60m (same active work block)
    wait_gaps_extended = []    # 60m to 480m (blocked across hours / sleep)
    wait_gaps_overnight = []   # > 480m
    turnaround_assign_to_done = []  # human msg -> run completed

    for tid, mlist in msgs_by_thread.items():
        rlist = runs_by_thread.get(tid, [])
        if not rlist:
            continue
        for m in mlist:
            mt = parse_iso(m["created_at"])
            if not mt:
                continue
            # Find most recent completed run BEFORE this human message (time task waited on John)
            prev_runs = [r for r in rlist if r.get("completed_at") and parse_iso(r["completed_at"]) <= mt]
            if prev_runs:
                last_done = parse_iso(prev_runs[-1]["completed_at"])
                gap_min = (mt - last_done).total_seconds() / 60.0
                if 0.25 <= gap_min <= 60:
                    wait_gaps_active.append(gap_min)
                elif 60 < gap_min <= 480:
                    wait_gaps_extended.append((gap_min, tid, m["wat_date"], (m["thread_title"] or "")[:50]))
                elif gap_min > 480:
                    wait_gaps_overnight.append(gap_min)
            # Find next run started right after this human message
            next_runs = [r for r in rlist if r.get("requested_at") and 0 <= (parse_iso(r["requested_at"]) - mt).total_seconds() <= 300]
            if next_runs and next_runs[0].get("duration_s") is not None:
                turnaround_assign_to_done.append(next_runs[0]["duration_s"] / 60.0)

    # Human interruptions by thread concentration (master thread bottleneck!)
    thread_msg_counts = Counter(m["thread_id"] for m in unique_msgs)
    top_human_threads = []
    for tid, cnt in thread_msg_counts.most_common(15):
        t = t_by_id.get(tid, {})
        ts_list = [parse_iso(m["created_at"]) for m in msgs_by_thread[tid] if parse_iso(m["created_at"])]
        t15 = cluster_human_time(ts_list, 15)
        top_human_threads.append({
            "thread_id": tid,
            "title": (t.get("title") or "")[:70],
            "msgs": cnt,
            "share_pct": round(100.0 * cnt / len(unique_msgs), 1),
            "words": sum(m["words"] for m in msgs_by_thread[tid]),
            "active_chat_min_15m": t15["with_entry_min"],
            "runs": len(runs_by_thread.get(tid, [])),
        })

    # PR cycle time & Kilo review latency analysis
    v2_prs = [p for p in prs if p.get("is_v2")]
    pr_cycle_mins = []
    pr_under_5m = 0
    pr_under_2m = 0
    pr_kilo_comments_total = 0
    pr_kilo_on_fast_merge = 0
    for p in v2_prs:
        c = parse_iso(p.get("createdAt"))
        mg = parse_iso(p.get("mergedAt"))
        if c and mg and mg >= c:
            mins = (mg - c).total_seconds() / 60.0
            pr_cycle_mins.append(mins)
            if mins <= 5:
                pr_under_5m += 1
            if mins <= 2:
                pr_under_2m += 1

    # Hourly human attention heatmap (WAT hour x day of week & WAT hour totals)
    hour_msgs = Counter(m["wat_hour"] for m in unique_msgs if m.get("wat_hour") is not None)
    late_night_msgs = sum(cnt for hr, cnt in hour_msgs.items() if 0 <= hr <= 4)

    # Analyze "continue" / mechanical nudges specifically
    pure_continue_msgs = [
        m for m in unique_msgs
        if m["words"] <= 12 and re.search(r"\b(continue|resume|proceed|go ahead|yes|ok|okay|do it|ship|merge|keep going|carry on)\b", (m["text"] or "").lower())
    ]

    # Product discovery rework quantification from PRs & human messages
    # Link UI rejections / design changes / edge cases / post-impl reqs
    design_and_reject_msgs = [
        m for m in unique_msgs
        if re.search(r"\b(doop|mockup|redesign|layout|spacing|ugly|terrible|hate|slop|contrast|dark mode|font|sidebar|card|drawer|polish)\b", (m["text"] or "").lower())
    ]
    design_ts = [parse_iso(m["created_at"]) for m in design_and_reject_msgs if parse_iso(m["created_at"])]

    out = {
        "human_message_totals": {
            "frozen_rows": len(human_msgs),
            "exact_duplicates_removed": dup_count,
            "unique_messages": len(unique_msgs),
            "late_night_00_04_wat_msgs": late_night_msgs,
            "late_night_pct": round(100.0 * late_night_msgs / len(unique_msgs), 1),
            "short_mechanical_nudges_or_approvals_le12w": len(pure_continue_msgs),
            "short_mechanical_pct": round(100.0 * len(pure_continue_msgs) / len(unique_msgs), 1),
        },
        "repeat_themes": {
            k: {
                "msgs": v["msgs"],
                "pct_of_unique": round(100.0 * v["msgs"] / len(unique_msgs), 1),
                "distinct_threads": len(v["threads"]),
                "words": v["words"],
                "samples": v["samples"],
            }
            for k, v in sorted(theme_hits.items(), key=lambda x: -x[1]["msgs"])
        },
        "wait_on_human_latency": {
            "active_session_gaps_0.25_to_60m": {
                "count": len(wait_gaps_active),
                "total_hrs": round(sum(wait_gaps_active) / 60.0, 2),
                "median_min": round(statistics.median(wait_gaps_active), 1) if wait_gaps_active else 0,
                "mean_min": round(statistics.mean(wait_gaps_active), 1) if wait_gaps_active else 0,
                "p90_min": round(sorted(wait_gaps_active)[int(0.9 * len(wait_gaps_active))], 1) if wait_gaps_active else 0,
            },
            "extended_blocks_1h_to_8h": {
                "count": len(wait_gaps_extended),
                "total_hrs": round(sum(x[0] for x in wait_gaps_extended) / 60.0, 2),
                "top_10": sorted([{"mins": round(x[0], 1), "date": x[2], "thread": x[3]} for x in wait_gaps_extended], key=lambda y: -y["mins"])[:10],
            },
            "overnight_gaps_gt_8h_count": len(wait_gaps_overnight),
            "agent_response_turnaround_min": {
                "count": len(turnaround_assign_to_done),
                "median_min": round(statistics.median(turnaround_assign_to_done), 1) if turnaround_assign_to_done else 0,
                "mean_min": round(statistics.mean(turnaround_assign_to_done), 1) if turnaround_assign_to_done else 0,
                "p90_min": round(sorted(turnaround_assign_to_done)[int(0.9 * len(turnaround_assign_to_done))], 1) if turnaround_assign_to_done else 0,
            },
        },
        "top_human_threads_concentration": top_human_threads,
        "hourly_human_msgs_wat": {str(h): hour_msgs.get(h, 0) for h in range(24)},
        "design_and_discovery_chat_footprint": {
            "design_keyword_msgs": len(design_and_reject_msgs),
            "chat_time_15m": cluster_human_time(design_ts, 15),
        },
        "pr_merge_velocity": {
            "v2_prs_timed": len(pr_cycle_mins),
            "median_min": round(statistics.median(pr_cycle_mins), 1) if pr_cycle_mins else 0,
            "pct_under_5m": round(100.0 * pr_under_5m / len(pr_cycle_mins), 1) if pr_cycle_mins else 0,
            "pct_under_2m": round(100.0 * pr_under_2m / len(pr_cycle_mins), 1) if pr_cycle_mins else 0,
        },
    }

    with open(os.path.join(OUT_DIR, "human_and_discovery_bottlenecks.json"), "w") as f:
        json.dump(out, f, indent=2)

    print("=== HUMAN & DISCOVERY BOTTLENECKS EXTRACTED ===")
    print("Totals:", out["human_message_totals"])
    print("Wait on human (active 0.25-60m):", out["wait_on_human_latency"]["active_session_gaps_0.25_to_60m"])
    print("Wait on human (extended 1h-8h):", out["wait_on_human_latency"]["extended_blocks_1h_to_8h"]["count"], "blocks,", out["wait_on_human_latency"]["extended_blocks_1h_to_8h"]["total_hrs"], "hrs")
    print("Top 5 human thread concentration:")
    for t in top_human_threads[:5]:
        print(f"  {t['msgs']:3d} msgs ({t['share_pct']:4.1f}%) | {t['runs']:3d} runs | {t['title']}")
    print("Repeat themes:")
    for k, v in out["repeat_themes"].items():
        print(f"  {k:28s}: {v['msgs']:3d} msgs ({v['pct_of_unique']:4.1f}%) across {v['distinct_threads']:2d} threads")


if __name__ == "__main__":
    main()
