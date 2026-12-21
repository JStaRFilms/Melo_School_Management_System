#!/usr/bin/env python3
"""
Melo V2 Bottleneck Audit — Script 06: Build Self-Contained Interactive Friction Heatmap & Executive Dashboard.
Deliverable #5 (plus interactive visual views for Deliverables #3, #4, #6):
artifacts/Melo_V2_Friction_Heatmap_and_Dashboard.html
Zero external CDN dependencies — 100% offline self-contained HTML + SVG + JS.
"""
import json
import os

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
MASTER_PATH = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data", "master_bottleneck_reconciled.json")
HUMAN_PATH = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data", "human_and_discovery_bottlenecks.json")
AGENT_PATH = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data", "agent_tool_bottlenecks.json")
OUT_PATH = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "artifacts", "Melo_V2_Friction_Heatmap_and_Dashboard.html")
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)


def main():
    master = json.load(open(MASTER_PATH))
    human = json.load(open(HUMAN_PATH))
    agent = json.load(open(AGENT_PATH))

    payload = {
        "master": master,
        "hourly_human_wat": human["hourly_human_msgs_wat"],
        "top_read_files": agent["top_read_files"][:12],
        "cmd_categories": agent["command_categories"][:12],
    }
    data_json = json.dumps(payload).replace("</", "<\\/")

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Melo V2 — Bottleneck & Operational Efficiency Dashboard</title>
<style>
  :root {{
    --bg: #FAF6EB;
    --surface: #FFFFFF;
    --surface-2: #F3EFE3;
    --ink: #173731;
    --ink-muted: #4A635D;
    --teal: #146D59;
    --lime: #D5EC7D;
    --border: #E2DCCB;
    --red: #C83E37;
    --amber: #D97706;
    --blue: #2563EB;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    background: var(--bg); color: var(--ink); line-height: 1.5;
  }}
  header {{
    background: var(--ink); color: #FAF6EB; padding: 24px 32px;
    border-bottom: 4px solid var(--lime);
  }}
  header h1 {{ margin: 0 0 6px 0; font-size: 24px; letter-spacing: -0.02em; }}
  header p {{ margin: 0; color: #C7DBD5; font-size: 13.5px; }}
  .controls {{
    display: flex; flex-wrap: wrap; gap: 14px; align-items: center;
    padding: 14px 32px; background: var(--surface); border-bottom: 1px solid var(--border);
    position: sticky; top: 0; z-index: 20;
  }}
  .ctrl-group {{ display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }}
  select, button.tab-btn {{
    padding: 6px 12px; border-radius: 6px; border: 1px solid var(--border);
    background: var(--surface-2); color: var(--ink); font-size: 13px; cursor: pointer;
  }}
  .tabs {{ display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }}
  button.tab-btn.active {{ background: var(--ink); color: #FAF6EB; border-color: var(--ink); }}
  main {{ max-width: 1420px; margin: 0 auto; padding: 24px 32px 60px; }}
  .kpi-grid {{
    display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 24px;
  }}
  .kpi {{
    background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 16px 18px;
  }}
  .kpi .label {{ font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-muted); font-weight: 700; }}
  .kpi .val {{ font-size: 26px; font-weight: 800; margin: 4px 0 2px; color: var(--ink); }}
  .kpi .sub {{ font-size: 12px; color: var(--ink-muted); }}
  .kpi.accent {{ border-left: 4px solid var(--teal); }}
  .kpi.danger {{ border-left: 4px solid var(--red); }}
  .card {{
    background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
    padding: 20px 22px; margin-bottom: 20px;
  }}
  .card h2 {{ margin: 0 0 6px; font-size: 18px; color: var(--ink); }}
  .card .subtitle {{ margin: 0 0 16px; font-size: 13px; color: var(--ink-muted); }}
  .grid-2 {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(520px, 1fr)); gap: 20px; }}
  .panel {{ display: none; }}
  .panel.active {{ display: block; }}
  table.hm {{ width: 100%; border-collapse: separate; border-spacing: 4px; font-size: 12.5px; }}
  table.hm th {{ padding: 8px 6px; font-weight: 700; color: var(--ink); text-align: center; background: var(--surface-2); border-radius: 6px; }}
  table.hm th.row-hdr {{ text-align: left; padding-left: 10px; width: 185px; }}
  table.hm td.cell {{
    text-align: center; font-weight: 700; padding: 12px 6px; border-radius: 6px;
    cursor: pointer; transition: transform 0.12s ease, box-shadow 0.12s ease;
  }}
  table.hm td.cell:hover {{ transform: scale(1.04); box-shadow: 0 3px 10px rgba(0,0,0,0.16); }}
  .hm-detail {{
    margin-top: 14px; padding: 12px 16px; border-radius: 8px;
    background: var(--surface-2); border-left: 4px solid var(--teal); font-size: 13.5px;
  }}
  table.data {{ width: 100%; border-collapse: collapse; font-size: 12.5px; }}
  table.data th, table.data td {{ padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }}
  table.data th {{ background: var(--surface-2); font-weight: 700; position: sticky; top: 0; }}
  .badge {{ display: inline-block; padding: 2px 7px; border-radius: 99px; font-size: 11px; font-weight: 700; }}
  .b-p0 {{ background: #FDE8E8; color: #9B1C1C; }}
  .b-p1 {{ background: #FEF3C7; color: #92400E; }}
  .b-p2 {{ background: #E0F2FE; color: #075985; }}
  .wf-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }}
  @media (max-width: 960px) {{ .wf-grid, .grid-2 {{ grid-template-columns: 1fr; }} }}
  .stage-box {{
    border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; margin-bottom: 8px;
    display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 12.5px;
  }}
  .stage-box.bad {{ background: #FEF2F2; border-left: 4px solid var(--red); }}
  .stage-box.warn {{ background: #FFFBEB; border-left: 4px solid var(--amber); }}
  .stage-box.good {{ background: #ECFDF5; border-left: 4px solid var(--teal); }}
  .svg-wrap {{ width: 100%; overflow-x: auto; }}
  .legend {{ display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; margin-top: 8px; color: var(--ink-muted); }}
  .legend span {{ display: inline-flex; align-items: center; gap: 5px; }}
  .swatch {{ width: 12px; height: 12px; border-radius: 3px; display: inline-block; }}
</style>
</head>
<body>
<header>
  <h1>Melo V2 — Development Bottleneck &amp; Operational Efficiency Audit</h1>
  <p>Forensic read-only investigation across 305 V2 threads, 1,453 runs (187.48h), 30,752 API requests (5.977B tokens / $1,778.22 API equiv), 687 human messages, 167 merged PRs &amp; 86 worktrees &middot; Africa/Lagos (WAT)</p>
</header>

<div class="controls">
  <div class="ctrl-group">
    <label for="curSel">Currency:</label>
    <select id="curSel">
      <option value="USD">USD ($)</option>
      <option value="NGN_CBN">NGN — CBN Official (₦1,399/$)</option>
      <option value="NGN_PAR">NGN — Lagos Parallel (₦1,525/$)</option>
    </select>
  </div>
  <div class="ctrl-group">
    <label for="rateSel">Founder Rate:</label>
    <select id="rateSel">
      <option value="50">$50 / hr (Base)</option>
      <option value="100">$100 / hr (Senior)</option>
      <option value="150">$150 / hr (Principal)</option>
    </select>
  </div>
  <div class="tabs">
    <button class="tab-btn active" data-tab="heatmap">1. Friction Heatmap</button>
    <button class="tab-btn" data-tab="pareto">2. Pareto &amp; Register</button>
    <button class="tab-btn" data-tab="savings">3. Savings &amp; Models</button>
    <button class="tab-btn" data-tab="workflow">4. Current vs Proposed</button>
  </div>
</div>

<main>
  <div class="kpi-grid" id="kpiGrid"></div>

  <!-- TAB 1: FRICTION HEATMAP -->
  <section id="tab-heatmap" class="panel active">
    <div class="card">
      <h2>6 &times; 8 Development Friction Heatmap (Category &times; Lifecycle Stage)</h2>
      <p class="subtitle">Click any cell to inspect exact measured Melo V2 evidence. Intensity 0–100 reflects combined human interruptions, compute waste, calendar stalls, and defect leakage.</p>
      <div class="svg-wrap" id="heatmapTableWrap"></div>
      <div class="hm-detail" id="hmDetail">Click any cell in the heatmap above to inspect its exact forensic evidence.</div>
      <div class="legend">
        <span><i class="swatch" style="background:#DC2626"></i>85–100 Critical Bottleneck</span>
        <span><i class="swatch" style="background:#EA580C"></i>70–84 High Friction</span>
        <span><i class="swatch" style="background:#F59E0B"></i>50–69 Elevated</span>
        <span><i class="swatch" style="background:#84CC16"></i>30–49 Moderate</span>
        <span><i class="swatch" style="background:#D1D5DB"></i>0–29 Low</span>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <h2>24-Hour WAT Human Interruption Bleed (n = 692 Dedup Messages)</h2>
        <p class="subtitle">21.4% of John's messages (148 msgs) occurred during 00:00–04:59 WAT — driven by overnight stalls, quota walls, and late-night UI/billing babysitting.</p>
        <div class="svg-wrap" id="hourlyChart"></div>
      </div>
      <div class="card">
        <h2>Top Repeated File Reads &amp; Mandatory Pre-Read Tax (495.05M Tokens / $100.73)</h2>
        <p class="subtitle">141–183 blank child threads re-read the exact same 14–16 governance files (including obsolete human org doc TEAM_ONBOARDING.md 178 times!).</p>
        <div class="svg-wrap" id="readsChart"></div>
      </div>
    </div>
  </section>

  <!-- TAB 2: PARETO & REGISTER -->
  <section id="tab-pareto" class="panel">
    <div class="card">
      <h2>Pareto 80/20 Bottleneck Concentration (All 18 Deduplicated Bottlenecks)</h2>
      <p class="subtitle">Top 5 bottlenecks drive 49.3% of total friction (59.1% of economic value); Top 10 drive 74.9% of friction (80.1% of economic value).</p>
      <div class="svg-wrap" id="paretoChart"></div>
    </div>
    <div class="card">
      <h2>Ranked Bottleneck Register (Strictly Non-Double-Counted Marginal Savings)</h2>
      <p class="subtitle">Sorted by Composite Friction Score. Marginal impacts are interaction-dampened to match the disjoint-pool Base Target ceiling.</p>
      <div class="svg-wrap" style="max-height:560px; overflow-y:auto;" id="registerTable"></div>
    </div>
  </section>

  <!-- TAB 3: SAVINGS & MODELS -->
  <section id="tab-savings" class="panel">
    <div class="grid-2">
      <div class="card">
        <h2>Non-Double-Counted Savings Waterfall (3 Separate Ledgers)</h2>
        <p class="subtitle">Cash P&amp;L, API-Equivalent Compute Capacity Unlocked, and Founder Opportunity Value are never commingled.</p>
        <div class="svg-wrap" id="savingsChart"></div>
      </div>
      <div class="card">
        <h2>10-Category Model Spend: Current vs Routed + Context Hygiene (-45.4%)</h2>
        <p class="subtitle">Reconciled 98.95% session-to-thread coverage ($1,778.22 &rarr; $971.21 API-equiv per 23-day sprint via Tier-0 flash/mini + lean context).</p>
        <div class="svg-wrap" id="modelChart"></div>
      </div>
    </div>
    <div class="card">
      <h2>Direct Shell Verification &amp; Tooling Tax (34.47h Synchronously Blocked)</h2>
      <p class="subtitle">Measured wall-clock hours and failure rates across 19,188 bash commands in statev2.sqlite.</p>
      <div class="svg-wrap" id="cmdChart"></div>
    </div>
  </section>

  <!-- TAB 4: CURRENT VS PROPOSED WORKFLOW -->
  <section id="tab-workflow" class="panel">
    <div class="card">
      <h2>End-to-End Lifecycle: Current Melo V2 vs Proposed Melo V2.5 Operating Model</h2>
      <p class="subtitle">Scaling sustained concurrency from 1.51x &rarr; 3.5x while cutting human active chat per feature by -47% (26.4m &rarr; 14.0m) and wall-clock delivery time by -64%.</p>
      <div class="wf-grid">
        <div>
          <h3 style="margin:0 0 10px; color:var(--red);">Current Melo V2 (Serial Pinch Points)</h3>
          <div class="stage-box bad"><span><strong>1. Brief &amp; Dispatch</strong><br/>1 eternal mega-thread (48.7% msgs, 653 runs); reactive specs</span><strong>510 wait gaps (86.2h)</strong></div>
          <div class="stage-box bad"><span><strong>2. Setup &amp; Context</strong><br/>14-file 35K-tok pre-read; 86 unreaped worktrees; 33 compactions</span><strong>495M tok / 97.6m</strong></div>
          <div class="stage-box warn"><span><strong>3. Coding &amp; UI</strong><br/>Wired 30–80 files pre-signoff; 24 OOM kills on 11.7G / 0-swap</span><strong>11.64h failed runs</strong></div>
          <div class="stage-box bad"><span><strong>4. Local Verify</strong><br/>turbo typecheck &rarr; rmSync('.next') + clean build @ --concurrency=1</span><strong>91.5s med / 23m max</strong></div>
          <div class="stage-box warn"><span><strong>5. Local Review</strong><br/>High-ROI R1 (86.8%), unbounded R3–R5 tail (0 High in R5)</span><strong>218M tok tail</strong></div>
          <div class="stage-box bad"><span><strong>6. PR &amp; Merge</strong><br/>0 CI workflows; 50.9% merged &le;5m beating Kilo bot</span><strong>57.7% Kilo unread</strong></div>
          <div class="stage-box bad"><span><strong>7. QA &amp; Waivers</strong><br/>Fixed ports 3101–3103; 18/19 DEVIATIONS.md waivers; 17/21 Stage 5</span><strong>17.58h QA wait</strong></div>
          <div class="stage-box warn"><span><strong>8. Release &amp; Deploy</strong><br/>Serial 7-app Vercel loop (120m max); 39 manual promo PRs</span><strong>17.8m blocking watch</strong></div>
        </div>
        <div>
          <h3 style="margin:0 0 10px; color:var(--teal);">Proposed Melo V2.5 (Scalable AI-Native)</h3>
          <div class="stage-box good"><span><strong>1. Domain Spec Queue + Pre-Build Gates</strong><br/>5 standing lanes; 15m clickable HTML prototype + 10-Row Finance Matrix</span><strong>-55% rework</strong></div>
          <div class="stage-box good"><span><strong>2. Lean Tiered Context + Worktree GC</strong><br/>&le;120-line AGENTS.md (&le;5K tok); rotate &lt;180K; &le;10 worktrees</span><strong>-70% startup tax</strong></div>
          <div class="stage-box good"><span><strong>3. 32–64 GiB RAM + 4-Tier Routing + Auto-Failover</strong><br/>Zero OOMs; Tier-0 flash/mini (33% vol); auto provider fallback</span><strong>-44% API / 0 OOMs</strong></div>
          <div class="stage-box good"><span><strong>4. next typegen + Shared Turbo Cache + flock</strong><br/>Cached typecheck (&lt;15s); parallel forked Vitest; modular schema</span><strong>-80% verify latency</strong></div>
          <div class="stage-box good"><span><strong>5. Risk-Tiered Sol-Loop (Hard R2 Cap)</strong><br/>Lite vs Full guard; stop at R2 &amp; escalate cleanly</span><strong>-70% tail churn</strong></div>
          <div class="stage-box good"><span><strong>6. GitHub Actions PR CI + Kilo Gate</strong><br/>2–4m cloud CI required check; Kilo on non-Sol PRs (&ge;95% captured)</span><strong>0 stranded P1s</strong></div>
          <div class="stage-box good"><span><strong>7. Tier-A Synthetic QA + Ephemeral Ports</strong><br/>Auto-authorized synthetic QA; PR-body waivers; pre-pilot 7-app QA</span><strong>&ge;85% Stage 6</strong></div>
          <div class="stage-box good"><span><strong>8. Parallel Vercel Matrix + 2&times;/day Digest</strong><br/>Fire-and-notify parallel deploys (&lt;5m); 10:00/17:00 WAT Digest</span><strong>&le;5% late-night</strong></div>
        </div>
      </div>
    </div>
  </section>
</main>

<script>
const PAYLOAD = {data_json};
const M = PAYLOAD.master;
const B = M.baseline;
const FX = M.fx_rates;

let curMode = 'USD';
let founderRate = 50;

function fmtMoney(usd) {{
  if (curMode === 'NGN_CBN') return '₦' + Math.round(usd * FX.official_cbn_nfem).toLocaleString();
  if (curMode === 'NGN_PAR') return '₦' + Math.round(usd * FX.parallel_lagos).toLocaleString();
  return '$' + usd.toLocaleString(undefined, {{minimumFractionDigits: 0, maximumFractionDigits: 0}});
}}

function heatColor(v) {{
  if (v >= 85) return ['#DC2626', '#FFFFFF'];
  if (v >= 70) return ['#EA580C', '#FFFFFF'];
  if (v >= 50) return ['#F59E0B', '#173731'];
  if (v >= 30) return ['#A3E635', '#173731'];
  return ['#E5E7EB', '#374151'];
}}

function renderKPIs() {{
  const s = M.savings_reconciled.register_marginal_sums_base;
  const founderSavedUsd = s.human_hrs_saved * founderRate;
  const cards = [
    {{ cls: 'danger', label: 'Model Capability Failures', val: '0 / 88 runs', sub: '57.9% failed hrs = host OOM kills (0B swap); 33.3% = quota walls' }},
    {{ cls: 'danger', label: 'Avoidable User-Input Wait', val: '93.5% (20.7h)', sub: '23/32 prompts avoidable; real product decisions averaged 9.6m' }},
    {{ cls: 'accent', label: 'Non-Double-Counted Token Cut', val: '-' + s.tokens_pct_of_5977m + '%', sub: s.tokens_m_saved.toLocaleString() + 'M tokens saved of 5,977M (Base)' }},
    {{ cls: 'accent', label: 'API Compute Unlocked', val: fmtMoney(s.api_usd_saved), sub: '-' + s.api_pct_of_1778 + '% of ' + fmtMoney(B.api_cost_usd) + ' (separate from cash subs)' }},
    {{ cls: 'accent', label: 'Founder Time Saved (Base)', val: s.human_hrs_saved + ' hrs', sub: fmtMoney(founderSavedUsd) + ' @ $' + founderRate + '/hr (-27.8% total; -47% / feature)' }},
    {{ cls: 'accent', label: 'Agent Compute & Wall-Clock', val: '-' + s.agent_hrs_saved + 'h / -64%', sub: '124.3h wall-clock → ~44.5h at 3.0x–3.5x safe concurrency' }},
  ];
  document.getElementById('kpiGrid').innerHTML = cards.map(c => `
    <div class="kpi ${{c.cls}}">
      <div class="label">${{c.label}}</div>
      <div class="val">${{c.val}}</div>
      <div class="sub">${{c.sub}}</div>
    </div>
  `).join('');
}}

function renderHeatmap() {{
  const hm = M.friction_heatmap;
  let html = '<table class="hm"><thead><tr><th class="row-hdr">Category \\ Stage</th>';
  hm.stages.forEach(s => html += `<th>${{s}}</th>`);
  html += '<th>Avg</th></tr></thead><tbody>';
  hm.categories.forEach(cat => {{
    const vals = hm.matrix[cat];
    const avg = (vals.reduce((a,b)=>a+b,0)/vals.length).toFixed(0);
    html += `<tr><th class="row-hdr">${{cat}}</th>`;
    vals.forEach((v, idx) => {{
      const [bg, fg] = heatColor(v);
      html += `<td class="cell" style="background:${{bg}};color:${{fg}}" data-cat="${{cat}}" data-idx="${{idx}}">${{v}}</td>`;
    }});
    html += `<th style="background:#E6F2EE">${{avg}}</th></tr>`;
  }});
  html += '</tbody></table>';
  document.getElementById('heatmapTableWrap').innerHTML = html;
  document.querySelectorAll('td.cell').forEach(td => {{
    td.addEventListener('click', () => {{
      const cat = td.dataset.cat, idx = +td.dataset.idx;
      const sc = hm.matrix[cat][idx];
      const note = hm.notes[cat][idx];
      document.getElementById('hmDetail').innerHTML = `<strong>${{cat}} &times; ${{hm.stages[idx]}}</strong> (Friction Score: <strong>${{sc}}/100</strong>): ${{note}}`;
    }});
  }});
}}

function renderHourly() {{
  const hrs = Array.from({{length:24}}, (_,i)=>({{h:i, v: PAYLOAD.hourly_human_wat[String(i)] || 0}}));
  const maxV = Math.max(...hrs.map(x=>x.v), 1);
  const W=560, H=220, padL=36, padB=32, padT=16, bw=(W-padL-12)/24;
  let svg = `<svg viewBox="0 0 ${{W}} ${{H}}" width="100%">`;
  hrs.forEach((d, i) => {{
    const bh = (d.v / maxV) * (H - padB - padT);
    const x = padL + i * bw + 2;
    const y = H - padB - bh;
    const fill = (d.h >= 0 && d.h <= 4) ? '#DC2626' : '#146D59';
    svg += `<rect x="${{x}}" y="${{y}}" width="${{bw-4}}" height="${{bh}}" rx="3" fill="${{fill}}"><title>${{String(d.h).padStart(2,'0')}}:00 WAT — ${{d.v}} msgs</title></rect>`;
    if (d.v > 0 && d.h % 2 === 0) svg += `<text x="${{x+(bw-4)/2}}" y="${{H-12}}" font-size="10" text-anchor="middle" fill="#4A635D">${{String(d.h).padStart(2,'0')}}</text>`;
    if (d.v >= 45) svg += `<text x="${{x+(bw-4)/2}}" y="${{y-4}}" font-size="9.5" font-weight="700" text-anchor="middle" fill="${{fill}}">${{d.v}}</text>`;
  }});
  svg += `<line x1="${{padL}}" y1="${{H-padB}}" x2="${{W-8}}" y2="${{H-padB}}" stroke="#9CA3AF"/>`;
  svg += `<text x="${{padL+4}}" y="14" font-size="10.5" fill="#DC2626" font-weight="700">Red = 00:00–04:59 WAT late-night babysitting (21.4%)</text>`;
  svg += '</svg>';
  document.getElementById('hourlyChart').innerHTML = svg;
}}

function renderReads() {{
  const items = PAYLOAD.top_read_files.slice(0, 10);
  const maxR = Math.max(...items.map(x=>x.read_calls), 1);
  const W=560, rowH=24, H=items.length*rowH + 20, padL=245;
  let svg = `<svg viewBox="0 0 ${{W}} ${{H}}" width="100%">`;
  items.forEach((d, i) => {{
    const y = i*rowH + 8;
    const w = (d.read_calls / maxR) * (W - padL - 70);
    const shortP = d.path.replace('packages/convex/functions/', 'convex/fn/').replace('docs/tasks/orchestrator-sessions/orch-melo-v2-foundation/', 'orch/');
    const isObs = d.path.includes('TEAM_ONBOARDING');
    const fill = isObs ? '#DC2626' : (d.path.includes('docs/') || d.path.includes('.agents/') || d.path.includes('guidelines') ? '#D97706' : '#146D59');
    svg += `<text x="${{padL-8}}" y="${{y+13}}" font-size="10.5" text-anchor="end" fill="#173731">${{shortP.slice(-36)}}</text>`;
    svg += `<rect x="${{padL}}" y="${{y+2}}" width="${{w}}" height="15" rx="3" fill="${{fill}}"/>`;
    svg += `<text x="${{padL+w+6}}" y="${{y+13}}" font-size="10.5" font-weight="700" fill="${{fill}}">${{d.read_calls}} (${{d.distinct_threads}}t)</text>`;
  }});
  svg += '</svg>';
  document.getElementById('readsChart').innerHTML = svg;
}}

function renderPareto() {{
  const items = M.ranked_bottlenecks;
  const W=1260, H=300, padL=48, padR=52, padT=24, padB=60;
  const maxS = Math.max(...items.map(x=>x.friction_score));
  const bw = (W - padL - padR) / items.length;
  let svg = `<svg viewBox="0 0 ${{W}} ${{H}}" width="100%">`;
  // 80% reference line
  const y80 = padT + (1 - 0.80) * (H - padT - padB);
  svg += `<line x1="${{padL}}" y1="${{y80}}" x2="${{W-padR}}" y2="${{y80}}" stroke="#DC2626" stroke-dasharray="5,4"/>`;
  svg += `<text x="${{W-padR+4}}" y="${{y80+4}}" font-size="11" font-weight="700" fill="#DC2626">80%</text>`;

  let pts = [];
  items.forEach((b, i) => {{
    const x = padL + i * bw + 6;
    const bh = (b.friction_score / maxS) * (H - padT - padB);
    const y = H - padB - bh;
    const fill = b.severity.includes('P0') ? '#173731' : (b.severity.includes('P1') ? '#146D59' : '#6B7280');
    svg += `<rect x="${{x}}" y="${{y}}" width="${{bw-12}}" height="${{bh}}" rx="4" fill="${{fill}}"><title>#${{b.rank}} ${{b.id}}: ${{b.bottleneck}} (Score ${{b.friction_score}}, Cum ${{b.cum_friction_pct}}%)</title></rect>`;
    svg += `<text x="${{x+(bw-12)/2}}" y="${{H-padB+16}}" font-size="10.5" font-weight="700" text-anchor="middle" fill="#173731">${{b.id}}</text>`;
    svg += `<text x="${{x+(bw-12)/2}}" y="${{H-padB+30}}" font-size="9.5" text-anchor="middle" fill="#4A635D">${{b.friction_score}}</text>`;
    const cx = x + (bw-12)/2;
    const cy = padT + (1 - b.cum_friction_pct/100) * (H - padT - padB);
    pts.push([cx, cy, b.cum_friction_pct]);
  }});
  svg += `<polyline fill="none" stroke="#DC2626" stroke-width="2.5" points="${{pts.map(p=>p[0]+','+p[1]).join(' ')}}"/>`;
  pts.forEach(([cx, cy, pct], i) => {{
    svg += `<circle cx="${{cx}}" cy="${{cy}}" r="4" fill="#DC2626"/>`;
    if (i === 4 || i === 7 || i === 9 || i === 17) {{
      svg += `<text x="${{cx}}" y="${{cy-9}}" font-size="10.5" font-weight="700" text-anchor="middle" fill="#DC2626">${{pct}}%</text>`;
    }}
  }});
  svg += '</svg>';
  document.getElementById('paretoChart').innerHTML = svg;

  // Register table
  let tbl = '<table class="data"><thead><tr><th>#</th><th>ID</th><th>Sev</th><th>Category</th><th>Horizon</th><th>Bottleneck</th><th>Score</th><th>Cum %</th><th>Human</th><th>Agent</th><th>Tokens</th><th>API Saved</th><th>Founder Val</th></tr></thead><tbody>';
  items.forEach(b => {{
    const bcls = b.severity.includes('P0') ? 'b-p0' : (b.severity.includes('P1') ? 'b-p1' : 'b-p2');
    const fVal = (b.marginal_human_min / 60) * founderRate;
    tbl += `<tr>
      <td><strong>${{b.rank}}</strong></td>
      <td><strong>${{b.id}}</strong></td>
      <td><span class="badge ${{bcls}}">${{b.severity.split(' ')[0]}}</span></td>
      <td>${{b.category}}</td>
      <td>${{b.horizon}}</td>
      <td><strong>${{b.bottleneck}}</strong><br/><span style="color:#4A635D;font-size:11.5px;">${{b.recommended_solution}}</span></td>
      <td><strong>${{b.friction_score}}</strong></td>
      <td>${{b.cum_friction_pct}}%</td>
      <td>${{b.marginal_human_min}}m</td>
      <td>${{b.marginal_agent_hrs}}h</td>
      <td>${{b.marginal_tokens_m}}M</td>
      <td><strong>${{fmtMoney(b.marginal_api_usd)}}</strong></td>
      <td>${{fmtMoney(fVal)}}</td>
    </tr>`;
  }});
  tbl += '</tbody></table>';
  document.getElementById('registerTable').innerHTML = tbl;
}}

function renderSavingsAndModels() {{
  const sc = M.savings_reconciled.scenarios;
  const rows = [
    ['Conservative (Low)', sc.conservative.api_usd_saved, sc.conservative.human_hrs_total_saved * founderRate, sc.conservative.tokens_pct_saved],
    ['Base Target (Mid)', sc.base.api_usd_saved, sc.base.human_hrs_total_saved * founderRate, sc.base.tokens_pct_saved],
    ['Stretch Ceiling (High)', sc.stretch.api_usd_saved, sc.stretch.human_hrs_total_saved * founderRate, sc.stretch.tokens_pct_saved],
  ];
  const maxVal = Math.max(...rows.map(r => Math.max(r[1], r[2])), 1);
  const W=560, H=210, padL=155;
  let svg = `<svg viewBox="0 0 ${{W}} ${{H}}" width="100%">`;
  rows.forEach((r, i) => {{
    const y = 26 + i * 58;
    const w1 = (r[1] / maxVal) * (W - padL - 95);
    const w2 = (r[2] / maxVal) * (W - padL - 95);
    svg += `<text x="${{padL-10}}" y="${{y+18}}" font-size="11.5" font-weight="700" text-anchor="end" fill="#173731">${{r[0]}}</text>`;
    svg += `<rect x="${{padL}}" y="${{y}}" width="${{w1}}" height="16" rx="3" fill="#146D59"/>`;
    svg += `<text x="${{padL+w1+6}}" y="${{y+12}}" font-size="10.5" font-weight="700" fill="#146D59">API: ${{fmtMoney(r[1])}} (-${{r[3]}}% tok)</text>`;
    svg += `<rect x="${{padL}}" y="${{y+20}}" width="${{w2}}" height="16" rx="3" fill="#2563EB"/>`;
    svg += `<text x="${{padL+w2+6}}" y="${{y+32}}" font-size="10.5" font-weight="700" fill="#2563EB">Founder: ${{fmtMoney(r[2])}}</text>`;
  }});
  svg += '</svg>';
  document.getElementById('savingsChart').innerHTML = svg;

  // Model routing chart
  const cats = M.model_task_reconciled.slice(0, 7);
  const maxM = Math.max(...cats.map(c => c.api_usd), 1);
  const Wm=560, Hm=cats.length*30 + 24, padLm=165;
  let msvg = `<svg viewBox="0 0 ${{Wm}} ${{Hm}}" width="100%">`;
  cats.forEach((c, i) => {{
    const y = i*30 + 10;
    const wCur = (c.api_usd / maxM) * (Wm - padLm - 90);
    const wOpt = (c.routed_hygiene_usd / maxM) * (Wm - padLm - 90);
    msvg += `<text x="${{padLm-8}}" y="${{y+15}}" font-size="11" text-anchor="end" fill="#173731">${{c.category}}</text>`;
    msvg += `<rect x="${{padLm}}" y="${{y}}" width="${{wCur}}" height="10" rx="2" fill="#9CA3AF"/>`;
    msvg += `<rect x="${{padLm}}" y="${{y+12}}" width="${{wOpt}}" height="10" rx="2" fill="#146D59"/>`;
    msvg += `<text x="${{padLm+wCur+6}}" y="${{y+14}}" font-size="10" font-weight="700" fill="#173731">${{fmtMoney(c.api_usd)}} &rarr; ${{fmtMoney(c.routed_hygiene_usd)}}</text>`;
  }});
  msvg += '</svg>';
  document.getElementById('modelChart').innerHTML = msvg;

  // Command categories chart
  const cmds = PAYLOAD.cmd_categories.filter(c => c.total_hrs >= 0.5).sort((a,b)=>b.total_hrs - a.total_hrs);
  const maxH = Math.max(...cmds.map(c=>c.total_hrs), 1);
  const Wc=1180, Hc=cmds.length*26 + 20, padLc=190;
  let csvg = `<svg viewBox="0 0 ${{Wc}} ${{Hc}}" width="100%">`;
  cmds.forEach((c, i) => {{
    const y = i*26 + 8;
    const w = (c.total_hrs / maxH) * (Wc - padLc - 220);
    const fill = c.fail_rate_pct >= 20 ? '#DC2626' : (c.fail_rate_pct >= 12 ? '#D97706' : '#146D59');
    csvg += `<text x="${{padLc-10}}" y="${{y+14}}" font-size="11.5" font-weight="600" text-anchor="end" fill="#173731">${{c.category}}</text>`;
    csvg += `<rect x="${{padLc}}" y="${{y+2}}" width="${{w}}" height="16" rx="3" fill="${{fill}}"/>`;
    csvg += `<text x="${{padLc+w+8}}" y="${{y+14}}" font-size="11" font-weight="700" fill="${{fill}}">${{c.total_hrs}}h | ${{c.count}} runs | ${{c.fail_rate_pct}}% fail | P90 ${{c.p90_s}}s</text>`;
  }});
  csvg += '</svg>';
  document.getElementById('cmdChart').innerHTML = csvg;
}}

function renderAll() {{
  renderKPIs();
  renderHeatmap();
  renderHourly();
  renderReads();
  renderPareto();
  renderSavingsAndModels();
}}

document.getElementById('curSel').addEventListener('change', e => {{ curMode = e.target.value; renderAll(); }});
document.getElementById('rateSel').addEventListener('change', e => {{ founderRate = +e.target.value; renderAll(); }});
document.querySelectorAll('.tab-btn').forEach(btn => {{
  btn.addEventListener('click', () => {{
    document.querySelectorAll('.tab-btn').forEach(b=>b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  }});
}});

renderAll();
</script>
</body>
</html>
"""
    with open(OUT_PATH, "w") as f:
        f.write(html)
    print(f"Saved interactive HTML dashboard: {OUT_PATH} ({os.path.getsize(OUT_PATH):,} bytes)")


if __name__ == "__main__":
    main()
