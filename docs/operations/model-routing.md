# Model routing and usage

These are task defaults, not provider settings. Check the live catalog before dispatching. In this operation, T3 exposed the `takomi` instance and its listed thinking options; Luna and 6.2 Sol both completed scoped work. Catalog listings are not evidence of remaining quota, equivalent capability or measured per-task cost.

| Work | Prefer | When to move up |
| --- | --- | --- |
| Inventory, mechanical docs, log classification, routine verification | Direct tools first. If a distinct task needs a child, Takomi `openai/gpt-6-luna`, low effort. | Move up if the work needs an engineering judgment, not because a long log needs summarizing. |
| Ordinary implementation and focused review | Takomi `openai/gpt-6.2-sol`, low or medium according to risk. | Use medium for cross-app contracts and when the initial implementation needs independent reasoning. |
| Schema, ledger, isolation, performance diagnosis and design tradeoffs | Takomi `openai/gpt-6.2-sol` medium or high; `openai/gpt-6.3-astra` is listed, not benchmarked here. | Choose for demonstrated capability and authorized capacity. An independent reviewer should not simply repeat the author's reasoning. |

Keep an explicitly requested model, effort or harness. If it is unavailable, state the precise constraint rather than quietly substituting. A different account on the same provider is not guaranteed independent capacity. Do not retry exhausted quota by spinning up a chain of delegates. Use [the recovery rules](akanni.md#recovery-on-this-host) and a compact checkpoint. Don't buy metered capacity or adjust account entitlements to satisfy a fallback.

## Measure a delivery cohort

Keep project task ID and T3 thread/run IDs in the task record. `scripts/usage-audit.py t3-runs-jsonl <file>` accepts allowlisted rows with `taskId`, `threadId`, `runId`, `status`, `providerInstanceId`, `executedModel` or `model`, and `turnTokenUsage` from T3. Export terminal runs only, attach child runs to the same task, and keep the export private. Repeated run IDs count once; contradictory snapshots fail. Only complete `main_agent` token counts are summed. Missing or partial usage is reported, not guessed. Don't add provider-wide rollups or add cached input to total input. A native provider may hide delegated usage; do not treat incomplete coverage as zero cost.

For a 7-day pilot, count ordinary operational interventions and genuine decisions separately; record run failures, recoveries, reviewed revisions, and resumed tasks once per event. Compare work of similar type; a README fix is not a finance refactor. Use tokens, review time and rework per completed task, plus cache coverage. If pricing and subscription allocation are known, report API-equivalent cost separately from actual cash. This repo has no PR spend bot, quota-burning probe or live SQLite write path.

Historical audit reconciliation: `scripts/usage-audit.py sessions-csv <token_by_session.csv>` reports 341 `v2_core` export rows, 315 distinct raw IDs, and 309 IDs with a counted request. The six IDs with no counted request are excluded from the request-level total. This reproduces 30,752 requests and 5,977,289,285 tokens. It does not repair the missing native-session-to-thread bindings or prove every PR's costs.
