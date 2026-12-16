"use client";

import { useRef, useState } from "react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import { type Bill, type Recipient, type TransferAccount, MAX_BILL_RECIPIENTS } from "./one-off-bill";

const categories = ["activity", "boarding", "transport", "exam", "other"] as const;
type Item = { key: number; label: string; category: typeof categories[number]; amount: string };
const newItem = (key: number): Item => ({ key, label: "", category: "activity", amount: "" });
const labelClass = "grid min-w-0 gap-1 text-xs font-extrabold";

export function OneOffBillDraft({ roster, complete, rosterLoading, loadMore, accounts, busy, canPreview, onPreview }: {
  roster: Recipient[];
  complete: boolean;
  rosterLoading: boolean;
  loadMore?: () => void;
  accounts?: TransferAccount[];
  busy: boolean;
  canPreview: boolean;
  onPreview: (bill: Omit<Bill, "schoolId" | "classId" | "sessionId" | "termId">, all: boolean) => void;
}) {
  const [mode, setMode] = useState<"one" | "selected" | "all">("selected");
  const [chosen, setChosen] = useState<Recipient["studentId"][]>([]);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [bank, setBank] = useState("");
  const [items, setItems] = useState<Item[]>([newItem(0)]);
  const nextItem = useRef(1);
  const canBillAll = complete && roster.length > 0 && roster.length <= MAX_BILL_RECIPIENTS;
  const rosterIds = new Set(roster.map(row => row.studentId));
  const selectedIds = mode === "all" ? (canBillAll ? [...rosterIds] : []) : chosen.filter(id => rosterIds.has(id));
  const bankAccount = accounts?.find(account => account._id === bank);
  const lineItems = items.map(({ label, category, amount }) => ({ label: label.trim(), category, amountMinor: parseBillingMinor(amount) ?? 0 }));
  const amount = lineItems.reduce((sum, item) => sum + item.amountMinor, 0);
  const dueDate = Date.parse(date);
  const valid = selectedIds.length > 0 && name.trim() && dueDate > 0 && accounts && (!bank || bankAccount) &&
    lineItems.every(item => item.label && item.amountMinor > 0) && Number.isSafeInteger(amount * selectedIds.length);
  const filter = search.trim().toLowerCase();
  const shown = roster.filter(row => `${row.name} ${row.admissionNumber}`.toLowerCase().includes(filter));
  function updateItem(key: number, patch: Partial<Item>) {
    setItems(rows => rows.map(item => item.key === key ? { ...item, ...patch } : item));
  }
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (!busy && canPreview && valid) onPreview({ name: name.trim(), dueDate, studentIds: selectedIds, lineItems,
      ...(bankAccount ? { bankAccountId: bankAccount._id } : {}) }, mode === "all");
  }}>
    <fieldset disabled={busy} className="grid min-w-0 gap-2">
      <legend className="mb-2 text-sm font-extrabold">Who should receive this bill?</legend>
      <div className="flex flex-wrap gap-2 text-xs font-bold">
        {([ ["one", "One student"], ["selected", "Selected students"], ["all", complete ? `All ${roster.length} enrolled students` : "All enrolled students"] ] as const).map(([value, text]) => <label key={value} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-ui-border px-2 has-[:checked]:bg-ui-surface-subtle has-[:disabled]:opacity-70">
          <input type="radio" name="recipients" checked={mode === value} disabled={value === "all" && !canBillAll} onChange={() => {
            setMode(value);
            if (value === "one") setChosen(ids => ids.slice(0, 1));
          }} />{text}
        </label>)}
      </div>
      {roster.length > MAX_BILL_RECIPIENTS ? <p className="text-xs font-bold text-status-warning-fg">A bill can go to up to 50 students. Choose one student or select up to 50.</p>
        : !complete && !rosterLoading && <p className="text-xs text-ui-fg-muted">Load the full roster before choosing all students.</p>}
      {rosterLoading && <p role="status" className="text-xs text-ui-fg-muted">Loading enrolled students…</p>}
      {complete && roster.length === 0 && <p role="status" className="text-sm text-ui-fg-muted">No students are enrolled in this class for this session.</p>}
      {roster.length > 0 && <>
        <label className={labelClass}>Find enrolled students
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} className={workspaceInputClass} />
        </label>
        <ul className="max-h-40 divide-y divide-ui-border overflow-y-auto rounded-lg border border-ui-border">
          {shown.map(row => {
            const checked = selectedIds.includes(row.studentId);
            return <li key={row.studentId}><label className="flex min-h-11 items-center gap-2 px-2.5 py-1 text-xs">
              <input type={mode === "one" ? "radio" : "checkbox"} name="student" checked={checked}
                disabled={mode === "all" || (mode === "selected" && !checked && selectedIds.length >= MAX_BILL_RECIPIENTS)}
                onChange={() => setChosen(mode === "one" ? [row.studentId] : checked
                  ? selectedIds.filter(id => id !== row.studentId) : [...selectedIds, row.studentId])} />
              <span className="min-w-0 break-words"><strong>{row.name}</strong> <span className="text-ui-fg-muted">{row.admissionNumber}</span></span>
            </label></li>;
          })}
          {shown.length === 0 && <li className="p-2 text-xs text-ui-fg-muted">No matches among the students loaded.</li>}
        </ul>
        <p aria-live="polite" className="text-xs text-ui-fg-muted">{selectedIds.length} selected · Up to 50 per bill</p>
      </>}
      {loadMore && <button type="button" className={`${workspaceControlClass} justify-self-start`} onClick={loadMore}>Load more students</button>}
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
