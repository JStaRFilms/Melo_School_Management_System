# Human contribution report: Orchestration load, decisions, and team attribution

**Scope:** All 702 frozen human message records across V2 threads in `statev2.sqlite` (`human_messages_v2.json`), plus the Nov 28, 2026 team kickoff meeting notes (79-page PDF) and 14-slide kickoff deck.  
**Verification standard:** 100% exhaustive message-by-message inspection (including decoding 481 inline `t3-citation://` links containing `&comment=...` human feedback). Zero secrets, student records, or unrelated conversations included.

## 1. Forensic data cleaning and measurement totals

Automated `role="user"` counts in Takomi Code are misleading without strict filtering: out of 1,696 `user` messages across the 305 V2 threads, **994 (58.6%) were automated inter-agent delegation or system prompts** `[Directly measured]`. Of the remaining **702 frozen records**:
- **687** are unique genuine human messages written by John across **35 unique threads** (34 substantive + 1 `Casual Greeting`) `[Directly measured]`.
- **10** are exact timestamp-and-text duplicates created when an MSI laptop thread (`thread:import:cc89444c9cb`) was imported twice alongside `thread:import:bcce15388db` `[Directly measured]`.
- **5** are non-human transfer/relay artifacts inside `bcce15388db` (2 Takomi machine-transfer notices, 1 agent relay, 2 pasted Doop design-agent handoff summaries) `[Directly measured]`.

Decoding John's inline review replies embedded inside 149 messages' `t3-citation://` links recovered **7,995 additional human words** missed by naive text extraction, bringing John's true pure typed prose to **54,742 words** across 702 records (**52,819 words deduplicated**; raw characters incl. citations/codeblocks = 751,339; estimated human prompt tokens = ~187,852 raw / ~136,855 typed) `[Directly measured + Derived]`.

## 2. Exhaustive 13-category human interaction classification

| # | Category | Frozen msgs (n=702) | % msgs | Pure typed words | % words | Avg words/msg | Dedup unique msgs (n=687) | Productivity group |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 1 | **Product vision** | 23 | 3.3% | 3,513 | 6.4% | 152.7 | 23 | Productive |
| 2 | **Business logic** | 81 | 11.5% | 7,850 | 14.3% | 96.9 | 81 | Productive |
| 3 | **Design direction** | 157 | 22.4% | 22,692 | 41.5% | 144.5 | 157 | Productive |
| 4 | **Architecture** | 45 | 6.4% | 2,757 | 5.0% | 61.3 | 45 | Productive |
| 5 | **Debugging** | 41 | 5.8% | 4,121 | 7.5% | 100.5 | 41 | Productive |
| 6 | **Quality assurance** | 41 | 5.8% | 3,232 | 5.9% | 78.8 | 41 | Productive |
| 7 | **Code review** | 32 | 4.6% | 769 | 1.4% | 24.0 | 32 | Productive |
| 8 | **Agent management** | 125 | 17.8% | 4,373 | 8.0% | 35.0 | 125 | Friction / Overhead |
| 9 | **Permission management** | 31 | 4.4% | 672 | 1.2% | 21.7 | 31 | Friction / Overhead |
| 10 | **Environment troubleshooting** | 62 | 8.8% | 1,417 | 2.6% | 22.9 | 62 | Friction / Overhead |
| 11 | **Repeated explanation** | 17 | 2.4% | 1,015 | 1.9% | 59.7 | 17 | Friction / Overhead |
| 12 | **Administrative overhead** | 36 | 5.1% | 2,268 | 4.1% | 63.0 | 21* | Friction / Overhead |
| 13 | **Other** | 11 | 1.6% | 63 | 0.1% | 5.7 | 11 | Friction / Overhead |
| — | **TOTAL** | **702** | **100.0%** | **54,742** | **100.0%** | **78.0** | **687** | **59.8% msgs / 82.1% words productive** |

*\*Excluding the 15 duplicate/relay rows leaves 21 human check-ins (345 words). On deduplicated unique human messages (n=687, 52,819 words), **61.1% of messages** and **85.1% of words** were productive product, design, business, architecture, debugging, QA, and review direction; **38.9% of messages** and **14.9% of words** were agent management, stalls, environment friction, and permission/key handling `[Derived from 100% inspection]`.*

Note on Permission Management: Takomi telemetry recorded **0** tool `approval_request` events in V2, **32** `user_input_request` events, and **31** `secret_request` events (17 completed, 14 cancelled) `[Directly measured]`. John's 31 permission messages split into 11 Doop API key / `/trust` popups, 4 explicit high-risk deployment approvals, and 16 credential/Infisical/Paystack/R2 key handoffs.

## 3. Granular behavioral metrics `[Directly measured + Derived via 100% audit]`

