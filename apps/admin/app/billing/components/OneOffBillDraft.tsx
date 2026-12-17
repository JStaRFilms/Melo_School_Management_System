"use client";

import { useRef, useState } from "react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import { OneOffBillRecipients } from "./OneOffBillRecipients";
import { MAX_BILL_CLASSES, MAX_BILL_RECIPIENTS, type BillClass, type BillDraft, type BillPeriod, type Selection, type TransferAccount } from "./one-off-bill";

const categories = ["activity", "boarding", "transport", "exam", "other"] as const;
type Item = { key: number; label: string; category: typeof categories[number]; amount: string };
const newItem = (key: number): Item => ({ key, label: "", category: "activity", amount: "" });
const labelClass = "grid min-w-0 gap-1 text-xs font-extrabold";

export function OneOffBillDraft({ period, classes, selection, onSelection, accounts, busy, canPreview, onPreview }: {
  period: BillPeriod;
  classes?: BillClass[];
  selection: Selection;
  onSelection: (selection: Selection) => void;
  accounts?: TransferAccount[];
  busy: boolean;
  canPreview: boolean;
  onPreview: (bill: BillDraft) => void;
}) {
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [bank, setBank] = useState("");
  const [items, setItems] = useState<Item[]>([newItem(0)]);
  const nextItem = useRef(1);
  const selectedGroups = [...selection].map(([classId, rows]) => ({ classId, studentIds: rows.map(row => row.studentId) }));
  const ids = selectedGroups.flatMap(group => group.studentIds);
  const unique = new Set(ids).size;
  const bankAccount = accounts?.find(account => account._id === bank);
  const lineItems = items.map(({ label, category, amount }) => ({ label: label.trim(), category, amountMinor: parseBillingMinor(amount) ?? 0 }));
  const amount = lineItems.reduce((sum, item) => sum + item.amountMinor, 0);
  const dueDate = Date.parse(date);
  const valid = unique === ids.length && unique > 0 && unique <= MAX_BILL_RECIPIENTS &&
    selectedGroups.length <= MAX_BILL_CLASSES && selectedGroups.every(group => classes?.some(item => item.classId === group.classId)) &&
    name.trim() && dueDate > 0 && accounts && (!bank || bankAccount) &&
    lineItems.every(item => item.label && item.amountMinor > 0) && Number.isSafeInteger(amount * unique);
  function updateItem(key: number, patch: Partial<Item>) {
    setItems(rows => rows.map(item => item.key === key ? { ...item, ...patch } : item));
  }
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (!busy && canPreview && valid) onPreview({ name: name.trim(), dueDate, classes: selectedGroups, lineItems,
      ...(bankAccount ? { bankAccountId: bankAccount._id } : {}) });
  }}>
    <OneOffBillRecipients period={period} classes={classes} selection={selection} onChange={onSelection} busy={busy} />
    <fieldset disabled={busy} className="grid min-w-0 gap-2 sm:grid-cols-2">
      <legend className="mb-2 text-sm font-extrabold">Bill details</legend>
      <label className={labelClass}>Bill name<input className={workspaceInputClass} value={name} onChange={event => setName(event.target.value)} maxLength={500} required /></label>
      <label className={labelClass}>Due date<input className={workspaceInputClass} type="date" value={date} onChange={event => setDate(event.target.value)} required /></label>
      <label className={`${labelClass} sm:col-span-2`}>Bank transfer account
        <select className={workspaceInputClass} disabled={!accounts} value={bank} onChange={event => setBank(event.target.value)}>
          <option value="">{accounts ? "School default, if available" : "Loading bank accounts…"}</option>
          {bank && !bankAccount && <option value={bank} disabled>Account no longer available</option>}
          {accounts?.map(account => <option key={account._id} value={account._id}>{account.label || account.bankName} · {account.accountNumber}</option>)}
        </select>
        <span className="font-medium text-ui-fg-muted">Only active NGN accounts can be selected. If there is no school default, the bill won’t include transfer details.</span>
      </label>
    </fieldset>
    <fieldset disabled={busy} className="grid min-w-0 gap-2">
      <legend className="mb-1 text-sm font-extrabold">Required charges · NGN</legend>
      <p className="text-xs text-ui-fg-muted">Add 1 to 30 non-tuition items. Each selected student receives the entire bill.</p>
      {items.map((item, index) => <div key={item.key} className="grid min-w-0 grid-cols-2 items-end gap-2 rounded-lg border border-ui-border p-2 min-[540px]:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_auto]">
        <label className={`${labelClass} col-span-2 min-[540px]:col-span-1`}>Item name<input className={workspaceInputClass} value={item.label} onChange={event => updateItem(item.key, { label: event.target.value })} maxLength={500} required /></label>
        <label className={labelClass}>Category<select className={workspaceInputClass} value={item.category} onChange={event => {
          const category = categories.find(value => value === event.target.value);
          if (category) updateItem(item.key, { category });
        }}>{categories.map(category => <option key={category} value={category}>{category[0].toUpperCase() + category.slice(1)}</option>)}</select></label>
        <label className={labelClass}>Amount (₦)<input className={workspaceInputClass} inputMode="decimal" value={item.amount} onChange={event => updateItem(item.key, { amount: event.target.value })} required /></label>
        {items.length > 1 && <button type="button" aria-label={`Remove item ${index + 1}`} className={workspaceControlClass} onClick={() => setItems(rows => rows.filter(row => row.key !== item.key))}>Remove</button>}
      </div>)}
      <button type="button" className={`${workspaceControlClass} justify-self-start`} disabled={items.length >= 30} onClick={() => {
        const item = newItem(nextItem.current++);
        setItems(rows => [...rows, item]);
      }}>Add item</button>
      <p className="text-xs text-ui-fg-muted">{lineItems.every(item => item.amountMinor > 0) && Number.isSafeInteger(amount)
        ? `${formatBillingMinor(amount, "NGN")} per student` : "Enter positive naira amounts with up to two decimal places."}</p>
    </fieldset>
    <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-ui-border pt-3">
      <p className="text-xs font-bold text-ui-fg-muted">{valid ? `Total to review: ${formatBillingMinor(amount * unique, "NGN")}` : "1 of 2 · Prepare bill"}</p>
      <button type="submit" className={workspacePrimaryClass} disabled={busy || !canPreview || !valid}>{busy ? "Checking bill…" : "Review bill"}</button>
    </footer>
  </form>;
}
