# V2 QA fixtures

`seedV2QaFixtures` adds a synthetic two-branch school group to `dev:content-poodle-172` so browser QA can reach V2 workflows that Demo Academy does not cover. It is additive and idempotent. It never resets data, and it never reads, changes or deletes Demo Academy (`demo-school`), any other school, or any account outside `@v2qa.meloschool.test`.

Code: [`v2QaFixtureSeed.ts`](../../packages/convex/functions/academic/v2QaFixtureSeed.ts) (gated action) and [`v2QaFixtureSeedData.ts`](../../packages/convex/functions/academic/v2QaFixtureSeedData.ts) (internal reconcile steps).

## Gate

The action refuses with one generic message unless all of these hold on the deployment:

- `CONVEX_CLOUD_URL` is `https://content-poodle-172.eu-west-1.convex.cloud`.
- `DEMO_SEED_DEPLOYMENT_ENV` is `development`.
- `DEMO_SEED_OPERATOR_TOKEN` and `DEMO_SEED_DEPLOYMENT_IDENTITY` are set and match `operatorToken` and `targetIdentity`.
- `fixturePassword` has at least 12 characters.

It also refuses before changing any credential if a `v2-qa-north-campus` or `v2-qa-south-campus` school exists outside the `v2-qa-group` group, or if a fixture email is linked to another school or a platform admin.

## Run

Deploy the code first through the exact-target procedure in [AgentQa.md](AgentQa.md#backend-updates). Then run the action with the same deployment-scoped key, entering the values at run time:

```sh
npx convex run --env-file <private-profile> functions/academic/v2QaFixtureSeed:seedV2QaFixtures \
  '{"operatorToken":"<operator token>","targetIdentity":"<deployment identity>","fixturePassword":"<fixture password>"}'
```

Keep the operator token and fixture password out of commits, logs, shell history and PR evidence. All five accounts use the fixture password supplied on that run. Rerunning the action resets them to the password you pass and signs out their existing sessions. It does not duplicate records.

The result lists the two school IDs, the account emails and row counts. It never returns a password.

## What it creates

School group `v2-qa-group`, with every module enabled on both branches:

- **V2 QA North Campus** (`v2-qa-north-campus`): session `2026/2027` with First Term (active) and Second Term, grading bands, and the classes `JSS 2 Gold` and `Primary 5 Blue` taking Mathematics and English Language.
- **V2 QA South Campus** (`v2-qa-south-campus`): class `SS 1 Emerald` with student `Kemi Ade`, so switching branches visibly changes the data.

| Account | Access |
| --- | --- |
| `qa-v2-admin@v2qa.meloschool.test` | Group proprietor on both branches, including Agent Control activity. Separate North-only site view, private preview and evidence review grants. No site editing or publishing grant. |
| `qa-v2-gate@v2qa.meloschool.test` | North only: `gate.scan`, `gate.reveal_contact` |
| `qa-v2-ops@v2qa.meloschool.test` | North only: `ops.inventory.manage` |
| `qa-v2-teacher@v2qa.meloschool.test` | North only: Classroom Teacher capabilities; teaches JSS 2 Gold Mathematics |
| `qa-v2-parent@v2qa.meloschool.test` | Family Portal parent of Amara Obi (JSS 2 Gold) and Tunde Obi (Primary 5 Blue) |

North Campus records for First Term:

| Student | Scores | Report | Fees and Gate |
| --- | --- | --- | --- |
| Amara Obi | Complete | Certified and released (partial wave 1) | Paid in full: Cleared |
| Chidi Eze | Complete | Certified, ready to release | Half paid: Hold |
| Zainab Musa | No English Language score | Blocked | Unpaid: Hold |
| Tunde Obi | None | None | No invoice: Cleared |

For Historical Report Recovery (#142), open North Campus, `2025/2026`, Third Term, and `Primary 5 Blue`. The term closed on 24 July 2026. Tunde Obi has Mathematics and English Language scores, but no saved grading policy, confirmed historical enrollment, or certified or published report. The review should ask for the grading rules and enrollment evidence.

For Parent Setup Emails (#149), the North Campus preview should list one recipient: Nneka Eze (`qa-v2-uninvited@v2qa.meloschool.test`), linked to Chidi Eze through Eze Family. She has no sign-in credentials and the seed sends no invitation. Chiamaka Obi stays excluded because her portal account is active. Use the preview only unless a test mail sink is explicitly authorized.

North Campus also has a private website draft with no publication or domain. In Admin, open School settings → Website as the North Campus admin to preview the draft and open the school name for review. Switch to South Campus to check the access denial.

In the parent Portal, switch between Amara's released First Term and Second Term reports for 2026/2027. Under Payment history, the synthetic Paystack receipt shows ₦35,500 paid, a ₦500 portal service fee, and ₦35,000 applied to school fees. No money moved, no gateway was called, and online checkout stays disabled.

The seed also creates a 100% fee clearance milestone, a JSS 2 Gold fee plan with three issued invoices and manual payment receipts, a pending purchase log for `/ops`, the active JSS 2 learning topic "Fractions and Ratios", a revoked Agent Control credential with one pending change set and its activity entries, and a generated portrait for every student.

The Agent Control credential cannot authenticate. Its change set exists only so the Change Sets, Tokens and Activity tabs have data. Don't approve it.

## Verify

```sh
python3 scripts/heavy-work.py -- pnpm --filter @school/convex exec vitest run \
  functions/academic/__tests__/v2QaFixtureSeed.integration.test.ts --pool=forks --poolOptions.forks.singleFork
```

The suite covers the gate, Demo Academy non-interference, idempotent reruns, capability isolation per account, Gate statuses and portraits, mixed release readiness, historical recovery blockers, parent setup email eligibility, parent report and payment visibility across both current-session terms, private website access, and branch switching.
