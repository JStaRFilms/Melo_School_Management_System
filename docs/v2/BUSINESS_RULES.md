# Business rules index

This index points to existing contracts. It does not set new fee, sponsor or approval policies. When code, docs and a proposed rule disagree, link the mismatch in the task and get a decision before wiring it into a workflow.

| Domain | Confirmed boundary and authoritative reference |
| --- | --- |
| Finance | Use integer kobo, immutable posted receipts, compensating reversals and atomic, scoped idempotency. See [billing foundation](../features/BillingAndPaymentsFoundation.md) and [split billing/receivables](../features/MeloSplitBillingAndReceivables.md). Check sponsor allocation, branch scope and current approval policy before changing them. |
| Academic records | Preserve period and lifecycle history and respect publication visibility. See [academic editing controls](../features/AdminAcademicEditingControls.md), [enrollment](../features/AdminAcademicSetupEnrollment.md) and [archived result scope](../features/ReportCardArchivedStudentRosterAudit.md). |
| Gate and operations | Access comes from canonical membership and capabilities; Gate never sees balances or sponsors. See [engineering contracts](ENGINEERING_CONTRACTS.md) and [Gate attendance](../features/GateAttendanceV2.md). |
| Tenant UI | Use the canonical route registry and tenant theme derivation. Static Sites configuration is published explicitly. See [Admin IA](ADMIN_IA_CONTRACT.md) and [engineering contracts](ENGINEERING_CONTRACTS.md). |

For an unsettled change, record the case, expected behavior, decision owner and decision link in the task. Use the [scenario checklist](templates/scenarios.md) only for relevant paths.
