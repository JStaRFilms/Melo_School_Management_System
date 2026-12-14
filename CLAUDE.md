<!-- convex-ai-start -->
This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read `packages\convex/_generated/ai/guidelines.md` first** for important guidelines on how to correctly use Convex APIs and patterns. The file contains rules that override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running `npx convex ai-files install`.
<!-- convex-ai-end -->

## Melo V2 Instructions

Read and strictly follow [`AGENTS.md`](AGENTS.md) and [`docs/v2/README.md`](docs/v2/README.md) for all Melo V2 rules:
- Use `@school/ui` (`packages/ui`) for shared V2 UI primitives and cross-check all 7 apps before modifying shared contracts.
- Follow widen-only Convex schema rules (`v.optional(...)` on existing tables, `staged: true` indexes on large tables, modular `packages/convex/schema/v2*.ts`).
- Design new high-impact mutations with `preview*` dry-run queries, `idempotencyKey`, and `auditEvents` for Phase 3 Agent Control (`#151`).
- Push back autonomously on rule violations and log explicit human overrides in [`docs/v2/DEVIATIONS.md`](docs/v2/DEVIATIONS.md).
- Run [`.agents/skills/melo-v2-guard/SKILL.md`](.agents/skills/melo-v2-guard/SKILL.md) before opening or approving any PR into `v2`.
- All team skills are permanently bundled under `.agents/skills/`.
