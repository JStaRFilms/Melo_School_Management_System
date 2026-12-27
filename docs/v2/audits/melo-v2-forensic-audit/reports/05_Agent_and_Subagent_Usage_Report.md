# Agent and subagent usage report: Execution tree, orchestration, and model effectiveness

**Primary datasets:** [takomi_conversations_summary.json](../data/takomi_conversations_summary.json), [agent_tree_and_deep_metrics.json](../data/agent_tree_and_deep_metrics.json), [takomi_runs.json](../data/takomi_runs.json), [takomi_subagents.json](../data/takomi_subagents.json).

## 1. Execution topology and parent-child agent tree

Melo V2 was executed using a **hub-and-spoke multi-agent orchestration topology** anchored in Takomi Code (`statev2.sqlite`) `[Directly measured]`:
- **305 V2 threads total** (excluding 42 pre-V2 threads, 34 Nov 29–Dec 4 V1 parallel maintenance threads, and 10 audit-window threads): **55 root threads (Depth 0)** and **250 delegated child threads (Depth 1)**; zero deeper nested Depth 2+ subagent chains occurred in `statev2.sqlite` `[Directly measured]`.
- **1,453 V2 runs** (`1,325 completed [91.2%]`, `88 failed [6.1%]`, `20 interrupted [1.4%]`, `13 cancelled [0.9%]`, `7 rolled_back [0.5%]`) totaling **187.48 aggregate agent-hours** across **124.27 wall-clock active union hours** `[Directly measured]`.
- **271 V2 subagents** (`240 completed [88.6%]`, `23 failed [8.5%]`, `6 interrupted [2.2%]`, `2 idle [0.7%]`): **269 `app_owned`** (Takomi `delegate_task` creating isolated child threads and git worktrees) and **2 `provider_native`** (Antigravity native subagents) `[Directly measured]`.
- **Central control tower:** A single persistent parent thread — **`Plan Melo's Next Architecture`** (`0b29b38a-c546-48db-8ec7-435258e8d39e`) — ran for all 23 days, accumulating **1,694 messages**, **653 runs (53.7h active runtime)**, and acting as the dominant orchestrator spawning the majority of implementation, design, QA, and review subagents `[Directly measured]`.

### Provider-to-provider delegation matrix (`271 V2 subagents`) `[Directly measured]`

| Delegation path (`Parent -> Child`) | Subagents spawned | Share | Primary purpose |
|---|---:|---:|---|
| `antigravity_2 -> takomi` | **174** | 64.2% | Master orchestrator (Gemini 4 Neon) delegating feature builds & `sol-loop` reviews to GPT-6.2 Sol (`pi`) |
| `takomi -> takomi` | **35** | 12.9% | Mid-sprint orchestrator runs on GPT-6.2 Sol spawning parallel worker/review subagents |
| `antigravity_2 -> codex` | **13** | 4.8% | Early Architecture Council & Codex CLI review/build tasks |
| `antigravity_2 -> antigravity` | **12** | 4.4% | Cross-account Gemini 4 Neon failover & design/research threads |
| `antigravity_2 -> codex_2` | **12** | 4.4% | Second Codex account (`~/.codex-t3`) failover during Dec 10 quota exhaustion |
| `antigravity_2 -> antigravity_2` | **9** | 3.3% | Same-account Antigravity subagents & Council |
| `takomi -> codex` | **7** | 2.6% | Cross-harness Sol review loops |
| `antigravity -> takomi` | **6** | 2.2% | Secondary Antigravity parent delegating to `takomi` |
| `antigravity_2 -> claudeAgent` | **3** | 1.1% | Late-stage complex tasks (Perf PR 2 `#384`, First Bell Student Editor `#387`) |

## 2. Parent-child token non-double-counting verification

A critical audit requirement is confirming whether parent agent usage summaries already include child subagent tokens. Direct verification across `takomi_provider_bindings.json`, `usage-scan-cache-v18.json`, and `usage-antigravity-cache-v1.json` confirms `[Directly measured]`:
1. **269 of 271 subagents (99.3%) are `app_owned` Takomi delegations**, each running in its own provider process, thread ID, and separate JSONL/`.db` transcript file.
2. **Zero (`0`) native session IDs overlap** between parent orchestrator threads and delegated child threads.
3. Global deduplication by `response_id` / `dedupeKey` across all five telemetry stores eliminates any cross-file duplication.
4. Only **2 `provider_native` Antigravity subagents (0.74%)** existed in V2; even if their tokens rolled into a parent `.db`, they are counted once (not twice) because no separate `.db` exists for them.

