# Agent QA incident & milestone archive

Archived historical record of the 2026-09-29 deployment-target incident and the initial QA runner milestones. For active commands and procedures, see [AgentQa.md](AgentQa.md) and [AgentQaAuthority.md](AgentQaAuthority.md).

## 2026-09-29 deployment-target incident

- **What happened:** While updating the isolated QA backend (`dev:content-poodle-172`), `convex dev --once --env-file <isolated-profile>` in Convex CLI 1.34.1 resolved a project-scoped `CONVEX_DEPLOYMENT` selector to the user's normal development deployment (`dev:scrupulous-chinchilla-25`) and pushed current committed backend code/schema there (adding `knowledgeTopics.by_school_and_subject_and_status`). No seed, reset, purge, migration, or production deployment was run.
- **Root cause:** `CONVEX_DEPLOYMENT` selects a project and can fall back to the default development deployment; the CLI login token is also broad across dev deployments.
- **Corrective guardrail:** `scripts/qa/deployment-target.mjs` now requires a single-line, deployment-specific `CONVEX_DEPLOY_KEY=dev:content-poodle-172|<key>` profile and proves scope via `attestDeploymentCredential` (must return `200` on `content-poodle-172` and `401`/`403` on `scrupulous-chinchilla-25`) before any push, followed by key revocation verified by denial.
- **Unreconstructed delta:** Because no pre-incident normal-dev function snapshot existed, the full prior-versus-current delta on normal dev was not reconstructed; subsequent isolated pushes confirmed normal-dev code/config/schema fingerprints stayed unchanged during maintenance windows.

## Archived milestone verification summary

- **Milestone 1 (2026-09-29–30 — Template editor & isolated harness):** Verified isolated target inspection (`Demo Academy`: 36 students, 3 classes, 36 invoices, 756 assessments), Admin sign-in, desktop/mobile layout checks (catching a 1488px overflow fix), and 12/12 inactive template lifecycle checks (`qa-1790729185913-14efb098`).
- **Milestone 2 (Role journeys, exploration & `verify-melo` skill):** Verified 16/16 Admin/Teacher/Parent role journeys (`qa-1790737801764-e3be3c8d`), exploratory module execution (`qa-1790737872119-0f62ad30`), and staged-index activation checking Convex's implicit `_creationTime` suffix.
- **Milestone 3 (Complete school grading/release lifecycle):** Verified 47 browser criteria + 2 post-run cohort/calendar preservation checks (`qa-1790984407360-e51d3690`, baseline digest `a16c74d544d0fffe471402ddee0a8e690c7ba9d1c2b6852a1246f2dc8d67f7f6`), including Teacher draft entry (`83/A`), withheld Parent privacy pre-release, Admin certification + class release, frozen issued copy after Teacher edit (`63/B`), UI calendar restoration, and responsive mobile A4 preview scaling.
- **PR Evidence (`v2`):** Added Cloudflare R2 (`melo-pr-evidence` → `files.jstarstudios.com`) publication via Infisical `/qa`, later extended with post-auth click-ripple GIF conversion, single-command auto-lifecycle runs, `qa:check`, 5xx failure detection, and idempotent PR comment upserts.
