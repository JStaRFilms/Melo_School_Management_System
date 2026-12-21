# Statistical methodology, formulas, and integrity controls

All reproducible scripts live in [scripts/](../scripts/).

## 1. Five-level evidence labelling standard

Every important number in this audit carries one explicit provenance label:
- **`Directly measured`**: Observed verbatim in Git commits/diffs, GitHub API responses, SQLite records, Doop MCP metadata, or provider token logs.
- **`Derived`**: Computed deterministically from directly measured inputs (e.g., interval-union concurrency, commercial API pricing applied to measured token rows, 100% manual audit classifications).
- **`Estimated`**: Informed quantitative model where direct observation is absent (e.g., off-chat human hours, allocated subscription cash spend, Monte Carlo WBS hours, avoidable token waste).
- **`Hypothetical`**: Counterfactual calculation (e.g., uncached API cost at 0% cache hit, imputed founder hourly opportunity costs).
- **`Unavailable`**: Primary records absent from local/authorized environment (e.g., bank/credit-card receipts, live Vercel/Convex deployment logs, external school production telemetry).

## 2. Core mathematical formulations

### A. Token pricing and deduplication (`scripts/03_extract_tokens_and_timeline.py`)
Mirrors `Takomi-Code/apps/server/src/usage/usagePricing.ts` verbatim:
1. Deduplicate globally by `(dedupeKey / response_id)` across all 5 stores so no request recorded in multiple files is counted twice.
2. Resolve empty-string Antigravity candidate models via each database's `m: [[modelId, stringIndex]]` lookup table (`1532/1533/1534 -> gemini-4-neon`, `1402 -> claude-opus-5-5-high`).
3. Reasoning tokens are NOT added to output tokens (`outputTokens` already includes reasoning in OpenAI/Codex and Antigravity records).
4. `cacheCreation1hTokens` is a subset of `cacheCreationTokens`:
   $$\text{Cost} = I_{\text{uncached}} r_{\text{in}} + I_{\text{cached}} r_{\text{cr}} + (C_{\text{tot}} - C_{1\text{h}}) r_{\text{cw5m}} + C_{1\text{h}} r_{\text{cw1h}} + O_{\text{tot}} r_{\text{out}}$$
   $$\text{CacheSavings} = I_{\text{cached}} \cdot (r_{\text{in}} - r_{\text{cr}})$$
5. Long-context tier check compares average prompt per call $(I_{\text{uncached}} + I_{\text{cached}} + C_{\text{tot}}) / N_{\text{calls}}$ against `thresholdTokens` (e.g., 200k).

### B. Wall-clock union vs aggregate concurrency (`scripts/03_extract_tokens_and_timeline.py`)
Given $K$ run intervals $[s_i, e_i]$ (capped at 6 hours per single run to exclude anomalous abandoned leases), an exact sweep-line algorithm sorts $2K$ boundary events $(t, \pm 1)$ and integrates:
- **Wall-clock union time:** $T_{\text{union}} = \sum_{a(t) \ge 1} \Delta t$
- **Parallel time:** $T_{\text{parallel}} = \sum_{a(t) \ge 2} \Delta t$, **Sequential time:** $T_{\text{seq}} = \sum_{a(t) = 1} \Delta t$
- **Aggregate agent-hours:** $T_{\text{agg}} = \sum_{a(t) \ge 1} a(t)\,\Delta t$
- **Average active concurrency:** $\bar{c} = T_{\text{agg}} / T_{\text{union}}$, **Peak concurrency:** $c_{\max} = \max_t a(t)$.

### C. Human active session clustering (`scripts/03_extract_tokens_and_timeline.py`)
For sorted genuine human timestamps $t_1 \le \dots \le t_n$ and inactivity threshold $\tau \in \{5, 15, 30\}$ minutes, consecutive messages with $t_{j} - t_{j-1} \le \tau$ form one session cluster $[S_k, E_k]$. Active time adds cluster spans plus a modest leading read/typing floor (`+1 min` strict, `+2 min` with entry allowance). Idle hours between clusters are strictly excluded.

### D. 10,000-trial Modified PERT Monte Carlo & Brooks' Law (`scripts/05_monte_carlo_economics.py`)
- Fixed RNG seed `20261221` for 100% reproducibility.
- Each of the 17 WBS disciplines samples $H_d \sim \text{Beta-PERT}(O_d, M_d, P_d; \lambda=4)$ where $\alpha = 1 + 4(M-O)/(P-O)$ and $\beta = 1 + 4(P-M)/(P-O)$.
- When John acts as PO, hired-team hours scale by $(1 - \text{john\_absorb}_d)$; meetings scale by team size factor; AI-assisted/hybrid teams apply discipline-specific compression factors (lower compression on QA and PM than coding).
- Effective parallelism follows Brooks' Law non-linear scaling ($N_{\text{eff}} \approx N^{0.82}$), productive capacity is 34 person-hours/week, and calendar weeks are bounded below by a sequential dependency critical-path floor (4.5w achieved / 7.5w prod-ready for conventional teams; 2.5w / 4.5w for hybrid agent teams).

## 3. Known methodological limitations
1. **Local billing receipts unavailable:** Actual subscription invoices (Scenario A) are estimated from observed plan tiers and published rates; actual bank statements would narrow Scenario A's $100–$395 range to an exact cent.
2. **Off-chat human time is inferred:** Kickoff meeting, Doop visual inspection, and manual pilot UAT are not logged per second in Takomi SQLite and rely on a transparent 24.5h estimate (editable in `Assumptions!B11` of the Excel workbook).
3. **Session-to-thread join coverage:** 11 of 341 V2 token sessions bind directly via native UUID to `statev2.sqlite`; the remaining 330 bind via Melo worktree paths/prompts, yielding 98.9% domain attribution but preventing exact per-run token attribution for Pi/Codex subagents.
4. **No live production telemetry:** Convex/Vercel live deployment status and real school production traffic logs are outside this read-only local environment.