## 3. Model comparison controlling for task difficulty and role asymmetry

Comparing models purely on lines of code or raw failure rate is invalid because each model was assigned structurally different work:

| Model family | Assigned role & task difficulty | V2 tokens (% share) | API equiv cost | Cost / 1M tok | Cache hit | Runs (ok / total) | Run failure % | Active runtime | $/Run-hr |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`gpt-6.2-sol`** | High-volume feature coding in isolated worktrees + 89/117 local `sol-loop` reviews | 4,772.84M (79.5%) | $1,297.46 | **$0.272** | 95.55% | 797 / 859 (**92.8%**) | 4.8% | 135.62h | $9.57/h |
| **`gemini-4-neon`** | Long-horizon master orchestration (377 runs in master thread), planning, architecture, synthesis | 1,067.85M (17.8%) | $384.80 | **$0.360** | 94.54% | 471 / 526 (**89.5%**) | 7.4% | 39.09h | $9.84/h |
| **`gpt-6.3-astra`** | Late-stage heavy autonomous multi-hour orchestration (Dec 16–18, incl. 4.8h & 2.4h runs) | 89.55M (1.5%) | $59.68 | **$0.666** | **97.22%** | 31 / 31 (**100.0%**) | **0.0%** | 10.40h | $5.74/h |
| **`claude-opus-5-5`** | Architecture Council critic (`6/10`) + late-stage complex feature/perf (`#384`, `#387`) | 40.75M (0.7%) | $22.00 | **$0.540** | 94.92% | 7 / 17 (**41.2%**) | 47.1% | 1.80h | $12.24/h |
| **`gpt-6.2/6-astra`, `6.1-sol`** | Early Dec 3–6 UI prototyping & fallback | 27.02M (0.5%) | $23.97 | $0.887 | 90.6% | 19 / 20 (**95.0%**) | 0.0% | 0.57h | — |

### Forensic evaluation of the Gemini + Sol collaboration

1. **Complementary economics and specialization worked well.** Using Gemini 4 Neon as the high-context strategic orchestrator and delegating 79.5% of tokens (215/271 subagents) to GPT-6.2 Sol on `takomi` delivered the lowest blended inference cost ($0.272/1M tokens) and 94.0% subagent completion (average 16.4 min/subagent).
2. **Harness reliability dominated raw model failure rates.**
   - `gpt-6.2-sol` succeeded **93.5%** on `takomi` (773/827 runs) vs **75.0%** on `codex`/`codex_2` (24/32 runs), hurt by a Dec 10 quota cascade across accounts.
   - `claude-opus-5-5`'s raw 41.2% completion reflects **Antigravity proxy/quota failures (4/13 ok)** rather than coding weakness; on native `claudeAgent` it achieved **75.0% (3/4 ok)** and shipped PR #384 and PR #387 cleanly. John also deliberately restricted Opus 5.5 on Dec 14 (`[541]`) because of fast credit burn.
   - `gemini-4-neon`'s 7.4% failure rate (10.7% on `antigravity` vs 6.8% on `antigravity_2`) reflects per-account quota exhaustion (e.g., `Resets in 100h39m38s` logged during the Nov 29 Architecture Council).
3. **Tool-execution friction and long-run timeouts.** Across V2 turn items, **1,571 of 19,188 bash commands failed (8.19%)**, **177 of 6,481 file edits failed (2.73%)**, and **469 of 30,361 tool calls failed (1.54%)** `[Directly measured]`. Of 88 failed runs (11.64h total), 38 died in under 60 seconds (cheap quota/startup errors), while **9 deep-work subagents failed after 11 to 39 minutes** (e.g., `Billing Emails Rollout` 39.4m, `PR #214 QA Codex` 33.1m, `Fix #296 P0` 27.1m), representing the single largest operational compute leak.
4. **Context management overhead.** V2 required **49 formal context handoffs**, **565 cross-thread context transfers**, and **32 context compactions** `[Directly measured]`, proving that sustained 23-day multi-agent projects hit context-window ceilings repeatedly and require disciplined handoff protocols.
