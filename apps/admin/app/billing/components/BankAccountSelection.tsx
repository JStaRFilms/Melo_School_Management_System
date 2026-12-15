"use client";

import { useQuery } from "convex/react";
import { useAuth } from "@/AuthProvider";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { workspaceInputClass } from "@school/ui";

type BankAccountSelectionProps = {
  schoolId?: Id<"schools">;
  value: string;
  onChange: (value: string) => void;
  label?: string;
  currency?: string;
};

export function BankAccountSelection(props: BankAccountSelectionProps) {
  return props.schoolId ? <BankAccountField {...props} /> : <WorkspaceBankAccountField {...props} />;
}

function WorkspaceBankAccountField(props: BankAccountSelectionProps) {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  return <BankAccountField {...props} schoolId={schoolId} />;
}

function BankAccountField({ schoolId, value, onChange, label = "Bank account (optional)", currency }: BankAccountSelectionProps) {
  const accounts = useQuery(
    api.functions.academic.bankAccounts.listBankAccounts,
    schoolId ? { schoolId } : "skip",
  );

  const activeAccounts = accounts?.filter(account => account.status === "active" && (!currency || account.currency === currency)) ?? [];

  return (
    <label className="grid gap-1 text-xs font-extrabold">
      {label}
      <select className={workspaceInputClass} value={value} disabled={!accounts} onChange={event => onChange(event.target.value)}>
        <option value="">{accounts ? "Use the school default" : "Loading bank accounts…"}</option>
        {activeAccounts.map(account => <option key={account._id} value={account._id}>
          {account.label || account.bankName} · {account.accountNumber} ({account.currency})
        </option>)}
      </select>
      <span className="font-medium text-ui-fg-muted">This account appears on the invoice payment instructions.</span>
    </label>
  );
}
