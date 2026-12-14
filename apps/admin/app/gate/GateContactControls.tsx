"use client";

import { useState, type FormEvent } from "react";
import { useAction } from "convex/react";
import { ConvexError } from "convex/values";
import { WorkspaceDialog } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { GateStudent } from "@/gate-store";

const revealContact = api.functions.gateContact.revealGateStudentContact;
type RevealArgs = FunctionArgs<typeof revealContact>;
type Field = RevealArgs["field"];
const reasons = {
  confirm_identity: "Confirm identity",
  contact_guardian: "Contact guardian",
  emergency: "Emergency",
} satisfies Record<RevealArgs["reason"], string>;

export function GateContactControls({ schoolId, student }: { schoolId: RevealArgs["schoolId"]; student: GateStudent }) {
  const reveal = useAction(revealContact);
  const [field, setField] = useState<Field>();
  const [result, setResult] = useState<FunctionReturnType<typeof revealContact>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const close = () => { setField(undefined); setResult(undefined); setError(undefined); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!field || busy || !navigator.onLine) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = data.get("password");
    const reason = data.get("reason");
    if (typeof password !== "string" || !password ||
        (reason !== "confirm_identity" && reason !== "contact_guardian" && reason !== "emergency")) return;
    form.reset();
    setBusy(true);
    setError(undefined);
    try {
      setResult(await reveal({ schoolId, studentId: student.studentId, field, reason, password }));
    } catch (failure) {
      const message: unknown = failure instanceof ConvexError ? failure.data : null;
      setError(message === "Incorrect password." || message === "Too many attempts. Try again in a minute."
        ? message : "Couldn’t open these details. Check your connection and permissions.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="mt-3 flex flex-wrap gap-x-4 border-t border-ui-border pt-1">
      <button type="button" className="min-h-11 text-xs text-ui-fg-muted underline underline-offset-4" onClick={() => setField("lastName")}>
        View last name
      </button>
      {student.hasEmergencyContact && <button type="button" className="min-h-11 text-xs text-ui-fg-muted underline underline-offset-4" onClick={() => setField("emergencyContact")}>
        View emergency contact
      </button>}
    </div>
    {field && <WorkspaceDialog title={field === "lastName" ? "Last name" : "Emergency contact"}
      description={`${student.firstName} · ${student.className}`} onClose={close} closeDisabled={busy}>
      {result ? <div className="space-y-2 break-words text-sm" aria-live="polite">
        {result.field === "lastName"
          ? <p>{result.lastName || "No last name on file."}</p>
          : <>
            {result.emergencyContact.name && <p className="font-bold">{result.emergencyContact.name}</p>}
            {result.emergencyContact.phone && <p>Phone: {result.emergencyContact.phone}</p>}
            {result.emergencyContact.email && <p>Email: {result.emergencyContact.email}</p>}
            {!result.emergencyContact.phone && !result.emergencyContact.email && <p>No phone or email on file.</p>}
          </>}
      </div> : <form onSubmit={submit} className="space-y-4 text-sm">
        <p>Re-enter your password to view these details. The school keeps a record of each reveal.</p>
        <label className="grid gap-1 font-semibold">Password
          <input name="password" type="password" autoComplete="current-password" required maxLength={128} disabled={busy}
            className="min-h-11 rounded-lg border border-ui-border bg-ui-surface px-3 text-base" />
        </label>
        <label className="grid gap-1 font-semibold">Reason
          <select name="reason" required defaultValue="" disabled={busy} className="min-h-11 rounded-lg border border-ui-border bg-ui-surface px-3 text-base">
            <option value="" disabled>Choose a reason</option>
            {Object.entries(reasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-status-error-fg">{error}</p>}
        <button type="submit" disabled={busy} className="min-h-11 rounded-lg border border-ui-border px-4 font-semibold disabled:opacity-60">
          {busy ? "Checking password…" : "Show details"}
        </button>
      </form>}
    </WorkspaceDialog>}
  </>;
}
