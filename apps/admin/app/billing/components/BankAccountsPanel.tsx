"use client";
import { useEffect, useState } from "react";
import { StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useAction, useMutation, useQuery } from "convex/react";
import { hasEffectiveCapability } from "@school/shared";
import { useAuth } from "@/AuthProvider";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";

const bank = api.functions.academic.bankAccounts;
const splitApi = api.functions.academic.splitBilling;

type BankOption = {
  name: string;
  code: string;
  slug: string;
  active: boolean;
};

const empty = {
  bankName: "",
  bankCode: "",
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

const editableFields: Array<keyof typeof empty> = [
  "bankName",
  "accountNumber",
  "accountName",
  "currency",
  "label",
  "branch",
  "sortCode",
  "iban",
  "swift",
  "transferNote",
];

const fieldLabel: Record<keyof typeof empty, string> = {
  bankName: "Bank name",
  bankCode: "Bank code",
  accountName: "Account name",
  accountNumber: "Account number",
  currency: "Currency",
  label: "Label",
  branch: "Branch",
  sortCode: "Sort code",
  iban: "IBAN",
  swift: "SWIFT",
  transferNote: "Transfer note",
};

export function BankAccountsPanel() {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const allowed =
    workspaceAccess?.state === "ready"
      ? hasEffectiveCapability(workspaceAccess, "finance.bank_details.manage")
      : undefined;
  const accounts = useQuery(
    bank.listBankAccounts,
    schoolId && allowed ? { schoolId } : "skip",
  );
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<Id<"schoolBankAccounts"> | null>(null);
  const full = useQuery(
    bank.getBankAccount,
    schoolId && selected && allowed ? { schoolId, bankAccountId: selected } : "skip",
  );
  const [draft, setDraft] = useState<typeof empty | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [replacementId, setReplacement] = useState<Id<"schoolBankAccounts"> | undefined>();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  const [banks, setBanks] = useState<BankOption[]>([]);
  const [resolving, setResolving] = useState(false);
  const [resolvedName, setResolvedName] = useState<string | null>(null);
  const [linkingSubaccount, setLinkingSubaccount] = useState(false);
  const [linkBankCode, setLinkBankCode] = useState("");

  const add = useMutation(bank.addBankAccount);
  const edit = useMutation(bank.editBankAccount);
  const archive = useMutation(bank.archiveBankAccount);
  const primary = useMutation(bank.setPrimaryBankAccount);
  const fetchNigerianBanks = useAction(splitApi.listNigerianBanks);
  const resolveAccount = useAction(splitApi.resolveNigerianBankAccount);
  const linkSubaccount = useAction(splitApi.linkBankAccountPaystackSubaccount);

  useEffect(() => {
    if (!schoolId || !allowed) return;
    let active = true;
    void fetchNigerianBanks({ schoolId })
      .then((list) => {
        if (active) setBanks(list);
      })
      .catch(() => {
        // Fallback handled silently; admin can still type bank details manually.
      });
    return () => {
      active = false;
    };
  }, [schoolId, allowed, fetchNigerianBanks]);

  useEffect(() => {
    if (full?.bankCode) {
      setLinkBankCode(full.bankCode);
    } else if (full?.bankName && banks.length > 0) {
      const matched = banks.find(
        (b) => b.name.toLowerCase() === full.bankName.toLowerCase(),
      );
      setLinkBankCode(matched?.code ?? "");
    } else {
      setLinkBankCode("");
    }
    setResolvedName(full?.verifiedAccountName ?? null);
  }, [full, banks]);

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
          bankCode: full.bankCode ?? "",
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

  async function perform(actionFn: () => Promise<unknown>, successMessage?: string) {
    setPending(true);
    setMessage("");
    try {
      await actionFn();
      setMessage(
        successMessage ??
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
    setResolvedName(null);
    setEditing(true);
  }

  async function handleVerifyNuban() {
    if (!schoolId) return;
    const bankCode = value.bankCode.trim();
    const accountNumber = value.accountNumber.replace(/\s+/g, "").trim();
    if (!bankCode || !accountNumber) {
      setMessage("Select a Nigerian bank and enter a 10-digit account number first.");
      return;
    }
    setResolving(true);
    setMessage("");
    try {
      const result = await resolveAccount({ schoolId, bankCode, accountNumber });
      setResolvedName(result.accountName);
      setVersion(version ?? full?.updatedAt ?? null);
      setDraft({
        ...value,
        accountName: result.accountName,
        accountNumber: result.accountNumber,
      });
      setMessage(`Verified account name: ${result.accountName}`);
    } catch (error) {
      setResolvedName(null);
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not verify NUBAN account with Paystack.",
      );
    } finally {
      setResolving(false);
    }
  }

  async function handleLinkSubaccount() {
    if (!schoolId || !selected || !full) return;
    const effectiveBankCode = linkBankCode || value.bankCode;
    if (!effectiveBankCode) {
      setMessage("Select a Nigerian bank before linking a Paystack payout subaccount.");
      return;
    }
    setLinkingSubaccount(true);
    setMessage("");
    try {
      const bankObj = banks.find((b) => b.code === effectiveBankCode);
      const res = await linkSubaccount({
        schoolId,
        bankAccountId: selected,
        bankCode: effectiveBankCode,
        bankName: bankObj?.name ?? full.bankName,
        confirmation,
      });
      setConfirmation("");
      setResolvedName(res.verifiedAccountName);
      setMessage(
        `Paystack payout subaccount linked (${[
          res.testSubaccountCode ? `Test: ${res.testSubaccountCode}` : null,
          res.liveSubaccountCode ? `Live: ${res.liveSubaccountCode}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}). Verified holder: ${res.verifiedAccountName}.`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not link Paystack payout subaccount.",
      );
    } finally {
      setLinkingSubaccount(false);
    }
  }

  return (
    <WorkspacePanel
      compact
      title="Invoice bank accounts & Paystack payout"
      action={
        <button
          type="button"
          className={workspacePrimaryClass}
          disabled={pending}
          onClick={() => openForm(null)}
        >
          Add bank account
        </button>
      }
    >
      <div className="space-y-3 border-t border-ui-border p-3.5 text-sm">
        {!accounts.length ? (
          <div>
            <p className="font-extrabold">No bank accounts added</p>
            <p className="text-xs text-ui-fg-muted">
              The first active account becomes the default for invoice payment instructions and Paystack split payouts.
            </p>
          </div>
        ) : (
          <>
            <p className="text-xs text-ui-fg-muted">
              Verify your Nigerian bank account via NUBAN and link it for automatic Paystack split payouts. All changes are audited.
            </p>
            <ul className="divide-y divide-ui-border">
              {accounts.map((account) => (
                <li
                  key={account._id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{account.label || account.bankName}</strong>
                    <span className="text-xs text-ui-fg-muted">{account.accountNumber}</span>
                    <StatusBadge label={account.status === "active" ? "Active" : "Archived"} />
                    {account.isDefault && <StatusBadge label="Default" />}
                    {account.verifiedAccountName && (
                      <StatusBadge label={`Verified: ${account.verifiedAccountName}`} tone="success" />
                    )}
                    {account.paystackTestSubaccountCode && (
                      <StatusBadge label={`Test: ${account.paystackTestSubaccountCode}`} tone="neutral" />
                    )}
                    {account.paystackLiveSubaccountCode && (
                      <StatusBadge label={`Live: ${account.paystackLiveSubaccountCode}`} tone="success" />
                    )}
                  </div>
                  <button
                    type="button"
                    className={workspaceControlClass}
                    onClick={() => openForm(account._id)}
                  >
                    Review / edit
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {editing && (
          selected && !full ? (
            <p className="text-xs text-ui-fg-muted">Loading account metadata…</p>
          ) : (
            <form
              className="grid gap-3 border-t border-ui-border pt-3.5"
              onSubmit={(e) => {
                e.preventDefault();
                const payload = {
                  bankName: value.bankName,
                  ...(value.bankCode ? { bankCode: value.bankCode } : {}),
                  accountName: value.accountName,
                  accountNumber: value.accountNumber,
                  currency: value.currency,
                  label: value.label || undefined,
                  branch: value.branch || undefined,
                  sortCode: value.sortCode || undefined,
                  iban: value.iban || undefined,
                  swift: value.swift || undefined,
                  transferNote: value.transferNote || undefined,
                };
                void perform(() =>
                  selected && full
                    ? edit({
                        schoolId,
                        bankAccountId: selected,
                        ...payload,
                        expectedUpdatedAt: version ?? full.updatedAt,
                        confirmation,
                      })
                    : add({ schoolId, ...payload, isDefault: false, confirmation }),
                );
              }}
            >
              <fieldset
                disabled={pending || linkingSubaccount || full?.status === "archived"}
                className="grid gap-3 sm:grid-cols-2"
              >
                <legend className="mb-2 font-extrabold">
                  {selected ? "Bank account details" : "Add a bank account"}
                </legend>
                {selected && full && (
                  <p className="sm:col-span-2 text-xs text-ui-fg-muted">
                    Stored number: {full.maskedAccountNumber}. Re-enter the complete account number to save any edit; stored bank numbers are never revealed by this screen.
                  </p>
                )}

                {banks.length > 0 && (
                  <label className="grid gap-1 text-xs font-extrabold sm:col-span-2">
                    Nigerian bank (for live NUBAN verification &amp; Paystack payout)
                    <div className="flex flex-wrap gap-2">
                      <select
                        className={`${workspaceInputClass} flex-1 min-w-[220px]`}
                        value={value.bankCode}
                        onChange={(e) => {
                          const code = e.target.value;
                          const chosen = banks.find((b) => b.code === code);
                          setVersion(version ?? full?.updatedAt ?? null);
                          setLinkBankCode(code);
                          setDraft({
                            ...value,
                            bankCode: code,
                            bankName: chosen?.name ?? value.bankName,
                          });
                        }}
                      >
                        <option value="">Select Nigerian bank…</option>
                        {banks.map((b) => (
                          <option key={b.code} value={b.code}>
                            {b.name} ({b.code})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={resolving || !value.bankCode || !value.accountNumber}
                        onClick={() => void handleVerifyNuban()}
                        className={workspaceControlClass}
                      >
                        {resolving ? "Verifying…" : "Verify account name"}
                      </button>
                    </div>
                    {resolvedName && (
                      <span className="text-[11px] font-semibold text-status-success-fg">
                        Paystack verified name: {resolvedName}
                      </span>
                    )}
                  </label>
                )}

                {editableFields.map((field) => (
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
                  disabled={pending || linkingSubaccount || full?.status === "archived"}
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  placeholder="CONFIRM"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  className={workspacePrimaryClass}
                  disabled={
                    pending ||
                    linkingSubaccount ||
                    full?.status === "archived" ||
                    confirmation !== "CONFIRM"
                  }
                >
                  Save bank details
                </button>

                {selected && full?.status === "active" && full.currency === "NGN" && (
                  <button
                    type="button"
                    className={workspaceControlClass}
                    disabled={
                      pending ||
                      linkingSubaccount ||
                      confirmation !== "CONFIRM" ||
                      !(linkBankCode || value.bankCode)
                    }
                    onClick={() => void handleLinkSubaccount()}
                  >
                    {linkingSubaccount
                      ? "Linking Paystack payout…"
                      : full.paystackTestSubaccountCode || full.paystackLiveSubaccountCode
                        ? "Update Paystack payout subaccount"
                        : "Link Paystack payout subaccount"}
                  </button>
                )}

                <button
                  type="button"
                  className={workspaceControlClass}
                  disabled={pending || linkingSubaccount}
                  onClick={() => {
                    setEditing(false);
                    setSelected(null);
                    setDraft(null);
                    setVersion(null);
                    setConfirmation("");
                  }}
                >
                  Cancel
                </button>
              </div>

              {selected && full?.status === "active" && (
                <div className="space-y-2 border-t border-ui-border pt-3">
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
                  <label className="grid gap-1 text-xs font-extrabold">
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
            </form>
          )
        )}

        {message && (
          <p role="status" className="text-xs font-semibold text-ui-fg-muted">
            {message}
          </p>
        )}
      </div>
    </WorkspacePanel>
  );
}
