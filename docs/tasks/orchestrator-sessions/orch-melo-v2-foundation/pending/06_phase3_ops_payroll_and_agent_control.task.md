# Task 06 — Phase 3: Monday Morning Ops Pack, Payroll Ledger & Agent Control MCP (`#151`)

## 🔧 Agent Setup (DO THIS FIRST)

### Workflow to Follow
- Read `packages/convex/_generated/ai/guidelines.md`, root `AGENTS.md`, `docs/v2/ARCHITECTURE.md` (§5), and GitHub Issue `#151`.
- Branch off `origin/v2` as `feat/v2-ops-payroll-and-agent-mcp`.

### Required Skills (Read from `.agents/skills/`)
| Skill | Why |
| --- | --- |
| `.agents/skills/convex/SKILL.md` | Scoped HTTP/MCP endpoints, audit trails, scheduled jobs |
| `.agents/skills/security-audit/SKILL.md` | Token scoping, RBAC enforcement, approval safety |
| `.agents/skills/melo-v2-guard/SKILL.md` | Mandatory pre-PR compliance audit |

---

## Objective
1. **Monday Morning Ops Pack:**
   - Teacher absence & class cover allocation + timetable/calendar management (with `preview*` impact check before modifying slots).
   - Maintenance & utility vendor directory + work-order history (e.g., generator technician log).
   - Safeguarding / bullying incident reporting with explicit owner, escalation chain, and private audit trail.
2. **Staff & Bus Driver Payroll Ledger:** Structured payroll obligations, approval workflow, and expense ledger feeding OpEx (live disbursement adapter gated behind Olamide's legal/compliance review).
3. **Agent Control (`#151`) & External MCP:** Expose a scoped, per-school/per-role authenticated MCP/HTTP layer over V2's `preview*` dry-run queries, `approvalRequests`, and idempotent reversible mutations so external coding agents (Codex/Takomi/Claude) and an in-app operator can safely batch-manage school ops.

## Acceptance Criteria
- [ ] Every Phase 3 mutation exposes a `preview*` dry-run check and reversible/compensating path.
- [ ] External MCP/API tokens are strictly school- and capability-scoped with immutable audit logging on every call.
- [ ] Payroll ledger reconciles cleanly with OpEx without touching live payout APIs until explicitly enabled.
- [ ] `melo-v2-guard` and `security-audit` pass cleanly.
