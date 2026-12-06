# Convex I/O release evidence

The production PR targets `master`. The chart was measured on the earlier branch based on `2b941c68`; the optimization code and tests were carried over unchanged to `origin/master` at `da77cf3d`. This change adds no indexes and leaves the current class-release scheduling, revocation, and report checks alone. Individual release remains separate in PR #194.

![Before-and-after charts of Portal reads, Platform assignment, and published Sites pages](./convex-io-preview-evidence.png)

| Synthetic workload | Former path | Candidate |
| --- | ---: | ---: |
| Five idle minute ticks on Portal Dashboard or Notifications | 387,580 read bytes | 12,125 read bytes |
| Five idle minute ticks on Portal Report Cards or Results | 387,580 read bytes | No timer-driven reads |
| Portal shell and the former navbar workspace subscription | 63,465 read bytes | 1,949 read bytes |
| Platform admin assignment with 20 schools | 22 returned documents | 3 returned documents |
| Published Sites page and approval checks | 36 returned documents | 21 returned documents |

The Portal fixture used `convex-test` transaction metrics and six released report periods. It compared the legacy timed workspace query with the independent event query on the same fixtures, including authorization and notification preferences. Report data and history matched at all five ticks. Platform and Sites instrument query results: those figures count returned documents, not billed bytes. This is local evidence, not a production savings estimate.

Other changes remove the clock from Apply's branding header, reuse the authorized Admin and Teacher workspace name, skip identical score rewrites, and leave the publication timestamps of already-published Sites assets unchanged.

The candidate passed 209 focused Convex tests, including a local Chromium journey for Sites publication, private draft isolation, and suspension using `convex-test` and mocked provider responses. The Portal, Teacher, Apply, and Platform app suites passed. The final Portal integration rerun passed all 24 cases, including withdrawn-student event gating. The isolated QA dry run showed that this candidate would remove 17 v2 finance indexes, so nothing was deployed there. The Chromium test used a local synthetic backend; it does not establish production acceptance.

The old class-readiness benchmark does not measure the current implementation. Rebaseline on the current release code and review its evidence and drift checks before proposing an index change. Do not stage or activate the two experimental indexes as part of this PR.
