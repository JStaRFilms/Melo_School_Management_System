#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 10: Build Professional Print-Ready PDF Report
Generates a paginated, vector-SVG-illustrated HTML print manuscript from master_reconciled_audit.json
and renders it via headless Chromium to artifacts/Melo_V2_Forensic_Audit_Report.pdf.
"""
import json
import os
import subprocess

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
DATA_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
ART_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "artifacts")
TMP_HTML = os.path.join(ART_DIR, "_pdf_source.html")
OUT_PDF = os.path.join(ART_DIR, "Melo_V2_Forensic_Audit_Report.pdf")
CHROME_BIN = "/home/dev/.cache/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell"


def svg_hbar(items, width=680, pad_l=205, pad_r=110, row_h=24):
    h = len(items) * row_h + 16
    max_v = max((x[1] for x in items), default=1) or 1
    bw_max = width - pad_l - pad_r
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {h}" width="100%">']
    for i, (lbl, val, vtxt, col) in enumerate(items):
        y = i * row_h + 6
        bw = max(2, (val / max_v) * bw_max)
        safe_l = lbl.replace("&", "&amp;").replace("<", "&lt;")
        safe_v = vtxt.replace("&", "&amp;")
        out.append(f'<text x="{pad_l-8}" y="{y+13}" text-anchor="end" font-size="10.5" fill="#162420">{safe_l}</text>')
        out.append(f'<rect x="{pad_l}" y="{y+2}" width="{bw_max}" height="14" rx="3" fill="#EFECE0"/>')
        out.append(f'<rect x="{pad_l}" y="{y+2}" width="{bw:.1f}" height="14" rx="3" fill="{col}"/>')
        out.append(f'<text x="{pad_l+bw+6:.1f}" y="{y+13}" font-size="10" font-family="monospace" font-weight="600" fill="#173731">{safe_v}</text>')
    out.append("</svg>")
    return "\n".join(out)


def main():
    D = json.load(open(os.path.join(DATA_DIR, "master_reconciled_audit.json")))
    fx = D["economics"]["fx_rates"]["official_cbn_nfem_ngn_per_usd"]
    sc = D["economics"]["four_economic_scenarios"]
    vt = D["tokens"]["v2_core_total"]
    hr = D["human_reconciled"]
    rd = D["reviews_defects_reconciled"]
    ac = D["timeline"]["agent_concurrency_all_runs"]
    teams_ach = D["economics"]["comparisons"]["achieved_with_john_po"]
    teams_prod = D["economics"]["comparisons"]["prod_ready_without_john_po"]

    cash_mid = sc["A_actual_cash_expenditure"]["allocated_mid_usd"]
    api_v2 = sc["B_equivalent_commercial_api"]["v2_core_api_usd"]
    fl_50 = next(x for x in sc["C_fully_loaded_ai_development"]["by_founder_hourly_rate"] if x["hourly_rate_usd"] == 50.0)
    ng_ag = next(x for x in teams_ach if x["team_id"] == "5_ng_dev_agency")

    chart_models = svg_hbar([
        (m, st["total_tokens"], f"{st['total_tokens']/1e6:,.1f}M (${st['api_cost_usd']:,.0f})",
         "#146D59" if "sol" in m else ("#173731" if "neon" in m else "#B45309"))
        for m, st in list(D["tokens"]["v2_by_model"].items())[:7]
    ], pad_l=140, pad_r=145)

    chart_cost = svg_hbar([
        ("A. Allocated AI Cash", cash_mid, f"${cash_mid:,.0f} (₦{cash_mid*fx/1e6:.2f}M)", "#15803D"),
        ("B. Commercial API Equiv", api_v2, f"${api_v2:,.0f} (₦{api_v2*fx/1e6:.2f}M)", "#146D59"),
        ("C1. Fully Loaded AI (Dec 21)", fl_50["fully_loaded_achieved_cash_usd"], f"${fl_50['fully_loaded_achieved_cash_usd']:,.0f} (₦{fl_50['fully_loaded_achieved_cash_ngn']/1e6:.2f}M)", "#173731"),
        ("C2. Fully Loaded AI (Prod)", fl_50["fully_loaded_prod_ready_cash_usd"], f"${fl_50['fully_loaded_prod_ready_cash_usd']:,.0f} (₦{fl_50['fully_loaded_prod_ready_cash_ngn']/1e6:.2f}M)", "#1D4ED8"),
        ("3. NG Startup Team (P50)", teams_ach[2]["cost_usd"]["p50"], f"${teams_ach[2]['cost_usd']['p50']:,.0f} (₦{teams_ach[2]['cost_ngn_official_p50']/1e6:.1f}M)", "#D97706"),
        ("4. NG Product Team (P50)", teams_ach[3]["cost_usd"]["p50"], f"${teams_ach[3]['cost_usd']['p50']:,.0f} (₦{teams_ach[3]['cost_ngn_official_p50']/1e6:.1f}M)", "#EA580C"),
        ("5. NG Dev Agency (P50)", ng_ag["cost_usd"]["p50"], f"${ng_ag['cost_usd']['p50']:,.0f} (₦{ng_ag['cost_ngn_official_p50']/1e6:.1f}M)", "#DC2626"),
        ("7. US Product Team (P50)", teams_ach[6]["cost_usd"]["p50"], f"${teams_ach[6]['cost_usd']['p50']:,.0f} (₦{teams_ach[6]['cost_ngn_official_p50']/1e6:.1f}M)", "#7F1D1D"),
    ], pad_l=195, pad_r=155)

    chart_human = svg_hbar([
        (c["category"], c["msgs"], f"{c['msgs']} msgs ({c['pct_words']}% words)",
         "#146D59" if c["group"] == "Productive" else "#D97706")
        for c in hr["categories"][:10]
    ], pad_l=180, pad_r=140)

    chart_time = svg_hbar([
        ("ACTUAL MELO V2 (John + AI)", 3.29, "3.29 wks (23.0 days)", "#15803D"),
        *[(t["team_name"][:30], t["calendar_weeks"]["p50"], f"{t['calendar_weeks']['p50']}w (P90 {t['calendar_weeks']['p90']}w)", "#146D59") for t in teams_ach]
    ], pad_l=205, pad_r=135)

    feat_rows = "\n".join(
        f"<tr><td><strong>{m['id']}</strong></td><td>{m['name']}</td><td class='num'>{m['prs']}</td><td>Stage {m['stage']} ({m['stage_label']})</td><td>{m['master']}</td><td class='num'>{m['effort_mid']}h</td></tr>"
        for m in D["feature_modules"]
    )

    team_rows = "\n".join(
        f"<tr><td>{t['team_name']}</td><td class='num'>{t['headcount']}</td><td class='num'>${t['blended_rate_usd_hr']}</td><td class='num'>{t['calendar_weeks']['p50']}w</td><td class='num'>${t['cost_usd']['p50']:,.0f}</td><td class='num'>₦{t['cost_ngn_official_p50']/1e6:.1f}M</td><td class='num'>${teams_prod[i]['cost_usd']['p50']:,.0f}</td></tr>"
        for i, t in enumerate(teams_ach)
    )

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<title>Melo V2 — Comprehensive Forensic Audit Report</title>
<style>
  @page {{ size: A4 portrait; margin: 16mm 15mm 18mm 15mm; }}
  * {{ box-sizing: border-box; }}
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #162420; font-size: 9.5pt; line-height: 1.48; margin: 0; }}
  .cover {{
    background: #173731; color: #FAF6EB; padding: 36px 32px; border-radius: 8px;
    border-bottom: 6px solid #D5EC7D; margin-bottom: 20px; page-break-after: always;
    min-height: 250mm; display: flex; flex-direction: column; justify-content: space-between;
  }}
  .cover-tag {{ font-size: 9pt; letter-spacing: 0.12em; text-transform: uppercase; color: #D5EC7D; font-weight: 700; }}
  .cover h1 {{ font-size: 26pt; line-height: 1.15; margin: 14px 0 12px 0; font-weight: 800; }}
  .cover-sub {{ font-size: 11.5pt; color: #D2E4DE; max-width: 92%; line-height: 1.5; }}
  .cover-grid {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 26px; }}
  .cover-kpi {{ background: rgba(255,255,255,0.08); border: 1px solid rgba(213,236,125,0.28); border-radius: 6px; padding: 12px; }}
  .cover-kpi .l {{ font-size: 8pt; text-transform: uppercase; color: #C5DDD5; }}
  .cover-kpi .v {{ font-size: 16pt; font-weight: 700; color: #D5EC7D; font-family: monospace; margin-top: 4px; }}
  .cover-kpi .s {{ font-size: 8pt; color: #E2EFEA; margin-top: 2px; }}
  .cover-meta {{ border-top: 1px solid rgba(255,255,255,0.18); padding-top: 14px; font-size: 8.5pt; color: #C5DDD5; }}
  h2 {{ font-size: 13.5pt; color: #173731; border-bottom: 2px solid #146D59; padding-bottom: 4px; margin: 18px 0 8px 0; page-break-after: avoid; }}
  h3 {{ font-size: 10.5pt; color: #146D59; margin: 12px 0 5px 0; page-break-after: avoid; }}
  p {{ margin: 0 0 8px 0; }}
  ul {{ margin: 4px 0 10px 18px; padding: 0; }}
  li {{ margin-bottom: 4px; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 8.2pt; margin: 8px 0 14px 0; page-break-inside: auto; }}
  tr {{ page-break-inside: avoid; }}
  th, td {{ border: 1px solid #D8D5CA; padding: 5px 7px; text-align: left; }}
  th {{ background: #173731; color: #FFFFFF; font-size: 7.8pt; text-transform: uppercase; letter-spacing: 0.03em; }}
  tr:nth-child(even) td {{ background: #F8F7F2; }}
  td.num, th.num {{ text-align: right; font-family: monospace; }}
  .box {{ background: #FAF6EB; border-left: 4px solid #146D59; padding: 10px 12px; margin: 10px 0; font-size: 9pt; page-break-inside: avoid; }}
  .box.warn {{ background: #FEF2F2; border-left-color: #B91C1C; }}
  .chart-box {{ border: 1px solid #DFDCD1; border-radius: 6px; padding: 10px 12px; margin: 10px 0 14px 0; background: #FFFFFF; page-break-inside: avoid; }}
  .chart-title {{ font-size: 9.5pt; font-weight: 700; color: #173731; margin-bottom: 4px; }}
  .pb {{ page-break-before: always; }}
  .tag {{ font-family: monospace; font-size: 7.8pt; background: #EFECE0; padding: 1px 4px; border-radius: 3px; color: #173731; }}
</style>
</head>
<body>

<div class="cover">
  <div>
    <div class="cover-tag">Independent Read-Only Engineering, Economic &amp; AI Forensic Audit</div>
    <h1>Melo School Management System V2</h1>
    <p class="cover-sub">
      A full-spectrum forensic reconstruction of code output, multi-model token economics, human orchestration load, local code review effectiveness, production readiness gaps, and 10,000-trial Monte Carlo conventional human team comparisons.
    </p>
    <div class="cover-grid">
      <div class="cover-kpi"><div class="l">Elapsed Window (WAT)</div><div class="v">23.03 days</div><div class="s">Nov 28 15:02 to Dec 21 15:42</div></div>
      <div class="cover-kpi"><div class="l">Merged V2 PRs</div><div class="v">167 PRs</div><div class="s">+101,939 pure-V2 net LOC</div></div>
      <div class="cover-kpi"><div class="l">Measured AI Tokens</div><div class="v">{vt['total_tokens']/1e9:.3f}B</div><div class="s">{vt['requests']:,} reqs | {vt['cache_hit_rate_pct']}% cache hit</div></div>
      <div class="cover-kpi"><div class="l">Allocated Cash Spend</div><div class="v">${cash_mid:,.0f}</div><div class="s">₦{cash_mid*fx:,.0f} official NFEM</div></div>
      <div class="cover-kpi"><div class="l">Commercial API Equiv</div><div class="v">${api_v2:,.0f}</div><div class="s">${sc['B_equivalent_commercial_api']['prompt_cache_savings_usd']:,.0f} saved by prompt caching</div></div>
      <div class="cover-kpi"><div class="l">Production Proven</div><div class="v">0 / 21</div><div class="s">16/21 cap at Stage 5 (DEV-002)</div></div>
    </div>
  </div>
  <div class="cover-meta">
    <strong>Repository:</strong> github.com/JStaRFilms/Melo_School_Management_System (baseline <code>6a0cc734</code> &rarr; <code>origin/v2</code> <code>9be35e00</code>)<br/>
    <strong>Audit Date &amp; Timezone:</strong> December 21, 2026 &middot; Africa/Lagos (WAT, UTC+1)<br/>
    <strong>FX Benchmark (Dated Dec 2026):</strong> Official CBN NFEM ₦1,399/USD &middot; Parallel market ₦1,525/USD<br/>
    <strong>Integrity Standard:</strong> Every key figure explicitly labelled [Directly measured], [Derived], [Estimated], [Hypothetical], or [Unavailable].
  </div>
</div>

<h2>1. Executive Verdict</h2>
<p>Between November 28, 2026 (15:02 WAT team kickoff) and December 21, 2026 (15:42 WAT Pilot/Preview promotion PR #391), founder John (Goodness Oluleke-Oke) and an orchestrated multi-model AI stack delivered an unusually large, architecturally serious product expansion across Melo's 7-app Next.js and Convex monorepo: <strong>167 merged V2 pull requests</strong> <span class="tag">[Directly measured]</span>, <strong>+101,939 pure-V2 surviving net lines of code</strong> after stripping PR #200's +30,376 reconciled V1 master lines <span class="tag">[Directly measured]</span>, <strong>+65 new Convex tables</strong> (196 to 261), <strong>+185 indexes</strong>, <strong>+334 net exported backend functions</strong>, the greenfield <code>@school/ui</code> First Bell design system, and <strong>1,473 Doop UI design frames</strong> across 57 pages.</p>

<div class="box warn">
  <strong>The Honest Counter-Verdict (What Public Claims Must Not Hide):</strong> Implementation velocity outran verification rigor. Zero of 21 V2 modules have reached Stage 10 (<em>Production proven</em>). Under strict sequential gating, 16 of 21 modules cap at Stage 5 (<em>Automatically tested</em>) because formal deviation waivers (<code>DEV-002</code>, <code>DEV-003</code>, <code>DEV-004</code>) deferred real-browser QA across 17+ feature slices, all 7 new V2 product modules remain dark-flagged OFF by default, 9 Convex indexes remain <code>staged: true</code>, 62 Admin/Teacher files still contain broken light-only dark-mode neutrals, and 57.7% of GitHub Kilo review comments landed after PRs were already merged (median merge time: 4.8 minutes). Roughly <strong>883 conventional person-hours</strong> (~26.4% of full production-ready effort) remain before production-scale readiness.
</div>

<h2>2. Four-Scenario Economic Analysis (USD &amp; NGN)</h2>
<p>Direct telemetry across five local usage stores (Antigravity cache, Takomi/Pi scan cache, Codex active sessions, uncached Codex archives, uncached <code>codex-t3</code>, and Claude Code) recorded <strong>{vt['total_tokens']:,} tokens</strong> across <strong>{vt['requests']:,} deduplicated API requests</strong> (99.89% priced against dated 2026-12-21 commercial rates).</p>

<table>
  <thead><tr><th>Scenario</th><th class="num">USD</th><th class="num">NGN (Official ₦1,399)</th><th class="num">NGN (Parallel ₦1,525)</th><th>Evidence Label</th></tr></thead>
  <tbody>
    <tr><td><strong>A. Actual Cash Expenditure (Allocated 23d &amp; {D['tokens']['workstation_v2_window_share']['v2_cost_share_pct']}% WS share)</strong></td><td class="num">${cash_mid:,.2f}</td><td class="num">₦{cash_mid*fx:,.0f}</td><td class="num">₦{cash_mid*1525:,.0f}</td><td>Estimated (no local bank receipts)</td></tr>
    <tr><td><strong>B. Equivalent Commercial API Spend (95.3% cache hit)</strong></td><td class="num">${api_v2:,.2f}</td><td class="num">₦{api_v2*fx:,.0f}</td><td class="num">₦{api_v2*1525:,.0f}</td><td>Derived from directly measured logs</td></tr>
    <tr><td><strong>B2. Hypothetical Uncached Commercial API Spend</strong></td><td class="num">${api_v2+sc['B_equivalent_commercial_api']['prompt_cache_savings_usd']:,.2f}</td><td class="num">₦{(api_v2+sc['B_equivalent_commercial_api']['prompt_cache_savings_usd'])*fx:,.0f}</td><td class="num">₦{(api_v2+sc['B_equivalent_commercial_api']['prompt_cache_savings_usd'])*1525:,.0f}</td><td>Hypothetical ($15,591 cache savings)</td></tr>
    <tr><td><strong>C1. Fully Loaded AI Dev (Achieved Dec 21, John @ $50/h)</strong></td><td class="num">${fl_50['fully_loaded_achieved_cash_usd']:,.2f}</td><td class="num">₦{fl_50['fully_loaded_achieved_cash_ngn']:,.0f}</td><td class="num">₦{fl_50['fully_loaded_achieved_cash_usd']*1525:,.0f}</td><td>Derived + Estimated (66.8h John)</td></tr>
    <tr><td><strong>C2. Fully Loaded AI Dev (Through Production Readiness)</strong></td><td class="num">${fl_50['fully_loaded_prod_ready_cash_usd']:,.2f}</td><td class="num">₦{fl_50['fully_loaded_prod_ready_cash_ngn']:,.0f}</td><td class="num">₦{fl_50['fully_loaded_prod_ready_cash_usd']*1525:,.0f}</td><td>Estimated (+120h QA + $350 AI)</td></tr>
    <tr><td><strong>D1. Replacement: Small Lagos Startup Team (P50, w/ John PO)</strong></td><td class="num">${teams_ach[2]['cost_usd']['p50']:,.0f}</td><td class="num">₦{teams_ach[2]['cost_ngn_official_p50']:,.0f}</td><td class="num">₦{teams_ach[2]['cost_ngn_parallel_p50']:,.0f}</td><td>Estimated (10k Monte Carlo)</td></tr>
    <tr><td><strong>D2. Replacement: Nigerian Dev Agency (P50, w/ John PO)</strong></td><td class="num">${ng_ag['cost_usd']['p50']:,.0f}</td><td class="num">₦{ng_ag['cost_ngn_official_p50']:,.0f}</td><td class="num">₦{ng_ag['cost_ngn_parallel_p50']:,.0f}</td><td>Estimated (10k Monte Carlo)</td></tr>
    <tr><td><strong>D3. Replacement: US Product Team (P50, w/ John PO)</strong></td><td class="num">${teams_ach[6]['cost_usd']['p50']:,.0f}</td><td class="num">₦{teams_ach[6]['cost_ngn_official_p50']:,.0f}</td><td class="num">₦{teams_ach[6]['cost_ngn_parallel_p50']:,.0f}</td><td>Estimated (10k Monte Carlo)</td></tr>
  </tbody>
</table>

<div class="chart-box">
  <div class="chart-title">Economic Scenarios vs. Conventional Human Team Costs (USD &amp; Official NGN)</div>
  {chart_cost}
</div>

<div class="pb"></div>
<h2>3. AI Token Accounting, Subscription Arbitrage &amp; Model Collaboration</h2>
<p>John extracted <strong>${api_v2:,.2f}</strong> in equivalent metered API compute from approximately <strong>${sc['A_actual_cash_expenditure']['breakdown_mid_usd']['ai_subscriptions_allocated']:,.2f}</strong> in allocated AI subscriptions (a <strong>{sc['B_equivalent_commercial_api']['subscription_arbitrage_multiplier']}x subscription arbitrage multiplier</strong>), enabled primarily by a <strong>{vt['cache_hit_rate_pct']}% prompt cache hit rate</strong> that avoided <strong>${sc['B_equivalent_commercial_api']['prompt_cache_savings_usd']:,.2f}</strong> in raw uncached input charges. Parent-child native session verification confirmed zero double-counting across 269 app-owned subagents (only 2 provider-native Antigravity subagents existed in V2).</p>

<div class="chart-box">
  <div class="chart-title">Directly Measured V2 Token Volume &amp; API-Equivalent Spend by Model</div>
  {chart_models}
</div>

<ul>
  <li><strong>GPT-6.2 Sol (79.5% of tokens, $1,297.46 API equiv):</strong> Primary implementation and local review workhorse (25,479 requests, 95.5% cache hit, $0.272/1M tokens, 92.8% run completion; 94.0% subagent completion on <code>takomi</code>).</li>
  <li><strong>Gemini 4 Neon (17.8% of tokens, $384.80 API equiv):</strong> Continuous master orchestrator and architect inside <em>Plan Melo's Next Architecture</em> (377 runs in master thread, 4,265 requests, 89.5% run completion; 7.4% failure rate largely driven by per-account quota exhaustion).</li>
  <li><strong>GPT-6.3 Astra (1.5% of tokens, $59.68 API equiv):</strong> Late-stage autonomous orchestration and complex UI threads (100% run completion 31/31, highest 97.2% cache hit, $0.666/1M tokens).</li>
  <li><strong>Claude Opus 5.5 (0.7% of tokens, $22.00 API equiv):</strong> Architecture Council critic (6/10 score catching the append-only ledger gap) plus late-stage complex feature/perf PRs (#384, #387 on native <code>claudeAgent</code>).</li>
</ul>

<h2>4. Human Contribution &amp; Orchestration Dependency</h2>
<p>An exhaustive 100% inspection of all 702 frozen human message records (687 deduplicated unique messages written by John across 35 unique threads, after removing 10 MSI import duplicates and 5 relay artifacts) recovered <strong>54,742 pure typed words</strong> (52,819 deduplicated, including 7,995 words embedded inside inline <code>t3-citation://</code> review comments). Active human chat time measured <strong>22.9 hours</strong> (5-min threshold), <strong>42.3 hours</strong> (15-min primary threshold), and <strong>67.1 hours</strong> (30-min threshold), rising to an inferred <strong>66.8 total founder hours</strong> when including the 2.5h kickoff meeting, Doop visual reviews, and hands-on pilot testing.</p>

<div class="chart-box">
  <div class="chart-title">John's 702 Human Messages by Category (Green = Productive 82.1% of Words; Amber = Overhead 17.9%)</div>
  {chart_human}
</div>

<ul>
  <li><strong>High dependency on John's taste and domain expertise:</strong> Design direction alone accounted for <strong>41.5% of all words John typed</strong> (22,692 words across 157 messages), with <strong>47 unique rejected implementations</strong> and <strong>37 real-world Nigerian school/fintech edge cases</strong> introduced directly by John (proportional Mode B partial splits, oldest-first arrears clearing, single-transaction multi-bill checkout, mid-session fee changes).</li>
  <li><strong>Non-sycophantic collaboration:</strong> Agents successfully challenged John's proposals <strong>15 verified times</strong> (including convincing him to use per-school feature flags instead of a user toggle, shrinking his demanded 50% test purge to a safe 6% Wave 1, and preserving two-person discount approval guardrails).</li>
  <li><strong>Other human contributors:</strong> At the Nov 28 kickoff meeting prior to John's Dec 3 solo pivot, <strong>Monjolaoluwa Aminu</strong> selected the Forest &amp; Cream brand palette, <strong>Odigwe Ifechukwude ("EA")</strong> proposed phasing AI agent features behind APIs, and <strong>Justina Ominisan</strong> contributed parent fee-tracking and itemized on-the-fly bill requirements. All 167 V2 PRs and 249 V2 commits were executed solely by John (including his secondary MSI laptop account <code>wwwchristiancentre-cloud</code>). Zero evidence exists in the repo or Takomi logs of any V2 contribution by Nifemi.</li>
</ul>

<div class="pb"></div>
<h2>5. Timeline, Concurrency &amp; Conventional Human Team Comparison</h2>
<p>Across 23.03 calendar days (20 active human days; 2 fully inactive days), AI agents logged <strong>124.27 hours of wall-clock active union time</strong> (79.27h sequential + 45.00h parallel) and <strong>187.48 aggregate agent-hours</strong> across 1,453 runs and 271 subagents, reaching a peak concurrency of <strong>8 simultaneous active agents</strong> on Dec 15 at 12:07 WAT. Running a 10,000-trial PERT Monte Carlo simulation across a 17-discipline bottom-up WBS (2,460 achieved PERT mean hours + 883 remaining production-readiness hours) yields the following human-team comparison:</p>

<div class="chart-box">
  <div class="chart-title">Elapsed Calendar Delivery Time: Actual V2 (3.29 wks) vs. 9 Team Models (P50 &amp; P90, Achieved Scope)</div>
  {chart_time}
</div>

<table>
  <thead><tr><th>Team Model</th><th class="num">FTE</th><th class="num">Rate/hr</th><th class="num">Ach. Wks (P50)</th><th class="num">Ach. Cost USD</th><th class="num">Ach. Cost NGN</th><th class="num">Prod-Ready USD (No John)</th></tr></thead>
  <tbody>{team_rows}</tbody>
</table>

<h2>6. Local Code Review, Defects &amp; Avoidable Waste</h2>
<ul>
  <li><strong>Local Sol-Loops delivered high ROI:</strong> Reclassifying all 117 review threads confirmed <strong>103 genuine review/audit/council threads</strong> (87 code-review passes across 38 targets, 11 audits, 5 council reviews) consuming only <strong>3.84% of agent runtime (7.19h)</strong>. Round-1 local reviews caught real blockers on <strong>86.8% (33/38)</strong> of reviewed targets (Paystack test-vs-live corruption, parent bulk-cert escalation, branch-admin promotion exploit) and cut size-normalized downstream Kilo defect density by <strong>52.1%</strong> (0.91 vs 1.90 inline comments/kLOC).</li>
  <li><strong>The merge-before-review gap:</strong> Merging 50.9% of PRs in &le;5 minutes (median 4.8m) caused <strong>57.7% (131/227)</strong> of Kilo inline review comments to go unread at merge time, forcing a Dec 15 retrospective audit and PR #353 to patch 7 P1 review-debt defects.</li>
  <li><strong>Rework &amp; avoidable waste:</strong> Zero git reverts occurred across 249 commits, and pure-V2 app-source self-rewrite rate was a disciplined <strong>13.3%</strong> (9,720 / 73,341 LOC). Total avoidable token waste is estimated at <strong>14.8% to 25.4% (midpoint ~20.1%, $360 API equiv / 1.19B tokens)</strong> across non-completed runs (88 failed, 6.1%), multi-round fix loops, brittle test churn/pruning, context handoffs, and in-thread retries.</li>
</ul>

<div class="pb"></div>
<h2>7. Complete 21-Module Feature Inventory &amp; Readiness Ledger (167 / 167 PRs)</h2>
<table>
  <thead><tr><th>ID</th><th>Module</th><th class="num">PRs</th><th>Strict Verified Stage</th><th>Master Ancestry</th><th class="num">Est. Hrs</th></tr></thead>
  <tbody>{feat_rows}</tbody>
</table>

<h2>8. Priority Production-Readiness Roadmap (Before General Rollout)</h2>
<ol>
  <li><strong>Close browser QA waivers (<code>DEV-002</code>/<code>003</code>/<code>004</code>):</strong> Execute real-browser verification across Billing/Multi-Class runs, Mode B checkout return, Gate offline IndexedDB replay, and the Dec 17-21 Pilot UI bundle.</li>
  <li><strong>End-to-end live Paystack &amp; Resend integration soak:</strong> Verify Mode B subaccount splits, live webhooks, settlement sync crons (<code>MELO_PAYSTACK_SETTLEMENT_SYNC_ENABLED</code>), and Resend DKIM/quota fencing outside mocked unit tests.</li>
  <li><strong>Unstage 9 Convex indexes &amp; resolve schema sprawl:</strong> Complete backfill verification and unstage all 9 <code>staged: true</code> indexes; freeze new preview schema domains (24 of 65 new tables sit in dormant preview ops/payroll/agent modules).</li>
  <li><strong>Fix 62 unmigrated dark-mode files &amp; test blind spots:</strong> Migrate remaining 34 Admin and 28 Teacher light-only files (including <code>PaystackReturnClient.tsx</code> and <code>ClassReleasePanel.tsx</code>) to semantic <code>ui-*</code> tokens; add core component tests to <code>packages/ui</code> (currently 2 files) and smoke tests to <code>apps/www</code> (currently 0).</li>
  <li><strong>Enforce CI review &amp; pricing consistency:</strong> Require Kilo review completion before merge (eliminating &le;5m blind merges) and reconcile the pricing contradiction between ₦2,000 default (#350), ₦1,000 strategy doc, and <code>apps/www</code> marketing copy.</li>
</ol>
</body>
</html>
"""
    with open(TMP_HTML, "w") as f:
        f.write(html)

    cmd = [
        CHROME_BIN,
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        f"--print-to-pdf={OUT_PDF}",
        "--print-to-pdf-no-header",
        f"file://{TMP_HTML}",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Chrome PDF render failed: {res.stderr[:500]}")
    os.remove(TMP_HTML)
    print(f"PDF rendered successfully: {OUT_PDF} ({os.path.getsize(OUT_PDF):,} bytes)")


if __name__ == "__main__":
    main()
