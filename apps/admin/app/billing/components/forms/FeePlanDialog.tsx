import { useEffect, useRef, useState, type ComponentProps } from "react";
import { WorkspaceDialog, workspaceControlClass, workspaceDangerTextClass } from "@school/ui";
import { FeePlanForm } from "./FeePlanForm";

type Props = Omit<ComponentProps<typeof FeePlanForm>, "discardAction" | "confirmingDiscard"> & {
  dirty: boolean;
  onClose: () => void;
  onDiscard: () => Promise<void>;
};

export function FeePlanDialog({ dirty, onClose, onDiscard, busy, isCopy, ...form }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const discardButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => { if (confirming) keepEditing.current?.focus(); }, [confirming]);

  function confirmDiscard() {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirming(true);
  }
  function cancelDiscard() {
    setConfirming(false);
    setDiscardFailed(false);
    const previous = trigger.current;
    requestAnimationFrame(() => {
      if (previous?.isConnected && previous !== document.body && !previous.matches(":disabled")) previous.focus();
      else discardButton.current?.focus();
    });
  }
  async function discard() {
    setDiscarding(true);
    setDiscardFailed(false);
    try {
      await onDiscard();
      onClose();
    } catch {
      setDiscardFailed(true);
    } finally {
      setDiscarding(false);
    }
  }

  return <WorkspaceDialog title={isCopy ? "Duplicate fee plan" : "New fee plan"} placement="directory" scrollBody
    description={isCopy ? "Copies aren’t saved automatically. Saving this plan does not issue invoices." : "Saving this plan does not issue invoices."}
    closeDisabled={busy || discarding} onClose={onClose}
    beforeClose={async () => {
      if (confirming) { cancelDiscard(); return false; }
      if (!dirty) return true;
      confirmDiscard();
      return false;
    }}>
    <FeePlanForm {...form} isCopy={isCopy} busy={busy || discarding} confirmingDiscard={confirming}
      discardAction={confirming ? <section aria-label="Discard this draft?" className="w-full space-y-2">
        <p className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-2 text-sm text-status-warning-fg">
          <strong>Discard this draft?</strong> You’ll lose the edits in this draft.
        </p>
        {discardFailed && <p role="alert" className="text-xs">The draft wasn’t discarded. Check your connection and try again.</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button ref={keepEditing} type="button" className={workspaceControlClass} disabled={discarding} onClick={cancelDiscard}>Keep editing</button>
          <button type="button" className={workspaceDangerTextClass} disabled={discarding} onClick={() => void discard()}>{discarding ? "Discarding…" : "Discard changes"}</button>
        </div>
      </section> : <button ref={discardButton} type="button" className={workspaceDangerTextClass} disabled={busy}
        onClick={() => dirty ? confirmDiscard() : onClose()}>Discard draft</button>} />
  </WorkspaceDialog>;
}
