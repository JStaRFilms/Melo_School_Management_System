"use client";

import { PlatformRedactable } from "@/StreamPrivacy";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { AlertTriangle, CheckCircle2, HardDrive, Loader2 } from "lucide-react";
import { getErrorMessage } from "@school/shared/toast";
import {
  PlatformSheet,
  SheetFooterButtons,
  sheetPrimaryButton,
  sheetSecondaryButton,
} from "./PlatformSheet";

const CONFIRMATION_PHRASE = "PROVISION FREE TRIAL STORAGE";
const DAY = 86_400_000;

type School = {
  _id: string;
  name: string;
};

type ProvisioningResult =
  | "created"
  | "already_configured"
  | "pool_exhausted"
  | "requires_review";

const resultMessages: Record<ProvisioningResult, string> = {
  created: "The 100 MiB free-trial storage entitlement was created.",
  already_configured: "This school already has the reviewed storage entitlement.",
  pool_exhausted: "The reviewed free-trial storage pool has no capacity left.",
  requires_review: "Existing commercial or storage history requires manual review.",
};

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function FreeTrialStorageModal({
  school,
  onClose,
}: {
  school: School;
  onClose: () => void;
}) {
  const schoolId = school._id as Id<"schools">;
  const storage = useQuery(
    api.functions.platform.index.getSchoolStorageProvisioningState,
    { schoolId },
  );
  const provision = useMutation(
    api.functions.platform.index.provisionSchoolFreeTrialStorage,
  );
  const reconcile = useMutation(
    api.functions.platform.index.reconcileSchoolFreeTrialStorage,
  );
  const [confirmation, setConfirmation] = useState("");
  const [confirmedInventoryKey, setConfirmedInventoryKey] = useState("");
  const [result, setResult] = useState<ProvisioningResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const proposedStart = Math.floor(Date.now() / DAY) * DAY;
  const proposedEnd = storage
    ? proposedStart + storage.proposal.durationDays * DAY
    : proposedStart;
  const reconciliation = storage?.reconciliation ?? null;
  const isReconciliation = storage?.recordState === "requires_review" && reconciliation !== null;
  const confirmationPhrase = isReconciliation ? reconciliation.confirmationPhrase : CONFIRMATION_PHRASE;
  const inventoryKey = isReconciliation
    ? [reconciliation.status, reconciliation.objectCount, reconciliation.referenceCount, reconciliation.activeBytes, reconciliation.trashBytes, reconciliation.tempBytes, ...reconciliation.blockers].join(":")
    : "new-storage";
  const canSubmit =
    storage?.school.status === "active" &&
    (!isReconciliation || reconciliation.status === "ready") &&
    confirmation === confirmationPhrase &&
    confirmedInventoryKey === inventoryKey &&
    !isSubmitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setIsSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const response = isReconciliation
        ? await reconcile({
            schoolId,
            confirmation,
            expected: {
              objectCount: reconciliation.objectCount,
              referenceCount: reconciliation.referenceCount,
              activeBytes: reconciliation.activeBytes,
              trashBytes: reconciliation.trashBytes,
              tempBytes: reconciliation.tempBytes,
            },
          })
        : await provision({ schoolId, confirmation });
      setResult(response.status);
    } catch (caught) {
      setError(getErrorMessage(caught, "Storage provisioning failed."));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PlatformSheet
      labelledBy="free-trial-storage-title"
      title="Free-trial storage"
      subtitle={<PlatformRedactable id={`${school._id}:storage-dialog`} kind="name" value={school.name} />}
      closeLabel="Close storage provisioning"
      dismissDisabled={isSubmitting}
      onClose={onClose}
      maxWidth="lg"
      icon={
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ui-surface-subtle text-ui-accent-fg">
          <HardDrive className="h-5 w-5" />
        </div>
      }
      footer={
        storage === undefined ? null : (
          <SheetFooterButtons>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className={sheetSecondaryButton}
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSubmit}
              className={`${sheetPrimaryButton} bg-ui-accent text-ui-accent-contrast hover:brightness-95`}
            >
              {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <HardDrive className="h-3.5 w-3.5" />}
              {isSubmitting ? "Saving..." : isReconciliation ? "Reconcile and provision" : "Provision storage"}
            </button>
          </SheetFooterButtons>
        )
      }
    >

        {storage === undefined ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-ui-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading storage state...
          </div>
        ) : (
          <div className="space-y-5">
            <section aria-label="Current storage state" className="rounded-xl border border-ui-border bg-ui-surface-subtle p-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-ui-fg-muted">Current state</h3>
                <span className="text-xs font-bold text-ui-fg">
                  {storage.recordState === "not_configured"
                    ? "Not configured"
                    : storage.recordState === "configured"
                      ? "Storage records found"
                      : "Requires review"}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                <dt className="text-ui-fg-muted">School status</dt>
                <dd className="text-right font-semibold capitalize text-ui-fg">{storage.school.status}</dd>
                <dt className="text-ui-fg-muted">Contract</dt>
                <dd className="text-right font-semibold text-ui-fg">
                  {storage.contract ? storage.contract.code.replaceAll("_", " ") : "None"}
                </dd>
                <dt className="text-ui-fg-muted">Cycle</dt>
                <dd className="text-right font-semibold text-ui-fg">
                  {storage.cycle ? `${storage.cycle.code.replaceAll("_", " ")} (${storage.cycle.status})` : "None"}
                </dd>
                <dt className="text-ui-fg-muted">Meter</dt>
                <dd className="text-right font-semibold text-ui-fg">
                  {storage.meter
                    ? `${formatMiB(storage.meter.availableUnits)} available of ${formatMiB(storage.meter.allocatedUnits)}`
                    : "None"}
                </dd>
              </dl>
              {storage.cycle ? (
                <p className="mt-3 border-t border-ui-border pt-3 text-xs text-ui-fg-muted">
                  Current period: {formatDate(storage.cycle.startAt)} to {formatDate(storage.cycle.endAt)} UTC
                </p>
              ) : null}
            </section>

            {isReconciliation ? (
              <section aria-label="Existing storage review" className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-fg" />
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-status-warning-fg">Existing storage review</h3>
                    <p className="mt-1 text-xs text-status-warning-fg">
                      Melo found {reconciliation.objectCount} existing storage object{reconciliation.objectCount === 1 ? "" : "s"} across {reconciliation.referenceCount} reference{reconciliation.referenceCount === 1 ? "" : "s"}. Reconciliation records their measured bytes without changing or deleting files.
                    </p>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <dt className="text-status-warning-fg">Active files</dt><dd className="text-right font-semibold text-status-warning-fg">{formatMiB(reconciliation.activeBytes)}</dd>
                  <dt className="text-status-warning-fg">Trash</dt><dd className="text-right font-semibold text-status-warning-fg">{formatMiB(reconciliation.trashBytes)}</dd>
                  <dt className="text-status-warning-fg">Temporary files</dt><dd className="text-right font-semibold text-status-warning-fg">{formatMiB(reconciliation.tempBytes)}</dd>
                </dl>
                {reconciliation.blockers.length ? (
                  <ul role="alert" className="mt-3 list-disc space-y-1 pl-5 text-xs text-status-error-fg">
                    {reconciliation.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
                  </ul>
                ) : (
                  <p className="mt-3 text-xs font-semibold text-status-success-fg">Inventory checks passed. Review the totals, then confirm below.</p>
                )}
              </section>
            ) : null}

            <section aria-label="Proposed storage allocation" className="rounded-xl border border-ui-border bg-ui-surface-subtle p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-ui-accent-fg">Proposed allocation</h3>
              <p className="mt-2 text-sm font-bold text-ui-fg">
                {formatMiB(storage.proposal.allocatedUnits)} for {storage.proposal.durationDays} days
              </p>
              <p className="mt-1 text-xs text-ui-fg-muted">
                {formatDate(proposedStart)} to {formatDate(proposedEnd)} UTC. Convex sets the final period when you submit.
              </p>
            </section>

            {storage.school.status !== "active" ? (
              <p role="alert" className="flex gap-2 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Only an active school can receive this entitlement.
              </p>
            ) : null}

            <div>
              <label htmlFor="storage-confirmation" className="block text-xs font-bold text-ui-fg">
                Type {confirmationPhrase} to confirm
              </label>
              <input
                id="storage-confirmation"
                value={confirmation}
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  setConfirmedInventoryKey(inventoryKey);
                }}
                autoComplete="off"
                className="mt-2 w-full rounded-xl border border-ui-border px-3 py-2 font-mono text-xs text-ui-fg focus:border-ui-accent-fg focus:outline-none"
              />
            </div>

            {result ? (
              <p role="status" className={`flex gap-2 rounded-xl border p-3 text-xs ${result === "created" || result === "already_configured" ? "border-status-success-border bg-status-success-bg text-status-success-fg" : "border-status-warning-border bg-status-warning-bg text-status-warning-fg"}`}>
                {result === "created" || result === "already_configured" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                {isReconciliation && result === "created"
                  ? "Existing files were measured and the 100 MiB free-trial storage entitlement is active."
                  : resultMessages[result]}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="rounded-xl border border-status-error-border bg-status-error-bg p-3 text-xs text-status-error-fg">
                {error}
              </p>
            ) : null}
          </div>
        )}
    </PlatformSheet>
  );
}