| Interaction event | Count | Label | Representative evidence |
|---|---:|---|---|
| Initial task assignments | **36** (34 unique subst.) | Directly measured | Thread openers across 35 unique threads |
| Follow-up instructions | **666** (652 unique) | Directly measured | `702 - 36` |
| Explicit approvals | **130** | Derived | `"I approve"`, `"merge!"`, inline approvals |
| Corrections | **115** | Derived | Wrong branch/provider/UI/domain assumptions |
| Clarifications | **121** | Derived | Answering agent questions and disambiguating rules |
| Rejected implementations | **50** (47 unique) | Derived | `[134]` *"I hate what he just did"*, `[218]` *"Nope terrible"*, `[596]` *"staff permission page, it needs Jesus Christ"* |
| Design changes | **96** | Derived | Layout, typography, dark-mode, copy, spacing revisions |
| Edge cases introduced by John | **37** | Derived | Proportional Mode B partial split, >5s report-open threshold, 3rd-term joiner, accidental double-tuition, oldest-first arrears |
| Post-implementation requirements | **35** | Derived | R2 PR GIFs, dedicated `pilot` branch, `[build vercel]` gate, midterm CA, 50–70% perf overhaul |
| Repeated instructions | **71** (30 subst. + 41 `continue`) | Measured + Derived | 41 mechanical `"continue where you left off"` nudges + 30 substantive repeats |
| Blocked-agent interventions | **69** | Derived | Stalls, overnight 4-hour question block `[350]`, RAM server kills, quota exhaustion, Doop lockouts |
| Agent confusion resolutions | **36** | Derived | Untangling branch/env mappings, Infisical paths, `pilot-*` domain claims |
| Disagreements with agents | **54** | Derived | Pushback on UI slop, QA policy rigidity, over-engineering, test bloat |
| **Agent successfully challenged John** | **15** | **Derived** | Verified catalogue in Section 5 below |
| Unnecessary permission/secret prompts | **10** | Derived | Repeated Doop API key re-entry loops, asking permission for worktrees/Sol loops |
| Agent restarts / redirects | **38** | Derived | Switching providers (`codex_2`, banning Opus 5.5 credit burn `[541]`), rerouting work |
| Context handoffs | **49** (+565 transfers) | Directly measured | `orchestration_v2_projection_context_handoffs` |
| Meaningful product decisions | **~52** (range 48–58) | Estimated | Durable commercial, architecture, governance, and UX locks |

## 4. Human active time and efficiency ratios

Clustering John's 702 message timestamps across three inactivity thresholds (never treating idle hours between messages as active labour):
- **5-minute threshold:** 382 sessions, **16.5 hrs strict / 22.9 hrs with entry allowance** (longest session: 24.1 min) `[Derived]`.
- **15-minute threshold (primary chat estimate):** 205 sessions, **38.9 hrs strict / 42.3 hrs with entry allowance** (longest session: 108.1 min on Dec 11, 03:07–04:56 WAT) `[Derived]`.
- **30-minute threshold:** 128 sessions, **65.0 hrs strict / 67.1 hrs with entry allowance** (longest session: 187.6 min on Dec 5, 18:00–21:08 WAT) `[Derived]`.
- **Off-chat inferred founder time:** Adding the Nov 28 kickoff meeting (~2.5h), visual Doop canvas reviews (~12h across 1,473 frames), and manual pilot/MSI walkthroughs (~10h) yields **66.8 total inferred founder hours** `[Estimated]`.

**Per-unit human intensity ratios (using 167 merged V2 PRs, 21 functional modules, 687 unique messages, 42.3h active chat / 66.8h total):**
- **Human minutes per completed module (21 modules):** 120.9 chat min / **190.9 total inferred min** (3.18 hrs/module) `[Derived]`.
- **Human messages per completed module:** **32.7 unique messages/module** `[Derived]`.
- **Human minutes per merged V2 PR (167 PRs):** 15.2 chat min / **24.0 total inferred min/PR** `[Derived]`.
- **Human instructions per merged V2 PR:** **4.11 unique messages/PR** `[Derived]`.
- **Late-night intensity:** 22.4% of John's messages (157 of 702) were sent between 00:00 and 04:59 WAT `[Directly measured]`.

## 5. John's top 10 highest-impact decisions and 15 times agents pushed back

