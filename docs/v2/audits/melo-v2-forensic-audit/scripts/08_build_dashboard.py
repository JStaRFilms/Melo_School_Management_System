#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 08: Build Self-Contained Interactive HTML Dashboard
Zero external CDN dependencies (100% offline-capable inline SVG + Canvas + vanilla ES6).
Includes all 13 required visualisations:
  1. Development timeline (daily PRs, commits, milestones)
  2. Agent activity heatmap (24h WAT profile + daily intensity)
  3. Token consumption charts (by model, by domain, cached vs uncached)
  4. Daily cost (interactive USD / NGN Official / NGN Parallel toggle)
  5. Human intervention frequency (daily messages + 13-category breakdown)
  6. Feature delivery (21 modules, 167 PRs, strict 10-stage readiness ladder)
  7. Concurrent execution (wall-clock union vs aggregate hrs, peak concurrency = 8 + Gantt)
  8. Model comparison (tokens, requests, cache hit %, reliability, API cost)
  9. Engineering output (True V2 vs PR #200 reconciled V1 by category)
 10. Cost comparison (4 AI scenarios vs 9 human team models, interactive John rate slider!)
 11. Time comparison (Actual 3.29 wks vs 9 team models P50/P90)
 12. Defects and rework (Local review verdicts, Kilo bypass, PR defect taxonomy, avoidable waste)
 13. Confidence intervals (Monte Carlo P10/P50/P80/P90 range chart)
"""
import json
import os

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
DATA_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
ART_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "artifacts")
OUT_HTML = os.path.join(ART_DIR, "Melo_V2_Audit_Dashboard.html")


def main():
    master = json.load(open(os.path.join(DATA_DIR, "master_reconciled_audit.json")))
    data_json = json.dumps(master)

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Melo V2 — Forensic Engineering, Economic &amp; AI Development Dashboard</title>
<style>
  :root {{
    --forest: #173731;
    --pine: #146D59;
    --lime: #D5EC7D;
    --cream: #FAF6EB;
    --surface: #FFFFFF;
    --border: #E2DFD5;
    --text: #162420;
    --muted: #55635E;
    --warn: #B45309;
    --danger: #B91C1C;
    --info: #1D4ED8;
    --ok: #15803D;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; font-family: var(--sans); background: var(--cream); color: var(--text);
    line-height: 1.45; -webkit-font-smoothing: antialiased;
  }}
  header {{
    background: var(--forest); color: #FAF6EB; padding: 24px 32px;
    border-bottom: 4px solid var(--lime);
  }}
  .hdr-top {{ display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px; }}
  h1 {{ margin: 0 0 6px 0; font-size: 24px; font-weight: 700; letter-spacing: -0.02em; }}
  .subtitle {{ font-size: 13px; color: #C7DCD5; margin: 0; max-width: 780px; }}
  .controls {{
    display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
    background: rgba(255,255,255,0.08); padding: 10px 14px; border-radius: 10px;
  }}
  .ctrl-group {{ display: flex; align-items: center; gap: 6px; font-size: 12px; }}
  .ctrl-group select, .ctrl-group input[type=range] {{
    background: #10231F; color: #FAF6EB; border: 1px solid #386156;
    border-radius: 6px; padding: 4px 8px; font-size: 12px;
  }}
  .tabs {{
    display: flex; flex-wrap: wrap; gap: 6px; padding: 14px 32px 0 32px;
    background: #EFECE0; border-bottom: 1px solid var(--border);
  }}
  .tab {{
    padding: 9px 15px; font-size: 13px; font-weight: 600; cursor: pointer;
    border: 1px solid transparent; border-bottom: none; border-radius: 8px 8px 0 0;
    background: transparent; color: var(--muted);
  }}
  .tab.active {{
    background: var(--cream); color: var(--forest); border-color: var(--border);
    margin-bottom: -1px; border-bottom: 1px solid var(--cream);
  }}
  main {{ max-width: 1440px; margin: 0 auto; padding: 24px 32px 64px 32px; }}
  .panel {{ display: none; }}
  .panel.active {{ display: block; }}
  .kpi-grid {{
    display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 14px; margin-bottom: 22px;
  }}
  .kpi {{
    background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
    padding: 14px 16px;
  }}
  .kpi-label {{ font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); font-weight: 600; }}
  .kpi-val {{ font-size: 24px; font-weight: 700; color: var(--forest); margin: 4px 0; font-family: var(--mono); }}
  .kpi-sub {{ font-size: 11.5px; color: var(--muted); }}
  .badge {{
    display: inline-block; font-size: 10px; font-weight: 700; padding: 2px 6px;
    border-radius: 4px; text-transform: uppercase; letter-spacing: 0.03em; margin-left: 4px;
  }}
  .b-meas {{ background: #DCFCE7; color: #166534; }}
  .b-der {{ background: #DBEAFE; color: #1E40AF; }}
  .b-est {{ background: #FEF3C7; color: #92400E; }}
  .b-hyp {{ background: #F3E8FF; color: #6B21A8; }}
  .b-warn {{ background: #FEE2E2; color: #991B1B; }}
  .grid-2 {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(560px, 1fr)); gap: 18px; margin-bottom: 20px; }}
  .card {{
    background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
    padding: 18px 20px; margin-bottom: 18px;
  }}
  .card h2 {{ margin: 0 0 4px 0; font-size: 15px; font-weight: 700; color: var(--forest); }}
  .card-sub {{ font-size: 12px; color: var(--muted); margin: 0 0 14px 0; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 12.5px; }}
  th, td {{ padding: 8px 10px; border-bottom: 1px solid #ECEAE2; text-align: left; }}
  th {{ font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); background: #F7F5EE; }}
  td.num, th.num {{ text-align: right; font-family: var(--mono); }}
  tr:hover td {{ background: #FAF9F4; }}
  .svg-wrap {{ width: 100%; overflow-x: auto; }}
  svg text {{ font-family: var(--sans); }}
  .bar-bg {{ fill: #EFECE0; }}
  .callout {{
    background: #FFFBEB; border-left: 4px solid var(--warn); padding: 12px 16px;
    border-radius: 0 8px 8px 0; font-size: 12.5px; margin-bottom: 18px;
  }}
  .callout.green {{ background: #ECFDF5; border-left-color: var(--pine); }}
  .heatmap-grid {{
    display: grid; grid-template-columns: repeat(24, 1fr); gap: 3px; margin-top: 8px;
  }}
  .hm-cell {{
    height: 36px; border-radius: 4px; display: flex; flex-direction: column;
    align-items: center; justify-content: center; font-size: 10px; font-family: var(--mono);
  }}
  .gantt-row {{ display: flex; align-items: center; gap: 8px; margin-bottom: 5px; font-size: 11.5px; }}
  .gantt-lbl {{ width: 250px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }}
  .gantt-track {{ flex: 1; height: 14px; background: #F3F1E8; border-radius: 4px; position: relative; }}
  .gantt-bar {{ position: absolute; height: 100%; border-radius: 3px; min-width: 3px; }}
  .tooltip {{
    position: fixed; pointer-events: none; background: var(--forest); color: #FAF6EB;
    padding: 8px 10px; border-radius: 6px; font-size: 11.5px; z-index: 9999;
    box-shadow: 0 4px 16px rgba(0,0,0,0.25); display: none; max-width: 280px;
  }}
  footer {{ text-align: center; font-size: 11.5px; color: var(--muted); padding: 20px; border-top: 1px solid var(--border); }}
</style>
</head>
<body>
<header>
  <div class="hdr-top">
    <div>
      <h1>Melo School Management System V2 — Forensic Audit Dashboard</h1>
      <p class="subtitle">
        Independent engineering, economic &amp; AI development investigation | Window: Nov 28, 2026 15:02 WAT to Dec 21, 2026 15:42 WAT (23.03 calendar days) | Baseline <code>6a0cc734</code> &rarr; <code>origin/v2</code> <code>9be35e00</code>
      </p>
    </div>
    <div class="controls">
      <div class="ctrl-group">
        <label for="curSel">Currency:</label>
        <select id="curSel">
          <option value="USD">USD ($)</option>
          <option value="NGN_OFF">NGN Official (&#8358;1,399/$)</option>
          <option value="NGN_PAR">NGN Parallel (&#8358;1,525/$)</option>
        </select>
      </div>
      <div class="ctrl-group">
        <label for="johnRate">John Imputed Rate: <strong id="johnRateVal">$50/hr</strong></label>
        <input id="johnRate" type="range" min="20" max="150" step="5" value="50" />
      </div>
    </div>
  </div>
</header>

<nav class="tabs" id="tabBar">
  <button class="tab active" data-tab="overview">1. Overview &amp; Economics</button>
  <button class="tab" data-tab="timeline">2. Timeline, Heatmap &amp; Gantt</button>
  <button class="tab" data-tab="tokens">3. Tokens &amp; Model Comparison</button>
  <button class="tab" data-tab="human">4. Human Contribution</button>
  <button class="tab" data-tab="engineering">5. Engineering &amp; Feature Readiness</button>
  <button class="tab" data-tab="teams">6. Human Teams &amp; Monte Carlo CI</button>
  <button class="tab" data-tab="defects">7. Defects, Reviews &amp; Rework</button>
</nav>

<main>
  <!-- TAB 1: OVERVIEW & ECONOMICS -->
  <section id="tab-overview" class="panel active">
    <div class="callout">
      <strong>Forensic Integrity Notice:</strong> 0 of 21 V2 modules have reached Stage 10 (<em>Production proven</em>). Under strict sequential verification gating, 16 of 21 cap at Stage 5 (<em>Automatically tested</em>) because browser QA was formally waived across 17+ slices (<code>DEV-002</code>/<code>003</code>/<code>004</code>) and all 7 new V2 product modules remain dark-flagged OFF by default. Remaining production-readiness work is estimated at <strong>883 conventional person-hours</strong> (~26% of full scope).
    </div>
    <div class="kpi-grid" id="kpiOverview"></div>
    <div class="grid-2">
      <div class="card">
        <h2>4 Economic Scenarios vs. Conventional Teams</h2>
        <p class="card-sub">Interactive: adjusts live with Currency selector and John Imputed Rate slider above.</p>
        <div class="svg-wrap" id="chartCostComp"></div>
      </div>
      <div class="card">
        <h2>Daily Commercial API-Equivalent Spend</h2>
        <p class="card-sub">Deduplicated API requests priced at dated 2026-12-21 rates (after 95.3% prompt cache discount).</p>
        <div class="svg-wrap" id="chartDailyCost"></div>
      </div>
    </div>
    <div class="card">
      <h2>Economic Scenarios Reconciliation Ledger</h2>
      <p class="card-sub">Separating marginal allocated cash, commercial API equivalent, fully loaded founder cost, and external replacement cost.</p>
      <table id="tblEconScenarios"></table>
    </div>
  </section>

  <!-- TAB 2: TIMELINE, HEATMAP & GANTT -->
  <section id="tab-timeline" class="panel">
    <div class="kpi-grid" id="kpiTimeline"></div>
    <div class="grid-2">
      <div class="card">
        <h2>Development Timeline: Daily PRs Merged &amp; Commits (WAT)</h2>
        <p class="card-sub">167 merged V2 PRs and 176 true V2 non-merge commits across 23 calendar days (Africa/Lagos).</p>
        <div class="svg-wrap" id="chartDailyDelivery"></div>
      </div>
      <div class="card">
        <h2>Concurrent Execution: Wall-Clock Union vs. Aggregate Agent Hours</h2>
        <p class="card-sub">124.27h wall-clock active union (45.0h parallel + 79.3h sequential) vs. 187.48 aggregate agent-hours. Peak: 8 simultaneous agents (Dec 15 12:07 WAT).</p>
        <div class="svg-wrap" id="chartConcurrency"></div>
      </div>
    </div>
    <div class="card">
      <h2>24-Hour Agent &amp; Human Activity Heatmap (Africa/Lagos WAT)</h2>
      <p class="card-sub">Hourly distribution of API requests (top) and John's human messages (bottom). 22.4% of John's prompts occurred between 00:00 and 04:59 WAT.</p>
      <div id="heatmapContainer"></div>
    </div>
    <div class="card">
      <h2>Gantt-Style Overlapping Agent Workstreams (Top 30 Active Threads)</h2>
      <p class="card-sub">Span from first to last run in Africa/Lagos (WAT), colored by provider. Note the continuous master orchestrator thread alongside parallel worktree bursts.</p>
      <div id="ganttContainer"></div>
    </div>
  </section>

  <!-- TAB 3: TOKENS & MODEL COMPARISON -->
  <section id="tab-tokens" class="panel">
    <div class="kpi-grid" id="kpiTokens"></div>
    <div class="grid-2">
      <div class="card">
        <h2>Token Consumption &amp; API Cost by Model</h2>
        <p class="card-sub">5.977 billion tokens directly measured across 5 telemetry stores (99.89% priced). Caching saved $15,501.90 (89.7% reduction).</p>
        <div class="svg-wrap" id="chartModelTokens"></div>
      </div>
      <div class="card">
        <h2>Token Consumption by Functional Domain</h2>
        <p class="card-sub">Session-level attribution across 341 V2 token sessions (98.9% domain-attributed).</p>
        <div class="svg-wrap" id="chartDomainTokens"></div>
      </div>
    </div>
    <div class="card">
      <h2>Multi-Model Comparison Matrix (Accounting for Role Asymmetry)</h2>
      <p class="card-sub">GPT-6.2 Sol was the high-volume implementation/review engine; Gemini 4 Neon led master planning &amp; orchestration; GPT-6.3 Astra ran heavy late-stage autonomous threads.</p>
      <table id="tblModels"></table>
    </div>
  </section>

  <!-- TAB 4: HUMAN CONTRIBUTION -->
  <section id="tab-human" class="panel">
    <div class="kpi-grid" id="kpiHuman"></div>
    <div class="grid-2">
      <div class="card">
        <h2>Daily Human Intervention Frequency (John's Messages, WAT)</h2>
        <p class="card-sub">702 frozen records (687 unique human messages, 54,742 pure typed words including 7,995 inline citation comment words).</p>
        <div class="svg-wrap" id="chartHumanDaily"></div>
      </div>
      <div class="card">
        <h2>13-Category Human Contribution Breakdown (Exhaustive 100% Audit)</h2>
        <p class="card-sub">Productive categories (Cats 1-7) = 59.8% of messages (61.1% dedup) and 82.1% of pure typed words (85.1% dedup).</p>
        <div class="svg-wrap" id="chartHumanCats"></div>
      </div>
    </div>
    <div class="card">
      <h2>Human Interaction Behavioral Metrics &amp; Active Time Sensitivity</h2>
      <table id="tblHumanBehav"></table>
    </div>
  </section>

  <!-- TAB 5: ENGINEERING & FEATURE READINESS -->
  <section id="tab-engineering" class="panel">
    <div class="kpi-grid" id="kpiEng"></div>
    <div class="grid-2">
      <div class="card">
        <h2>Engineering Output: True V2 vs. PR #200 Master Reconciliation</h2>
        <p class="card-sub">Separating PR #200 (+35,582 / -5,206, net +30,376 V1 commits) yields +101,939 pure-V2 surviving net lines across 176 true V2 commits.</p>
        <div class="svg-wrap" id="chartGitCats"></div>
      </div>
      <div class="card">
        <h2>Feature Delivery &amp; Strict 10-Stage Readiness Distribution</h2>
        <p class="card-sub">All 167 merged V2 PRs mapped cleanly to 21 mutually exclusive modules (0 missed, 0 double-counted).</p>
        <div class="svg-wrap" id="chartFeatureStages"></div>
      </div>
    </div>
    <div class="card">
      <h2>Complete 21-Module Feature Inventory &amp; Branch Status</h2>
      <table id="tblFeatures"></table>
    </div>
  </section>

  <!-- TAB 6: HUMAN TEAMS & MONTE CARLO CI -->
  <section id="tab-teams" class="panel">
    <div class="kpi-grid" id="kpiTeams"></div>
    <div class="grid-2">
      <div class="card">
        <h2>Calendar Delivery Time Comparison (Actual 3.29 wks vs. 9 Teams P50/P90)</h2>
        <p class="card-sub">10,000-trial correlated PERT Monte Carlo simulation (rho=0.65) with Brooks' Law scaling (N^0.82) and critical-path floor (Achieved level, with John as PO).</p>
        <div class="svg-wrap" id="chartTimeComp"></div>
      </div>
      <div class="card">
        <h2>Monte Carlo Cost Confidence Intervals (P10 / P50 / P80 / P90)</h2>
        <p class="card-sub">Horizontal range bars showing P10-P90 spread with P50 median diamond marker (Achieved V2 scope, with John as PO).</p>
        <div class="svg-wrap" id="chartMonteCarloCI"></div>
      </div>
    </div>
    <div class="card">
      <h2>9-Team Comparison Matrix (Achieved Scope vs. Full Production-Ready Replacement)</h2>
      <table id="tblTeams"></table>
    </div>
  </section>

  <!-- TAB 7: DEFECTS, REVIEWS & REWORK -->
  <section id="tab-defects" class="panel">
    <div class="kpi-grid" id="kpiDefects"></div>
    <div class="grid-2">
      <div class="card">
        <h2>128 Genuine V2 Engineering PRs: Feature vs. Defects vs. Iteration</h2>
        <p class="card-sub">Separating 39 branch-promotion PRs reveals 62.5% core features, 14.8% avoidable defects, 12.5% legitimate iteration, 7.8% build/tooling, 2.3% test pruning.</p>
        <div class="svg-wrap" id="chartPrTax"></div>
      </div>
      <div class="card">
        <h2>Avoidable Token Waste Breakdown (~20.1% / $360 API Equiv Midpoint)</h2>
        <p class="card-sub">Mutually exclusive derived/estimated waste buckets (range: 14.8%-25.4% / $264-$454 API equiv).</p>
        <div class="svg-wrap" id="chartWaste"></div>
      </div>
    </div>
    <div class="card">
      <h2>Local Pre-PR Code Review vs. GitHub Kilo Bot Effectiveness</h2>
      <table id="tblReviews"></table>
    </div>
  </section>
</main>

<footer>
  Melo V2 Forensic Audit Dashboard &middot; Read-only investigation generated 2026-12-21 WAT &middot; All numbers strictly labelled (Directly measured / Derived / Estimated / Hypothetical).
</footer>
<div class="tooltip" id="tip"></div>

<script>
const D = {data_json};

let CURR = "USD";
let JOHN_RATE = 50;

const FX = {{
  USD: {{ mult: 1, sym: "$", name: "USD" }},
  NGN_OFF: {{ mult: D.economics.fx_rates.official_cbn_nfem_ngn_per_usd, sym: "₦", name: "NGN (Official)" }},
  NGN_PAR: {{ mult: D.economics.fx_rates.parallel_market_ngn_per_usd, sym: "₦", name: "NGN (Parallel)" }}
}};

function fmtMoney(usd, decimals=0) {{
  const fx = FX[CURR];
  const v = usd * fx.mult;
  if (Math.abs(v) >= 1e6 && CURR !== "USD") return fx.sym + (v/1e6).toFixed(2) + "M";
  return fx.sym + v.toLocaleString("en-US", {{ minimumFractionDigits: decimals, maximumFractionDigits: decimals }});
}}
function fmtInt(n) {{ return Math.round(n).toLocaleString("en-US"); }}
function fmtTok(n) {{
  if (n >= 1e9) return (n/1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n/1e6).toFixed(1) + "M";
  return fmtInt(n);
}}

const tip = document.getElementById("tip");
function showTip(e, html) {{
  tip.innerHTML = html; tip.style.display = "block";
  tip.style.left = Math.min(window.innerWidth - 300, e.clientX + 14) + "px";
  tip.style.top = Math.min(window.innerHeight - 120, e.clientY + 14) + "px";
}}
function hideTip() {{ tip.style.display = "none"; }}

function kpiHTML(label, val, sub, badgeCls="b-meas", badgeTxt="Measured") {{
  return `<div class="kpi"><div class="kpi-label">${{label}} <span class="badge ${{badgeCls}}">${{badgeTxt}}</span></div><div class="kpi-val">${{val}}</div><div class="kpi-sub">${{sub}}</div></div>`;
}}

function renderHBar(containerId, items, opts={{}}) {{
  const w = opts.width || 620, rowH = opts.rowH || 28, padL = opts.padL || 210, padR = opts.padR || 95;
  const h = items.length * rowH + 24;
  const maxV = Math.max(...items.map(x => x.val), 1);
  const barW = w - padL - padR;
  let svg = `<svg viewBox="0 0 ${{w}} ${{h}}" width="100%" style="max-width:${{w}}px">`;
  items.forEach((it, i) => {{
    const y = i * rowH + 8;
    const bw = Math.max(2, (it.val / maxV) * barW);
    const col = it.color || "#146D59";
    svg += `<text x="${{padL-8}}" y="${{y+15}}" text-anchor="end" font-size="11.5" fill="#162420">${{it.label}}</text>`;
    svg += `<rect x="${{padL}}" y="${{y+3}}" width="${{barW}}" height="16" rx="4" fill="#EFECE0"/>`;
    svg += `<rect x="${{padL}}" y="${{y+3}}" width="${{bw}}" height="16" rx="4" fill="${{col}}" class="ht" data-tip="${{(it.tip || (it.label + ': ' + it.valLabel)).replace(/"/g,'&quot;')}}"/>`;
    svg += `<text x="${{padL + bw + 6}}" y="${{y+15}}" font-size="11" font-family="monospace" font-weight="600" fill="#173731">${{it.valLabel}}</text>`;
  }});
  svg += `</svg>`;
  document.getElementById(containerId).innerHTML = svg;
}}

function renderVBar(containerId, days, valKey, color="#146D59", valFmt=(v)=>v, labelPrefix="", secondaryKey=null, secColor="#D5EC7D") {{
  const w = 640, h = 230, padL = 56, padB = 42, padT = 16, padR = 14;
  const chartW = w - padL - padR, chartH = h - padT - padB;
  const maxV = Math.max(...days.map(d => Math.max(d[valKey] || 0, secondaryKey ? (d[secondaryKey]||0) : 0)), 1);
  const bw = chartW / days.length;
  let svg = `<svg viewBox="0 0 ${{w}} ${{h}}" width="100%" style="max-width:${{w}}px">`;
  for (let g = 0; g <= 4; g++) {{
    const gy = padT + chartH * (1 - g/4);
    const gv = maxV * (g/4);
    svg += `<line x1="${{padL}}" y1="${{gy}}" x2="${{w-padR}}" y2="${{gy}}" stroke="#E8E5DA" stroke-dasharray="3,3"/>`;
    svg += `<text x="${{padL-6}}" y="${{gy+4}}" text-anchor="end" font-size="10" fill="#55635E">${{valFmt(gv)}}</text>`;
  }}
  days.forEach((d, i) => {{
    const v = d[valKey] || 0;
    const bh = (v / maxV) * chartH;
    const x = padL + i * bw + 2;
    const y = padT + chartH - bh;
    const tipStr = `${{d.wat_date}} (WAT)<br>${{labelPrefix}}: <strong>${{valFmt(v)}}</strong>` + (secondaryKey ? `<br>Secondary: <strong>${{valFmt(d[secondaryKey]||0)}}</strong>` : "");
    svg += `<rect x="${{x}}" y="${{y}}" width="${{Math.max(4, bw-4)}}" height="${{Math.max(1, bh)}}" rx="2" fill="${{color}}" class="ht" data-tip="${{tipStr.replace(/"/g,'&quot;')}}"/>`;
    if (secondaryKey) {{
      const v2 = d[secondaryKey] || 0;
      const bh2 = (v2 / maxV) * chartH;
      svg += `<rect x="${{x + Math.max(2,(bw-4)*0.45)}}" y="${{padT+chartH-bh2}}" width="${{Math.max(3,(bw-4)*0.5)}}" height="${{Math.max(1,bh2)}}" rx="2" fill="${{secColor}}" stroke="#173731" stroke-width="0.6" class="ht" data-tip="${{tipStr.replace(/"/g,'&quot;')}}"/>`;
    }}
    if (i % 3 === 0 || i === days.length - 1) {{
      svg += `<text x="${{x + bw/2}}" y="${{h - 14}}" text-anchor="middle" font-size="9.5" fill="#55635E">${{d.wat_date.slice(5)}}</text>`;
    }}
  }});
  svg += `</svg>`;
  document.getElementById(containerId).innerHTML = svg;
}}

function renderAll() {{
  const sc = D.economics.four_economic_scenarios;
  const cashMid = sc.A_actual_cash_expenditure.allocated_mid_usd;
  const apiV2 = sc.B_equivalent_commercial_api.v2_core_api_usd;
  const johnHrs = D.economics.actual_v2_baseline_metrics.john_total_inferred_hrs;
  const johnLab = johnHrs * JOHN_RATE;
  const fullyLoadedAch = cashMid + johnLab;
  const remQa = 120 * JOHN_RATE + 350;
  const fullyLoadedProd = fullyLoadedAch + remQa;
  const teamsAch = D.economics.comparisons.achieved_with_john_po;
  const ngAgency = teamsAch.find(t => t.team_id === "5_ng_dev_agency").cost_usd.p50;
  const ngStartup = teamsAch.find(t => t.team_id === "3_ng_small_startup").cost_usd.p50;
  const usTeam = teamsAch.find(t => t.team_id === "7_us_product_team").cost_usd.p50;

  // TAB 1 KPIs
  document.getElementById("kpiOverview").innerHTML = [
    kpiHTML("Elapsed Calendar Time", "23.0 days", "Nov 28 15:02 to Dec 21 15:42 WAT (3.29 wks)", "b-meas", "Measured"),
    kpiHTML("Merged V2 PRs", "167 PRs", "176 true V2 commits | +101,939 pure-V2 net LOC", "b-meas", "Measured"),
    kpiHTML("Total AI Tokens", fmtTok(vt.total_tokens), fmtInt(vt.requests) + " API reqs | " + vt.cache_hit_rate_pct + "% prompt cache hit", "b-meas", "Measured"),
    kpiHTML("Allocated Cash Spend", fmtMoney(cashMid, 0), "Scenario A: 23d prorated, " + D.tokens.workstation_v2_window_share.v2_cost_share_pct + "% workstation share", "b-est", "Estimated"),
    kpiHTML("Commercial API Equiv", fmtMoney(apiV2, 0), "Scenario B: after " + fmtMoney(sc.B_equivalent_commercial_api.prompt_cache_savings_usd,0) + " cache savings", "b-der", "Derived"),
    kpiHTML("Fully Loaded AI Cost", fmtMoney(fullyLoadedAch, 0), "Scenario C1: Cash + " + johnHrs + "h John @ $" + JOHN_RATE + "/h", "b-est", "Derived/Est"),
    kpiHTML("NG Agency Replacement", fmtMoney(ngAgency, 0), (ngAgency/fullyLoadedAch).toFixed(1) + "x Fully Loaded AI | P50 18.6 wks", "b-est", "Monte Carlo"),
    kpiHTML("Production Proven", "0 / 21", "16/21 cap at Stage 5 due to DEV-002/003 QA waivers", "b-warn", "Risk Gap"),
  ].join("");

  // Cost Comparison Bar Chart
  renderHBar("chartCostComp", [
    {{ label: "A: Allocated AI Cash", val: cashMid, valLabel: fmtMoney(cashMid,0), color: "#15803D" }},
    {{ label: "B: Commercial API Equiv", val: apiV2, valLabel: fmtMoney(apiV2,0), color: "#146D59" }},
    {{ label: "C1: Fully Loaded AI (Dec 21)", val: fullyLoadedAch, valLabel: fmtMoney(fullyLoadedAch,0), color: "#173731" }},
    {{ label: "C2: Fully Loaded AI (Prod-Ready)", val: fullyLoadedProd, valLabel: fmtMoney(fullyLoadedProd,0), color: "#3B82F6" }},
    {{ label: "9. Hybrid Agent Team (P50)", val: teamsAch[8].cost_usd.p50, valLabel: fmtMoney(teamsAch[8].cost_usd.p50,0), color: "#6366F1" }},
    {{ label: "3. NG Startup Team (P50)", val: ngStartup, valLabel: fmtMoney(ngStartup,0), color: "#D97706" }},
    {{ label: "4. NG Product Team (P50)", val: teamsAch[3].cost_usd.p50, valLabel: fmtMoney(teamsAch[3].cost_usd.p50,0), color: "#EA580C" }},
    {{ label: "5. NG Dev Agency (P50)", val: ngAgency, valLabel: fmtMoney(ngAgency,0), color: "#DC2626" }},
    {{ label: "7. US Product Team (P50)", val: usTeam, valLabel: fmtMoney(usTeam,0), color: "#7F1D1D" }},
  ], {{ padL: 215, padR: 100 }});

  // Daily Cost Chart
  renderVBar("chartDailyCost", D.timeline.daily_timeline, "api_cost_usd", "#146D59", v => fmtMoney(v, 0), "API Equiv Cost");

  // Economic Scenarios Table
  const econRows = [
    ["A. Actual Cash Expenditure (Allocated)", cashMid, "Estimated", "Prorated 23d subs ($340/mo * 64% share) + VPS/Cloud ($51.20)"],
    ["B. Equivalent Commercial API (Observed)", apiV2, "Derived", "31,006 requests @ dated 2026-12-21 API rates (95.3% cache hit)"],
    ["B2. Uncached Commercial API (0% Cache)", apiV2 + sc.B_equivalent_commercial_api.prompt_cache_savings_usd, "Hypothetical", "Proves prompt caching saved " + fmtMoney(sc.B_equivalent_commercial_api.prompt_cache_savings_usd, 0)],
    ["C1. Fully Loaded AI (Achieved Dec 21)", fullyLoadedAch, "Derived + Est", "Allocated cash + John's " + johnHrs + "h @ $" + JOHN_RATE + "/hr"],
    ["C2. Fully Loaded AI (Through Prod-Ready)", fullyLoadedProd, "Estimated", "C1 + 120h remaining AI-assisted QA/stabilization + $350 compute"],
    ["D1. Replacement: NG Startup Team (w/ John PO)", ngStartup, "Monte Carlo P50", "4 FTE Lagos startup ($16.5/hr blended), 20.8 wks P50"],
    ["D2. Replacement: NG Dev Agency (w/ John PO)", ngAgency, "Monte Carlo P50", "5 FTE Lagos agency ($42/hr blended), 18.6 wks P50"],
    ["D3. Replacement: US Product Team (w/ John PO)", usTeam, "Monte Carlo P50", "6 FTE US fully loaded ($135/hr), 15.7 wks P50"],
  ];
  document.getElementById("tblEconScenarios").innerHTML = `<thead><tr><th>Scenario</th><th class="num">Selected Currency</th><th class="num">USD</th><th class="num">NGN (Official ₦1,399)</th><th>Evidence</th><th>Basis</th></tr></thead><tbody>` +
    econRows.map(r => `<tr><td><strong>${{r[0]}}</strong></td><td class="num"><strong>${{fmtMoney(r[1],0)}}</strong></td><td class="num">$${{fmtInt(r[1])}}</td><td class="num">₦${{fmtInt(r[1]*1399)}}</td><td><span class="badge b-der">${{r[2]}}</span></td><td>${{r[3]}}</td></tr>`).join("") + `</tbody>`;

  // TAB 2: TIMELINE & CONCURRENCY
  const ac = D.timeline.agent_concurrency_all_runs;
  document.getElementById("kpiTimeline").innerHTML = [
    kpiHTML("Active Dev Days", D.timeline.active_days_ai_or_git + " / 24", "20 days with John active; 2 fully inactive days", "b-meas", "Measured"),
    kpiHTML("Agent Wall-Clock Union", ac.union_hrs + " hrs", ac.parallel_hrs + "h parallel + " + ac.sequential_hrs + "h sequential", "b-meas", "Measured"),
    kpiHTML("Aggregate Agent Runtime", ac.aggregate_hrs + " hrs", "Sum of 1,453 V2 runs (NOT elapsed time!)", "b-meas", "Measured"),
    kpiHTML("Peak Concurrency", ac.peak + " agents", "Dec 15 12:07 WAT | Avg when active: " + ac.avg_when_active + "x", "b-meas", "Measured"),
  ].join("");

  renderVBar("chartDailyDelivery", D.timeline.daily_timeline, "git_commits", "#173731", v => Math.round(v), "True-V2 Commits", "prs_merged", "#D5EC7D");
  renderVBar("chartConcurrency", D.timeline.daily_timeline, "agent_aggregate_hrs", "#94A3B8", v => v.toFixed(0)+"h", "Aggregate Agent Hrs", "agent_wall_clock_hrs", "#146D59");

  // 24h Heatmap
  const hrs = Array.from({{length:24}}, (_, i) => ({{ h: i, ...D.timeline.hourly_wat[String(i)] }}));
  const maxReq = Math.max(...hrs.map(x => x.requests), 1);
  const maxHm = Math.max(...hrs.map(x => x.human_msgs), 1);
  const mkHm = (title, key, maxV, rgb) => `<div style="margin-bottom:10px"><div style="font-size:12px;font-weight:600;margin-bottom:4px">${{title}}</div><div class="heatmap-grid">` +
    hrs.map(x => {{
      const intensity = x[key] / maxV;
      const bg = `rgba(${{rgb}}, ${{0.08 + intensity * 0.88}})`;
      const fg = intensity > 0.5 ? "#FFF" : "#162420";
      return `<div class="hm-cell ht" style="background:${{bg}};color:${{fg}}" data-tip="${{String(x.h).padStart(2,'0')}}:00 WAT<br>API Reqs: ${{fmtInt(x.requests)}}<br>Human Msgs: ${{x.human_msgs}}<br>Runs: ${{x.runs}}"><span>${{String(x.h).padStart(2,'0')}}</span><strong>${{x[key]}}</strong></div>`;
    }}).join("") + `</div></div>`;
  document.getElementById("heatmapContainer").innerHTML =
    mkHm("API Requests by Hour of Day (WAT)", "requests", maxReq, "20, 109, 89") +
    mkHm("John's Human Messages by Hour of Day (WAT)", "human_msgs", maxHm, "23, 55, 49");

  // Gantt Workstreams
  const gStart = new Date("2026-11-28T23:00:00+01:00").getTime();
  const gEnd = new Date("2026-12-21T16:30:00+01:00").getTime();
  const gSpan = gEnd - gStart;
  const provColors = {{ antigravity_2: "#173731", antigravity: "#0F766E", takomi: "#146D59", codex: "#D97706", codex_2: "#B45309", claudeAgent: "#7C3AED" }};
  document.getElementById("ganttContainer").innerHTML = D.deep_metrics.gantt_top_workstreams.slice(0, 30).map(g => {{
    const s = Math.max(gStart, new Date(g.start_wat).getTime());
    const e = Math.min(gEnd, new Date(g.end_wat).getTime());
    const left = ((s - gStart) / gSpan) * 100;
    const width = Math.max(0.5, ((e - s) / gSpan) * 100);
    const col = provColors[g.provider] || "#475569";
    return `<div class="gantt-row"><div class="gantt-lbl" title="${{g.title}}">${{g.title}}</div><div class="gantt-track"><div class="gantt-bar ht" style="left:${{left}}%;width:${{width}}%;background:${{col}}" data-tip="${{g.title}}<br>Provider: ${{g.provider}} | Runs: ${{g.runs}}<br>Active: ${{g.active_minutes}} min | Span: ${{g.span_hours}}h<br>${{g.start_wat.slice(0,16)}} &rarr; ${{g.end_wat.slice(0,16)}}"></div></div><div style="width:62px;text-align:right;font-family:monospace;font-size:11px">${{g.active_minutes}}m</div></div>`;
  }}).join("");

  // TAB 3: TOKENS & MODELS
  const vt = D.tokens.v2_core_total;
  document.getElementById("kpiTokens").innerHTML = [
    kpiHTML("Total Measured Tokens", fmtTok(vt.total_tokens), fmtInt(vt.requests) + " API requests across " + vt.sessions + " sessions", "b-meas", "Measured"),
    kpiHTML("Prompt Cache Hit Rate", vt.cache_hit_rate_pct + "%", fmtTok(vt.cached_in) + " cached vs " + fmtTok(vt.uncached_in) + " uncached", "b-meas", "Measured"),
    kpiHTML("Prompt Cache Savings", fmtMoney(vt.cache_savings_usd, 0), "Reduced API cost by 89.7% ($17,379 -> $1,788)", "b-der", "Derived"),
    kpiHTML("Workstation V2 Share", D.tokens.workstation_v2_window_share.v2_token_share_pct + "%", "Empirical allocation share (Nov 29-Dec 21)", "b-meas", "Measured"),
  ].join("");

  const modelEntries = Object.entries(D.tokens.v2_by_model);
  renderHBar("chartModelTokens", modelEntries.map(([m, st]) => ({{
    label: m, val: st.total_tokens, valLabel: fmtTok(st.total_tokens) + " (" + fmtMoney(st.api_cost_usd,0) + ")",
    color: m.includes("sol") ? "#146D59" : (m.includes("neon") ? "#173731" : (m.includes("astra") ? "#D97706" : "#7C3AED"))
  }})), {{ padL: 150, padR: 130 }});

  const domEntries = Object.entries(D.deep_metrics.tokens_by_domain);
  renderHBar("chartDomainTokens", domEntries.map(([dom, st]) => ({{
    label: dom.slice(0, 34), val: st.tokens, valLabel: fmtTok(st.tokens) + " (" + fmtMoney(st.api_cost_usd,0) + ")", color: "#146D59"
  }})), {{ padL: 230, padR: 120 }});

  document.getElementById("tblModels").innerHTML = `<thead><tr><th>Model</th><th class="num">Sessions</th><th class="num">Requests</th><th class="num">Uncached In</th><th class="num">Cached In</th><th class="num">Output (incl. Reas.)</th><th class="num">Total Tokens</th><th class="num">Cache %</th><th class="num">API Equiv</th></tr></thead><tbody>` +
    modelEntries.map(([m, s]) => `<tr><td><strong>${{m}}</strong></td><td class="num">${{s.sessions}}</td><td class="num">${{fmtInt(s.requests)}}</td><td class="num">${{fmtTok(s.uncached_in)}}</td><td class="num">${{fmtTok(s.cached_in)}}</td><td class="num">${{fmtTok(s.out)}}</td><td class="num"><strong>${{fmtTok(s.total_tokens)}}</strong></td><td class="num">${{s.cache_hit_rate_pct}}%</td><td class="num"><strong>${{fmtMoney(s.api_cost_usd, 2)}}</strong></td></tr>`).join("") + `</tbody>`;

  // TAB 4: HUMAN CONTRIBUTION
  const hr = D.human_reconciled;
  document.getElementById("kpiHuman").innerHTML = [
    kpiHTML("Unique Human Msgs", fmtInt(hr.unique_human_messages), "702 frozen rows (excl. 10 import dups & 5 relays)", "b-meas", "Measured"),
    kpiHTML("Pure Typed Words", fmtInt(hr.pure_human_words_dedup), "54,742 raw incl. 7,995 inline citation comment words", "b-meas", "Measured"),
    kpiHTML("Active Chat Time (15m)", D.economics.actual_v2_baseline_metrics.human_chat_hrs_15m + " hrs", "5m: 22.9h | 30m: 67.1h | Inferred total: 66.8h", "b-der", "Derived"),
    kpiHTML("Productive Word Share", hr.productive_words_pct_dedup + "%", "61.1% by message count; 38.9% ops/agent friction", "b-der", "100% Audit"),
  ].join("");

  renderVBar("chartHumanDaily", D.timeline.daily_timeline, "human_msgs", "#173731", v => Math.round(v), "John's Messages");
  renderHBar("chartHumanCats", hr.categories.map(c => ({{
    label: c.category, val: c.msgs, valLabel: c.msgs + " (" + c.pct_words + "% words)",
    color: c.group === "Productive" ? "#146D59" : "#D97706"
  }})), {{ padL: 195, padR: 120 }});

  const hb = hr.behavioral_counts;
  const behavRows = [
    ["Initial task assignments", hb.initial_assignments, "Directly measured", "36 thread-opening prompts (34 unique substantive)"],
    ["Follow-up instructions", hb.follow_ups, "Directly measured", "666 total (652 unique)"],
    ["Explicit approvals", hb.approvals, "Derived (100% audit)", "Approvals, merge go-aheads, inline confirmations"],
    ["Corrections", hb.corrections, "Derived (100% audit)", "Fixing wrong branch/provider/UI/domain assumptions"],
    ["Clarifications", hb.clarifications, "Derived (100% audit)", "Answering agent questions & disambiguating domain rules"],
    ["Rejected implementations", hb.rejected_implementations_dedup + " (50 raw)", "Derived (100% audit)", "Explicit UI/architecture rejections forcing rework"],
    ["Design changes", hb.design_changes, "Derived (100% audit)", "Layout, spacing, typography, dark-mode, copy adjustments"],
    ["Edge cases introduced by John", hb.edge_cases_introduced, "Derived (100% audit)", "Proportional Mode B split, oldest-first arrears, 3rd-term joiner, etc."],
    ["Post-implementation requirements", hb.post_impl_requirements, "Derived (100% audit)", "R2 PR GIFs, dedicated pilot branch, midterm CA, Perf PRs"],
    ["Repeated instructions", hb.repeated_instructions_total + " (30 subst + 41 continue)", "Derived + Measured", "41 mechanical 'continue' nudges + 30 substantive repeats"],
    ["Blocked-agent interventions", hb.blocked_agent_interventions, "Derived (100% audit)", "Stalls, quota switches, RAM kills, Doop key lockouts"],
    ["Agent successfully challenged John", hb.agent_successfully_challenged_john, "Derived (100% audit)", "Feature flags vs switcher, 6% vs 50% test purge, dual-control waiver cap"],
    ["Context handoffs", hb.context_handoffs, "Directly measured", "+565 context transfers & 32 compactions"],
    ["Meaningful product decisions", "~" + hb.meaningful_product_decisions_est + " (48-58)", "Derived / Estimated", "Durable commercial, architectural, governance & UX locks"],
  ];
  document.getElementById("tblHumanBehav").innerHTML = `<thead><tr><th>Interaction Metric</th><th class="num">Count</th><th>Evidence Label</th><th>Notes / Representative Evidence</th></tr></thead><tbody>` +
    behavRows.map(r => `<tr><td><strong>${{r[0]}}</strong></td><td class="num"><strong>${{r[1]}}</strong></td><td><span class="badge b-der">${{r[2]}}</span></td><td>${{r[3]}}</td></tr>`).join("") + `</tbody>`;

  // TAB 5: ENGINEERING & FEATURES
  const sd = D.structure_delta;
  document.getElementById("kpiEng").innerHTML = [
    kpiHTML("Pure-V2 Net Lines", "+101,939", "Excl. PR #200 (+30,376 V1 recon) | Gross +143,666/-39,915", "b-meas", "Measured"),
    kpiHTML("New Convex Tables", "+" + sd.new_convex_tables_count, "196 -> 261 tables | +185 indexes (9 still staged:true)", "b-meas", "Measured"),
    kpiHTML("Net Convex Functions", "+334", "+180 queries, +87 mutations, +33 intMut, +17 intQ, +14 act", "b-meas", "Measured"),
    kpiHTML("Doop UI Frames", "1,473", "57 pages (Dec 3-16) | 62 Admin/Teacher dark-mode files unmigrated", "b-meas", "Measured"),
  ].join("");

  const gc = D.git_reconciled.gross_true_v2.by_category;
  const pr200c = D.git_reconciled.pr200_exact_delta.by_category;
  const catKeys = ["app_source", "documentation", "test", "config_tooling", "generated", "mockup", "lockfile"];
  renderHBar("chartGitCats", catKeys.map(k => ({{
    label: k, val: (gc[k]?.add || 0), valLabel: "+" + fmtInt(gc[k]?.add||0) + " / -" + fmtInt(gc[k]?.del||0) + " (PR#200: +" + fmtInt(pr200c[k]?.add||0) + ")",
    color: k === "app_source" ? "#173731" : (k === "test" ? "#146D59" : "#64748B")
  }})), {{ padL: 130, padR: 210 }});

  const stageCnts = {{ "Stage 5: Auto Tested": 0, "Stage 6: Browser Verified": 0, "Stage 7: Integration": 0, "Stage 8: Release Ops": 0, "Stage 10: Prod Proven": 0 }};
  D.feature_modules.forEach(m => {{
    if (m.stage === 5) stageCnts["Stage 5: Auto Tested"]++;
    else if (m.stage === 6) stageCnts["Stage 6: Browser Verified"]++;
    else if (m.stage === 7) stageCnts["Stage 7: Integration"]++;
    else if (m.stage === 8) stageCnts["Stage 8: Release Ops"]++;
  }});
  renderHBar("chartFeatureStages", Object.entries(stageCnts).map(([k, v]) => ({{
    label: k, val: v, valLabel: v + " modules",
    color: k.includes("Stage 5") ? "#D97706" : (k.includes("Stage 10") ? "#DC2626" : "#146D59")
  }})), {{ padL: 185, padR: 90 }});

  document.getElementById("tblFeatures").innerHTML = `<thead><tr><th>ID</th><th>Feature Module</th><th class="num">PRs</th><th>Strict Verified Stage</th><th>Master Branch</th><th>Pilot/Preview</th><th class="num">Est. Human Hrs (Mid)</th></tr></thead><tbody>` +
    D.feature_modules.map(m => `<tr><td><strong>${{m.id}}</strong></td><td>${{m.name}}</td><td class="num">${{m.prs}}</td><td><span class="badge ${{m.stage>=6?'b-meas':'b-est'}}">Stage ${{m.stage}}: ${{m.stage_label}}</span></td><td>${{m.master}}</td><td>${{m.pilot}}</td><td class="num">${{m.effort_mid}}h</td></tr>`).join("") + `</tbody>`;

  // TAB 6: HUMAN TEAMS & MONTE CARLO CI
  document.getElementById("kpiTeams").innerHTML = [
    kpiHTML("WBS Achieved Scope", "2,460 hrs", "PERT mean across 17 disciplines (2,000-2,133h w/ John PO)", "b-est", "Monte Carlo"),
    kpiHTML("Remaining Prod Work", "883 hrs", "26.4% of full prod-ready effort still remains (QA/soak/UAT)", "b-est", "Estimated"),
    kpiHTML("Time Speedup (NG Prod)", "4.6x", "15.1 wks P50 conventional vs 3.29 wks actual V2", "b-est", "Monte Carlo"),
    kpiHTML("Cost Ratio (NG Agency)", (ngAgency / fullyLoadedAch).toFixed(1) + "x", fmtMoney(ngAgency,0) + " agency vs " + fmtMoney(fullyLoadedAch,0) + " fully loaded AI", "b-est", "Monte Carlo"),
  ].join("");

  renderHBar("chartTimeComp", [
    {{ label: "ACTUAL MELO V2 (John + AI)", val: 3.29, valLabel: "3.29 wks (23.0 days)", color: "#15803D" }},
    ...teamsAch.map(t => ({{
      label: t.team_name.slice(0, 32), val: t.calendar_weeks.p50,
      valLabel: t.calendar_weeks.p50 + "w (P90: " + t.calendar_weeks.p90 + "w)",
      color: t.team_id.includes("hybrid") ? "#6366F1" : (t.team_id.includes("ai_assist") ? "#0284C7" : "#146D59")
    }}))
  ], {{ padL: 230, padR: 135 }});

  // Monte Carlo CI Range Chart (P10 - P90 with P50 diamond)
  (function() {{
    const w = 620, rowH = 32, padL = 220, padR = 95, h = teamsAch.length * rowH + 34;
    const maxC = Math.max(...teamsAch.map(t => t.cost_usd.p90), 1);
    const spanW = w - padL - padR;
    let svg = `<svg viewBox="0 0 ${{w}} ${{h}}" width="100%" style="max-width:${{w}}px">`;
    teamsAch.forEach((t, i) => {{
      const y = i * rowH + 14;
      const x10 = padL + (t.cost_usd.p10 / maxC) * spanW;
      const x50 = padL + (t.cost_usd.p50 / maxC) * spanW;
      const x80 = padL + (t.cost_usd.p80 / maxC) * spanW;
      const x90 = padL + (t.cost_usd.p90 / maxC) * spanW;
      const tipStr = `${{t.team_name}}<br>P10: ${{fmtMoney(t.cost_usd.p10,0)}} | P50: <strong>${{fmtMoney(t.cost_usd.p50,0)}}</strong><br>P80: ${{fmtMoney(t.cost_usd.p80,0)}} | P90: ${{fmtMoney(t.cost_usd.p90,0)}}`;
      svg += `<text x="${{padL-8}}" y="${{y+5}}" text-anchor="end" font-size="11" fill="#162420">${{t.team_name.slice(0,30)}}</text>`;
      svg += `<line x1="${{x10}}" y1="${{y}}" x2="${{x90}}" y2="${{y}}" stroke="#94A3B8" stroke-width="3" class="ht" data-tip="${{tipStr.replace(/"/g,'&quot;')}}"/>`;
      svg += `<line x1="${{x10}}" y1="${{y}}" x2="${{x80}}" y2="${{y}}" stroke="#146D59" stroke-width="6" stroke-linecap="round" class="ht" data-tip="${{tipStr.replace(/"/g,'&quot;')}}"/>`;
      svg += `<polygon points="${{x50}},${{y-6}} ${{x50+6}},${{y}} ${{x50}},${{y+6}} ${{x50-6}},${{y}}" fill="#173731" stroke="#D5EC7D" stroke-width="1.5" class="ht" data-tip="${{tipStr.replace(/"/g,'&quot;')}}"/>`;
      svg += `<text x="${{x90+6}}" y="${{y+4}}" font-size="10.5" font-family="monospace" font-weight="600" fill="#173731">${{fmtMoney(t.cost_usd.p50,0)}}</text>`;
    }});
    svg += `</svg>`;
    document.getElementById("chartMonteCarloCI").innerHTML = svg;
  }})();

  const teamsProd = D.economics.comparisons.prod_ready_without_john_po;
  document.getElementById("tblTeams").innerHTML = `<thead><tr><th>Team Model</th><th class="num">FTE</th><th class="num">Rate/hr</th><th class="num">Ach. Hrs (P50)</th><th class="num">Ach. Wks (P50/P90)</th><th class="num">Ach. Cost (w/ John)</th><th class="num">Prod-Ready Wks (No John)</th><th class="num">Prod-Ready Cost (No John)</th></tr></thead><tbody>` +
    teamsAch.map((t, i) => {{
      const tp = teamsProd[i];
      return `<tr><td><strong>${{t.team_name}}</strong></td><td class="num">${{t.headcount}}</td><td class="num">$${{t.blended_rate_usd_hr}}</td><td class="num">${{fmtInt(t.person_hours.p50)}}</td><td class="num">${{t.calendar_weeks.p50}}w / ${{t.calendar_weeks.p90}}w</td><td class="num"><strong>${{fmtMoney(t.cost_usd.p50,0)}}</strong></td><td class="num">${{tp.calendar_weeks.p50}}w</td><td class="num"><strong>${{fmtMoney(tp.cost_usd.p50,0)}}</strong></td></tr>`;
    }}).join("") + `</tbody>`;

  // TAB 7: DEFECTS, REVIEWS & REWORK
  const rd = D.reviews_defects_reconciled;
  document.getElementById("kpiDefects").innerHTML = [
    kpiHTML("Round-1 Local Blockers", rd.round1_blocker_or_changes_pct + "%", "33 of 38 reviewed targets caught defects pre-PR", "b-meas", "Measured"),
    kpiHTML("Kilo Defect Density Drop", "-" + rd.kilo_density_reduction_pct + "%", "0.91 vs 1.90 Kilo comments/kLOC on reviewed PRs", "b-der", "Derived"),
    kpiHTML("Post-Merge Kilo Bypass", rd.kilo_inline_on_under_5min_pct + "%", "131/227 Kilo comments hit PRs merged in <=5m (0 replies)", "b-warn", "Process Gap"),
    kpiHTML("Est. Avoidable Token Waste", "~" + rd.avoidable_token_waste_pct_mid + "%", "Range: 14.8%-25.4% (" + fmtMoney(rd.avoidable_token_waste_usd_mid,0) + " API equiv)", "b-est", "Estimated"),
  ].join("");

  const pt = rd.pr_taxonomy_128_eng;
  renderHBar("chartPrTax", [
    {{ label: "Core Features / Redesign / Perf", val: pt.core_feature_redesign_perf_qa, valLabel: pt.core_feature_redesign_perf_qa + " PRs (62.5%)", color: "#146D59" }},
    {{ label: "Avoidable Mistakes / Regressions", val: pt.avoidable_mistakes_regressions, valLabel: pt.avoidable_mistakes_regressions + " PRs (14.8%)", color: "#DC2626" }},
    {{ label: "Legitimate Product Iteration", val: pt.legitimate_product_iteration, valLabel: pt.legitimate_product_iteration + " PRs (12.5%)", color: "#0284C7" }},
    {{ label: "Env / Build / Tooling Fixes", val: pt.env_build_tooling_fixes, valLabel: pt.env_build_tooling_fixes + " PRs (7.8%)", color: "#D97706" }},
    {{ label: "Test Churn / Pruning", val: pt.test_churn_pruning, valLabel: pt.test_churn_pruning + " PRs (2.3%)", color: "#7C3AED" }},
  ], {{ padL: 215, padR: 120 }});

  renderHBar("chartWaste", [
    {{ label: "1. Non-Completed Runs (128 runs)", val: 100, valLabel: fmtMoney(100,0) + " (4.1%-6.9%)", color: "#DC2626" }},
    {{ label: "5. Residual In-Thread Rework", val: 107, valLabel: fmtMoney(107,0) + " (4.0%-8.0%)", color: "#EA580C" }},
    {{ label: "2. Multi-Round Fix/Re-Review Loops", val: 60, valLabel: fmtMoney(60,0) + " (2.6%-4.0%)", color: "#D97706" }},
    {{ label: "3. Brittle Test Churn & Pruning", val: 51, valLabel: fmtMoney(51,0) + " (2.3%-3.4%)", color: "#7C3AED" }},
    {{ label: "4. Context Handoffs & Quota Resets", val: 42, valLabel: fmtMoney(42,0) + " (1.7%-3.1%)", color: "#475569" }},
  ], {{ padL: 225, padR: 135 }});

  document.getElementById("tblReviews").innerHTML = `<thead><tr><th>Quality Gate / Metric</th><th class="num">Measured Value</th><th>Evidence Label</th><th>Forensic Assessment</th></tr></thead><tbody>
    <tr><td>Genuine local review / audit / council threads</td><td class="num"><strong>103</strong> (of 117 raw CSV)</td><td><span class="badge b-meas">Measured</span></td><td>87 code-review passes (38 targets), 11 audits, 5 Council threads; 7.19h runtime (3.84% of V2)</td></tr>
    <tr><td>Round-1 local blocker / changes rate</td><td class="num"><strong>86.8%</strong> (33 / 38)</td><td><span class="badge b-meas">Measured</span></td><td>Prevented Paystack test-vs-live corruption, parent bulk-cert escalation, branch-admin exploit</td></tr>
    <tr><td>Kilo bot defect density (Local-reviewed vs unreviewed)</td><td class="num"><strong>0.91</strong> vs <strong>1.90</strong> / kLOC</td><td><span class="badge b-der">Derived</span></td><td>52.1% lower downstream Kilo defect density despite 2.5x larger PR size (1,517 vs 603 LOC)</td></tr>
    <tr><td>Median PR cycle time (<=5 min merges)</td><td class="num"><strong>4.8 min</strong> (50.9% <=5m)</td><td><span class="badge b-meas">Measured</span></td><td>57.7% (131/227) of Kilo inline comments landed on <=5m PRs with 0 replies -> PR #353 debt</td></tr>
    <tr><td>Pure-V2 app-source self-rewrite rate</td><td class="num"><strong>13.3%</strong> (9,720 / 73,341)</td><td><span class="badge b-meas">Measured</span></td><td>0 git reverts across 249 commits; churn concentrated in Mode B billing, manifests, Admin shell</td></tr>
    <tr><td>Run / Subagent failure rates</td><td class="num"><strong>6.1%</strong> / <strong>8.5%</strong></td><td><span class="badge b-meas">Measured</span></td><td>88/1,453 runs failed (11.6h); 23/271 subagents failed; 1,571/19,188 bash cmds failed (8.2%)</td></tr>
  </tbody>`;

  // Bind tooltips
  document.querySelectorAll(".ht").forEach(el => {{
    el.addEventListener("mousemove", e => showTip(e, el.getAttribute("data-tip")));
    el.addEventListener("mouseleave", hideTip);
  }});
}}

// Tabs
document.querySelectorAll(".tab").forEach(btn => {{
  btn.addEventListener("click", () => {{
    document.querySelectorAll(".tab").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
  }});
}});

document.getElementById("curSel").addEventListener("change", e => {{ CURR = e.target.value; renderAll(); }});
document.getElementById("johnRate").addEventListener("input", e => {{
  JOHN_RATE = Number(e.target.value);
  document.getElementById("johnRateVal").textContent = "$" + JOHN_RATE + "/hr";
  renderAll();
}});

renderAll();
</script>
</body>
</html>
"""
    with open(OUT_HTML, "w") as f:
        f.write(html)
    print(f"Dashboard built successfully: {OUT_HTML} ({os.path.getsize(OUT_HTML):,} bytes)")


if __name__ == "__main__":
    main()
