import { Layers, Plus, Sparkles, Trash2 } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { DraftStatus } from "@school/shared/drafts";
import { feePlanValidation } from "../../fee-plan-validation";
import type { BillingDashboardData, ClassOption, FeePlanDraft } from "../../types";
import { availableFeePlanName, createDraftLineItem, feeCategoryOptions, feePlanNameLimit, formatMoney, normalizedFeePlanName } from "../../utils";
import { BankAccountSelection } from "../BankAccountSelection";

interface FeePlanFormProps {
  draft: FeePlanDraft;
  onChange: (draft: FeePlanDraft) => void;
  onSubmit: (event: FormEvent) => void;
  classes?: ClassOption[];
  plans?: BillingDashboardData["feePlans"];
  isCopy?: boolean;
  draftStatus?: DraftStatus;
  busy?: boolean;
  saveBlocked?: string;
  saveError?: string;
  discardAction?: ReactNode;
  recoveryAction?: ReactNode;
  confirmingDiscard?: boolean;
}

type ClassScope = "" | "all" | "one" | "selected";
const labelClass = "grid gap-1 text-xs font-extrabold text-ui-fg";
const sectionClass = "min-w-0 space-y-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 sm:p-4";
const checkClass = "inline-flex min-h-11 items-center gap-2 text-sm font-semibold [overflow-wrap:anywhere] [&_input]:size-4 [&_input]:shrink-0 [&_input]:accent-ui-accent";
const presets = [
  { label: "Tuition", category: "tuition" },
  { label: "Development Levy", category: "other" },
  { label: "Uniform", category: "other", isOptional: true },
  { label: "Bus Service", category: "transport", isOptional: true },
  { label: "PTA Levy", category: "other" },
] as const;

