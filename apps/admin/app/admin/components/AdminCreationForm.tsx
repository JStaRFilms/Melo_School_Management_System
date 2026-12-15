"use client";

import { useState, type FormEvent } from "react";
import { useAction } from "convex/react";
import { Crown, Loader2, UserPlus } from "lucide-react";
import { getUserFacingErrorMessage, PersonNameFields, emptyPersonName } from "@school/shared";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { api } from "@school/convex/_generated/api";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { JoiningDayField } from "@/components/lifecycle/JoiningDayField";
import type { Id } from "@school/convex/_generated/dataModel";
import { AccountNoticePanel } from "../../academic/students/components/AccountNoticePanel";

interface AdminCreationFormProps {
  schoolId: Id<"schools">;
  onSuccess: (message: string) => void;
  onError: (title: string, message: string) => void;
}

export function AdminCreationForm({ schoolId, onSuccess, onError }: AdminCreationFormProps) {
  const createSchoolAdmin = useAction(
    api.functions.academic.adminLeadership.createSchoolAdmin
  );

  const [joiningDay, setJoiningDay] = useState("");
  const [person, setPerson] = useState(emptyPersonName);
  const parts = normalizeStructuredPersonName(person);
  const name = [parts.firstName, parts.middleName, parts.lastName].filter(Boolean).join(" ");
  const [email, setEmail] = useState("");
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [completedAdminId, setCompletedAdminId] = useState<Id<"users"> | null>(null);

  const submitCreateAdmin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const normalizedEmail = email.trim().toLowerCase();
    const password = temporaryPassword.trim();
    if (!parts.firstName || !parts.lastName || !normalizedEmail || !password) {
      return;
    }

    setIsBusy(true);

    try {
      const created = await createSchoolAdmin({
        schoolId,
        name,
        firstName: parts.firstName,
        middleName: parts.middleName,
        lastName: parts.lastName,
        email: normalizedEmail,
        temporaryPassword: password,
        origin: window.location.origin,
        joiningDay: joiningDay || undefined,
      });

      setJoiningDay("");
      setCompletedAdminId(created.adminId);
      setPerson(emptyPersonName);
      setEmail("");
      setTemporaryPassword("");
      onSuccess(`${created.email} can sign in with the temporary password now.`);
    } catch (error) {
      onError("Admin not created", getUserFacingErrorMessage(error, "Failed to create admin"));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <AdminSurface intensity="low" rounded="lg" className="p-4 ring-1 ring-ui-border">
      <div className="mb-4 flex items-start justify-between gap-4 border-b border-ui-border pb-2.5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold tracking-tight text-ui-fg">
            Create Admin
          </h2>
        </div>
        <div className="rounded-lg bg-ui-surface p-1.5 text-ui-fg-muted shadow-sm ring-1 ring-ui-border">
          <UserPlus className="h-3.5 w-3.5" />
        </div>
      </div>

      <form onSubmit={submitCreateAdmin} className="space-y-4">
        <JoiningDayField
          value={joiningDay}
          onChange={setJoiningDay}
          disabled={isBusy}
        />
        <div className="space-y-3">
          <PersonNameFields value={person} onChange={setPerson} />
          <div className="space-y-1">
            <label className="text-[9px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted pl-1">
              Work Email
            </label>
            <input
              type="email"
              aria-label="Work email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@school.edu"
              className="h-9 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-xs font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-border placeholder:text-ui-fg-muted"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-[9px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted pl-1">
            Temporary Password
          </label>
          <input
            type="password"
            aria-label="Temporary password"
            value={temporaryPassword}
            onChange={(e) => setTemporaryPassword(e.target.value)}
            className="h-9 w-full rounded-lg border border-ui-border bg-ui-surface px-3 font-mono text-xs font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:bg-ui-surface"
          />
        </div>

        <button
          type="submit"
          disabled={!name.trim() || !email.trim() || !temporaryPassword.trim() || isBusy}
          className="group relative inline-flex h-9 w-full items-center justify-center gap-2 overflow-hidden rounded-lg bg-ui-accent px-6 text-[10px] font-bold uppercase tracking-[0.2em] text-ui-accent-contrast transition-all hover:brightness-95 hover:shadow-xl hover:shadow-[color:var(--melo-border)] disabled:opacity-50"
        >
          {isBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Crown className="h-3.5 w-3.5 opacity-60 transition-opacity" />
          )}
          {isBusy ? "Processing..." : "Authorize Role"}
        </button>
      </form>
      {completedAdminId && <AccountNoticePanel schoolId={schoolId} userId={completedAdminId} />}
    </AdminSurface>
  );
}
