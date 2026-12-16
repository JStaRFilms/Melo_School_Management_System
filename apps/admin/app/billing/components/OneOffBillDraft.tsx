"use client";

import { useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import { type Bill, type Recipient, type TransferAccount, MAX_BILL_RECIPIENTS, sameRecipients } from "./one-off-bill";

const categories = ["activity", "boarding", "transport", "exam", "other"] as const;
type Item = { key: number; label: string; category: typeof categories[number]; amount: string };
const newItem = (key: number): Item => ({ key, label: "", category: "activity", amount: "" });
const labelClass = "grid min-w-0 gap-1 text-xs font-extrabold";

export function OneOffBillDraft({ className, roster, complete, rosterLoading, loadMore, accounts, busy, canPreview, onPreview }: {
  className: string;
  roster: Recipient[];
  complete: boolean;
  rosterLoading: boolean;
  loadMore?: () => void;
  accounts?: TransferAccount[];
  busy: boolean;
  canPreview: boolean;
  onPreview: (bill: Omit<Bill, "schoolId" | "classId" | "sessionId" | "termId">, all: boolean) => void;
}) {
  const [chosen, setChosen] = useState<Recipient["studentId"][]>([]);
  const [wholeClass, setWholeClass] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [search, setSearch] = useState("");
  const rosterPanel = useId();
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [bank, setBank] = useState("");
  const [items, setItems] = useState<Item[]>([newItem(0)]);
  const nextItem = useRef(1);
  const rosterIds = roster.map(row => row.studentId);
  const canBillAll = complete && roster.length > 0 && roster.length <= MAX_BILL_RECIPIENTS;
  const allChecked = canBillAll && sameRecipients(chosen, rosterIds);
  const selected = new Set(chosen);
  const changed = chosen.some(id => !rosterIds.includes(id)) || (wholeClass && !allChecked);
  const bankAccount = accounts?.find(account => account._id === bank);
  const lineItems = items.map(({ label, category, amount }) => ({ label: label.trim(), category, amountMinor: parseBillingMinor(amount) ?? 0 }));
  const amount = lineItems.reduce((sum, item) => sum + item.amountMinor, 0);
  const dueDate = Date.parse(date);
  const valid = !changed && chosen.length > 0 && name.trim() && dueDate > 0 && accounts && (!bank || bankAccount) &&
    lineItems.every(item => item.label && item.amountMinor > 0) && Number.isSafeInteger(amount * chosen.length);
  const filter = search.trim().toLowerCase();
  const shown = roster.filter(row => `${row.name} ${row.admissionNumber}`.toLowerCase().includes(filter));
  function updateItem(key: number, patch: Partial<Item>) {
    setItems(rows => rows.map(item => item.key === key ? { ...item, ...patch } : item));
  }
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (!busy && canPreview && valid) onPreview({ name: name.trim(), dueDate, studentIds: chosen, lineItems,
      ...(bankAccount ? { bankAccountId: bankAccount._id } : {}) }, wholeClass);
  }}>
    <fieldset disabled={busy} className="grid min-w-0 gap-2">
      <legend className="mb-2 text-sm font-extrabold">Who should receive this bill?</legend>
      <p className="text-xs text-ui-fg-muted">Select the whole class or check individual students. Searching doesn’t change your selection.</p>
      <label className={labelClass}>Find students
        <input type="search" value={search} onChange={event => { setSearch(event.target.value); setExpanded(true); }}
          placeholder="Name or admission number" className={workspaceInputClass} />
      </label>
      <div className="overflow-hidden rounded-lg border border-ui-border">
        <div className="flex items-center gap-1 border-b border-ui-border bg-ui-surface-subtle px-2">
          <label className="grid size-11 shrink-0 cursor-pointer place-items-center has-[:disabled]:cursor-default">
            <input type="checkbox" aria-label={`Select all enrolled students in ${className}`} checked={allChecked}
              ref={input => { if (input) input.indeterminate = chosen.length > 0 && !allChecked; }} disabled={!canBillAll}
              onChange={() => { setChosen(allChecked ? [] : rosterIds); setWholeClass(!allChecked); }} />
          </label>
          <button type="button" aria-expanded={expanded} aria-controls={rosterPanel} onClick={() => setExpanded(!expanded)}
            className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 text-left text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-fg">
            <span className="break-words"><strong className="block">{className}</strong>
              <span className="text-ui-fg-muted">{chosen.length} selected{complete ? ` of ${roster.length} enrolled` : " · roster incomplete"}</span>
            </span>
            <ChevronDown aria-hidden="true" className={`mr-1 size-4 shrink-0 ${expanded ? "rotate-180" : ""}`} />
          </button>
        </div>
        <div id={rosterPanel} hidden={!expanded} className="space-y-2">
          {rosterLoading && <p role="status" className="px-3 py-2 text-xs text-ui-fg-muted">Loading enrolled students…</p>}
          {complete && roster.length === 0 && <p role="status" className="px-3 py-2 text-sm text-ui-fg-muted">No students are enrolled in this class for this session.</p>}
          {roster.length > 0 && <ul aria-label="Enrolled students" className="max-h-44 divide-y divide-ui-border overflow-y-auto">
            {shown.map(row => <li key={row.studentId}><label className="flex min-h-11 items-center gap-2 px-3 py-1 text-xs">
              <input type="checkbox" checked={selected.has(row.studentId)} disabled={!selected.has(row.studentId) && chosen.length >= MAX_BILL_RECIPIENTS}
                onChange={() => {
                  setChosen(ids => selected.has(row.studentId) ? ids.filter(id => id !== row.studentId) : [...ids, row.studentId]);
                  setWholeClass(false);
                }} />
              <span className="min-w-0 flex-1 break-words"><strong>{row.name}</strong></span>
              <span className="min-w-0 break-words text-ui-fg-muted">{row.admissionNumber}</span>
            </label></li>)}
            {shown.length === 0 && <li className="p-3 text-xs text-ui-fg-muted">No matches among the students loaded.</li>}
          </ul>}
          {loadMore && <button type="button" className={`${workspaceControlClass} m-2`} onClick={loadMore}>Load more students</button>}
        </div>
      </div>
      {roster.length > MAX_BILL_RECIPIENTS ? <p className="text-xs font-bold text-status-warning-fg">This class has more than 50 students. Choose up to 50 for this bill.</p>
        : !complete && !rosterLoading && <p className="text-xs text-ui-fg-muted">Load the full roster before selecting all students.</p>}
      {changed && <p role="alert" className="text-xs font-bold text-status-warning-fg">The roster changed. Clear the selection or select the whole class again before reviewing.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-xs text-ui-fg-muted">{chosen.length} selected · Up to 50 per bill</p>
        <button type="button" className={workspaceControlClass} disabled={!chosen.length} onClick={() => {
          setChosen([]);
          setWholeClass(false);
        }}>Clear selection</button>
      </div>
    </fieldset>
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
      <p className="text-xs font-bold text-ui-fg-muted">1 of 2 · Prepare bill</p>
      <button type="submit" className={workspacePrimaryClass} disabled={busy || !canPreview || !valid}>{busy ? "Checking bill…" : "Review bill"}</button>
    </footer>
  </form>;
}
