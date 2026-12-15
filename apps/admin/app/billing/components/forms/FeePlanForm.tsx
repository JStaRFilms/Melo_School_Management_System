import {
  Check,
  Layers,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import React, { useState } from "react";
import { MobileProgressIndicator } from "@school/shared";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { createDraftLineItem, feeCategoryOptions } from "../../utils";
import type { DraftStatus } from "@school/shared/drafts";
import { feePlanValidation } from "../../fee-plan-validation";
import { BankAccountSelection } from "../BankAccountSelection";
import { cn } from "@/utils";
import type { ClassOption, FeePlanDraft } from "../../types";

interface FeePlanFormProps {
  draft: FeePlanDraft;
  onChange: (draft: FeePlanDraft) => void;
  onSubmit: (e: React.FormEvent) => void;
  classes: ClassOption[];
  draftStatus?: DraftStatus;
  draftLastSavedAt?: number | null;
}

const labelCx = "text-[10px] font-bold uppercase tracking-[0.12em] text-ui-fg-muted font-display flex items-center gap-1.5";
const inputCx = "w-full h-10 rounded-xl border border-ui-border bg-ui-surface px-3 text-xs font-semibold text-ui-fg focus:border-ui-accent-fg focus:ring-1 focus:ring-ui-accent-fg outline-none transition-all placeholder:text-ui-fg-muted";

export function FeePlanForm({ draft, onChange, onSubmit, classes, draftStatus, draftLastSavedAt }: FeePlanFormProps) {
  const [showMultiClass, setShowMultiClass] = useState(() => draft.targetClassIds.length > 1);

  const addLineItem = (item?: Parameters<typeof createDraftLineItem>[0]) => {
    onChange({ ...draft, lineItems: [...draft.lineItems, createDraftLineItem(item)] });
  };

  const removeLineItem = (index: number) => {
    if (draft.lineItems.length <= 1) return;
    onChange({
      ...draft,
      lineItems: draft.lineItems.filter((_, i) => i !== index),
    });
  };

  const updateLineItem = (index: number, updates: Partial<FeePlanDraft["lineItems"][0]>) => {
    const newLineItems = [...draft.lineItems];
    newLineItems[index] = { ...newLineItems[index], ...updates };
    onChange({ ...draft, lineItems: newLineItems });
  };

  const handleAmountChange = (index: number, rawVal: string) => {
    let cleaned = rawVal.replace(/[^0-9.]/g, "");
    const parts = cleaned.split(".");
    if (parts.length > 2) {
      cleaned = parts[0] + "." + parts.slice(1).join("");
    }
    if (cleaned.length > 1 && cleaned.startsWith("0") && !cleaned.startsWith("0.")) {
      cleaned = cleaned.replace(/^0+/, "");
    }
    updateLineItem(index, { amount: cleaned });
  };

  const toggleClassId = (classId: string) => {
    const exists = draft.targetClassIds.includes(classId);
    const next = exists
      ? draft.targetClassIds.filter((id) => id !== classId)
      : [...draft.targetClassIds, classId];
    onChange({ ...draft, targetClassIds: next });
  };

  const selectGroup = (pattern: RegExp) => {
    const matchingIds = classes
      .filter((c) => pattern.test(c.name))
      .map((c) => c._id);
    const combined = Array.from(new Set([...draft.targetClassIds, ...matchingIds]));
    onChange({ ...draft, targetClassIds: combined });
  };

  const mandatoryAmount = draft.lineItems
    .filter((i) => !i.isOptional)
    .reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);

  const optionalAmount = draft.lineItems
    .filter((i) => i.isOptional)
    .reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);

  const totalAmount = mandatoryAmount + optionalAmount;

  return (
    <form onSubmit={onSubmit} className="flex flex-col h-full min-h-0 overflow-hidden">
      <MobileProgressIndicator mode="sections" topOffset="top-0" sections={[
        { id: "plan", title: "Plan name", isValid: Boolean(draft.name.trim()) },
        { id: "fees", title: "Fees and schedule", isValid: feePlanValidation({ ...draft, name: "validation" }) === null },
      ]} draftStatus={draftStatus} lastSavedAt={draftLastSavedAt} />
      {/* Scrollable Form Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4 custom-scrollbar pb-10">
        {/* Plan Name */}
        <div className="space-y-1">
          <label className={labelCx}>Plan Name *</label>
          <input
            value={draft.name}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
            className={inputCx}
            placeholder="e.g. Primary 1 - 3 Termly Tuition"
            required
          />
        </div>

        <BankAccountSelection
          value={draft.bankAccountId ?? ""}
          onChange={(bankAccountId) => onChange({ ...draft, bankAccountId })}
        />

        {/* Target Classes Scope */}
        <div className="space-y-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-3">
          <div className="flex items-center justify-between">
            <label className={labelCx}>
              <Layers className="h-3.5 w-3.5 text-ui-fg-muted" />
              <span>Target Class</span>
            </label>
            <button
              type="button"
              onClick={() => {
                setShowMultiClass(!showMultiClass);
                if (showMultiClass) {
                  onChange({ ...draft, targetClassIds: draft.targetClassIds.slice(0, 1) });
                }
              }}
              className="text-[10px] font-bold text-ui-fg-muted hover:text-ui-fg transition-colors cursor-pointer"
            >
              {showMultiClass ? "Switch to Single Class" : "Bundle Multiple Classes"}
            </button>
          </div>

          {!showMultiClass ? (
            <div className="space-y-1.5">
              <select
                value={draft.targetClassIds[0] ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  onChange({
                    ...draft,
                    targetClassIds: val ? [val] : [],
                  });
                }}
                className={inputCx}
              >
                <option value="">All Classes (Universal Template)</option>
                {classes.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {draft.targetClassIds.length === 0 && (
                <p className="text-[11px] text-brand-primary bg-brand-primary/5 border border-brand-primary/15 rounded-lg px-2.5 py-1.5 font-medium">
                  Universal Template: This fee plan can be billed to students in any class across the school.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2 pt-1 animate-in fade-in duration-200">
              {/* Quick Group Presets */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => selectGroup(/JSS|JS|Junior/i)}
                  className="rounded-md border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle px-2 py-0.5 text-[9px] font-bold text-ui-fg transition cursor-pointer"
                >
                  + All Junior (JS 1-3)
                </button>
                <button
                  type="button"
                  onClick={() => selectGroup(/SSS|SS|Senior/i)}
                  className="rounded-md border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle px-2 py-0.5 text-[9px] font-bold text-ui-fg transition cursor-pointer"
                >
                  + All Senior (SS 1-3)
                </button>
                <button
                  type="button"
                  onClick={() => selectGroup(/Primary|Basic|Pri/i)}
                  className="rounded-md border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle px-2 py-0.5 text-[9px] font-bold text-ui-fg transition cursor-pointer"
                >
                  + All Primary
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ ...draft, targetClassIds: [] })}
                  className="rounded-md border border-ui-border bg-ui-surface px-2 py-0.5 text-[9px] font-bold text-ui-fg-muted hover:text-ui-fg transition cursor-pointer ml-auto"
                >
                  Clear
                </button>
              </div>

              {/* Class Chips */}
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-2 rounded-lg border border-ui-border bg-ui-surface custom-scrollbar">
                {classes.map((c) => {
                  const isSelected = draft.targetClassIds.includes(c._id);
                  return (
                    <button
                      key={c._id}
                      type="button"
                      onClick={() => toggleClassId(c._id)}
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer",
                        isSelected
                          ? "bg-ui-accent text-ui-accent-contrast shadow-2xs"
                          : "bg-ui-surface-subtle border border-ui-border text-ui-fg hover:bg-ui-surface-subtle"
                      )}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                      <span>{c.name}</span>
                    </button>
                  );
                })}
              </div>

              <p className="text-[10px] text-ui-fg-muted font-medium">
                {draft.targetClassIds.length === 0
                  ? "Applies to all classes as a universal blueprint."
                  : `Bundled for ${draft.targetClassIds.length} specific class(es).`}
              </p>
            </div>
          )}
        </div>

        <fieldset className="space-y-2 rounded-xl border border-ui-border bg-ui-surface p-3">
          <legend className="px-1 text-xs font-bold">Online payment choice</legend>
          <label className="grid gap-1 text-xs font-semibold">How families can pay
            <select className="min-h-10 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-ui-fg"
              value={draft.allowPartialPayments ? "partial" : "full"} onChange={event => onChange({ ...draft,
                allowPartialPayments: event.target.value === "partial" })}>
              <option value="partial">Allow part payments</option><option value="full">Full payment only</option>
            </select>
          </label>
          {draft.allowPartialPayments && <>
            <label className="grid gap-1 text-xs font-semibold">First part-payment minimum (optional, {draft.currency})
              <input className="min-h-10 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-ui-fg" type="number"
                inputMode="decimal" min="0.01" step="0.01" value={draft.firstPaymentMinimum}
                onChange={event => onChange({ ...draft, firstPaymentMinimum: event.target.value })} />
            </label>
            <p className="text-xs text-ui-fg-muted">Checkout shows the higher of this amount and its own minimum. Families can still pay the full remaining balance.</p>
          </>}
        </fieldset>

        {/* Split Payments (Installments) */}
        <div className="space-y-2 rounded-xl border border-ui-border bg-ui-surface p-3 shadow-2xs">
          <label className="flex items-center justify-between cursor-pointer select-none">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.installmentEnabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  onChange({
                    ...draft,
                    installmentEnabled: enabled,
                    installmentCount: enabled ? (Number(draft.installmentCount) >= 2 ? draft.installmentCount : "2") : "1",
                    intervalDays: enabled ? "30" : "0",
                  });
                }}
                className="h-4 w-4 rounded border-ui-border text-ui-fg focus:ring-ui-accent-fg cursor-pointer"
              />
              <span className="text-xs font-bold text-ui-fg">
                Show a suggested instalment schedule
              </span>
            </div>
          </label>

          {draft.installmentEnabled && (
            <div className="pt-2 border-t border-ui-border space-y-2 animate-in fade-in duration-200">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-ui-fg-muted shrink-0">
                  Number of payments:
                </span>
                <select
                  value={draft.installmentCount || "2"}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      installmentCount: e.target.value,
                      intervalDays: "30",
                    })
                  }
                  className="h-9 flex-1 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-xs font-bold text-ui-fg focus:border-ui-accent-fg outline-none"
                >
                  <option value="2">2 Payments (50% / 50%)</option>
                  <option value="3">3 Payments (33% each)</option>
                  <option value="4">4 Payments (25% each)</option>
                </select>
              </div>
              <p className="text-[10px] text-ui-fg-muted leading-relaxed">
                The schedule suggests due dates. The online payment choice above controls what families can pay at checkout.
              </p>
            </div>
          )}
        </div>

        {/* Fee Line Items */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className={labelCx}>
              <Sparkles className="h-3.5 w-3.5 text-ui-fg-muted" />
              <span>Fee items</span>
            </label>
            <button
              type="button"
              onClick={() => addLineItem()}
              className={`${workspacePrimaryClass} gap-1`}
            >
              <Plus className="h-3 w-3" />
              <span>Add item</span>
            </button>
          </div>

          {/* Spacious 2-Row Line Item Cards */}
          <div className="space-y-2.5">
            {draft.lineItems.map((item, idx) => (
              <div
                key={item.draftId}
                className={cn(
                  "p-3 rounded-xl border bg-ui-surface space-y-2",
                  item.isOptional ? "border-dashed border-ui-border" : "border-ui-border"
                )}
              >
                {/* Row 1: Full-Width Item Label */}
                <input
                  value={item.label}
                  onChange={(e) => updateLineItem(idx, { label: e.target.value })}
                  className={workspaceInputClass}
                  aria-label="Item name"
                  placeholder="Item name (e.g. Tuition, School Uniform, Bus Service)"
                  required
                />

                <label className="grid gap-1 text-xs font-semibold text-ui-fg">Category
                  <select className={workspaceInputClass} value={item.category} onChange={(event) => {
                    const category = feeCategoryOptions.find(([value]) => value === event.target.value)?.[0];
                    if (category) updateLineItem(idx, { category });
                  }}>
                    {feeCategoryOptions.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </select>
                </label>

                {/* Amount, requirement and removal */}
                <div className="flex items-center gap-2">
                  {/* Amount with ₦ prefix */}
                  <div className="relative flex-1 min-w-0">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-ui-fg-muted pointer-events-none select-none font-mono">
                      ₦
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={item.amount}
                      onChange={(e) => handleAmountChange(idx, e.target.value)}
                      placeholder="0.00"
                      className={`${workspaceInputClass} pl-7 text-right tabular-nums`}
                      aria-label="Amount"
                      required
                    />
                  </div>

                  {/* Sleek Toggle Button */}
                  <button
                    type="button"
                    onClick={() => updateLineItem(idx, { isOptional: !item.isOptional })}
                    className={workspaceControlClass}
                    aria-label="Optional fee"
                    aria-pressed={item.isOptional}
                  >
                    {item.isOptional ? "Optional" : "Required"}
                  </button>

                  {/* Delete button */}
                  <button
                    type="button"
                    onClick={() => removeLineItem(idx)}
                    disabled={draft.lineItems.length <= 1}
                    className={workspaceControlClass}
                    aria-label="Remove item"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Quick Preset Pills */}
          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
            <span className="text-xs font-semibold text-ui-fg-muted">Add preset:</span>
            {([
              { label: "Tuition", category: "tuition" },
              { label: "Development Levy", category: "other" },
              { label: "Uniform", category: "other", isOptional: true },
              { label: "Bus Service", category: "transport", isOptional: true },
              { label: "PTA Levy", category: "other" },
            ] as const).map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => addLineItem(preset)}
                className={workspaceControlClass}
              >
                + {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Solid Pinned Non-Scrolling Bottom Footer (Summary + Action Button) */}
      <div className="shrink-0 bg-ui-surface border-t border-ui-border p-3.5 sm:p-4 space-y-2.5 shadow-lg z-20">
        {/* Dynamic Real-Time Breakdown Card */}
        <div className="rounded-xl bg-ui-surface-subtle p-3.5 text-ui-fg shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-ui-fg-muted font-semibold">Mandatory Base:</span>
            <span className="font-mono font-bold text-ui-fg">
              ₦{mandatoryAmount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
          {optionalAmount > 0 && (
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-ui-fg-muted font-semibold">+ Optional Add-ons:</span>
              <span className="font-mono font-bold text-ui-fg">
                ₦{optionalAmount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between pt-1.5 border-t border-ui-border">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
              Total (All Included)
            </span>
            <span className="text-sm font-black font-mono tracking-tight text-ui-fg">
              ₦{totalAmount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        <button
          type="submit"
          className="w-full h-11 bg-ui-accent text-ui-accent-contrast rounded-xl font-bold text-xs uppercase tracking-wider hover:brightness-95 active:scale-[0.98] transition-all shadow-md cursor-pointer"
        >
          Create Fee Plan
        </button>
      </div>
    </form>
  );
}


