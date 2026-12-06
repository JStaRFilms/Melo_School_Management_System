"use client";
import { useState } from "react";
import { StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useMutation, useQuery } from "convex/react";
import { useAuth } from "@/AuthProvider";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
const bank = api.functions.academic.bankAccounts;
const empty = {
  bankName: "",
  accountName: "",
  accountNumber: "",
  currency: "NGN",
  label: "",
  branch: "",
  sortCode: "",
  iban: "",
  swift: "",
  transferNote: "",
};
const fieldLabel: Record<keyof typeof empty, string> = {
  bankName: "Bank name", accountName: "Account name", accountNumber: "Account number", currency: "Currency",
  label: "Label", branch: "Branch", sortCode: "Sort code", iban: "IBAN", swift: "SWIFT", transferNote: "Transfer note",
};

export function BankAccountsPanel() {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const allowed = useQuery(
    api.functions.academic.rbac.hasViewerCapability,
    schoolId ? { schoolId, capability: "finance.bank_details.manage" } : "skip",
  );
  const accounts = useQuery(
    bank.listBankAccounts,
    schoolId && allowed ? { schoolId } : "skip",
  );
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<Id<"schoolBankAccounts"> | null>(
    null,
  );
  const full = useQuery(
    bank.getBankAccount,
    schoolId && selected && allowed
      ? { schoolId, bankAccountId: selected }
      : "skip",
  );
  const [draft, setDraft] = useState<typeof empty | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [replacementId, setReplacement] = useState<
    Id<"schoolBankAccounts"> | undefined
  >();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const add = useMutation(bank.addBankAccount);
  const edit = useMutation(bank.editBankAccount);
  const archive = useMutation(bank.archiveBankAccount);
  const primary = useMutation(bank.setPrimaryBankAccount);
  if (allowed === false)
    return (
      <section>
        <h2>School bank accounts</h2>
        <p>Bank management access denied.</p>
      </section>
    );
  if (!accounts || !schoolId) return <p>Loading school bank accounts…</p>;
  const value =
    draft ??
    (full
      ? {
          bankName: full.bankName,
          accountName: full.accountName,
          accountNumber: full.accountNumber,
          currency: full.currency,
          label: full.label ?? "",
          branch: full.branch ?? "",
          sortCode: full.sortCode ?? "",
          iban: full.iban ?? "",
          swift: full.swift ?? "",
          transferNote: full.transferNote ?? "",
        }
      : empty);
  async function perform(action: () => Promise<unknown>) {
    setPending(true);
    setMessage("");
    try {
      await action();
      setMessage(
        "School-confirmed change saved. Issued invoices remain unchanged.",
      );
      setConfirmation("");
      setDraft(null);
      setVersion(null);
      setEditing(false);
      setSelected(null);
      setReplacement(undefined);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Bank change failed; retry.",
      );
    } finally {
      setPending(false);
    }
  }
  function openForm(accountId: Id<"schoolBankAccounts"> | null) {
    setSelected(accountId);
    setDraft(null);
    setVersion(null);
    setConfirmation("");
    setReplacement(undefined);
    setEditing(true);
  }

  return (
    <WorkspacePanel compact title="Invoice bank accounts" action={<button type="button" className={workspacePrimaryClass} disabled={pending} onClick={() => openForm(null)}>Add bank account</button>}>
      <div className="space-y-3 border-t border-ui-border p-3.5 text-sm">
      {!accounts.length ? <div><p className="font-extrabold">No bank accounts added</p>
        <p className="text-xs text-ui-fg-muted">The first active account becomes the default for invoice payment instructions.</p></div>
        : <>
        <p className="text-xs text-ui-fg-muted">The school confirms these accounts. The payment provider does not verify them.</p>
        <ul className="divide-y divide-ui-border">
          {accounts.map(account => <li key={account._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="flex flex-wrap items-center gap-2"><strong>{account.label || account.bankName}</strong>
              <span className="text-xs text-ui-fg-muted">{account.accountNumber}</span>
              <StatusBadge label={account.status === "active" ? "Active" : "Archived"} />
              {account.isDefault && <StatusBadge label="Default" />}
            </div>
            <button type="button" className={workspaceControlClass} disabled={pending} onClick={() => openForm(account._id)}>Review / edit</button>
          </li>)}
        </ul>
        </>}
      {editing && (selected && !full ? <p role="status">Loading account details…</p> : (
        <form
          className="grid gap-3 border-t border-ui-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void perform(() =>
              selected && full
                ? edit({
                    schoolId,
                    bankAccountId: selected,
                    ...value,
                    expectedUpdatedAt: version ?? full.updatedAt,
                    confirmation,
                  })
                : add({ schoolId, ...value, isDefault: false, confirmation }),
            );
          }}
        >
          <fieldset
            disabled={pending || full?.status === "archived"}
            className="grid gap-3 sm:grid-cols-2"
          >
            <legend className="mb-2 font-extrabold">{selected ? "Bank account details" : "Add a bank account"}</legend>
            {selected && full && (
              <p className="sm:col-span-2">
                Stored number: {full.maskedAccountNumber}. Re-enter the complete
                account number to save any edit; stored bank numbers are never
                revealed by this screen.
              </p>
            )}
            {(Object.keys(empty) as (keyof typeof empty)[]).map((field) => (
              <label key={field} className="grid gap-1 text-xs font-extrabold">
                {fieldLabel[field]}
                <input
                  className={workspaceInputClass}
                  required={[
                    "bankName",
                    "accountName",
                    "accountNumber",
                    "currency",
                  ].includes(field)}
                  value={value[field]}
                  onChange={(e) => {
                    setVersion(version ?? full?.updatedAt ?? null);
                    setDraft({ ...value, [field]: e.target.value });
                  }}
                />
              </label>
            ))}
          </fieldset>
          <label className="grid gap-1 text-xs font-extrabold">
            Type CONFIRM to save these changes
            <input
              className={workspaceInputClass}
              disabled={pending || full?.status === "archived"}
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
            />
          </label>
          <button
            className={`${workspacePrimaryClass} justify-self-start`}
            disabled={
              pending ||
              full?.status === "archived" ||
              confirmation !== "CONFIRM"
            }
          >
            Save bank details
          </button>
          {selected && full?.status === "active" && (
            <div className="space-y-2">
              <button
                type="button"
                className={workspaceControlClass}
                disabled={pending || confirmation !== "CONFIRM"}
                onClick={() =>
                  void perform(() =>
                    primary({
                      schoolId,
                      bankAccountId: selected,
                      confirmation,
                    }),
                  )
                }
              >
                Set default
              </button>
              <label className="block">
                Replacement default before archive
                <select
                  className={workspaceInputClass}
                  value={replacementId ?? ""}
                  onChange={(e) =>
                    setReplacement(
                      accounts.find((a) => a._id === e.target.value)?._id,
                    )
                  }
                >
                  <option value="">Select replacement if required</option>
                  {accounts
                    .filter((a) => a.status === "active" && a._id !== selected)
                    .map((a) => (
                      <option key={a._id} value={a._id}>
                        {a.bankName} · {a.accountNumber}
                      </option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                className={workspaceControlClass}
                disabled={pending || confirmation !== "CONFIRM"}
                onClick={() =>
                  void perform(() =>
                    archive({
                      schoolId,
                      bankAccountId: selected,
                      replacementId,
                      confirmation,
                    }),
                  )
                }
              >
                Archive (retain historical account)
              </button>
            </div>
          )}
          <button
            type="button"
            className={`${workspaceControlClass} justify-self-start`}
            disabled={pending}
            onClick={() => { setEditing(false); setSelected(null); setDraft(null); setVersion(null); setConfirmation(""); setReplacement(undefined); }}
          >
            Close form
          </button>
        </form>
      ))}
      {message && <p role="status" className="text-xs text-ui-fg-muted">{message}</p>}
      </div>
    </WorkspacePanel>
  );
}
