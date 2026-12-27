#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 03: Complete Multi-Provider Token Accounting, Commercial API Pricing & Timeline/Concurrency
Reconciles:
  1. ~/.takomi-code/userdata/usage-antigravity-cache-v1.json (Antigravity Gemini 4 Neon / Claude Opus 5.5)
  2. ~/.takomi-code/userdata/usage-scan-cache-v18.json (Takomi/Pi, Codex active, Claude active)
  3. ~/.codex/archived_sessions/*.jsonl (uncached Codex archived sessions)
  4. ~/.codex-t3/**/*.jsonl (uncached codex_2 sessions!)
  5. ~/.claude/projects/**/*.jsonl (any uncached Claude sessions, excluding audit session!)
Prices every request against ~/.takomi-code/userdata/usage-model-rates.json (matching usagePricing.ts).
Builds exact Africa/Lagos (WAT) timeline, human active time (5/15/30 min thresholds), wall-clock union time, and concurrency.
"""
import csv
import glob
import json
import os
import re
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")

WAT = timezone(timedelta(hours=1))
V2_START_MS = int(datetime(2026, 11, 28, 23, 56, 0, tzinfo=timezone.utc).timestamp() * 1000)
AUDIT_CUTOFF_MS = int(datetime(2026, 12, 21, 16, 30, 0, tzinfo=timezone.utc).timestamp() * 1000)
# Current audit conversation IDs to exclude explicitly
EXCLUDED_AUDIT_IDS = {
    "fc92fda8-25bc-4ff3-b3a7-c0713906c7ca",
    "8f38d708-b99b-4778-86e6-7e80191c7f44",
}

SPEEDS = ["standard", "fast", "ultrafast"]
FIRST_PARTY_PREFIXES = ("anthropic", "deepseek", "gemini", "meta", "mistral", "openai", "xai")


def load_rate_table():
    """Parse ~/.takomi-code/userdata/usage-model-rates.json mirroring usagePricing.ts."""
    p = os.path.expanduser("~/.takomi-code/userdata/usage-model-rates.json")
    raw = json.load(open(p))
    doc = raw.get("document", {})
    fetched_at_ms = raw.get("fetchedAtMs")

    def read_rates(entry, suffix="", base=None):
        inp = entry.get(f"input_cost_per_token{suffix}")
        out = entry.get(f"output_cost_per_token{suffix}")
        if out is None and base:
            out = base["in_out_fallback"]
        if not isinstance(inp, (int, float)) or not isinstance(out, (int, float)):
            return None
        cr = entry.get(f"cache_read_input_token_cost{suffix}")
        cw = entry.get(f"cache_creation_input_token_cost{suffix}")
        cw1 = entry.get(f"cache_creation_input_token_cost_above_1hr{suffix}")
        if not isinstance(cr, (int, float)):
            cr = (base["cache_read"] / base["input"] * inp) if (base and base["input"] > 0) else inp
        if not isinstance(cw, (int, float)):
            cw = (base["cache_write"] / base["input"] * inp) if (base and base["input"] > 0) else inp
        if not isinstance(cw1, (int, float)):
            cw1 = cw
        return {
            "input": float(inp),
            "output": float(out),
            "cache_read": float(cr),
            "cache_write": float(cw),
            "cache_write_1h": float(cw1),
            "in_out_fallback": float(out),
        }

    table = {}
    for name, entry in doc.items():
        if not isinstance(entry, dict):
            continue
        std = read_rates(entry, "")
        if not std:
            continue
        # context tiers (e.g. _above_200k_tokens)
        tiers = []
        for k in entry.keys():
            m = re.match(r"^input_cost_per_token_above_(\d+)k_tokens$", k)
            if m:
                thr = int(m.group(1)) * 1000
                tr = read_rates(entry, f"_above_{m.group(1)}k_tokens", std)
                if tr:
                    tiers.append((thr, tr))
        tiers.sort(key=lambda x: -x[0])

        # fast priority multiplier
        fast_mult = None
        pse = entry.get("provider_specific_entry")
        if isinstance(pse, dict) and isinstance(pse.get("fast"), (int, float)) and pse["fast"] > 0:
            fast_mult = float(pse["fast"])
        fast_rates = None
        if fast_mult:
            fast_rates = {k: v * fast_mult for k, v in std.items()}
        else:
            fast_rates = read_rates(entry, "_priority", std)

        table[name.lower()] = {"standard": std, "fast": fast_rates, "tiers": tiers, "source_key": name}

    # Build normalized bare-name aliases preferring first-party providers
    alias_map = {}
    for k, val in table.items():
        parts = k.split("/")
        bare = parts[-1]
        # strip amazon/bedrock prefixes like anthropic.claude-... or openai.gpt-...
        bare_clean = re.sub(r"^(global\.|us\.|eu\.)?(anthropic|openai|google|meta)\.", "", bare)
        is_fp = parts[0] in FIRST_PARTY_PREFIXES or len(parts) == 1
        for cand in {bare, bare_clean}:
            if not cand:
                continue
            if cand not in alias_map or (is_fp and not alias_map[cand][1]):
                alias_map[cand] = (val, is_fp)

    for cand, (val, _) in alias_map.items():
        if cand not in table:
            table[cand] = val

    return table, fetched_at_ms


def normalize_model_name(model):
    if not model:
        return "unknown"
    m = model.strip()
    # Strip provider prefixes like openai-codex/, openai/, google/, anthropic/
    m_bare = re.sub(r"^(openai-codex|openai|anthropic|google|gemini|vertex_ai|perplexity|azure_ai|azure)/", "", m, flags=re.I)
    # Strip Antigravity effort suffixes like -high, -medium, -low, -xhigh for pricing lookup (keep original separately)
    return m_bare


def lookup_rate(rate_table, model_name):
    if not model_name:
        return None
    m = model_name.lower().strip()
    bare = normalize_model_name(m).lower()
    bare_no_effort = re.sub(r"-(xhigh|high|medium|low)$", "", bare)
    for cand in (m, bare, bare_no_effort, f"gemini/{bare_no_effort}", f"openai/{bare_no_effort}", f"anthropic/{bare_no_effort}"):
        if cand in rate_table:
            return rate_table[cand]
    return None


def price_record(rate_table, model, uncached_in, cached_in, cache_w, cache_w_1h, out, reasoning, speed="standard", model_calls=1):
    """
    Calculate commercial API USD cost and prompt-cache savings mirroring Takomi usagePricing.ts:
      - Reasoning tokens are ALREADY included in outputTokens (do NOT charge twice!).
      - cacheCreation1hTokens is a subset of cacheCreationTokens.
      - Context tiers compare average prompt per call against thresholdTokens.
    """
    rate_obj = lookup_rate(rate_table, model)
    if not rate_obj:
        return None, None, 0.0
    total_prompt = uncached_in + cached_in + cache_w
    avg_prompt = total_prompt / max(1, model_calls)
    r = rate_obj["standard"]
    for thr, tr in rate_obj["tiers"]:
        if avg_prompt > thr:
            r = tr
            break
    if speed == "fast" and rate_obj.get("fast"):
        r = rate_obj["fast"]

    one_hr = min(cache_w_1h, cache_w)
    five_m = max(0, cache_w - one_hr)
    cost = (
        uncached_in * r["input"]
        + cached_in * r["cache_read"]
        + five_m * r["cache_write"]
        + one_hr * r["cache_write_1h"]
        + out * r["output"]
    )
    cache_savings = cached_in * max(0.0, r["input"] - r["cache_read"])
    return cost, rate_obj["source_key"], cache_savings


def build_attribution_maps():
    """Load Takomi thread scopes & provider bindings from Script 02 outputs."""
    threads = {t["thread_id"]: t for t in json.load(open(os.path.join(OUT_DIR, "takomi_threads.json")))}
    bindings = json.load(open(os.path.join(OUT_DIR, "takomi_provider_bindings.json")))

    native_to_scope = {}
    native_to_thread = {}
    for b in bindings:
        nid = b.get("native_id")
        if nid:
            native_to_scope[nid] = b["scope"]
            native_to_thread[nid] = b["thread_id"]

    # Also check Antigravity brain directories to map any unlinked Antigravity .db files by checking transcript.jsonl / workspace path
    ag_brain_roots = glob.glob(os.path.expanduser("~/.takomi-code/userdata/providers/antigravity/*/antigravity-acp/brain/*"))
    ag_brain_roots += glob.glob(os.path.expanduser("~/.gemini/antigravity-cli/brain/*"))
    brain_melo_map = {}
    for bdir in ag_brain_roots:
        cid = os.path.basename(bdir)
        if cid in EXCLUDED_AUDIT_IDS:
            brain_melo_map[cid] = "audit_excluded"
            continue
        if cid in native_to_scope:
            continue
        tlog = os.path.join(bdir, ".system_generated", "logs", "transcript.jsonl")
        if os.path.exists(tlog):
            try:
                with open(tlog, errors="ignore") as f:
                    head = f.read(16000)
                if "Melo_School_Management_System" in head or "Melo V2" in head or "meloschool" in head.lower():
                    brain_melo_map[cid] = "melo_via_brain"
                else:
                    brain_melo_map[cid] = "other_project"
            except Exception:
                pass

    return threads, native_to_scope, native_to_thread, brain_melo_map


def classify_session_file(fpath, session_id, first_ts_ms, native_to_scope, brain_melo_map, cwd=None):
    """Determine project & scope for any session file or Antigravity DB."""
    if session_id in EXCLUDED_AUDIT_IDS or any(ex in fpath for ex in EXCLUDED_AUDIT_IDS):
        return "audit_excluded", "explicit_audit_id"

    # 1. Exact native_id binding from Takomi statev2.sqlite
    if session_id and session_id in native_to_scope:
        return native_to_scope[session_id], "statev2_binding"

    # Check if filename contains a UUID bound in statev2
    for m in re.finditer(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", os.path.basename(fpath)):
        u = m.group(0)
        if u in EXCLUDED_AUDIT_IDS:
            return "audit_excluded", "explicit_audit_id"
        if u in native_to_scope:
            return native_to_scope[u], "statev2_uuid_match"

    # 2. Check path/cwd for Melo
    combined_path = (fpath + " " + (cwd or "")).lower()
    if "melo_school_management_system" in combined_path or "melo-school-management-system" in combined_path:
        if first_ts_ms and first_ts_ms >= AUDIT_CUTOFF_MS:
            return "audit_excluded", "post_cutoff"
        if first_ts_ms and first_ts_ms < V2_START_MS:
            return "v1_pre_v2", "path_pre_v2"
        # Distinguish V1 parallel maintenance worktrees Nov 29 - Dec 4
        if any(k in combined_path for k in ["feat-162-164", "fix-171", "fix-152", "fix-154", "fix-155", "161-posthog", "report-card-redesign", "exam-recording"]):
            return "v1_parallel_maintenance", "path_v1_worktree"
        if "v2" in combined_path or (first_ts_ms and first_ts_ms >= int(datetime(2026, 12, 3, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)):
            return "v2_core", "path_melo_v2"
        return "v1_parallel_maintenance", "path_melo_overlap"

    # 3. Brain dir match for Antigravity
    if session_id and session_id in brain_melo_map:
        bm = brain_melo_map[session_id]
        if bm == "audit_excluded":
            return "audit_excluded", "brain_audit"
        if bm == "melo_via_brain":
            if first_ts_ms and first_ts_ms >= AUDIT_CUTOFF_MS:
                return "audit_excluded", "brain_post_cutoff"
            if first_ts_ms and first_ts_ms < V2_START_MS:
                return "v1_pre_v2", "brain_pre_v2"
            return "v2_core", "brain_melo_v2"
        return "other_project", "brain_other"

    # 4. Clearly another workspace
    other_ws = ["tantic", "takomi-code", "jrevshare", "whatsappreplybot", "chronicles", "doop", "obca", "jstarfilms", "vibecode", "creativeos", "social-media", "workstation-ops", "personal-agent"]
    if any(o in combined_path for o in other_ws):
        return "other_project", "path_other_ws"

    return "other_project", "unmatched_non_melo"


def parse_codex_jsonl_file(fpath):
    """Directly parse a Codex JSONL file (archived_sessions or codex-t3) for exact token_usage_record rows."""
    cwd = None
    session_id = None
    plan_type = None
    records = []
    # Keep track of response_ids inside this file
    with open(fpath, errors="ignore") as fh:
        for line in fh:
            try:
                obj = json.loads(line)
            except Exception:
                continue
            t = obj.get("type")
            p = obj.get("payload")
            if not isinstance(p, dict):
                continue
            if t == "session_meta":
                cwd = p.get("cwd") or cwd
                session_id = p.get("session_id") or p.get("id") or session_id
            elif t == "turn_context":
                cwd = p.get("cwd") or cwd
            elif t == "event_msg" and p.get("type") == "token_count":
                rl = p.get("rate_limits")
                if isinstance(rl, dict) and rl.get("plan_type"):
                    plan_type = rl.get("plan_type")
            elif t == "token_usage_record":
                u = p.get("usage")
                if not isinstance(u, dict):
                    continue
                ts_str = obj.get("timestamp")
                ts_ms = int(datetime.fromisoformat(ts_str.replace("Z", "+00:00")).timestamp() * 1000) if ts_str else 0
                model = p.get("model") or "gpt-6.2-sol"
                sid = p.get("session_id") or session_id or os.path.basename(fpath)
                resp_id = p.get("response_id")
                dedupe = json.dumps(["codex", sid, resp_id], separators=(",", ":")) if resp_id else f"codex_direct:{fpath}:{obj.get('ordinal')}"
                inp_total = int(u.get("input_tokens") or 0)
                cached = int(u.get("cached_input_tokens") or 0)
                cache_w = int(u.get("cache_write_input_tokens") or 0)
                # In OpenAI/Codex API, input_tokens INCLUDES cached_input_tokens!
                uncached = max(0, inp_total - cached)
                out_total = int(u.get("output_tokens") or 0)
                reasoning = int(u.get("reasoning_output_tokens") or 0)
                # In OpenAI Responses API & usagePricing.ts, output_tokens ALREADY INCLUDES reasoning_output_tokens.
                records.append({
                    "ts_ms": ts_ms,
                    "model": model,
                    "session_id": sid,
                    "uncached_in": uncached,
                    "cached_in": cached,
                    "cache_w": cache_w,
                    "cache_w_1h": 0,
                    "out": out_total,
                    "reasoning": reasoning,
                    "dedupe_key": dedupe,
                    "reported_cost": None,
                    "speed": "standard",
                })
    return cwd, session_id, plan_type, records


def parse_claude_jsonl_file(fpath):
    """Parse an uncached Claude Code JSONL file for assistant message usage."""
    cwd = None
    session_id = os.path.splitext(os.path.basename(fpath))[0]
    records = []
    seen_req = set()
    with open(fpath, errors="ignore") as fh:
        for line in fh:
            try:
                obj = json.loads(line)
            except Exception:
                continue
            if obj.get("cwd") and not cwd:
                cwd = obj.get("cwd")
            if obj.get("type") == "assistant" and isinstance(obj.get("message"), dict):
                msg = obj["message"]
                u = msg.get("usage")
                if not isinstance(u, dict):
                    continue
                mid = msg.get("id") or obj.get("uuid")
                if mid in seen_req:
                    continue
                seen_req.add(mid)
                ts_str = obj.get("timestamp")
                ts_ms = int(datetime.fromisoformat(ts_str.replace("Z", "+00:00")).timestamp() * 1000) if ts_str else 0
                records.append({
                    "ts_ms": ts_ms,
                    "model": msg.get("model") or "claude-opus-5-5",
                    "session_id": obj.get("sessionId") or session_id,
                    "uncached_in": int(u.get("input_tokens") or 0),
                    "cached_in": int(u.get("cache_read_input_tokens") or 0),
                    "cache_w": int(u.get("cache_creation_input_tokens") or 0),
                    "cache_w_1h": 0,
                    "out": int(u.get("output_tokens") or 0),
                    "reasoning": 0,
                    "dedupe_key": f"claude:{mid}",
                    "reported_cost": None,
                    "speed": "standard",
                })
    return cwd, session_id, records


def merge_intervals(intervals):
    """Merge overlapping (start_ms, end_ms) intervals and return union duration in ms + merged list."""
    valid = sorted((s, e) for s, e in intervals if s is not None and e is not None and e > s)
    if not valid:
        return 0, []
    merged = [list(valid[0])]
    for s, e in valid[1:]:
        if s <= merged[-1][1]:
            if e > merged[-1][1]:
                merged[-1][1] = e
        else:
            merged.append([s, e])
    total_ms = sum(e - s for s, e in merged)
    return total_ms, [(s, e) for s, e in merged]


def compute_concurrency(intervals):
    """Exact sweep-line concurrency over (start_ms, end_ms) intervals."""
    events = []
    for s, e in intervals:
        if s is not None and e is not None and e > s:
            events.append((s, 1))
            events.append((e, -1))
    if not events:
        return {"peak": 0, "peak_at_wat": None, "avg_when_active": 0.0, "parallel_ms": 0, "sequential_ms": 0, "union_ms": 0, "aggregate_ms": 0}
    events.sort(key=lambda x: (x[0], x[1]))
    active = 0
    peak = 0
    peak_ts = None
    prev_ts = events[0][0]
    union_ms = 0
    parallel_ms = 0
    sequential_ms = 0
    weighted_ms = 0
    for ts, delta in events:
        dt = ts - prev_ts
        if dt > 0 and active > 0:
            union_ms += dt
            weighted_ms += active * dt
            if active >= 2:
                parallel_ms += dt
            else:
                sequential_ms += dt
        active += delta
        if active > peak:
            peak = active
            peak_ts = ts
        prev_ts = ts
    peak_wat = datetime.fromtimestamp(peak_ts / 1000.0, tz=timezone.utc).astimezone(WAT).isoformat() if peak_ts else None
    return {
        "peak": peak,
        "peak_at_wat": peak_wat,
        "avg_when_active": round(weighted_ms / union_ms, 3) if union_ms > 0 else 0.0,
        "union_ms": union_ms,
        "aggregate_ms": weighted_ms,
        "parallel_ms": parallel_ms,
        "sequential_ms": sequential_ms,
    }


def compute_human_active_time(timestamps_ms, threshold_min):
    """
    Estimate active human session time using inactivity threshold T minutes.
    Between consecutive human messages separated by dt <= T min, add dt.
    For each isolated session / first message in a cluster, add a small fixed interaction credit:
      we compute BOTH (a) pure inter-message gap sum + 1 min/cluster minimum, and
      (b) cluster span + leading reading/prompting allowance (2 min per cluster).
    """
    if not timestamps_ms:
        return {"sessions": 0, "active_minutes_strict": 0.0, "active_minutes_with_entry": 0.0, "longest_session_minutes": 0.0}
    ts = sorted(timestamps_ms)
    thr_ms = threshold_min * 60 * 1000
    sessions = []
    cur_start = ts[0]
    cur_end = ts[0]
    cur_count = 1
    for t in ts[1:]:
        if t - cur_end <= thr_ms:
            cur_end = t
            cur_count += 1
        else:
            sessions.append((cur_start, cur_end, cur_count))
            cur_start = t
            cur_end = t
            cur_count = 1
    sessions.append((cur_start, cur_end, cur_count))

    strict_ms = sum((e - s) + 60_000 for s, e, _ in sessions)  # 1 min floor per cluster
    with_entry_ms = sum((e - s) + 120_000 for s, e, _ in sessions)  # 2 min prompt/read allowance per cluster
    longest_ms = max((e - s) for s, e, _ in sessions)
    return {
        "sessions": len(sessions),
        "active_minutes_strict": round(strict_ms / 60_000.0, 1),
        "active_minutes_with_entry": round(with_entry_ms / 60_000.0, 1),
        "longest_session_minutes": round(longest_ms / 60_000.0, 1),
        "longest_session_start_wat": datetime.fromtimestamp(max(sessions, key=lambda x: x[1] - x[0])[0] / 1000.0, tz=timezone.utc).astimezone(WAT).isoformat(),
        "longest_session_end_wat": datetime.fromtimestamp(max(sessions, key=lambda x: x[1] - x[0])[1] / 1000.0, tz=timezone.utc).astimezone(WAT).isoformat(),
    }


def main():
    rate_table, rates_fetched_ms = load_rate_table()
    threads, native_to_scope, native_to_thread, brain_melo_map = build_attribution_maps()

    all_requests = []  # unified deduplicated list of requests across ALL sources
    seen_dedupe = set()
    duplicate_skips = Counter()
    source_stats = defaultdict(lambda: {"files": 0, "raw_records": 0, "kept_records": 0, "melo_v2_records": 0})
    codex_plan_types = Counter()
    session_summaries = []

    # --- SOURCE 1: usage-scan-cache-v18.json (pi/takomi, codex/sessions, claude/projects) ---
    scan_path = os.path.expanduser("~/.takomi-code/userdata/usage-scan-cache-v18.json")
    scan = json.load(open(scan_path))
    scan_models = scan["models"]
    scan_sessions = scan["sessions"]
    scanned_paths = set(scan["files"].keys())

    for fpath, entry in scan["files"].items():
        prov = entry.get("p", "unknown")
        rows = list(entry.get("r") or []) + list(entry.get("t") or [])
        source_stats[f"scan_cache:{prov}"]["files"] += 1
        source_stats[f"scan_cache:{prov}"]["raw_records"] += len(rows)
        if not rows:
            continue
        first_ts = min((r[0] for r in rows if isinstance(r[0], (int, float)) and r[0] > 0), default=0)
        first_sid = scan_sessions[rows[0][2]] if rows[0][2] < len(scan_sessions) else os.path.basename(fpath)

        # For codex files in scan cache, read first 15 lines for cwd if not in path
        cwd = None
        if prov == "codex" and os.path.exists(fpath):
            try:
                with open(fpath, errors="ignore") as fh:
                    for _ in range(12):
                        l = fh.readline()
                        if not l: break
                        if '"cwd"' in l:
                            o = json.loads(l)
                            p = o.get("payload") if isinstance(o.get("payload"), dict) else o
                            if isinstance(p, dict) and p.get("cwd"):
                                cwd = p["cwd"]
                                break
            except Exception:
                pass

        scope, attr_reason = classify_session_file(fpath, first_sid, first_ts, native_to_scope, brain_melo_map, cwd=cwd)
        sess_tot = Counter()
        sess_cost = 0.0
        sess_models = Counter()

        for r in rows:
            ts_ms = int(r[0])
            model = scan_models[r[1]]
            sid = scan_sessions[r[2]]
            uncached = int(r[3])
            cached = int(r[4])
            cache_w = int(r[5])
            out = int(r[6])
            reasoning = int(r[7])
            dkey = r[8]
            rep_cost = r[9]
            speed = SPEEDS[r[10]] if isinstance(r[10], int) and 0 <= r[10] < len(SPEEDS) else "standard"
            cache_w_1h = int(r[13]) if len(r) > 13 and isinstance(r[13], (int, float)) else 0
            model_calls = int(r[14]) if len(r) > 14 and isinstance(r[14], (int, float)) else 1

            if dkey and dkey in seen_dedupe:
                duplicate_skips[f"scan_cache:{prov}"] += 1
                continue
            sig_key = f"sig:{sid}:{ts_ms}:{uncached}:{cached}:{out}"
            if sig_key in seen_dedupe:
                duplicate_skips[f"scan_cache:{prov}"] += 1
                continue
            if dkey:
                seen_dedupe.add(dkey)
            seen_dedupe.add(sig_key)

            cost_usd, rate_key, cache_sav = price_record(rate_table, model, uncached, cached, cache_w, cache_w_1h, out, reasoning, speed, model_calls)
            source_stats[f"scan_cache:{prov}"]["kept_records"] += 1
            if scope == "v2_core":
                source_stats[f"scan_cache:{prov}"]["melo_v2_records"] += 1

            rec = {
                "source": f"scan_cache:{prov}",
                "provider": prov,
                "scope": scope,
                "attr_reason": attr_reason,
                "file": fpath,
                "session_id": sid,
                "ts_ms": ts_ms,
                "wat_date": datetime.fromtimestamp(ts_ms / 1000.0, tz=timezone.utc).astimezone(WAT).strftime("%Y-%m-%d") if ts_ms > 0 else None,
                "model_raw": model,
                "model": normalize_model_name(model),
                "uncached_in": uncached,
                "cached_in": cached,
                "cache_w": cache_w,
                "cache_w_1h": cache_w_1h,
                "out": out,
                "reasoning": reasoning,
                "total_tokens": uncached + cached + cache_w + out,
                "model_calls": model_calls,
                "speed": speed,
                "reported_cost_usd": rep_cost,
                "api_cost_usd": cost_usd,
                "cache_savings_usd": cache_sav,
                "rate_key": rate_key,
            }
            all_requests.append(rec)
            sess_tot["reqs"] += model_calls
            sess_tot["tokens"] += rec["total_tokens"]
            sess_cost += cost_usd or 0.0
            sess_models[rec["model"]] += 1

        if scope in ("v2_core", "v1_parallel_maintenance", "v1_pre_v2"):
            session_summaries.append({
                "source": f"scan_cache:{prov}",
                "provider": prov,
                "scope": scope,
                "attr_reason": attr_reason,
                "session_id": first_sid,
                "file": os.path.basename(fpath),
                "first_ts_wat": datetime.fromtimestamp(first_ts / 1000.0, tz=timezone.utc).astimezone(WAT).isoformat() if first_ts else None,
                "primary_model": sess_models.most_common(1)[0][0] if sess_models else "unknown",
                "requests": sess_tot["reqs"],
                "total_tokens": sess_tot["tokens"],
                "api_cost_usd": round(sess_cost, 4),
            })

    # --- SOURCE 2: usage-antigravity-cache-v1.json ---
    ag_path = os.path.expanduser("~/.takomi-code/userdata/usage-antigravity-cache-v1.json")
    ag = json.load(open(ag_path))
    ag_strings = ag["strings"]
    # Build global modelId -> model map from all database model tables (for empty model strings!)
    ag_global_mid_map = {}
    for _dbp, _entry in ag["databases"].items():
        for mid, sidx in (_entry.get("m") or []):
            if sidx is not None and ag_strings[sidx]:
                ag_global_mid_map[mid] = ag_strings[sidx]

    for db_fpath, entry in ag["databases"].items():
        cands = entry.get("c") or []
        source_stats["antigravity_cache"]["files"] += 1
        source_stats["antigravity_cache"]["raw_records"] += len(cands)
        if not cands:
            continue
        cid = os.path.splitext(os.path.basename(db_fpath))[0]
        first_ts = min((c[0] for c in cands if isinstance(c[0], (int, float)) and c[0] > 0), default=0)
        scope, attr_reason = classify_session_file(db_fpath, cid, first_ts, native_to_scope, brain_melo_map)
        ag_inst = "antigravity_2" if "7be9b928" in db_fpath else ("antigravity_1" if "ac0a3dfd" in db_fpath else "antigravity_cli")
        local_mid_map = {mid: ag_strings[sidx] for mid, sidx in (entry.get("m") or []) if sidx is not None and ag_strings[sidx]}

        sess_tot = Counter()
        sess_cost = 0.0
        sess_models = Counter()

        for c in cands:
            ts_ms = int(c[0])
            model = ag_strings[c[1]]
            mid = c[9]
            if not model:
                model = local_mid_map.get(mid) or ag_global_mid_map.get(mid) or f"antigravity_mid_{mid}"
            sid = ag_strings[c[2]] or cid
            uncached = int(c[3])
            cached = int(c[4])
            cache_w = int(c[5])
            out = int(c[6])
            reasoning = int(c[7])
            dkey = c[8]
            keys = c[12] if len(c) > 12 and isinstance(c[12], list) else []

            # Deduplicate across all keys
            dup = False
            for k in ([dkey] if dkey else []) + keys:
                if k and k in seen_dedupe:
                    dup = True
                    break
            if dup:
                duplicate_skips["antigravity_cache"] += 1
                continue
            for k in ([dkey] if dkey else []) + keys:
                if k:
                    seen_dedupe.add(k)

            cost_usd, rate_key, cache_sav = price_record(rate_table, model, uncached, cached, cache_w, 0, out, reasoning, "standard", 1)
            source_stats["antigravity_cache"]["kept_records"] += 1
            if scope == "v2_core":
                source_stats["antigravity_cache"]["melo_v2_records"] += 1

            rec = {
                "source": "antigravity_cache",
                "provider": ag_inst,
                "scope": scope,
                "attr_reason": attr_reason,
                "file": db_fpath,
                "session_id": sid,
                "ts_ms": ts_ms,
                "wat_date": datetime.fromtimestamp(ts_ms / 1000.0, tz=timezone.utc).astimezone(WAT).strftime("%Y-%m-%d") if ts_ms > 0 else None,
                "model_raw": model,
                "model": normalize_model_name(model),
                "uncached_in": uncached,
                "cached_in": cached,
                "cache_w": cache_w,
                "cache_w_1h": 0,
                "out": out,
                "reasoning": reasoning,
                "total_tokens": uncached + cached + cache_w + out,
                "model_calls": 1,
                "speed": "standard",
                "reported_cost_usd": None,
                "api_cost_usd": cost_usd,
                "cache_savings_usd": cache_sav,
                "rate_key": rate_key,
            }
            all_requests.append(rec)
            sess_tot["reqs"] += 1
            sess_tot["tokens"] += rec["total_tokens"]
            sess_cost += cost_usd or 0.0
            sess_models[rec["model"]] += 1

        if scope in ("v2_core", "v1_parallel_maintenance", "v1_pre_v2"):
            session_summaries.append({
                "source": "antigravity_cache",
                "provider": ag_inst,
                "scope": scope,
                "attr_reason": attr_reason,
                "session_id": cid,
                "file": os.path.basename(db_fpath),
                "first_ts_wat": datetime.fromtimestamp(first_ts / 1000.0, tz=timezone.utc).astimezone(WAT).isoformat() if first_ts else None,
                "primary_model": sess_models.most_common(1)[0][0] if sess_models else "unknown",
                "requests": sess_tot["reqs"],
                "total_tokens": sess_tot["tokens"],
                "api_cost_usd": round(sess_cost, 4),
            })

    # --- SOURCE 3 & 4: Uncached Codex archived_sessions & codex-t3 (codex_2) ---
    for src_label, prov_label, pat in [
        ("codex_archived_direct", "codex", "~/.codex/archived_sessions/*.jsonl"),
        ("codex_t3_direct", "codex_2", "~/.codex-t3/**/*.jsonl"),
    ]:
        files = sorted(glob.glob(os.path.expanduser(pat), recursive=True))
        for fpath in files:
            if fpath in scanned_paths:
                continue
            cwd, sid, plan_type, recs = parse_codex_jsonl_file(fpath)
            if plan_type:
                codex_plan_types[f"{prov_label}:{plan_type}"] += 1
            source_stats[src_label]["files"] += 1
            source_stats[src_label]["raw_records"] += len(recs)
            if not recs:
                continue
            first_ts = min((r["ts_ms"] for r in recs if r["ts_ms"] > 0), default=0)
            scope, attr_reason = classify_session_file(fpath, sid, first_ts, native_to_scope, brain_melo_map, cwd=cwd)
            sess_tot = Counter()
            sess_cost = 0.0
            sess_models = Counter()

            for r in recs:
                dkey = r["dedupe_key"]
                sig_key = f"sig:{r['session_id']}:{r['ts_ms']}:{r['uncached_in']}:{r['cached_in']}:{r['out']}"
                if (dkey and dkey in seen_dedupe) or sig_key in seen_dedupe:
                    duplicate_skips[src_label] += 1
                    continue
                if dkey:
                    seen_dedupe.add(dkey)
                seen_dedupe.add(sig_key)
                cost_usd, rate_key, cache_sav = price_record(rate_table, r["model"], r["uncached_in"], r["cached_in"], r["cache_w"], 0, r["out"], r["reasoning"], "standard", 1)
                source_stats[src_label]["kept_records"] += 1
                if scope == "v2_core":
                    source_stats[src_label]["melo_v2_records"] += 1
                rec = {
                    "source": src_label,
                    "provider": prov_label,
                    "scope": scope,
                    "attr_reason": attr_reason,
                    "file": fpath,
                    "session_id": r["session_id"],
                    "ts_ms": r["ts_ms"],
                    "wat_date": datetime.fromtimestamp(r["ts_ms"] / 1000.0, tz=timezone.utc).astimezone(WAT).strftime("%Y-%m-%d") if r["ts_ms"] > 0 else None,
                    "model_raw": r["model"],
                    "model": normalize_model_name(r["model"]),
                    "uncached_in": r["uncached_in"],
                    "cached_in": r["cached_in"],
                    "cache_w": r["cache_w"],
                    "cache_w_1h": 0,
                    "out": r["out"],
                    "reasoning": r["reasoning"],
                    "total_tokens": r["uncached_in"] + r["cached_in"] + r["cache_w"] + r["out"],
                    "model_calls": 1,
                    "speed": "standard",
                    "reported_cost_usd": None,
                    "api_cost_usd": cost_usd,
                    "cache_savings_usd": cache_sav,
                    "rate_key": rate_key,
                }
                all_requests.append(rec)
                sess_tot["reqs"] += 1
                sess_tot["tokens"] += rec["total_tokens"]
                sess_cost += cost_usd or 0.0
                sess_models[rec["model"]] += 1

            if scope in ("v2_core", "v1_parallel_maintenance", "v1_pre_v2"):
                session_summaries.append({
                    "source": src_label,
                    "provider": prov_label,
                    "scope": scope,
                    "attr_reason": attr_reason,
                    "session_id": sid or os.path.basename(fpath),
                    "file": os.path.basename(fpath),
                    "first_ts_wat": datetime.fromtimestamp(first_ts / 1000.0, tz=timezone.utc).astimezone(WAT).isoformat() if first_ts else None,
                    "primary_model": sess_models.most_common(1)[0][0] if sess_models else "unknown",
                    "requests": sess_tot["reqs"],
                    "total_tokens": sess_tot["tokens"],
                    "api_cost_usd": round(sess_cost, 4),
                })

    # --- SOURCE 5: Uncached Claude Code JSONL files ---
    for fpath in sorted(glob.glob(os.path.expanduser("~/.claude/projects/**/*.jsonl"), recursive=True)):
        if fpath in scanned_paths:
            continue
        cwd, sid, recs = parse_claude_jsonl_file(fpath)
        source_stats["claude_direct"]["files"] += 1
        source_stats["claude_direct"]["raw_records"] += len(recs)
        if not recs:
            continue
        first_ts = min((r["ts_ms"] for r in recs if r["ts_ms"] > 0), default=0)
        scope, attr_reason = classify_session_file(fpath, sid, first_ts, native_to_scope, brain_melo_map, cwd=cwd)
        for r in recs:
            if r["dedupe_key"] in seen_dedupe:
                duplicate_skips["claude_direct"] += 1
                continue
            seen_dedupe.add(r["dedupe_key"])
            cost_usd, rate_key, cache_sav = price_record(rate_table, r["model"], r["uncached_in"], r["cached_in"], r["cache_w"], 0, r["out"], 0, "standard", 1)
            source_stats["claude_direct"]["kept_records"] += 1
            if scope == "v2_core":
                source_stats["claude_direct"]["melo_v2_records"] += 1
            all_requests.append({
                "source": "claude_direct",
                "provider": "claude",
                "scope": scope,
                "attr_reason": attr_reason,
                "file": fpath,
                "session_id": r["session_id"],
                "ts_ms": r["ts_ms"],
                "wat_date": datetime.fromtimestamp(r["ts_ms"] / 1000.0, tz=timezone.utc).astimezone(WAT).strftime("%Y-%m-%d") if r["ts_ms"] > 0 else None,
                "model_raw": r["model"],
                "model": normalize_model_name(r["model"]),
                "uncached_in": r["uncached_in"],
                "cached_in": r["cached_in"],
                "cache_w": r["cache_w"],
                "cache_w_1h": 0,
                "out": r["out"],
                "reasoning": 0,
                "total_tokens": r["uncached_in"] + r["cached_in"] + r["cache_w"] + r["out"],
                "model_calls": 1,
                "speed": "standard",
                "reported_cost_usd": None,
                "api_cost_usd": cost_usd,
                "cache_savings_usd": cache_sav,
                "rate_key": rate_key,
            })

    # --- AGGREGATE TOKEN & COST METRICS ---
    def agg_bucket(reqs):
        res = {
            "requests": sum(r["model_calls"] for r in reqs),
            "sessions": len({r["session_id"] for r in reqs}),
            "uncached_in": sum(r["uncached_in"] for r in reqs),
            "cached_in": sum(r["cached_in"] for r in reqs),
            "cache_w": sum(r["cache_w"] for r in reqs),
            "cache_w_1h": sum(r["cache_w_1h"] for r in reqs),
            "out": sum(r["out"] for r in reqs),
            "reasoning": sum(r["reasoning"] for r in reqs),
            "total_tokens": sum(r["total_tokens"] for r in reqs),
            "api_cost_usd": round(sum(r["api_cost_usd"] or 0.0 for r in reqs), 4),
            "cache_savings_usd": round(sum(r.get("cache_savings_usd") or 0.0 for r in reqs), 4),
            "priced_records": sum(1 for r in reqs if r["api_cost_usd"] is not None),
            "unpriced_records": sum(1 for r in reqs if r["api_cost_usd"] is None),
        }
        tot_in = res["uncached_in"] + res["cached_in"] + res["cache_w"]
        res["cache_hit_rate_pct"] = round(100.0 * res["cached_in"] / tot_in, 2) if tot_in > 0 else 0.0
        return res

    by_scope = defaultdict(list)
    for r in all_requests:
        by_scope[r["scope"]].append(r)

    v2_reqs = by_scope["v2_core"]
    v2_plus_overlap_reqs = by_scope["v2_core"] + by_scope["v1_parallel_maintenance"]

    # Breakdowns for V2_core
    by_model = defaultdict(list)
    by_provider = defaultdict(list)
    by_day = defaultdict(list)
    by_hour = defaultdict(list)
    by_source = defaultdict(list)
    by_phase_req = defaultdict(list)
    for r in v2_reqs:
        # Collapse effort suffixes for clean model rollups while keeping exact raw breakdown too
        m_clean = re.sub(r"-(xhigh|high|medium|low)$", "", r["model"])
        by_model[m_clean].append(r)
        by_provider[r["provider"]].append(r)
        if r["wat_date"]:
            by_day[r["wat_date"]].append(r)
            wd = r["wat_date"]
            if wd <= "2026-12-03":
                ph_r = "Phase 1: Planning, Council & Foundation (Nov 29 - Dec 3)"
            elif wd <= "2026-12-08":
                ph_r = "Phase 2: Core Backend & First Bell Wave 1 (Dec 4 - Dec 8)"
            elif wd <= "2026-12-13":
                ph_r = "Phase 3: Full Module Expansion, Mode B & Audits (Dec 9 - Dec 13)"
            elif wd <= "2026-12-17":
                ph_r = "Phase 4: Multi-Class Billing, UX Polish & Prod Cutover (Dec 14 - Dec 17)"
            else:
                ph_r = "Phase 5: Perf Slimming, Test Purge, Billing Emails & Pilot Polish (Dec 18 - Dec 21)"
            by_phase_req[ph_r].append(r)
        if r["ts_ms"] > 0:
            h = datetime.fromtimestamp(r["ts_ms"] / 1000.0, tz=timezone.utc).astimezone(WAT).hour
            by_hour[h].append(r)
        by_source[r["source"]].append(r)

    # Compute share of workstation usage during V2 window (Nov 29 - Dec 21) for subscription allocation!
    v2_window_reqs = [r for r in all_requests if V2_START_MS <= r["ts_ms"] < AUDIT_CUTOFF_MS and r["scope"] != "audit_excluded"]
    ws_melo_v2_tokens = sum(r["total_tokens"] for r in v2_window_reqs if r["scope"] == "v2_core")
    ws_melo_v2_cost = sum(r["api_cost_usd"] or 0.0 for r in v2_window_reqs if r["scope"] == "v2_core")
    ws_all_tokens = sum(r["total_tokens"] for r in v2_window_reqs)
    ws_all_cost = sum(r["api_cost_usd"] or 0.0 for r in v2_window_reqs)
    ws_share_by_provider = {}
    for pkey in sorted({r["provider"] for r in v2_window_reqs}):
        p_all = sum(r["total_tokens"] for r in v2_window_reqs if r["provider"] == pkey)
        p_v2 = sum(r["total_tokens"] for r in v2_window_reqs if r["provider"] == pkey and r["scope"] == "v2_core")
        p_all_c = sum(r["api_cost_usd"] or 0.0 for r in v2_window_reqs if r["provider"] == pkey)
        p_v2_c = sum(r["api_cost_usd"] or 0.0 for r in v2_window_reqs if r["provider"] == pkey and r["scope"] == "v2_core")
        ws_share_by_provider[pkey] = {
            "v2_tokens": p_v2,
            "all_tokens": p_all,
            "v2_token_share_pct": round(100.0 * p_v2 / p_all, 2) if p_all > 0 else 0.0,
            "v2_api_cost_usd": round(p_v2_c, 2),
            "all_api_cost_usd": round(p_all_c, 2),
            "v2_cost_share_pct": round(100.0 * p_v2_c / p_all_c, 2) if p_all_c > 0 else 0.0,
        }

    # --- TIMELINE & CONCURRENCY RECONSTRUCTION (AFRICA/LAGOS) ---
    runs = json.load(open(os.path.join(OUT_DIR, "takomi_runs.json")))
    subagents = json.load(open(os.path.join(OUT_DIR, "takomi_subagents.json")))
    human_msgs = json.load(open(os.path.join(OUT_DIR, "human_messages_v2.json")))

    v2_runs = [r for r in runs if r["scope"] == "v2_core"]
    run_intervals = []
    parent_run_intervals = []
    child_run_intervals = []
    daily_run_intervals = defaultdict(list)
    hourly_activity = defaultdict(lambda: {"human_msgs": 0, "runs": 0, "requests": 0, "tokens": 0})

    for r in v2_runs:
        if r["requested_at"] and r["completed_at"]:
            s_ms = int(datetime.fromisoformat(r["requested_at"].replace("Z", "+00:00")).timestamp() * 1000)
            e_ms = int(datetime.fromisoformat(r["completed_at"].replace("Z", "+00:00")).timestamp() * 1000)
            # Cap single anomalous stuck runs at 6 hours for sanity, while logging raw!
            if e_ms > s_ms and (e_ms - s_ms) <= 6 * 3600 * 1000:
                run_intervals.append((s_ms, e_ms))
                if r["is_delegated_child"]:
                    child_run_intervals.append((s_ms, e_ms))
                else:
                    parent_run_intervals.append((s_ms, e_ms))
                d_wat = datetime.fromtimestamp(s_ms / 1000.0, tz=timezone.utc).astimezone(WAT).strftime("%Y-%m-%d")
                h_wat = datetime.fromtimestamp(s_ms / 1000.0, tz=timezone.utc).astimezone(WAT).hour
                daily_run_intervals[d_wat].append((s_ms, e_ms))
                hourly_activity[h_wat]["runs"] += 1

    human_ts_ms = [
        int(datetime.fromisoformat(h["created_at"].replace("Z", "+00:00")).timestamp() * 1000)
        for h in human_msgs if h.get("created_at")
    ]
    for h in human_msgs:
        if h.get("wat_hour") is not None:
            hourly_activity[h["wat_hour"]]["human_msgs"] += 1
    for hr, rlist in by_hour.items():
        hourly_activity[hr]["requests"] = sum(x["model_calls"] for x in rlist)
        hourly_activity[hr]["tokens"] = sum(x["total_tokens"] for x in rlist)

    conc_all = compute_concurrency(run_intervals)
    conc_parent = compute_concurrency(parent_run_intervals)
    conc_child = compute_concurrency(child_run_intervals)

    human_time = {
        "threshold_5m": compute_human_active_time(human_ts_ms, 5),
        "threshold_15m": compute_human_active_time(human_ts_ms, 15),
        "threshold_30m": compute_human_active_time(human_ts_ms, 30),
    }

    # Daily combined timeline (Nov 28 - Dec 21 WAT)
    daily_timeline = []
    cur_d = datetime(2026, 11, 28, tzinfo=WAT)
    end_d = datetime(2026, 12, 21, tzinfo=WAT)
    git_data = json.load(open(os.path.join(OUT_DIR, "git_engineering_output.json")))
    git_by_day = git_data["gross_true_v2"]["by_day_wat"]
    prs = json.load(open(os.path.join(OUT_DIR, "github_prs.json")))
    v2_prs_by_day = Counter(p["merged_wat_date"] for p in prs if p["is_v2"] and p["state"] == "MERGED" and p["merged_wat_date"])
    human_by_day = defaultdict(list)
    for h in human_msgs:
        if h.get("wat_date"):
            human_by_day[h["wat_date"]].append(int(datetime.fromisoformat(h["created_at"].replace("Z", "+00:00")).timestamp() * 1000))

    while cur_d <= end_d:
        ds = cur_d.strftime("%Y-%m-%d")
        d_reqs = by_day.get(ds, [])
        d_agg = agg_bucket(d_reqs)
        d_conc = compute_concurrency(daily_run_intervals.get(ds, []))
        d_ht15 = compute_human_active_time(human_by_day.get(ds, []), 15)
        d_git = git_by_day.get(ds, {"commits": 0, "add": 0, "del": 0, "app_source_add": 0, "test_add": 0})
        daily_timeline.append({
            "wat_date": ds,
            "human_msgs": len(human_by_day.get(ds, [])),
            "human_active_min_15m": d_ht15["active_minutes_with_entry"],
            "agent_runs": len(daily_run_intervals.get(ds, [])),
            "agent_wall_clock_hrs": round(d_conc["union_ms"] / 3_600_000.0, 2),
            "agent_aggregate_hrs": round(d_conc["aggregate_ms"] / 3_600_000.0, 2),
            "peak_concurrency": d_conc["peak"],
            "requests": d_agg["requests"],
            "total_tokens": d_agg["total_tokens"],
            "api_cost_usd": d_agg["api_cost_usd"],
            "git_commits": d_git.get("commits", 0),
            "git_gross_add": d_git.get("add", 0),
            "git_app_source_add": d_git.get("app_source_add", 0),
            "prs_merged": v2_prs_by_day.get(ds, 0),
        })
        cur_d += timedelta(days=1)

    # Save master outputs
    token_summary = {
        "rates_fetched_at_utc": datetime.fromtimestamp(rates_fetched_ms / 1000.0, tz=timezone.utc).isoformat() if rates_fetched_ms else None,
        "source_coverage": dict(source_stats),
        "duplicate_skips": dict(duplicate_skips),
        "codex_plan_types_observed": dict(codex_plan_types),
        "totals_by_scope": {sc: agg_bucket(rlist) for sc, rlist in by_scope.items()},
        "v2_core_total": agg_bucket(v2_reqs),
        "v2_plus_overlap_sensitivity": agg_bucket(v2_plus_overlap_reqs),
        "v2_by_model": {m: agg_bucket(rlist) for m, rlist in sorted(by_model.items(), key=lambda x: -sum(i["total_tokens"] for i in x[1]))},
        "v2_by_provider": {p: agg_bucket(rlist) for p, rlist in sorted(by_provider.items(), key=lambda x: -sum(i["total_tokens"] for i in x[1]))},
        "v2_by_source": {s: agg_bucket(rlist) for s, rlist in by_source.items()},
        "v2_by_phase_per_request": {ph: agg_bucket(rlist) for ph, rlist in sorted(by_phase_req.items())},
        "workstation_v2_window_share": {
            "v2_tokens": ws_melo_v2_tokens,
            "all_tokens": ws_all_tokens,
            "v2_token_share_pct": round(100.0 * ws_melo_v2_tokens / ws_all_tokens, 2) if ws_all_tokens else 0.0,
            "v2_api_cost_usd": round(ws_melo_v2_cost, 2),
            "all_api_cost_usd": round(ws_all_cost, 2),
            "v2_cost_share_pct": round(100.0 * ws_melo_v2_cost / ws_all_cost, 2) if ws_all_cost else 0.0,
            "by_provider": ws_share_by_provider,
        },
    }

    timeline_summary = {
        "timezone": "Africa/Lagos (WAT, UTC+1)",
        "kickoff_meeting_wat": "2026-11-28T15:02:00+01:00",
        "first_ai_planning_wat": "2026-11-29T00:56:34+01:00",
        "first_v2_design_wat": "2026-11-29T01:44:42+01:00",
        "first_v2_commit_wat": "2026-11-29T16:02:05+01:00",
        "last_v2_release_wat": "2026-12-21T15:42:34+01:00",
        "calendar_days_from_kickoff": round((datetime(2026, 12, 21, 15, 42, 34, tzinfo=WAT) - datetime(2026, 11, 28, 15, 2, 0, tzinfo=WAT)).total_seconds() / 86400.0, 3),
        "calendar_days_from_first_ai": round((datetime(2026, 12, 21, 15, 42, 34, tzinfo=WAT) - datetime(2026, 11, 29, 0, 56, 34, tzinfo=WAT)).total_seconds() / 86400.0, 3),
        "active_days_ai_or_git": sum(1 for d in daily_timeline if d["agent_runs"] > 0 or d["git_commits"] > 0 or d["requests"] > 0),
        "active_days_human": sum(1 for d in daily_timeline if d["human_msgs"] > 0),
        "inactive_days": [d["wat_date"] for d in daily_timeline if d["agent_runs"] == 0 and d["git_commits"] == 0 and d["requests"] == 0 and d["human_msgs"] == 0],
        "human_active_time": human_time,
        "agent_concurrency_all_runs": {
            **conc_all,
            "union_hrs": round(conc_all["union_ms"] / 3_600_000.0, 2),
            "aggregate_hrs": round(conc_all["aggregate_ms"] / 3_600_000.0, 2),
            "parallel_hrs": round(conc_all["parallel_ms"] / 3_600_000.0, 2),
            "sequential_hrs": round(conc_all["sequential_ms"] / 3_600_000.0, 2),
        },
        "agent_concurrency_parent_runs": {
            "union_hrs": round(conc_parent["union_ms"] / 3_600_000.0, 2),
            "aggregate_hrs": round(conc_parent["aggregate_ms"] / 3_600_000.0, 2),
            "peak": conc_parent["peak"],
        },
        "agent_concurrency_child_runs": {
            "union_hrs": round(conc_child["union_ms"] / 3_600_000.0, 2),
            "aggregate_hrs": round(conc_child["aggregate_ms"] / 3_600_000.0, 2),
            "peak": conc_child["peak"],
        },
        "hourly_wat": {str(h): hourly_activity[h] for h in range(24)},
        "daily_timeline": daily_timeline,
    }

    with open(os.path.join(OUT_DIR, "token_accounting_summary.json"), "w") as f:
        json.dump(token_summary, f, indent=2)
    with open(os.path.join(OUT_DIR, "timeline_concurrency_summary.json"), "w") as f:
        json.dump(timeline_summary, f, indent=2)

    # Save CSVs
    with open(os.path.join(OUT_DIR, "token_by_model.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["model", "sessions", "requests", "uncached_in", "cached_in", "cache_w", "cache_w_1h", "out", "reasoning", "total_tokens", "cache_hit_rate_pct", "api_cost_usd"])
        for m, st in token_summary["v2_by_model"].items():
            w.writerow([m, st["sessions"], st["requests"], st["uncached_in"], st["cached_in"], st["cache_w"], st["cache_w_1h"], st["out"], st["reasoning"], st["total_tokens"], st["cache_hit_rate_pct"], st["api_cost_usd"]])

    with open(os.path.join(OUT_DIR, "daily_timeline.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(daily_timeline[0].keys()))
        w.writeheader()
        w.writerows(daily_timeline)

    with open(os.path.join(OUT_DIR, "token_by_session.csv"), "w", newline="") as f:
        if session_summaries:
            w = csv.DictWriter(f, fieldnames=list(session_summaries[0].keys()))
            w.writeheader()
            w.writerows(sorted(session_summaries, key=lambda x: -x["total_tokens"]))

    # Print headline numbers
    print("\n=== TOKEN ACCOUNTING HEADLINE ===")
    print("V2 Core Total:", json.dumps(token_summary["v2_core_total"], indent=2))
    print("V2 + Overlap Sensitivity:", json.dumps(token_summary["v2_plus_overlap_sensitivity"], indent=2))
    print("\nV2 By Model:")
    for m, st in token_summary["v2_by_model"].items():
        print(f"  {m:22s} | reqs={st['requests']:6d} | tok={st['total_tokens']:13,d} | cache={st['cache_hit_rate_pct']:5.1f}% | API=${st['api_cost_usd']:9,.2f}")
    print("\nWorkstation V2-Window Share:", token_summary["workstation_v2_window_share"]["v2_token_share_pct"], "% tokens,", token_summary["workstation_v2_window_share"]["v2_cost_share_pct"], "% API cost")
    print("\nCodex Plan Types:", dict(codex_plan_types))
    print("\n=== TIMELINE & CONCURRENCY ===")
    print("Human active time:", json.dumps(human_time, indent=2))
    print("Agent concurrency (all runs):", {k: v for k, v in timeline_summary["agent_concurrency_all_runs"].items() if not k.endswith("_ms")})


if __name__ == "__main__":
    main()
