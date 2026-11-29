# Melo V2 — Autonomous Pushback & Deviation Log

This file is the auditable record of **deliberate human overrides** that depart from the locked Melo V2 Architecture, Admin IA Contract, Privacy Rules, or Engineering Standards.

## Protocol (Mandatory for All Agents Across All Phases)

1. **Challenge First (Autonomous Pushback):** Whenever a teammate or prompt requests a design, schema, UX, or security choice that contradicts `AGENTS.md`, `docs/v2/ARCHITECTURE.md`, or `docs/v2/ADMIN_IA_CONTRACT.md` (for example: putting a bright primary button on Gate break-glass contact reveal, duplicating a shared component inside one app, bypassing the ledger writer, or adding a required field to an existing Convex table):
   - **STOP and push back clearly.** Cite the specific V2 rule and explain the concrete risk (security, balance drift, mobile regression, Preview deploy breakage, etc.).
   - Offer a compliant alternative.
2. **Respect Final Human Decision — But Document It:** If the human explicitly confirms they still want the override:
   - Implement it as cleanly and safely as possible, **AND**
   - Append a structured `DEV-XXX` entry to the log below (and mention the `DEV-XXX` ID in the PR description).
3. **Auditability:** Leadership (John) can dispatch an auditing agent at any time to read this file and evaluate every departure from the original V2 plan — deciding whether to promote a good deviation into the permanent architecture or revert a risky one.

---

## Deviation Entry Template

```markdown
### DEV-XXX — Short Title
- **Date:** YYYY-MM-DD
- **Branch / PR:** `feat/v2-...` / `#...`
- **Requested By:** <Name>
- **Rule Overridden:** <Exact doc + section, e.g. `docs/v2/ARCHITECTURE.md §4 (Gate Break-Glass)`>
- **Agent Pushback Raised:** <1–2 sentences summarizing the risk the agent flagged>
- **Human Decision & Rationale:** <Why the human chose to proceed anyway>
- **Affected Files:** <paths>
- **Reversibility / Follow-Up:** <How to undo or revisit later>
- **Audit Status:** `Pending Review` | `Adopted into V2 Spec` | `Reverted`
```

---

## Active Log

*(No deviations recorded yet — clean `v2-foundation-v0` baseline.)*
