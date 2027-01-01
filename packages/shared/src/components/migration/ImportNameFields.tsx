import React, { useEffect, useState } from "react";
import { PersonNameFields, type PersonNameValue } from "../PersonNameFields";
import { normalizeStructuredPersonName } from "../../name-format";
import { useDirtyForm } from "../../drafts";
import type { StagedStudentRow } from "./Tabs/RosterReviewTab";

function rowName({ parsedData }: StagedStudentRow): PersonNameValue {
  const { firstName, middleName, lastName, name } = parsedData;
  return { firstName, middleName: middleName ?? "", lastName, fullName: name ?? [firstName, middleName, lastName].filter(Boolean).join(" "), structured: Boolean(firstName && lastName) };
}

export function ImportNameFields({ record, onPatchField }: { record: StagedStudentRow; onPatchField: (id: string, patch: Record<string, unknown>) => Promise<void> }) {
  const [value, setValue] = useState<PersonNameValue>(() => rowName(record));
  const [saving, setSaving] = useState(false);
  const original = rowName(record);
  useEffect(() => { setValue(rowName(record)); }, [record._id, record.parsedData.firstName, record.parsedData.middleName, record.parsedData.lastName, record.parsedData.name]);
  useDirtyForm({ name: "Import row name", isDirty: saving || (value.structured !== original.structured || (value.structured
    ? value.firstName !== original.firstName || value.middleName !== original.middleName || value.lastName !== original.lastName
    : value.fullName !== original.fullName)), discard: () => {
    if (saving) throw new Error("Wait for the row name to save.");
    setValue(original);
  } });
  const save = async () => {
    if (saving) return;
    const parts = normalizeStructuredPersonName(value);
    if (value.structured ? !parts.firstName || !parts.lastName : !value.fullName.trim()) return;
    setSaving(true);
    try { await onPatchField(record._id, value.structured ? { firstName: parts.firstName, middleName: parts.middleName ?? null, lastName: parts.lastName } : { name: value.fullName.trim(), firstName: "", middleName: null, lastName: "" }); }
    finally { setSaving(false); }
  };
  return <div className="min-w-[240px] space-y-2">
    <PersonNameFields value={value} onChange={setValue} allowFullName disabled={saving || record.reviewStatus === "approved"} inputClassName="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs" />
    <button type="button" disabled={saving || record.reviewStatus === "approved" || (value.structured ? !value.firstName.trim() || !value.lastName.trim() : !value.fullName.trim())} onClick={() => void save()} className="text-xs font-semibold">{saving ? "Saving name..." : "Save row name"}</button>
  </div>;
}
