"use client";

import { useId } from "react";
import { workspaceInputClass } from "@school/ui";

export type SchoolAuthority = "primary_admin" | "proprietor";

export const schoolAuthorityLabels: Record<SchoolAuthority, string> = {
  primary_admin: "Primary Admin (Head of IT / Principal)",
  proprietor: "School Owner (Proprietor)",
};

export const primaryAdminAccess = "Can manage staff access and billing, including fees and invoices, and certify and publish report cards. This role does not grant access to change payout bank details, manage custom domains, or transfer ownership.";

export function SchoolGovernanceFields({ authority, title, onAuthority, onTitle, disabled, starting = false }: {
  authority: SchoolAuthority;
  title: string;
  onAuthority: (authority: SchoolAuthority) => void;
  onTitle: (title: string) => void;
  disabled?: boolean;
  starting?: boolean;
}) {
  const id = useId();
  return (
    <fieldset disabled={disabled} className="space-y-4">
      <div>
        <label htmlFor={`${id}-role`} className="mb-1.5 block text-sm font-semibold text-ui-fg">{starting ? "Starting role" : "New role"}</label>
        <select id={`${id}-role`} className={workspaceInputClass} value={authority} aria-describedby={`${id}-access`}
          onChange={event => onAuthority(event.target.value === "proprietor" ? "proprietor" : "primary_admin")}>
          <option value="primary_admin">{schoolAuthorityLabels.primary_admin}</option>
          <option value="proprietor">{schoolAuthorityLabels.proprietor}</option>
        </select>
        <p id={`${id}-access`} className="mt-1.5 text-xs text-ui-fg-muted">
          {authority === "proprietor" ? "Has full control of school access." : primaryAdminAccess}
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-title`} className="mb-1.5 block text-sm font-semibold text-ui-fg">Job title <span className="font-normal text-ui-fg-muted">(optional)</span></label>
        <input id={`${id}-title`} className={workspaceInputClass} value={title} maxLength={100}
          placeholder={authority === "proprietor" ? "Proprietor" : "e.g. Head of IT"}
          onChange={event => onTitle(event.target.value)} />
      </div>
    </fieldset>
  );
}
