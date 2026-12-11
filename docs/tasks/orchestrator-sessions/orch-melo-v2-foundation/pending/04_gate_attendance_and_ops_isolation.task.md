# Task 04 — Phase 2: Gate Attendance (`/gate`) RBAC Isolation, Break-Glass Reveal & Offline Lease

## 🔧 Agent Setup (DO THIS FIRST)

### Workflow to Follow
- Read `packages/convex/_generated/ai/guidelines.md`, root `AGENTS.md`, and `docs/v2/ARCHITECTURE.md` (§2, §4).
- Depends on Task 02 (route registry & standalone workspace split) and Task 03 (clearance status).
- Branch off `origin/v2` as `feat/v2-gate-attendance`.

### Required Skills (Read from `.agents/skills/`)
| Skill | Why |
| --- | --- |
| `.agents/skills/convex/SKILL.md` | Minimal-projection queries, idempotent arrival ingestion, audit events |
| `.agents/skills/security-audit/SKILL.md` | Verify zero finance data leakage & PIN/password break-glass enforcement |
| `.agents/skills/frontend-ui/SKILL.md` | Mobile-first, high-speed school gate check-in UX |
| `.agents/skills/melo-v2-guard/SKILL.md` | Mandatory pre-PR compliance audit |

---

## Objective
1. **Isolated `/gate` Shell:** Implement `StandaloneRoleWorkspace` inside `apps/admin/app/gate` gated by `gate.scan` capability — zero admin sidebar, zero access to `/admin/dashboard` or billing routes.
2. **Zero-Naira Minimal Projection (`gateRoster`):** Server query returns ONLY `{ studentId, photoUrl, firstName, className, entryStatus: "cleared" | "hold", lastNameRedacted: true, hasEmergencyContact }` — never naira balances or sponsor details.
3. **Quiet Online-Only Break-Glass Reveal:** Place redacted last name & parent contact reveal behind an understated text link / subtle eye icon (never a prominent primary button), enforce **online-only** lookup requiring guard PIN/password re-verification, and write an immutable `auditEvents` log entry on every reveal.
4. **Arrival/Departure + Scoped Offline Lease:** Modular `packages/convex/schema/v2Gate.ts` (`gateEvents`, `attendanceDaily`) keyed by client-generated `clientEventId` + `capturedAt` + `captureMethod: "search" | "qr"`. Scope IndexedDB caches by `(schoolId, branchId, sessionId, deviceId)`, **suppress cached clearance decisions** at 24h lease expiry (12h warning), **purge IndexedDB** on sign-out / branch switch / membership revocation, and recheck current membership + `gate.scan` capability on offline replay. Trigger parent in-app notification on arrival/departure (leaving SMS adapter seam + QR scanner hook ready).

## Acceptance Criteria
- [ ] Security guard login routes straight to `/gate` and cannot query or navigate to any admin/billing route.
- [ ] Network payload of `gateRoster` contains zero amounts, invoice IDs, or sponsor details.
- [ ] Break-glass reveal rejects invalid PIN/password and logs every successful reveal to `auditEvents`.
- [ ] Offline check-in queues in IndexedDB, replays idempotently on reconnect, and enforces the 12–24h sync lease indicator.
- [ ] `melo-v2-guard` and `security-audit` checks pass cleanly.
