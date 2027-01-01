import { useState } from "react";
import { Plus } from "lucide-react";
import { WorkspaceDetail, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { BillingSort } from "./BillingRecordList";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { feeCategoryOptions, formatMoney } from "../utils";
import type { BillingDashboardData, FeePlanSortKey, SortDirection } from "../types";

interface FeePlanListProps {
  plans: BillingDashboardData["feePlans"];
  classNameById: Map<string, string>;
  sortKey: FeePlanSortKey;
  sortDirection: SortDirection;
  onSortChange: (key: FeePlanSortKey) => void;
  onNewPlan?: () => void;
  hasUnfinishedDraft?: boolean;
  onDuplicatePlan?: (planId: string) => boolean;
  duplicateBlockReason?: string;
  onApplyPlan?: (planId: string) => void;
  onBillStudent?: (planId: string) => void;
  onArchivePlan?: (planId: string) => Promise<boolean>;
  onRestorePlan?: (planId: string) => Promise<boolean>;
  onDeletePlan?: (planId: string, expectedName: string) => Promise<boolean>;
  applications?: BillingDashboardData["applications"];
  onReviewBatch?: (applicationId: string) => void;
}

type FeePlan = BillingDashboardData["feePlans"][number];
type LifecycleAction = "archive" | "restore" | "delete";

const sortOptions = [["date", "Date"], ["name", "Name"], ["amount", "Amount"], ["status", "Status"]] as const;

export function FeePlanList({
  plans,
  classNameById,
  sortKey,
  sortDirection,
  onSortChange,
  onNewPlan,
  hasUnfinishedDraft,
  onDuplicatePlan,
  duplicateBlockReason,
  onApplyPlan,
  onBillStudent,
  onArchivePlan,
  onRestorePlan,
  onDeletePlan,
  applications = [],
  onReviewBatch,
}: FeePlanListProps) {
  const [selectedPlan, setSelectedPlan] = useState<FeePlan | null>(null);
  const [view, setView] = useState<"active" | "archived">("active");
  const [pendingAction, setPendingAction] = useState<{ action: LifecycleAction; plan: FeePlan } | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const visiblePlans = plans.filter(plan => view === "active" ? plan.isActive : !plan.isActive);
  const targetClasses = (plan: FeePlan) => plan.targetClassIds.length ? plan.targetClassIds.map(id => classNameById.get(id) ?? "Class").join(", ") : "All classes";
  const total = (plan: FeePlan, includeOptional: boolean) => formatMoney(plan.lineItems.reduce(
    (sum, line) => sum + (includeOptional || !line.isOptional ? line.amount : 0), 0,
  ), plan.currency);
  const archivedCount = plans.filter((plan) => !plan.isActive).length;

  const closeAction = () => {
    if (actionPending) return;
    setPendingAction(null);
  };

  const confirmAction = async () => {
    if (!pendingAction) return;
    setActionPending(true);
    const { action, plan } = pendingAction;
    let succeeded = false;
    try {
      if (action === "archive" && onArchivePlan) succeeded = await onArchivePlan(plan._id);
      if (action === "restore" && onRestorePlan) succeeded = await onRestorePlan(plan._id);
      if (action === "delete" && onDeletePlan) succeeded = await onDeletePlan(plan._id, plan.name);
      if (succeeded) {
        setSelectedPlan(null);
        setPendingAction(null);
      }
    } finally {
      setActionPending(false);
    }
  };

  const actionCopy = pendingAction ? {
    archive: {
      title: "Stop future billing from this plan?",
      description: "The plan will stop generating invoices and move to the archived view. Existing invoices and payments stay unchanged.",
      label: "Stop future billing",
      variant: "warning" as const,
    },
    restore: {
      title: "Restore this fee plan?",
      description: "The plan will return to the active list and can generate new invoices again.",
      label: "Restore plan",
      variant: "emerald" as const,
    },
    delete: {
      title: "Permanently delete this fee plan?",
      description: `Delete ${pendingAction.plan.name}. This is allowed only because it has no application runs or invoices. This action cannot be undone.`,
      label: "Delete permanently",
      variant: "danger" as const,
    },
  }[pendingAction.action] : null;

  return (
    <>
      <WorkspacePanel compact title="Fee plans" description="Use a fee plan to bill one student or a whole class.">
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-ui-border px-3.5 py-1.5">
          <div className="flex flex-wrap gap-1">
            <button type="button" aria-pressed={view === "active"} className={view === "active" ? workspacePrimaryClass : workspaceControlClass} onClick={() => setView("active")}>Active</button>
            <button type="button" aria-pressed={view === "archived"} className={view === "archived" ? workspacePrimaryClass : workspaceControlClass} onClick={() => setView("archived")}>Archived{archivedCount ? ` (${archivedCount})` : ""}</button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <BillingSort options={sortOptions} sortKey={sortKey} direction={sortDirection} onChange={onSortChange} />
            {onNewPlan && <button type="button" className={workspacePrimaryClass} aria-haspopup="dialog" onClick={onNewPlan}>
              {!hasUnfinishedDraft && <Plus aria-hidden="true" className="size-3.5" />}{hasUnfinishedDraft ? "Continue draft" : "New fee plan"}
            </button>}
          </div>
        </div>
        {visiblePlans.length ? <ul className="divide-y divide-ui-border">
          {visiblePlans.map(plan => <li key={plan._id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold [overflow-wrap:anywhere]">{plan.name}</h3>
              <p className="text-[11px] text-ui-fg-muted [overflow-wrap:anywhere]">{plan.isActive ? "Active" : "Archived"} · {targetClasses(plan)} · {total(plan, false)} required{plan.lineItems.some(item => item.isOptional) ? " · Optional fees available" : ""}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setSelectedPlan(plan)}>Details</button>
              {plan.isActive && onBillStudent && <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => onBillStudent(plan._id)}>Bill one student</button>}
              {plan.isActive && onApplyPlan && <button type="button" className={workspacePrimaryClass} onClick={() => onApplyPlan(plan._id)}>Bulk invoice a class</button>}
            </div>
          </li>)}
        </ul> : <p className="p-3.5 text-sm text-ui-fg-muted">No {view} fee plans.</p>}
      </WorkspacePanel>

      {onReviewBatch && applications.length > 0 && <WorkspacePanel compact title="Recent issuance batches"
        description="Cancel unpaid bills from one batch without stopping its fee plan.">
        <ul className="divide-y divide-ui-border">
          {applications.map(({ application, feePlanName, className, termName, sessionName }) => <li key={application._id}
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <div><h3 className="text-sm font-extrabold">{feePlanName}</h3>
              <p className="text-xs text-ui-fg-muted">{className} · {termName} · {sessionName} · {new Date(application.createdAt).toLocaleDateString("en-NG")} · {application.createdInvoiceCount} bills issued</p></div>
            <button type="button" className={workspaceControlClass} onClick={() => onReviewBatch(application._id)}>Review batch cancellation</button>
          </li>)}
        </ul>
      </WorkspacePanel>}

      {selectedPlan && !pendingAction && <WorkspaceDialog title="Fee plan details" description={selectedPlan.name} placement="right" wide onClose={() => setSelectedPlan(null)}>
        <div className="grid gap-3">
          <WorkspaceDetail title={selectedPlan.name} description={selectedPlan.description ?? undefined} rows={[
            ["Status", selectedPlan.isActive ? "Active" : "Archived"], ["Applies to", targetClasses(selectedPlan)],
            ["Suggested schedule", selectedPlan.installmentPolicy.enabled ? `${selectedPlan.installmentPolicy.installmentCount} instalments` : "None"],
            ["Invoices issued", selectedPlan.usage.invoiceCount],
            ["Paid or partly paid", selectedPlan.usage.blockedPaidInvoiceCount],
          ]} />
          <WorkspaceDetail title="Fee breakdown" rows={[
            ...selectedPlan.lineItems.map<[string, string]>(item => {
              const category = feeCategoryOptions.find(([value]) => value === item.category)?.[1] ?? "Other";
              return [`${item.label} · ${category}${item.isOptional ? " (optional)" : ""}`, formatMoney(item.amount, selectedPlan.currency)];
            }),
            ["Required fees", total(selectedPlan, false)], ["Total including optional fees", total(selectedPlan, true)],
          ]} />
          {onDuplicatePlan && duplicateBlockReason && <p className="text-xs text-ui-fg-muted">{duplicateBlockReason}</p>}
          <div className="flex flex-wrap gap-2">
            {onDuplicatePlan && <button type="button" className={workspaceControlClass} aria-haspopup="dialog" disabled={Boolean(duplicateBlockReason)}
              onClick={() => { if (onDuplicatePlan(selectedPlan._id)) setSelectedPlan(null); }}>Duplicate</button>}
            {selectedPlan.isActive && onArchivePlan && <button type="button" className={workspaceControlClass} onClick={() => setPendingAction({ action: "archive", plan: selectedPlan })}>Stop future billing</button>}
            {!selectedPlan.isActive && onRestorePlan && <button type="button" className={workspaceControlClass} onClick={() => setPendingAction({ action: "restore", plan: selectedPlan })}>Restore</button>}
            {selectedPlan.usage.canDelete && onDeletePlan && <button type="button" className={workspaceControlClass} onClick={() => setPendingAction({ action: "delete", plan: selectedPlan })}>Delete</button>}
          </div>
        </div>
      </WorkspaceDialog>}

      <ConfirmationModal
        isOpen={Boolean(pendingAction && actionCopy)}
        onClose={closeAction}
        onConfirm={() => void confirmAction()}
        title={actionCopy?.title ?? "Confirm fee-plan action"}
        description={actionCopy?.description ?? "Review this fee-plan action before continuing."}
        confirmLabel={actionCopy?.label}
        confirmVariant={actionCopy?.variant}
        isLoading={actionPending}
      />
    </>
  );
}