export function FeePlanForm({ draft, onChange, onSubmit, classes, plans = [], isCopy, draftStatus, busy,
  saveBlocked, saveError, discardAction, recoveryAction, confirmingDiscard }: FeePlanFormProps) {
  const [scope, setScope] = useState<ClassScope>(() => draft.targetClassIds.length > 1 ? "selected" : draft.targetClassIds.length === 1 ? "one" : isCopy ? "" : "all");
  const [validationError, setValidationError] = useState<string>();
  const nameHintId = useId();
  const classHintId = useId();

  const nameEdited = useRef(Boolean(draft.name) || isCopy === true);

  function update(patch: Partial<FeePlanDraft>, nextScope = scope) {
    setValidationError(undefined);
    if (patch.name !== undefined) nameEdited.current = true;
    const next = { ...draft, ...patch };
    if (!nameEdited.current && next.billingMode !== "manual_extra") {
      const names = next.targetClassIds.flatMap(id => classes?.find(option => option._id === id)?.name.trim() || []);
      const suggestion = nextScope === "all" ? "School-wide fees" : names.length === 0 ? ""
        : names.length === 1 ? `${names[0]} fees` : `${names[0]} + ${names.length - 1} ${names.length === 2 ? "class" : "classes"} fees`;
      next.name = suggestion ? availableFeePlanName(suggestion, plans.map(plan => plan.name)) : "";
    }
    onChange(next);
  }
  function updateItem(index: number, patch: Partial<FeePlanDraft["lineItems"][number]>) {
    update({ lineItems: draft.lineItems.map((item, i) => i === index ? { ...item, ...patch } : item) });
  }
  function changeScope(next: ClassScope) {
    setScope(next);
    update({ targetClassIds: next === "all" ? [] : next === "one" ? draft.targetClassIds.slice(0, 1) : draft.targetClassIds }, next);
  }

  const options = classes ?? [];
  const unavailable = classes ? draft.targetClassIds.filter(id => !options.some(option => option._id === id)) : [];
  const nameConflict = draft.name.trim() !== "" && plans.some(plan => plan.isActive && normalizedFeePlanName(plan.name) === normalizedFeePlanName(draft.name));
  const total = (optional: boolean) => draft.lineItems.reduce((sum, item) => sum + (Boolean(item.isOptional) === optional ? (Number(item.amount) || 0) : 0), 0);
  const hasOptionalFees = draft.lineItems.some(item => item.isOptional);
  const classError = draft.billingMode !== "manual_extra" && (scope === "" || (scope !== "all" && !draft.targetClassIds.length))
    ? "Choose which classes can use this plan."
    : unavailable.length ? "Remove unavailable classes before saving." : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || saveBlocked || confirmingDiscard) return;
    const issue = classError ?? feePlanValidation(draft);
    if (issue) { setValidationError(issue); return; }
    onSubmit(event);
  }

  return (
    <form onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy || confirmingDiscard} className="min-w-0 space-y-3 pb-3">
        <label className={labelClass}>
          Plan name
          <input value={draft.name} onChange={event => update({ name: event.target.value })} maxLength={feePlanNameLimit}
            className={workspaceInputClass} placeholder="e.g. Primary 1 tuition" aria-describedby={nameConflict ? nameHintId : undefined} required />
        </label>
        {nameConflict && <p id={nameHintId} role="status" className="text-xs text-ui-fg-muted">An active plan already uses this name. Choose a different name so staff can tell them apart.</p>}
        <BankAccountSelection value={draft.bankAccountId ?? ""} onChange={bankAccountId => update({ bankAccountId })} currency={draft.currency} label="Bank transfer account" />

        {draft.billingMode === "manual_extra" ? <p className="text-sm text-ui-fg-muted">This plan is for individual charges and does not target classes.</p> : (
          <fieldset className={sectionClass}>
            <legend className="px-1 text-sm font-extrabold"><span className="flex items-center gap-1.5"><Layers aria-hidden="true" className="size-4 text-ui-accent-fg" />Target classes</span></legend>
            <label className={labelClass}>Applies to
              <select className={workspaceInputClass} value={scope} onChange={event => {
                const next = event.target.value;
                if (next === "all" || next === "one" || next === "selected") changeScope(next);
              }} aria-describedby={classHintId}>
                {scope === "" && <option value="" disabled>Choose class scope</option>}
                <option value="all">All classes (universal template)</option>
                <option value="one">One class</option>
                <option value="selected">Selected classes</option>
              </select>
            </label>
            {scope === "one" && <label className={labelClass}>Target class
              <select className={workspaceInputClass} value={draft.targetClassIds[0] ?? ""} disabled={!classes}
                onChange={event => update({ targetClassIds: event.target.value ? [event.target.value] : [] })}>
                <option value="" disabled>Choose a class</option>
                {unavailable.map(id => <option key={id} value={id} disabled>Unavailable class</option>)}
                {options.map(option => <option key={option._id} value={option._id}>{option.name}</option>)}
              </select>
            </label>}
            {scope === "selected" && <>
              <div className="flex flex-wrap gap-1.5">
                {([["Add junior classes", /JSS|JS|Junior/i], ["Add senior classes", /SSS|SS|Senior/i], ["Add primary classes", /Primary|Basic|Pri/i]] as const).map(([label, pattern]) => {
                  const ids = options.filter(option => pattern.test(option.name)).map(option => option._id);
                  return ids.length > 0 && <button key={label} type="button" className={workspaceControlClass}
                    onClick={() => update({ targetClassIds: [...new Set([...draft.targetClassIds, ...ids])] })}>{label}</button>;
                })}
                <button type="button" className={workspaceControlClass} onClick={() => changeScope("all")}>Use all classes</button>
              </div>
              <div className="grid grid-cols-2 gap-x-3">
                {[...options, ...unavailable.map(id => ({ _id: id, name: "Unavailable class" }))].map(option => <label key={option._id} className={checkClass}>
                  <input type="checkbox" checked={draft.targetClassIds.includes(option._id)}
                    disabled={draft.targetClassIds.length === 1 && draft.targetClassIds[0] === option._id} aria-describedby={classHintId}
                    onChange={event => update({ targetClassIds: event.target.checked
                    ? [...draft.targetClassIds, option._id] : draft.targetClassIds.filter(id => id !== option._id) })} />
                  {option.name}
                </label>)}
              </div>
            </>}
            <p id={classHintId} className="text-xs text-ui-fg-muted">{scope === "all" ? "Available for use with any class in this school." : scope === "" ? "Choose the classes for this copy." : !classes
              ? "Loading classes…" : options.length === 0 ? "No active classes found." : scope === "selected" && draft.targetClassIds.length === 1
                ? "1 selected. Choose All classes to clear the selection." : `${draft.targetClassIds.length} selected`}</p>
          </fieldset>
        )}

        <fieldset className={sectionClass}>
          <legend className="px-1 text-sm font-extrabold">How families can pay</legend>
          <label className={labelClass}>Online payment options
            <select className={workspaceInputClass} value={draft.allowPartialPayments === undefined ? "" : draft.allowPartialPayments ? "partial" : "full"}
              onChange={event => update({ allowPartialPayments: event.target.value === "partial" })}>
              {draft.allowPartialPayments === undefined && <option value="" disabled>Choose a payment option</option>}
              <option value="partial">Allow part payments</option><option value="full">Full payment only</option>
            </select>
          </label>
          {draft.allowPartialPayments && <>
            <label className={labelClass}>First part-payment minimum (optional, {draft.currency})
              <input className={workspaceInputClass} type="number" inputMode="decimal" min="0.01" step="0.01" value={draft.firstPaymentMinimum}
                onChange={event => update({ firstPaymentMinimum: event.target.value })} />
            </label>
            <p className="text-xs text-ui-fg-muted">Checkout uses the higher of this amount and its own minimum. Families can still pay the full remaining balance.</p>
          </>}
          <label className={checkClass}>
            <input type="checkbox" checked={draft.installmentEnabled} onChange={event => {
              const enabled = event.target.checked;
              update({ installmentEnabled: enabled, ...(enabled ? {
                installmentCount: Number(draft.installmentCount) >= 2 ? draft.installmentCount : "2",
                intervalDays: Number(draft.intervalDays) >= 1 ? draft.intervalDays : "30",
              } : {}) });
            }} />
            Show a suggested instalment schedule
          </label>
          {draft.installmentEnabled && <>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className={labelClass}>Number of payments
                <select className={workspaceInputClass} value={draft.installmentCount} onChange={event => update({ installmentCount: event.target.value })}>
                  {Array.from(new Set(["2", "3", "4", draft.installmentCount])).map(count => <option key={count} value={count}>{count}</option>)}
                </select>
              </label>
              <label className={labelClass}>Days between payments
                <input className={workspaceInputClass} type="number" min="1" step="1" required value={draft.intervalDays}
                  onChange={event => update({ intervalDays: event.target.value })} />
              </label>
            </div>
            <label className={labelClass}>Days until the first instalment
              <input className={workspaceInputClass} type="number" min="0" step="1" required value={draft.firstDueDays}
                onChange={event => update({ firstDueDays: event.target.value })} />
            </label>
            <p className="text-xs text-ui-fg-muted">This schedule suggests due dates. The online payment option controls what families can pay at checkout.</p>
          </>}
        </fieldset>

        <fieldset className={sectionClass}>
          <legend className="px-1 text-sm font-extrabold"><span className="flex items-center gap-1.5"><Sparkles aria-hidden="true" className="size-4 text-ui-accent-fg" />Fee items</span></legend>
          <div className="divide-y divide-ui-border">
            {draft.lineItems.map((item, index) => <fieldset key={item.draftId} aria-label={`Fee item ${index + 1}`} className="grid min-w-0 gap-2 py-3 first:pt-0 sm:grid-cols-2">
              <label className={labelClass}>Item name
                <input value={item.label} onChange={event => updateItem(index, { label: event.target.value })}
                  className={workspaceInputClass} placeholder="e.g. Tuition" required />
              </label>
              <label className={labelClass}>Category
                <select className={workspaceInputClass} value={item.category} onChange={event => {
                  const category = feeCategoryOptions.find(([value]) => value === event.target.value)?.[0];
                  if (category) updateItem(index, { category });
                }}>
                  {feeCategoryOptions.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select>
              </label>
              <label className={labelClass}>Amount ({draft.currency})
                <input value={item.amount} inputMode="decimal" placeholder="0.00" className={workspaceInputClass} required
                  onChange={event => {
                    const [whole, ...decimals] = event.target.value.replace(/[^0-9.]/g, "").split(".");
                    updateItem(index, { amount: decimals.length ? `${whole}.${decimals.join("")}` : whole });
                  }} />
              </label>
              <div className="flex items-end gap-2">
                <label className={`${labelClass} min-w-0 flex-1`}>Charge
                  <select value={item.isOptional ? "optional" : "required"} className={workspaceInputClass}
                    onChange={event => updateItem(index, { isOptional: event.target.value === "optional" })}>
                    <option value="required">Required</option><option value="optional">Optional</option>
                  </select>
                </label>
                <button type="button" className={workspaceControlClass} disabled={draft.lineItems.length <= 1} aria-label={`Remove item ${index + 1}`}
                  onClick={() => update({ lineItems: draft.lineItems.filter((_, i) => i !== index) })}><Trash2 aria-hidden="true" className="size-4" /></button>
              </div>
            </fieldset>)}
          </div>
          <button type="button" className={workspaceControlClass} onClick={() => update({ lineItems: [...draft.lineItems, createDraftLineItem()] })}>
            <Plus aria-hidden="true" className="size-4" />Add fee item
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-ui-fg-muted">Add preset:</span>
            {presets.map(preset => <button key={preset.label} type="button" className={workspaceControlClass}
              onClick={() => update({ lineItems: [...draft.lineItems, createDraftLineItem(preset)] })}>+ {preset.label}</button>)}
          </div>
          <div className="grid gap-1.5 border-t border-ui-border pt-3 text-xs">
            <div className="flex flex-wrap justify-between gap-x-3 font-extrabold">
              <span>Required total per student</span>
              <span className="tabular-nums">{formatMoney(total(false), draft.currency)}</span>
            </div>
            {hasOptionalFees && <>
              <p className="text-ui-fg-muted">Optional fees: {formatMoney(total(true), draft.currency)}</p>
              <p className="text-ui-fg-muted">Optional fees are only charged if a family or staff member adds them.</p>
            </>}
          </div>
        </fieldset>
      </fieldset>

      <footer className="sticky bottom-0 z-[5] -mx-4 -mb-4 grid gap-2 border-t border-ui-border bg-ui-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {(validationError || saveError) && <p role="alert" className="text-xs font-semibold">{validationError || saveError}</p>}
        {saveBlocked ? <p role="status" className="text-xs text-ui-fg-muted">{saveBlocked}</p> : draftStatus === "saved" ?
          <p role="status" className="text-xs text-ui-fg-muted">Draft saved. No fee plan created yet.</p> : draftStatus === "saving" ?
          <p role="status" className="text-xs text-ui-fg-muted">Saving draft…</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {discardAction}
          {!confirmingDiscard && <>
            {recoveryAction}
            <button type="submit" disabled={busy || Boolean(saveBlocked)} className={`${workspacePrimaryClass} ml-auto`}>{busy ? "Saving fee plan…" : "Save fee plan"}</button>
          </>}
        </div>
      </footer>
    </form>
  );
}
