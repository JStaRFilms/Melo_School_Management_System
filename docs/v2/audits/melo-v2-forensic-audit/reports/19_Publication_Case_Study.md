# Case study: What 23 days and 6 billion tokens actually built (and did not build) on Melo V2

*A forensic look inside a solo founder's multi-agent SaaS rewrite, stripped of hype.*

On November 28, 2026, Goodness "John" Oluleke-Oke sat down with his studio team in Lagos to plan Melo V2, a sweeping expansion of his school management SaaS product. Five days later, facing team bandwidth constraints, he made a sharp call in his orchestration chat: *"Forget about my team. I'll just have to do everything myself for the whole V2 thingy."*

Over the next 23 calendar days, working out of Takomi Code on a $10/month Contabo VPS, John coordinated five AI provider accounts across Gemini 4 Neon, GPT-6.2 Sol, GPT-6.3 Astra, and Claude Opus 5.5. We ran a read-only forensic audit across every local Git commit, GitHub PR, SQLite orchestration table, uncached CLI transcript, and Doop design canvas to measure what actually happened.

## What was genuinely impressive

Strip out the noise first. A naive `git diff` overstates V2 by 30,376 lines because PR #200 reconciled 32 V1 commits from `master`. Even after scrubbing PR #200, lockfiles, and generated files, V2 delivered **167 merged pull requests**, **101,939 surviving pure-V2 net lines**, **65 new Convex database tables**, **185 new indexes**, **334 net backend functions**, a greenfield 20-component design system (`@school/ui`), and **1,473 UI frames** across 57 Doop design pages.

This was not toy CRUD boilerplate. The core backend includes an atomic integer-kobo financial ledger with dual idempotency, Mode B Paystack subaccount split routing with proportional partial-payment slicing for Nigerian families, offline IndexedDB gate attendance replay with lease expiration and clock-skew guards, and a JavaScript `Proxy`-metered Convex read budget that aborts queries at 50% of runtime limits.

The economics held up under scrutiny too. Across 30,752 deduplicated API requests, V2 burned **5.977 billion tokens**. At December 2026 commercial API rates, that workload equals **$1,778** (₦2.49M) — and only because a **95.3% prompt cache hit rate** saved **$15,502** in raw input charges. Because John ran flat-rate consumer/pro subscriptions allocated by his exact 66.6% workstation API-cost share, his estimated cash outlay was **$225** (₦315k). Adding 66.8 hours of John's own time at $50/hr brings fully loaded cost to **$3,565** (₦4.98M). A 10,000-trial Monte Carlo model estimates an experienced Lagos startup team would need **20.8 weeks and $34,367** (₦48.1M) to reach the same verification state, and a Nigerian agency would bill **$88,508** (₦123.8M) over **18.5 weeks**.

One workflow tactic stood out: **local pre-PR adversarial reviews (`sol-loop`)**. Spending just 3.8% of agent runtime (7.19 hours) running GPT-6.2 Sol as a read-only reviewer before opening PRs caught real blockers on **86.8% of reviewed targets** — including a Paystack test-charge webhook able to reduce a live invoice and a privilege escalation letting parents invoke bulk report-card certification — and cut downstream GitHub bot defect density by 52%.

## What the hype headlines would hide

An honest case study has to report the other half of the ledger:

1. **Zero of 21 modules are production proven.** Velocity outran testing. Formal deviation logs (`DEV-002`, `DEV-003`, `DEV-004`) waived real-browser QA across 17+ feature slices. All 7 new V2 product modules sit dark-flagged OFF by default. Nine Convex indexes are still `staged: true`, and 62 Admin and Teacher UI files still break in dark mode. Roughly **883 conventional person-hours** (about 26% of full production-ready scope, or ~120 AI-assisted hours) remain before general rollout.
2. **Speed broke GitHub code review.** Half of all PRs merged in under 5 minutes (median 4.8 minutes). As a result, **57.7% of GitHub Kilo bot inline comments** landed unread at merge time, forcing a retrospective audit and a 7-bug P1 cleanup PR (#353).
3. **Cheap generation invited scope sprawl.** Thirty-seven percent (24 of 65) of new Convex tables belong to dormant `preview` operational modules (recurring payroll, maintenance vendors, an HTTP class-cover agent pilot) that now tax schema registries and demo resets across a 261-table deployment.
4. **The human was never "out of the loop."** John wrote **52,819 deduplicated words** across 687 messages (22.4% sent between midnight and 5 AM Lagos time), rejected **47 agent implementations**, injected **37 Nigerian school and fintech edge cases**, and spent 38.9% of his turns managing agents, unblocking stalls, switching exhausted quotas, and fixing environment glitches. Crucially, the relationship was not sycophantic: agents successfully pushed back on John's proposals **15 verified times** and saved him from over-deleting tests and weakening financial dual-control.

## The takeaway for engineering leaders

Multi-agent orchestration in late 2026 is neither magic nor a gimmick. For a domain-expert founder with strong visual taste and architectural discipline, it compresses 4 to 6 months of small-team implementation into 3 weeks at roughly one-tenth the fully loaded cost to the achieved (unverified) state — though once you strip consumer subscription subsidies, price 250–350h of realistic production hardening, and compare against a disciplined Lagos startup building only the revenue wedge (MVS), the full production-ready cost advantage narrows to roughly 1.3x to 3.0x. Its real failure modes are not syntax errors; they are **verification debt, premature scope sprawl, and merging faster than your safety nets can run**.
