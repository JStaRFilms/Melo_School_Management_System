#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 04: Deep Human Interaction Analysis, Local Review Effectiveness & Token Accounting Verification
Read-only against statev2.sqlite and frozen data/*.json.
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
DB_PATH = os.path.expanduser("~/.takomi-code/userdata/statev2.sqlite")
WAT = timezone(timedelta(hours=1))


def strip_citations_and_codeblocks(text):
    """Separate John's own typed prose from pasted t3-citation quotes, code blocks, and URLs."""
    # Remove [Assistant quote](t3-citation://...) style markdown links and quoted blocks
    no_cit = re.sub(r"\[[^\]]*\]\(t3-citation://[^)]+\)", " ", text)
    no_code = re.sub(r"```[\s\S]*?```", " ", no_cit)
    no_urls = re.sub(r"https?://\S+", " ", no_code)
    return no_urls.strip()


def classify_human_message(text, is_first_in_thread):
    """Rule-based multi-signal primary category & interaction-type classifier (audited by specialist subagent)."""
    t = text.strip()
    tl = t.lower()

    # Primary category (13 prompt-specified buckets)
    cat = "Other"
    if any(k in tl for k in ["permission", "approve", "allow", "sudo", "secret", "auth", "token", "grant"]):
        cat = "Permission management"
    elif any(k in tl for k in ["vercel", "infisical", "convex deploy", "vps", "worktree", "port", "tailscale", "dns", "env", "build fail", "ci fail", "merge conflict", "checkout", "branch"]):
        cat = "Environment troubleshooting"
    elif any(k in tl for k in ["doop", "canvas", "frame", "first bell", "forest & cream", "color", "colour", "spacing", "layout", "sidebar", "modal", "drawer", "dark mode", "favicon", "mockup", "redesign", "polish", "ui", "ux", "typography", "visual", "button", "icon"]):
        cat = "Design direction"
    elif any(k in tl for k in ["sol-loop", "sol loop", "review", "kilo", "pr #", "pull request", "approve pr", "merge pr", "merge #", "ready to merge", "lgtm"]):
        cat = "Code review"
    elif any(k in tl for k in ["qa", "test", "playwright", "screenshot", "gif", "verify", "browser", "smoke", "staging", "preview", "pilot", "rehearse"]):
        cat = "Quality assurance"
    elif any(k in tl for k in ["bug", "broken", "crash", "error", "fix", "doesn't work", "not working", "wrong", "clipping", "overflow", "404", "500", "stuck", "failing", "fails"]):
        cat = "Debugging"
    elif any(k in tl for k in ["delegate", "subagent", "spawn", "thread", "switch model", "use sol", "use neon", "use opus", "handoff", "fork", "continue where", "keep going", "check on", "status of", "parallel", "agent"]):
        cat = "Agent management"
    elif any(k in tl for k in ["schema", "convex", "table", "index", "query", "mutation", "ledger", "kobo", "rbac", "architecture", "council", "payload", "perf", "cache", "migration", "refactor", "endpoint", "api"]):
        cat = "Architecture"
    elif any(k in tl for k in ["invoice", "fee", "billing", "waiver", "discount", "arrears", "paystack", "mode b", "split", "sponsor", "parent", "guardian", "student", "teacher", "principal", "proprietor", "term", "session", "promotion", "waitlist", "admission", "payroll", "attendance", "gate", "clearance", "receipt", "statement", "report card", "certification", "score", "class"]):
        cat = "Business logic"
    elif any(k in tl for k in ["vision", "trajectory", "strategy", "roadmap", "pitch", "kickoff", "positioning", "brand", "pricing", "plan", "package", "market", "school", "melo v2", "goal"]):
        cat = "Product vision"
    elif any(k in tl for k in ["again", "i already said", "as i said", "i told you", "repeat", "still not", "remember"]):
        cat = "Repeated explanation"
    elif any(k in tl for k in ["yes", "ok", "okay", "sure", "go ahead", "proceed", "do it", "ship", "done", "nice", "thanks", "lol", "lmao"]):
        cat = "Administrative overhead"

    # Interaction tags (can have multiple)
    tags = []
    if is_first_in_thread:
        tags.append("initial_assignment")
    else:
        tags.append("follow_up")

    if re.search(r"\b(yes|yep|yeah|approved|go ahead|proceed|ship it|merge it|do it|looks good|lgtm|perfect|great|nice)\b", tl):
        tags.append("approval")
    if re.search(r"\b(no,|nope|don't|do not|wrong|reject|revert|undo|not what i|scrap|redo|hate|ugly|terrible|bad)\b", tl):
        tags.append("correction_or_rejection")
    if re.search(r"\b(actually|wait|clarify|i meant|to be clear|meaning|specifically|not .* but)\b", tl):
        tags.append("clarification")
    if re.search(r"\b(what if|edge case|except when|unless|archived|excluded|partial|custom amount|legacy|existing school|split|arrears|zero|negative|duplicate)\b", tl):
        tags.append("edge_case_or_requirement")
    if re.search(r"\b(again|already said|told you|still|i mentioned|once more)\b", tl):
        tags.append("repeated_instruction")
    if re.search(r"\b(stuck|blocked|stopped|frozen|timed out|retry|restart|try again|switch to|redirect|stop)\b", tl):
        tags.append("intervention_or_redirect")
    if re.search(r"\b(disagree|i think we should|instead of|rather than|no we need|push back)\b", tl):
        tags.append("disagreement")
    if cat == "Design direction" and re.search(r"\b(change|move|make it|redesign|remove|add|instead|too|better)\b", tl):
        tags.append("design_change")

    return cat, tags


def analyze_local_reviews(threads, subagents):
    """Inspect all V2 review threads/subagents in statev2.sqlite for actual review verdicts & defect findings."""
    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    v2_threads = {t["thread_id"]: t for t in threads if t["scope"] == "v2_core"}
    review_threads = []
    for tid, t in v2_threads.items():
        tl = (t["title"] or "").lower()
        is_rev = (
            "review" in tl
            or "sol-loop" in tl
            or "sol loop" in tl
            or "sol-r" in tid.lower()
            or "sol-review" in tid.lower()
            or "audit" in tl
            or "council" in tl
            or "round " in tl
            or "r2" in tid.lower()
            or "r3" in tid.lower()
        )
        if not is_rev:
            continue

        # Fetch last assistant message for verdict
        msgs = cur.execute(
            "SELECT role, created_at, payload_json FROM orchestration_v2_projection_messages WHERE thread_id=? ORDER BY created_at",
            (tid,)
        ).fetchall()
        asst_texts = []
        for m in msgs:
            if m["role"] == "assistant" and m["payload_json"]:
                try:
                    asst_texts.append(json.loads(m["payload_json"]).get("text") or "")
                except Exception:
                    pass
        full_asst = "\n".join(asst_texts)
        al = full_asst.lower()

        # Detect verdict: blockers / findings / clean pass
        has_blocker = bool(re.search(r"\b(blocker|blocking|critical|high severity|p0|p1|must fix|request changes|changes requested|fail|failed|regression|vulnerability|bug found|issue[s]? found)\b", al))
        has_clean = bool(re.search(r"\b(no blockers|clean pass|lgtm|approved|ready to merge|0 blockers|zero blockers|no issues found|all clear|pass)\b", al))
        # Count numbered findings / severity tags
        sev_high = len(re.findall(r"\b(critical|blocker|p0|p1|high)\b", al))
        sev_med = len(re.findall(r"\b(medium|moderate|p2|warning)\b", al))
        round_m = re.search(r"(?:round|r)\s*([1-9])", tl + " " + tid.lower())
        round_num = int(round_m.group(1)) if round_m else 1

        if has_blocker and not (has_clean and sev_high <= 1 and "no blockers" in al):
            verdict = "issues_found"
        elif has_clean:
            verdict = "clean_pass"
        elif len(full_asst) < 50:
            verdict = "empty_or_failed"
        else:
            verdict = "advisory_or_mixed"

        review_threads.append({
            "thread_id": tid,
            "parent_thread_id": t["parent_thread_id"],
            "title": (t["title"] or "")[:120],
            "provider": t["default_provider"],
            "created_at": t["created_at"],
            "wat_date": t["wat_date"],
            "round": round_num,
            "verdict": verdict,
            "assistant_chars": len(full_asst),
            "sev_high_mentions": sev_high,
            "sev_med_mentions": sev_med,
            "snippet": full_asst.replace("\n", " ")[:240],
        })

    # Also check agent-to-agent challenges to John in the master thread (Plan Melo's Next Architecture)
    # and failed build/test mentions across V2 assistant messages
    v2_tids = list(v2_threads.keys())
    ph = ",".join("?" * len(v2_tids))
    # Count assistant messages mentioning build/typecheck/test failures
    fail_counters = Counter()
    for r in cur.execute(f"SELECT thread_id, payload_json FROM orchestration_v2_projection_messages WHERE role='assistant' AND thread_id IN ({ph})", v2_tids):
        if not r["payload_json"]:
            continue
        txt = (json.loads(r["payload_json"]).get("text") or "").lower()
        if re.search(r"(tsc|typecheck|type-check|type error|ts\d{4}).{0,40}(fail|error)", txt):
            fail_counters["typecheck_failure_mentions"] += 1
        if re.search(r"(vitest|jest|playwright|test suite|unit test|integration test).{0,40}(fail|failed|broken)", txt):
            fail_counters["test_failure_mentions"] += 1
        if re.search(r"(next build|pnpm build|vercel build|build fail|compilation error|build error)", txt):
            fail_counters["build_failure_mentions"] += 1
        if re.search(r"(regression|broke|reintroduced|broke existing)", txt):
            fail_counters["regression_mentions"] += 1
        if re.search(r"(i wouldn.?t|i recommend against|push back|instead of|better not to|risky to|don.?t deploy)", txt):
            fail_counters["agent_pushback_or_caution_mentions"] += 1

    # Check runtime requests details (permission prompts)
    rt_details = []
    for r in cur.execute(f"SELECT runtime_request_id, thread_id, kind, status, created_at, resolved_at, payload_json FROM orchestration_v2_projection_runtime_requests WHERE thread_id IN ({ph})", v2_tids):
        pj = json.loads(r["payload_json"]) if r["payload_json"] else {}
        rt_details.append({
            "id": r["runtime_request_id"],
            "thread_id": r["thread_id"],
            "thread_title": v2_threads[r["thread_id"]]["title"],
            "kind": r["kind"],
            "status": r["status"],
            "created_at": r["created_at"],
            "resolved_at": r["resolved_at"],
            "summary": str(pj)[:220],
        })

    con.close()
    return review_threads, dict(fail_counters), rt_details


def verify_token_pricing_consistency():
    """Verify against usage-scan-cache-v18.json whether reasoning tokens are additive or subset of output tokens."""
    scan = json.load(open(os.path.expanduser("~/.takomi-code/userdata/usage-scan-cache-v18.json")))
    models = scan["models"]
    checks = []
    for fpath, entry in scan["files"].items():
        prov = entry.get("p")
        for r in (entry.get("r") or [])[:5]:
            # [ts, m, s, uncached, cached, cw, out, reasoning, dkey, reportedCostUsd, ...]
            if r[7] > 0 or r[9] is not None:
                checks.append({
                    "provider": prov,
                    "model": models[r[1]],
                    "uncached_in": r[3],
                    "cached_in": r[4],
                    "cache_w": r[5],
                    "out": r[6],
                    "reasoning": r[7],
                    "reported_cost_usd": r[9],
                })
                if len(checks) >= 20:
                    return checks
    return checks


def main():
    human_msgs = json.load(open(os.path.join(OUT_DIR, "human_messages_v2.json")))
    threads = json.load(open(os.path.join(OUT_DIR, "takomi_threads.json")))
    subagents = json.load(open(os.path.join(OUT_DIR, "takomi_subagents.json")))

    seen_threads = set()
    cat_counts = Counter()
    tag_counts = Counter()
    cat_words = Counter()
    typed_words_total = 0
    typed_chars_total = 0
    classified = []
    examples_by_cat = defaultdict(list)

    for hm in human_msgs:
        tid = hm["thread_id"]
        is_first = tid not in seen_threads
        seen_threads.add(tid)
        cat, tags = classify_human_message(hm["text"], is_first)
        typed_clean = strip_citations_and_codeblocks(hm["text"])
        tw = len(re.findall(r"\S+", typed_clean))
        tc = len(typed_clean)
        typed_words_total += tw
        typed_chars_total += tc

        cat_counts[cat] += 1
        cat_words[cat] += tw
        for tg in tags:
            tag_counts[tg] += 1

        rec = {
            "message_id": hm["message_id"],
            "thread_id": tid,
            "thread_title": hm["thread_title"],
            "created_at": hm["created_at"],
            "wat_date": hm["wat_date"],
            "raw_words": hm["words"],
            "raw_chars": hm["chars"],
            "typed_words": tw,
            "typed_chars": tc,
            "category": cat,
            "tags": tags,
            "preview": typed_clean.replace("\n", " ")[:220],
        }
        classified.append(rec)
        if len(examples_by_cat[cat]) < 5 and tw >= 8:
            examples_by_cat[cat].append({
                "date": hm["wat_date"],
                "thread": hm["thread_title"][:60],
                "preview": typed_clean.replace("\n", " ")[:200],
            })

    review_threads, fail_counters, rt_details = analyze_local_reviews(threads, subagents)
    pricing_samples = verify_token_pricing_consistency()

    # Summarize reviews
    rev_by_verdict = Counter(r["verdict"] for r in review_threads)
    rev_by_provider = Counter(r["provider"] for r in review_threads)
    rev_by_round = Counter(r["round"] for r in review_threads)

    out = {
        "human_interaction": {
            "total_genuine_human_messages": len(human_msgs),
            "raw_words": sum(h["words"] for h in human_msgs),
            "raw_chars": sum(h["chars"] for h in human_msgs),
            "typed_prose_words_ex_citations": typed_words_total,
            "typed_prose_chars_ex_citations": typed_chars_total,
            "citation_and_codeblock_chars": sum(h["chars"] for h in human_msgs) - typed_chars_total,
            "est_human_prompt_tokens_raw": round(sum(h["chars"] for h in human_msgs) / 4.0),
            "est_human_prompt_tokens_typed": round(typed_chars_total / 4.0),
            "category_counts": dict(cat_counts.most_common()),
            "category_typed_words": dict(cat_words.most_common()),
            "interaction_tag_counts": dict(tag_counts.most_common()),
            "representative_examples": dict(examples_by_cat),
        },
        "local_code_reviews": {
            "total_review_audit_council_threads": len(review_threads),
            "by_verdict": dict(rev_by_verdict),
            "by_provider": dict(rev_by_provider),
            "by_round": dict(sorted(rev_by_round.items())),
            "sample_reviews": review_threads[:40],
        },
        "failure_and_pushback_signals": fail_counters,
        "runtime_requests_v2": {
            "count": len(rt_details),
            "by_kind": dict(Counter(r["kind"] for r in rt_details)),
            "by_status": dict(Counter(r["status"] for r in rt_details)),
            "items": rt_details,
        },
        "pricing_consistency_samples": pricing_samples,
    }

    with open(os.path.join(OUT_DIR, "human_and_reviews_analysis.json"), "w") as f:
        json.dump(out, f, indent=2)

    with open(os.path.join(OUT_DIR, "local_reviews_v2.csv"), "w", newline="") as f:
        if review_threads:
            w = csv.DictWriter(f, fieldnames=list(review_threads[0].keys()))
            w.writeheader()
            w.writerows(review_threads)

    print("=== HUMAN INTERACTION & REVIEWS SUMMARY ===")
    print("Typed prose words (ex citations/code):", typed_words_total, "vs raw:", sum(h["words"] for h in human_msgs))
    print("Categories:", dict(cat_counts.most_common()))
    print("Tags:", dict(tag_counts.most_common()))
    print("Local review threads:", len(review_threads), "| Verdicts:", dict(rev_by_verdict), "| Providers:", dict(rev_by_provider))
    print("Failure/pushback signals:", fail_counters)
    print("Pricing consistency samples (first 5):", pricing_samples[:5])


if __name__ == "__main__":
    main()