### Top 10 decisions made by John
1. **Unified RBAC-governed Admin app + zero-chrome `/gate` & `/ops` isolation** (`Nov 29`, `[000–003]`): Prevented multi-app fragmentation while isolating security guards and procurement staff.
2. **Mode B Paystack split billing + proportional partial-payment slicing** (`Dec 8–9`, `[243, 249, 254]`): Unlocked automated per-student SaaS collection without confiscating parents' first installment.
3. **Oldest-first arrears clearing + single-transaction multi-bill checkout** (`Dec 11 & 14`, `[367, 521]`): Solved pre-existing school debt onboarding and multi-transaction parent friction.
4. **Immutable kobo ledger separating family, multi-student sponsor pools, waivers, and discounts** (`Nov 29, Dec 11–12`): Established court-defensible accounting.
5. **Dec 3 solo pivot + institutional AI governance (`Sol loops`, `DEVIATIONS.md`, R2 PR screenshot/GIF pipeline)** (`Dec 3–4`, `[019, 037]`): Replaced stalled human handoffs with auditable multi-agent velocity.
6. **Dedicated `pilot` branch + opt-in `[build vercel]` gate** (`Dec 11–14`, `[389, 399, 548]`): Isolated live V1 schools while stopping Vercel 24-hour quota exhaustion.
7. **Relentless anti-AI-slop visual bar + Doop design-first workflow** (`Dec 3–15`, 47 rejections): Forced cohesive First Bell / Forest & Cream craft and the 3-level drill-down grammar.
8. **360° cross-linked entity profiles + persistent Class Context + `⌘K` search** (`Dec 5–21`, `[114, 166, 496, 701]`): Delivered the 1–2 click navigation goal.
9. **Closed-loop result certification, post-release individual release, midterm CA & parent open tracking** (`Dec 3–13`): Turned static report cards into a measurable school-parent loop.
10. **Hands-on MSI & pilot dogfooding triggering Perf PRs 1–2 and 67-file UX polish** (`Dec 13–15`, `[491, 570, 633]`): Caught live certification failures, dark-mode defects, and route-transition lag.

### Fifteen verified instances where an agent successfully challenged John
1. Per-school feature flags instead of a GitHub-style user UI toggle (`Dec 10`, `[260]`).
2. Surgical 6% Wave 1 test purge (`#385`) instead of John's demanded 50% deletion (`Dec 12–21`, `[434, 692]`).
3. Preserving >₦20,000 two-person discount approval instead of letting proprietors bypass dual-control (`Dec 15`, `[591–593]`).
4. Avoiding a separate fee-plan template subsystem and keeping existing Score Entry UI (`Dec 17`, `[680–681]`).
5. Holding billing emails strictly opt-in until explicit deviation logging (`Dec 12`, `[444–446]`).
6. Optional parent Portal pilot banner with fallback link instead of forced cutover (`Dec 12`, `[440]`).
7. Scoping PostHog error tracking to `pilot` only rather than `preview` (`Dec 21`, `[692–693]`).
8. Adopting cleaner Mode B Option B (`₦10,000 + Paystack fee on top`) (`Dec 9`, `[254]`).
9. Correcting John on later-term tuition service fee copy (`Dec 11`, `[343–345]`).
10. Yielding to squash merges over John's preference for merge commits (`Dec 13`, `[466–467]`).
11. Deferring ambitious website motion to a later experiment (`Dec 6`, `[209]`).
12. Accepting simplified Doop layout over legacy layout (`Dec 10`, `[287]`).
13. Reversing John's viewport whitespace critique after checking reference scale (`Dec 5`, `[147]`).
14. Reversing John's wrong-branch blame (`Dec 4`, `[081–082]`).
15. Correcting John on archived students appearing in prior terms (`Dec 15`, `[614]`).

## 6. Human team attribution and negative verification

- **Repo & PR execution:** 100% executed by John (`Goodness Oluleke-Oke` / `JStaRFilms`, plus 1 commit `b4c720b0` and 2 issues `#287`/`#322` from `wwwchristiancentre-cloud`, verified to be John's secondary MSI laptop account) `[Directly measured]`.
- **Verified Nov 28 kickoff team contributions (prior to John's Dec 3 solo pivot):**
  - **Monjolaoluwa Aminu (Brand & Comms Lead):** Selected the **Forest & Cream** brand palette (`#173731`, `#146D59`, `#D5EC7D`, `#FAF6EB`) during the kickoff (`01:02:19`) and co-suggested parent payment/balance tracking `[Directly measured in kickoff PDF]`.
  - **Odigwe Ifechukwude ("EA", Full-Stack/AI):** Proposed phasing AI agent capabilities behind clean APIs (`02:01:40`, formally adopted), critiqued cluttered UI mockups, and challenged individual student portals `[Directly measured in kickoff PDF]`.
  - **Justina Ominisan (Frontend/Backend):** Co-suggested parent payment/balance tracking and itemized transparency for on-the-fly school bills (`01:13:08`) `[Directly measured in kickoff PDF]`.
  - **Michael Charles Osondu, Johanan, Sharon Alalibo, Nengimote Inala, Olamide Priscilla:** Participated in the Nov 28 kickoff (design/ops/photo/legal scoping); no V2 repository commits or Takomi artifacts exist after the Dec 3 solo pivot `[Directly measured]`.
  - **Vivian Davis (External conference speaker):** Her "Monday morning, proprietor is away" 6-call story framed Kickoff Slides 3–4 and Melo V2's core product narrative.
- **Explicit negative verification (Nifemi):** Searches across all 702 human messages, 306 PRs, 84 issues, 391 Takomi threads, the full git history, and the 79-page kickoff notes returned **0 matches** for Nifemi `[Directly measured]`. (The separate Doop canvas `2zBvf1ypaN`, `"Studio case studies · Nifemi × Melo · Five directions"`, is an external studio case-study exploration with no verified V2 code or product-design artifacts inside Melo V2.)
