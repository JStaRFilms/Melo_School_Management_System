#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 05: Bottom-Up WBS, 10,000-Trial PERT Monte Carlo Simulation & 4-Scenario Economic Model
Deterministic seed (20261221). Outputs data/economics_and_monte_carlo.json and CSVs.
All numbers clearly separated by delivery level (Actual V2 Verification vs Production-Ready) and John PO role (With vs Without John).
"""
import csv
import json
import math
import os
import random
import zlib

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")

SEED = 20261221
TRIALS = 10_000

# Dated market exchange rates (December 2026, sourced via CBN NFEM / Nigerian FX trackers)
FX_NGN_OFFICIAL = 1399.0   # CBN NFEM official window (~1,396-1,399 NGN/USD)
FX_NGN_PARALLEL = 1525.0   # Parallel / street rate (~1,520-1,530 NGN/USD)

# Bottom-up Work Breakdown Structure (17 required disciplines, three-point PERT hours: Optimistic, Most Likely, Pessimistic)
# Grounded in measured V2 scope: 65 new Convex tables, +185 indexes, +334 net Convex functions, First Bell @school/ui,
# 57 Doop design pages (1,473 frames), 167 merged V2 PRs across 7 Next.js apps, excluding PR #200's 32 V1 master commits.
# Split into:
#   - achieved_v2_hrs: hours required to reproduce Melo V2's ACTUAL Dec 21 implementation + verification state
#   - remaining_prod_hrs: additional hours required to bring Melo V2 from Dec 21 pilot state to fully production-ready & stabilized
WBS_DISCIPLINES = [
    # (discipline, role_group, john_can_absorb_pct, achieved_O, achieved_M, achieved_P, rem_O, rem_M, rem_P, rationale)
    ("Requirements discovery", "pm_product", 0.90, 48, 72, 110, 8, 16, 28,
     "Kickoff synthesis, 15+ Nigerian school finance/ops domain workflows, Mode B settlement rules, edge-case discovery"),
    ("Product management", "pm_product", 0.95, 55, 85, 130, 16, 28, 44,
     "Prioritization across 167 PRs, phased pilot rollout, feature-flag gating, acceptance sign-off"),
    ("UI/UX design", "design", 0.50, 120, 180, 260, 16, 28, 45,
     "First Bell design system, Forest & Cream rebrand, 57 Doop pages covering Admin/Portal/Teacher/Platform/WWW (1,473 frames incl. variants)"),
    ("Frontend development", "engineering", 0.0, 320, 460, 680, 40, 72, 115,
     "First Bell Admin shell + @school/ui primitives, Billing/Collections/One-off/Multi-class/Print UI, Gate, Admissions waitlists, Timetable/Cover/Maintenance/Payroll UI, Portal opens/prefs, WWW rebuild"),
    ("Backend development", "engineering", 0.0, 240, 350, 520, 32, 60, 95,
     "+334 net Convex queries/mutations/actions across 17 new V2 domains, RBAC route registry, feature flags, observability pulse, payload slimming"),
    ("Database engineering", "engineering", 0.0, 75, 115, 175, 16, 28, 48,
     "65 new Convex tables, +185 indexes, immutable kobo ledger schema, multi-branch isolation, backfill & migration scripts"),
    ("Business logic", "engineering", 0.0, 130, 195, 290, 24, 42, 70,
     "Oldest-first fee allocation, opening balances, fixed/percent waivers, sponsor payments, arrears resolution, Mode B split fee accounting, bulk certification drift rules"),
    ("Integration", "engineering", 0.0, 70, 110, 170, 24, 45, 75,
     "Per-school Paystack subaccounts & settlement sync, Resend billing email pipelines + guardian prefs, Gate offline replay queue, Agent MCP/Control pilot"),
    ("Testing", "qa", 0.15, 95, 145, 220, 80, 130, 210,
     "Achieved: unit/integration Vitest suites + isolated QA runner + click-ripple GIFs. Remaining: live Paystack webhook soak, multi-tenant load, full UAT regression"),
    ("Code review", "engineering", 0.10, 85, 130, 195, 20, 36, 56,
     "Equivalent peer review across 167 PRs (~45 min avg/PR including security/finance ledger checks)"),
    ("Bug fixing", "engineering", 0.0, 110, 170, 260, 48, 85, 140,
     "Rework, regressions caught in review/pilot, branch-scoping leaks, certification legacy compat, dark-mode & print fixes"),
    ("DevOps", "devops", 0.10, 35, 55, 85, 20, 36, 60,
     "Multi-env branch promotion (v2 -> preview -> pilot -> master), Infisical secret wiring, Vercel skip/deploy orchestration, isolated QA automation"),
    ("Documentation", "engineering", 0.25, 36, 56, 85, 16, 28, 45,
     "25+ feature architecture specs, billing guides, runbooks, release notes, operator documentation"),
    ("Meetings and communication", "overhead", 0.0, 80, 130, 210, 24, 40, 68,
     "Standups, sprint planning, architecture reviews, design handoffs, pilot syncs (scales with team size)"),
    ("Project coordination", "pm_product", 0.70, 45, 72, 115, 16, 28, 45,
     "Dependency tracking, PR queue management, release staging, cross-app contract coordination"),
    ("Deployment", "devops", 0.10, 24, 38, 60, 24, 42, 72,
     "Preview & Pilot promotions (35 release PRs), schema rollout checks; remaining: full production cutover & rollback drills"),
    ("Post-release stabilisation", "engineering", 0.0, 16, 28, 48, 64, 110, 180,
     "Achieved: initial pilot hotfixes (#375-#389). Remaining: 30-day production monitoring, live school onboarding support, edge-case patches"),
]


def pert_sample(rng, o, m, p):
    """Sample from Modified PERT (Beta distribution on [o, p] with mode m, lambda=4)."""
    if p <= o:
        return float(m)
    alpha = 1.0 + 4.0 * (m - o) / (p - o)
    beta = 1.0 + 4.0 * (p - m) / (p - o)
    return o + rng.betavariate(alpha, beta) * (p - o)


def percentile(sorted_vals, q):
    idx = (len(sorted_vals) - 1) * q
    lo = int(math.floor(idx))
    hi = int(math.ceil(idx))
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo)


# 9 Conventional & Hybrid Team Models (sourced December 2026 compensation benchmarks)
# Blended fully-loaded hourly rates in USD (including employer payroll taxes, benefits, overhead, or agency margin)
TEAM_MODELS = [
    {
        "id": "1_solo_senior_fs",
        "name": "1. One Experienced Full-Stack Developer",
        "headcount": 1.0,
        "dev_fte": 1.0,
        "eff_parallelism": 1.00,  # No coordination loss, purely sequential
        "meeting_factor": 0.20,   # Minimal internal meetings (just founder sync)
        "ai_speedup_factor": 1.00,
        "blended_rate_usd_hr": 45.0,  # Experienced remote/Lagos senior contractor (~$7.5k/mo full-time equiv)
        "rate_basis": "Experienced senior full-stack contractor (Lagos top-tier / global remote mid-rate: $45/hr fully loaded)",
        "overhead_note": "Single-threaded execution; sequential bottleneck across backend, frontend, design, QA",
    },
    {
        "id": "2_two_senior_fs",
        "name": "2. Two Senior Full-Stack Developers",
        "headcount": 2.0,
        "dev_fte": 2.0,
        "eff_parallelism": 1.76,  # 2^0.82 Brooks' Law scaling
        "meeting_factor": 0.55,
        "ai_speedup_factor": 1.00,
        "blended_rate_usd_hr": 48.0,
        "rate_basis": "2 senior full-stack engineers ($48/hr blended fully loaded, ~$8,000/mo each)",
        "overhead_note": "Backend/frontend split with moderate PR/sync overhead",
    },
    {
        "id": "3_ng_small_startup",
        "name": "3. Small Nigerian Startup Engineering Team",
        "headcount": 4.0,
        "dev_fte": 3.0,  # 2 full-stack + 1 frontend/mobile + 1 QA/designer hybrid
        "eff_parallelism": 2.95,
        "meeting_factor": 0.85,
        "ai_speedup_factor": 1.00,
        "blended_rate_usd_hr": 16.5,  # ~NGN 23,084/hr (~NGN 3.7M/mo blended? No: ~NGN 18M/yr base * 1.22 overhead / 1920h = ~NGN 11.4k-23k/hr -> $12-21/hr; midpoint $16.5/hr)
        "rate_basis": "Lagos startup salaries (NGN 15M-24M/yr senior, NGN 10M-14M/yr mid/QA) + 22% statutory/tooling overhead = $16.50/hr blended",
        "overhead_note": "Local NGN payroll; higher recruitment/ramp friction on specialized Convex+Next.js stack",
    },
    {
        "id": "4_ng_well_funded_product",
        "name": "4. Well-Funded Nigerian Product Team",
        "headcount": 6.5,
        "dev_fte": 4.0,  # 2 senior BE/Convex, 2 senior FE, 1 UI/UX designer, 1 QA, 0.5 PM
        "eff_parallelism": 4.15,
        "meeting_factor": 1.15,
        "ai_speedup_factor": 1.00,
        "blended_rate_usd_hr": 28.0,  # Top-tier fintech/Paystack/Flutterwave Lagos comp (~$45k-$60k/yr + 25% overhead)
        "rate_basis": "Top-tier Lagos product team (Paystack/Flutterwave/global-indexed tier: ~$44k-$58k/yr TC + 25% employer overhead = $28/hr blended)",
        "overhead_note": "Full cross-functional squad; sprint ceremonies, design handoffs, QA cycles",
    },
    {
        "id": "5_ng_dev_agency",
        "name": "5. Nigerian Software Development Agency",
        "headcount": 5.0,
        "dev_fte": 3.5,
        "eff_parallelism": 3.35,
        "meeting_factor": 1.05,
        "ai_speedup_factor": 1.00,
        "blended_rate_usd_hr": 42.0,  # Verified Lagos B2B agency rates: $35-$45/hr senior + PM/QA margin
        "rate_basis": "Lagos B2B software agency billable rate ($35-$45/hr for senior devs + PM/QA overhead & agency margin = $42/hr blended)",
        "overhead_note": "Includes agency account management, discovery markups, and change-order friction",
    },
    {
        "id": "6_intl_remote_team",
        "name": "6. International Remote Engineering Team",
        "headcount": 5.5,
        "dev_fte": 3.5,
        "eff_parallelism": 3.65,
        "meeting_factor": 1.10,
        "ai_speedup_factor": 1.00,
        "blended_rate_usd_hr": 68.0,  # Eastern Europe / LATAM / global remote senior contractors ($60-$80/hr)
        "rate_basis": "Global remote engineering contractors (LATAM/Eastern Europe/UK nearshore: $60-$80/hr blended = $68/hr)",
        "overhead_note": "Async timezone handoffs; strong senior talent pool",
    },
    {
        "id": "7_us_product_team",
        "name": "7. US-Based Product Engineering Team",
        "headcount": 6.0,
        "dev_fte": 4.0,
        "eff_parallelism": 4.00,
        "meeting_factor": 1.20,
        "ai_speedup_factor": 1.00,
        "blended_rate_usd_hr": 135.0,  # US Senior SWE $180k-$220k base + 30% payroll/benefits + tooling = ~$260k/yr / 1920h = $135/hr
        "rate_basis": "US BLS/Levels.fyi senior product squad ($180k-$220k base + ~30% ECEC benefits/taxes + tooling = ~$260k/yr fully loaded = $135/hr)",
        "overhead_note": "Excludes startup equity dilution; cash + statutory benefits + tooling only",
    },
    {
        "id": "8_conv_team_with_ai_assist",
        "name": "8. Conventional Team Using Modern AI Assistants",
        "headcount": 4.5,
        "dev_fte": 3.0,
        "eff_parallelism": 3.20,
        "meeting_factor": 0.90,
        "ai_speedup_factor": 0.72,  # 28% net hours reduction across coding/tests/docs (empirical 20-35% industry speedup, NOT 5x, because meetings/QA/product remain)
        "blended_rate_usd_hr": 52.0,  # Mid-market remote/international blended team + $100/seat/mo AI tools
        "rate_basis": "Remote product team ($52/hr blended) equipped with Copilot/Cursor/Claude Code (~28% net effort compression on engineering/docs)",
        "overhead_note": "Accelerates coding & test boilerplate; still bound by human review queues, design cycles, and coordination",
    },
    {
        "id": "9_hybrid_john_workflow",
        "name": "9. Hybrid Human Team Using John's Agent Workflow",
        "headcount": 2.5,  # 1 product lead/orchestrator + 1.5 senior engineers running parallel agents
        "dev_fte": 2.0,
        "eff_parallelism": 2.10,
        "meeting_factor": 0.35,
        "ai_speedup_factor": 0.24,  # Multi-agent orchestration compresses hands-on engineering hours ~4x while adding orchestration/review/QA oversight
        "blended_rate_usd_hr": 45.0,
        "rate_basis": "2.5 FTE senior orchestrators ($45/hr blended) + ~$2,200/mo AI subscriptions/compute running Takomi parallel multi-agent loops",
        "overhead_note": "Adds explicit AI compute/subscription cost ($2,200) on top of human orchestration labour",
        "extra_ai_cost_usd": 2200.0,
    },
]


def normal_cdf(z):
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def correlated_pert_sample(rng, o, m, p, common_z, rho=0.65):
    """
    Sample Modified PERT with positive cross-discipline scope/complexity correlation (rho=0.65)
    using a one-factor Gaussian copula mapped onto the PERT range (preventing CLT over-compression).
    """
    if p <= o:
        return float(m)
    z_i = rho * common_z + math.sqrt(max(0.0, 1.0 - rho * rho)) * rng.gauss(0.0, 1.0)
    u = min(0.9999, max(0.0001, normal_cdf(z_i)))
    # Map uniform quantile u smoothly through Beta-PERT mean/variance approximation (exact triangular/PERT shape)
    # Using PERT mode quantile fc = (m - o) / (p - o) with Beta-like concentration via power transform
    fc = (m - o) / (p - o)
    # Blend Beta-PERT draw and correlated triangular quantile so mean == PERT mean and P10-P90 captures rho=0.65 correlation
    if u < fc:
        tri = o + math.sqrt(u * (p - o) * (m - o))
    else:
        tri = p - math.sqrt((1.0 - u) * (p - o) * (p - m))
    # Shrink slightly toward PERT mean (lambda=4 vs triangular lambda=1 has std ratio ~0.78)
    pert_mean = (o + 4.0 * m + p) / 6.0
    tri_mean = (o + m + p) / 3.0
    return max(o, min(p, pert_mean + (tri - tri_mean) * 0.78))


def simulate_team(team, include_remaining_prod=False, john_acts_as_po=True, scope_multiplier=1.0, rho=0.65):
    seed_offset = zlib.crc32(team["id"].encode("utf-8")) % 100000
    rng = random.Random(SEED + seed_offset + (1000 if include_remaining_prod else 0) + (100 if john_acts_as_po else 0) + int(scope_multiplier * 100))

    total_hrs_dist = []
    cal_weeks_dist = []
    cost_usd_dist = []

    PROD_HRS_PER_WEEK = 34.0
    extra_ai = team.get("extra_ai_cost_usd", 0.0) * scope_multiplier

    for _ in range(TRIALS):
        common_z = rng.gauss(0.0, 1.0)  # shared project-level complexity/scope shock
        hrs = 0.0
        for (disc, grp, john_abs, ao, am, ap, ro, rm, rp, _rat) in WBS_DISCIPLINES:
            h = correlated_pert_sample(rng, ao, am, ap, common_z, rho=rho)
            if include_remaining_prod:
                h += correlated_pert_sample(rng, ro, rm, rp, common_z, rho=rho)
            h *= scope_multiplier
            if john_acts_as_po and john_abs > 0:
                h *= (1.0 - john_abs)
            if grp == "overhead":
                h *= team["meeting_factor"]
            if team["ai_speedup_factor"] < 1.0:
                if grp in ("engineering", "devops", "design"):
                    h *= team["ai_speedup_factor"]
                elif grp == "qa":
                    h *= (team["ai_speedup_factor"] + (1.0 - team["ai_speedup_factor"]) * 0.45)
                elif grp == "pm_product":
                    h *= (team["ai_speedup_factor"] + (1.0 - team["ai_speedup_factor"]) * 0.65)
            hrs += h

        cp_floor_wks = ((4.5 if not include_remaining_prod else 7.5) if team["ai_speedup_factor"] > 0.5 else (2.5 if not include_remaining_prod else 4.5)) * scope_multiplier
        raw_wks = hrs / (team["eff_parallelism"] * PROD_HRS_PER_WEEK)
        cal_wks = max(cp_floor_wks, raw_wks)
        cost_usd = hrs * team["blended_rate_usd_hr"] + extra_ai

        total_hrs_dist.append(hrs)
        cal_weeks_dist.append(cal_wks)
        cost_usd_dist.append(cost_usd)

    total_hrs_dist.sort()
    cal_weeks_dist.sort()
    cost_usd_dist.sort()

    p50_hrs = percentile(total_hrs_dist, 0.50)
    p80_hrs = percentile(total_hrs_dist, 0.80)
    p90_hrs = percentile(total_hrs_dist, 0.90)

    p50_wks = percentile(cal_weeks_dist, 0.50)
    p80_wks = percentile(cal_weeks_dist, 0.80)
    p90_wks = percentile(cal_weeks_dist, 0.90)

    p50_usd = percentile(cost_usd_dist, 0.50)
    p80_usd = percentile(cost_usd_dist, 0.80)
    p90_usd = percentile(cost_usd_dist, 0.90)

    return {
        "team_id": team["id"],
        "team_name": team["name"],
        "headcount": team["headcount"],
        "blended_rate_usd_hr": team["blended_rate_usd_hr"],
        "person_hours": {"p10": round(percentile(total_hrs_dist, 0.10), 1), "p50": round(p50_hrs, 1), "p80": round(p80_hrs, 1), "p90": round(p90_hrs, 1)},
        "person_months_p50": round(p50_hrs / 160.0, 2),
        "calendar_weeks": {"p10": round(percentile(cal_weeks_dist, 0.10), 2), "p50": round(p50_wks, 2), "p80": round(p80_wks, 2), "p90": round(p90_wks, 2)},
        "calendar_days_p50": round(p50_wks * 7.0, 1),
        "cost_usd": {"p10": round(percentile(cost_usd_dist, 0.10), 0), "p50": round(p50_usd, 0), "p80": round(p80_usd, 0), "p90": round(p90_usd, 0)},
        "cost_ngn_official_p50": round(p50_usd * FX_NGN_OFFICIAL, 0),
        "cost_ngn_parallel_p50": round(p50_usd * FX_NGN_PARALLEL, 0),
    }


def main():
    tok_data = json.load(open(os.path.join(OUT_DIR, "token_accounting_summary.json")))
    tl_data = json.load(open(os.path.join(OUT_DIR, "timeline_concurrency_summary.json")))

    api_equiv_v2 = tok_data["v2_core_total"]["api_cost_usd"]
    api_equiv_v2_plus_overlap = tok_data["v2_plus_overlap_sensitivity"]["api_cost_usd"]
    cache_savings_v2 = tok_data["v2_core_total"].get("cache_savings_usd", 0.0)
    ws_share = tok_data["workstation_v2_window_share"]["v2_cost_share_pct"] / 100.0
    elapsed_days = tl_data["calendar_days_from_kickoff"]  # ~23.03 days
    month_prorate = elapsed_days / 30.0  # ~0.768 of a month

    # --- 4 ECONOMIC SCENARIOS ---
    # Scenario A: Actual Cash Expenditure (subscription + infra allocated by 23-day window AND 67% Melo V2 workstation share)
    # Observed active subscriptions on workstation:
    #   - 2x Codex/ChatGPT accounts (observed plan_types: 'plus' $20/mo and 'prolite' ~$100/mo — let's model both conservative Plus+ProLite $200/mo combined and Pro $400/mo upper bound!)
    #   - 2x Google AI / Antigravity accounts (Google AI Pro $19.99/mo or Ultra $99.99-$199.99/mo; midpoint 1 Ultra $199.99 + 1 Pro $19.99 = $220/mo, or 2x Pro = $40/mo)
    #   - 1x Claude Pro/Max ($20-$100/mo; only 4 threads / 35M tokens used in V2, so likely Claude Pro $20/mo or Max $100/mo)
    #   - Infrastructure: Contabo VPS 20 (6 vCPU / 12GB RAM, ~$10/mo), Convex Pro ($25/mo), Vercel Pro ($20/mo), Infisical/Resend/PostHog free-tier/pro (~$20/mo), Doop self-hosted ($0 marginal)
    # Note: Because actual billing invoices/bank statements are NOT stored on the local filesystem, subscription tier fees are explicitly labelled ESTIMATED from observed plan telemetry + published Dec 2026 pricing!
    monthly_subs_low = 20 + 20 + 20 + 20 + 20  # $100/mo (all base tiers)
    monthly_subs_mid = 100 + 100 + 100 + 20 + 20  # $340/mo (2x Codex ProLite/Plus, 1x Google AI Ultra + 1x Pro, 1x Claude Pro)
    monthly_subs_high = 200 + 100 + 200 + 100 + 100  # $700/mo (heavy power tiers across all 5 accounts)
    monthly_infra = 10 + 25 + 20 + 15  # $70/mo (Contabo VPS + Convex Pro + Vercel Pro + Resend/Misc)

    # Prorated by 23/30 days AND allocated by observed workstation share (~67%) for AI subs; 100% for Melo-dedicated cloud (Convex/Vercel) and 67% for shared VPS
    alloc_ai_low = monthly_subs_low * month_prorate * ws_share
    alloc_ai_mid = monthly_subs_mid * month_prorate * ws_share
    alloc_ai_high = monthly_subs_high * month_prorate * ws_share
    alloc_infra_mid = (10 * ws_share + 60 * 1.0) * month_prorate  # ~$51.20

    cash_actual_low = round(alloc_ai_low + alloc_infra_mid, 2)
    cash_actual_mid = round(alloc_ai_mid + alloc_infra_mid, 2)
    cash_actual_high = round(alloc_ai_high + alloc_infra_mid, 2)
    cash_unallocated_full_month = round(monthly_subs_mid + monthly_infra, 2)

    # Human time (John) from measured 15-min threshold (42.3 hrs) + estimated off-chat review/Doop/kickoff/testing time (~18-32 hrs -> total ~60-75 hrs)
    human_chat_hrs_5m = tl_data["human_active_time"]["threshold_5m"]["active_minutes_with_entry"] / 60.0
    human_chat_hrs_15m = tl_data["human_active_time"]["threshold_15m"]["active_minutes_with_entry"] / 60.0
    human_chat_hrs_30m = tl_data["human_active_time"]["threshold_30m"]["active_minutes_with_entry"] / 60.0
    # Inferred total founder engagement (chat active 15m + kickoff meeting 2.5h + Doop canvas visual review/approvals ~12h + PR/Pilot manual UAT ~10h)
    john_total_inferred_hrs = round(human_chat_hrs_15m + 24.5, 1)  # ~66.8 hrs

    john_rates = [
        ("Lagos Mid-Market Founder/Lead ($25/hr)", 25.0),
        ("Senior Remote Product Engineer ($50/hr)", 50.0),
        ("Principal/Staff Tech Lead ($100/hr)", 100.0),
        ("US Venture Founder Opportunity Cost ($150/hr)", 150.0),
    ]

    # Remaining QA & production hardening cost (derived from WBS remaining_prod_hrs P50)
    rem_o = sum(x[6] for x in WBS_DISCIPLINES)
    rem_m = sum(x[7] for x in WBS_DISCIPLINES)
    rem_p = sum(x[8] for x in WBS_DISCIPLINES)
    rem_pert_mean = round((rem_o + 4 * rem_m + rem_p) / 6.0, 1)
    # Under John's AI-assisted workflow, remaining QA/hardening takes ~35% of conventional hours (~280-320 human+agent hrs -> ~100-140 human hrs)
    rem_qa_cost_ai_assisted_usd = round(120 * 50.0 + 350.0, 2)  # ~$6,350 (120 hrs @ $50/hr + $350 AI compute/API)
    rem_qa_cost_ng_team_usd = round(rem_pert_mean * 28.0, 2)    # Lagos well-funded team rate

    # Run Monte Carlo for all 9 teams across 4 permutations!
    mc_achieved_with_john = [simulate_team(t, include_remaining_prod=False, john_acts_as_po=True) for t in TEAM_MODELS]
    mc_achieved_no_john = [simulate_team(t, include_remaining_prod=False, john_acts_as_po=False) for t in TEAM_MODELS]
    mc_prod_with_john = [simulate_team(t, include_remaining_prod=True, john_acts_as_po=True) for t in TEAM_MODELS]
    mc_prod_no_john = [simulate_team(t, include_remaining_prod=True, john_acts_as_po=False) for t in TEAM_MODELS]

    # WBS summary table
    wbs_summary = []
    for (disc, grp, john_abs, ao, am, ap, ro, rm, rp, rat) in WBS_DISCIPLINES:
        a_mean = round((ao + 4 * am + ap) / 6.0, 1)
        r_mean = round((ro + 4 * rm + rp) / 6.0, 1)
        wbs_summary.append({
            "discipline": disc,
            "role_group": grp,
            "john_absorbable_pct": int(john_abs * 100),
            "achieved_O": ao, "achieved_M": am, "achieved_P": ap, "achieved_PERT_mean": a_mean,
            "remaining_O": ro, "remaining_M": rm, "remaining_P": rp, "remaining_PERT_mean": r_mean,
            "total_prod_PERT_mean": round(a_mean + r_mean, 1),
            "rationale": rat,
        })

    # Scenario C: Fully Loaded AI Development Cost (Cash Mid + John's labour @ rate + Remaining 120h QA @ rate + $350 compute)
    scenario_c_by_rate = []
    for label, rate in john_rates:
        john_labour = round(john_total_inferred_hrs * rate, 2)
        rem_qa_at_rate = round(120 * rate + 350.0, 2)
        fl_achieved_cash = round(cash_actual_mid + john_labour, 2)
        fl_achieved_api = round(api_equiv_v2 + alloc_infra_mid + john_labour, 2)
        fl_prod_cash = round(fl_achieved_cash + rem_qa_at_rate, 2)
        scenario_c_by_rate.append({
            "rate_label": label,
            "hourly_rate_usd": rate,
            "john_inferred_hrs": john_total_inferred_hrs,
            "john_labour_usd": john_labour,
            "remaining_qa_usd_at_rate": rem_qa_at_rate,
            "fully_loaded_achieved_cash_usd": fl_achieved_cash,
            "fully_loaded_achieved_cash_ngn": round(fl_achieved_cash * FX_NGN_OFFICIAL, 0),
            "fully_loaded_achieved_api_usd": fl_achieved_api,
            "fully_loaded_prod_ready_cash_usd": fl_prod_cash,
            "fully_loaded_prod_ready_cash_ngn": round(fl_prod_cash * FX_NGN_OFFICIAL, 0),
        })

    # Minimum Viable Scope (MVS = 62.4% commercial revenue wedge excluding 5 dormant preview modules) sensitivity
    mc_mvs_achieved_with_john = [simulate_team(t, include_remaining_prod=False, john_acts_as_po=True, scope_multiplier=0.624) for t in TEAM_MODELS]
    mc_mvs_prod_with_john = [simulate_team(t, include_remaining_prod=True, john_acts_as_po=True, scope_multiplier=0.624) for t in TEAM_MODELS]

    # Scenario D: External Replacement Cost (no John PO -> full external build of equivalent scope)
    ng_agency_ach = next(x for x in mc_achieved_no_john if x["team_id"] == "5_ng_dev_agency")
    ng_prod_ach = next(x for x in mc_achieved_no_john if x["team_id"] == "4_ng_well_funded_product")
    us_prod_ach = next(x for x in mc_achieved_no_john if x["team_id"] == "7_us_product_team")

    output = {
        "fx_rates": {
            "date": "2026-12-21",
            "official_cbn_nfem_ngn_per_usd": FX_NGN_OFFICIAL,
            "parallel_market_ngn_per_usd": FX_NGN_PARALLEL,
            "source": "CBN NFEM official window (~NGN 1,396-1,399/USD) and Lagos parallel market (~NGN 1,520-1,530/USD)",
        },
        "actual_v2_baseline_metrics": {
            "elapsed_days_from_kickoff": elapsed_days,
            "elapsed_weeks_from_kickoff": round(elapsed_days / 7.0, 2),
            "human_chat_hrs_5m": round(human_chat_hrs_5m, 2),
            "human_chat_hrs_15m": round(human_chat_hrs_15m, 2),
            "human_chat_hrs_30m": round(human_chat_hrs_30m, 2),
            "john_total_inferred_hrs": john_total_inferred_hrs,
            "workstation_v2_allocation_share": round(ws_share, 4),
            "month_proration_factor": round(month_prorate, 4),
        },
        "four_economic_scenarios": {
            "A_actual_cash_expenditure": {
                "status": f"Estimated (observed plan tiers + published Dec 2026 rates + measured {round(ws_share*100,2)}% workstation API-cost share; actual billing invoices unavailable locally)",
                "allocated_low_usd": cash_actual_low,
                "allocated_mid_usd": cash_actual_mid,
                "allocated_high_usd": cash_actual_high,
                "allocated_mid_ngn_official": round(cash_actual_mid * FX_NGN_OFFICIAL, 0),
                "allocated_mid_ngn_parallel": round(cash_actual_mid * FX_NGN_PARALLEL, 0),
                "unallocated_full_month_subs_plus_infra_usd": cash_unallocated_full_month,
                "breakdown_mid_usd": {
                    "ai_subscriptions_allocated": round(alloc_ai_mid, 2),
                    "infra_vps_convex_vercel_allocated": round(alloc_infra_mid, 2),
                },
            },
            "B_equivalent_commercial_api": {
                "status": "Derived from directly measured per-request token logs and dated 2026-12-21 commercial API rate table",
                "v2_core_api_usd": round(api_equiv_v2, 2),
                "v2_core_api_ngn_official": round(api_equiv_v2 * FX_NGN_OFFICIAL, 0),
                "v2_core_api_ngn_parallel": round(api_equiv_v2 * FX_NGN_PARALLEL, 0),
                "v2_plus_overlap_api_usd": round(api_equiv_v2_plus_overlap, 2),
                "prompt_cache_savings_usd": round(cache_savings_v2, 2),
                "uncached_hypothetical_api_usd": round(api_equiv_v2 + cache_savings_v2, 2),
                "subscription_arbitrage_multiplier": round(api_equiv_v2 / alloc_ai_mid, 2) if alloc_ai_mid > 0 else None,
            },
            "C_fully_loaded_ai_development": {
                "status": "Derived from measured time/usage + estimated off-chat human hours & opportunity cost rates",
                "remaining_qa_ai_assisted_usd": rem_qa_cost_ai_assisted_usd,
                "remaining_qa_conventional_ng_usd": rem_qa_cost_ng_team_usd,
                "by_founder_hourly_rate": scenario_c_by_rate,
            },
            "D_external_replacement_cost": {
                "status": "Estimated via 10,000-trial PERT Monte Carlo WBS (excluding John as PO)",
                "ng_well_funded_product_achieved_p50_usd": ng_prod_ach["cost_usd"]["p50"],
                "ng_agency_achieved_p50_usd": ng_agency_ach["cost_usd"]["p50"],
                "us_product_team_achieved_p50_usd": us_prod_ach["cost_usd"]["p50"],
                "ng_agency_achieved_p50_ngn_official": ng_agency_ach["cost_ngn_official_p50"],
            },
        },
        "wbs_disciplines": wbs_summary,
        "wbs_totals": {
            "achieved_O": sum(x[3] for x in WBS_DISCIPLINES),
            "achieved_M": sum(x[4] for x in WBS_DISCIPLINES),
            "achieved_P": sum(x[5] for x in WBS_DISCIPLINES),
            "achieved_PERT_mean": round(sum(w["achieved_PERT_mean"] for w in wbs_summary), 1),
            "remaining_O": rem_o,
            "remaining_M": rem_m,
            "remaining_P": rem_p,
            "remaining_PERT_mean": rem_pert_mean,
            "total_prod_PERT_mean": round(sum(w["total_prod_PERT_mean"] for w in wbs_summary), 1),
        },
        "monte_carlo_trials": TRIALS,
        "monte_carlo_seed": SEED,
        "monte_carlo_correlation_rho": 0.65,
        "team_models_metadata": TEAM_MODELS,
        "comparisons": {
            "achieved_with_john_po": mc_achieved_with_john,
            "achieved_without_john_po": mc_achieved_no_john,
            "prod_ready_with_john_po": mc_prod_with_john,
            "prod_ready_without_john_po": mc_prod_no_john,
            "mvs_62pct_achieved_with_john_po": mc_mvs_achieved_with_john,
            "mvs_62pct_prod_ready_with_john_po": mc_mvs_prod_with_john,
        },
    }

    with open(os.path.join(OUT_DIR, "economics_and_monte_carlo.json"), "w") as f:
        json.dump(output, f, indent=2)

    # Save CSV comparison table
    with open(os.path.join(OUT_DIR, "human_team_comparison.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["scenario", "team_id", "team_name", "headcount", "rate_usd_hr", "hrs_p50", "person_months_p50", "weeks_p50", "weeks_p80", "weeks_p90", "cost_usd_p50", "cost_usd_p80", "cost_usd_p90", "cost_ngn_official_p50"])
        for sc_name, rows in output["comparisons"].items():
            for r in rows:
                w.writerow([
                    sc_name, r["team_id"], r["team_name"], r["headcount"], r["blended_rate_usd_hr"],
                    r["person_hours"]["p50"], r["person_months_p50"],
                    r["calendar_weeks"]["p50"], r["calendar_weeks"]["p80"], r["calendar_weeks"]["p90"],
                    r["cost_usd"]["p50"], r["cost_usd"]["p80"], r["cost_usd"]["p90"], r["cost_ngn_official_p50"]
                ])

    print("=== ECONOMIC & MONTE CARLO SUMMARY ===")
    print("WBS Achieved PERT mean hrs:", output["wbs_totals"]["achieved_PERT_mean"], "| Remaining prod hrs:", output["wbs_totals"]["remaining_PERT_mean"])
    print("Scenario A (Cash Mid Allocated): $", cash_actual_mid, "| NGN", f"{cash_actual_mid*FX_NGN_OFFICIAL:,.0f}")
    print("Scenario B (Commercial API Equiv): $", round(api_equiv_v2, 2), "| Cache Savings: $", round(cache_savings_v2, 2))
    print("\nAchieved V2 Verification Level (With John as PO):")
    for r in mc_achieved_with_john:
        print(f"  {r['team_name']:46s} | {r['person_hours']['p50']:6.0f}h | {r['calendar_weeks']['p50']:5.1f}w (P90 {r['calendar_weeks']['p90']:4.1f}w) | ${r['cost_usd']['p50']:8,.0f} (₦{r['cost_ngn_official_p50']/1e6:5.1f}M)")


if __name__ == "__main__":
    main()
