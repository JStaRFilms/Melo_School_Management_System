"use client";

import { MobileProgressIndicator } from "@school/shared";
import type { DraftStatus } from "@school/shared/drafts";
import { Sparkles,UserPlus } from "lucide-react";
import { useId, useState,type FormEvent, type ReactNode, type RefObject } from "react";
import {
  AdmissionNumberGovernanceFields,
  hasCompleteAdmissionNumberOverride,
  type AdmissionCounterDecision,
} from "./AdmissionNumberGovernanceFields";
import { StudentCreationOptionalFields } from "./StudentCreationOptionalFields";
import { JoiningDayField } from "@/components/lifecycle/JoiningDayField";
import { StudentPhotoPanel } from "./StudentPhotoPanel";
import type { Id } from "@school/convex/_generated/dataModel";
import type { ClassSummary } from "./types";
import { AdmissionContactFields } from "./AdmissionContactFields";
import type { AdmissionContact } from "./admissionContact";

interface StudentCreationFormProps {
  schoolId?: Id<"schools">;
  selectedClassName: string;
  admissionDay?: string;
  onAdmissionDayChange?: (day: string) => void;
  studentFirstName: string;
  studentMiddleName: string;
  onStudentMiddleNameChange: (value: string) => void;
  contact: AdmissionContact;
  onContactChange: (value: AdmissionContact) => void;
  emergencyContactMode: "primary" | "override" | "legacy";
  onEmergencyContactModeChange: (value: "primary" | "override" | "legacy") => void;
  children?: ReactNode;
  locked?: boolean;
  draftStatus?: DraftStatus;
  draftLastSavedAt?: number | null;
  studentLastName: string;
  admissionNumber: string;
  admissionNumberMode: "automatic" | "manual";
  numberingPolicyConfigured: boolean;
  numberingPolicyLoading: boolean;
  numberingPreview: string | null;
  canOverrideAdmissionNumber: boolean;
  overrideReason: string;
  overrideConfirmed: boolean;
  overrideCounterDecision: AdmissionCounterDecision;
  advanceCounterTo: string;
  gender: string;
  houseName: string;
  dateOfBirth: string;
  guardianName: string;
  guardianPhone: string;
  address: string;
  photoPreviewUrl: string | null;
  photoResetKey: number;
  isSubmitting: boolean;
  classes?: ClassSummary[];
  selectedClassId?: string | null;
  onClassIdChange?: (value: string) => void;
  variant?: "inline" | "sheet";
  sectionRef: RefObject<HTMLDivElement>;
  inputRef: RefObject<HTMLInputElement>;
  onStudentFirstNameChange: (value: string) => void;
  onStudentFirstNameBlur: (value: string) => void;
  onStudentLastNameChange: (value: string) => void;
  onStudentLastNameBlur: (value: string) => void;
  onAdmissionNumberChange: (value: string) => void;
  onAdmissionNumberModeChange: (value: "automatic" | "manual") => void;
  onOverrideReasonChange: (value: string) => void;
  onOverrideConfirmedChange: (value: boolean) => void;
  onOverrideCounterDecisionChange: (value: AdmissionCounterDecision) => void;
  onAdvanceCounterToChange: (value: string) => void;
  onGenderChange: (value: string) => void;
  onHouseNameChange: (value: string) => void;
  onDateOfBirthChange: (value: string) => void;
  onGuardianNameChange: (value: string) => void;
  onGuardianPhoneChange: (value: string) => void;
  onAddressChange: (value: string) => void;
  onPhotoChange: (file: File | null) => void;
  onRemovePhoto: () => void;
  onPhotoValidationError: (message: string) => void;
  onSubmit: (event: FormEvent) => Promise<void>;
}

export function StudentCreationForm({
  selectedClassName,
  admissionDay = "",
  onAdmissionDayChange,
  studentFirstName,
  studentMiddleName,
  onStudentMiddleNameChange,
  schoolId,
  contact,
  onContactChange,
  emergencyContactMode,
  onEmergencyContactModeChange,
  children,
  locked = false,
  draftStatus,
  draftLastSavedAt,
  studentLastName,
  admissionNumber,
  admissionNumberMode,
  numberingPolicyConfigured,
  numberingPolicyLoading,
  numberingPreview,
  canOverrideAdmissionNumber,
  overrideReason,
  overrideConfirmed,
  overrideCounterDecision,
  advanceCounterTo,
  gender,
  houseName,
  dateOfBirth,
  guardianName,
  guardianPhone,
  address,
  photoPreviewUrl,
  photoResetKey,
  isSubmitting,
  classes,
  selectedClassId,
  onClassIdChange,
  sectionRef,
  inputRef,
  onStudentFirstNameChange,
  onStudentFirstNameBlur,
  onStudentLastNameChange,
  onStudentLastNameBlur,
  onAdmissionNumberChange,
  onAdmissionNumberModeChange,
  onOverrideReasonChange,
  onOverrideConfirmedChange,
  onOverrideCounterDecisionChange,
  onAdvanceCounterToChange,
  onGenderChange,
  onHouseNameChange,
  onDateOfBirthChange,
  onGuardianNameChange,
  onGuardianPhoneChange,
  onAddressChange,
  onPhotoChange,
  onRemovePhoto,
  onPhotoValidationError,
  onSubmit,
}: StudentCreationFormProps) {
  const [isPhotoProcessing, setIsPhotoProcessing] = useState(false);
  const admissionNumberSourceName = useId();
  const governedManualNumber =
    numberingPolicyConfigured && admissionNumberMode === "manual";
  const admissionNumberReady = numberingPolicyConfigured
    ? admissionNumberMode === "automatic" ||
      (Boolean(admissionNumber.trim()) &&
        hasCompleteAdmissionNumberOverride({
          canOverride: canOverrideAdmissionNumber,
          confirmed: overrideConfirmed,
          reason: overrideReason,
          counterDecision: overrideCounterDecision,
          advanceCounterTo,
        }))
    : Boolean(admissionNumber.trim());
  const contactReady = contact.contactChoice === "none" ||
    (contact.contactChoice === "existing"
      ? Boolean(contact.selectedContactId)
      : Boolean(contact.parentFirstName.trim() && contact.parentLastName.trim() &&
          contact.parentEmail.trim() &&
          (contact.parentAddressMode !== "different" || contact.parentAddressOverride.trim())));

  return (
    <div ref={sectionRef} className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-[color:var(--melo-nav-selected)] p-2 text-ui-accent-fg">
            <UserPlus className="h-4 w-4" />
          </div>
          <h2 className="text-sm font-bold uppercase tracking-[0.1em] text-ui-fg">
            Admit student
          </h2>
        </div>
        <p className="text-xs font-medium text-ui-fg-muted">
          Enrolling to <span className="font-bold text-ui-fg">{selectedClassName}</span>. Profile details can be updated later.
        </p>
      </div>

      <MobileProgressIndicator mode="sections" draftStatus={draftStatus} lastSavedAt={draftLastSavedAt} sections={[
        { id: "placement", title: "Class placement", isValid: Boolean(selectedClassId) },
        { id: "identity", title: "Student identity", isValid: Boolean(studentFirstName.trim() && studentLastName.trim() && gender && admissionNumberReady && !numberingPolicyLoading) },
        { id: "contacts", title: "Parents and guardians", optional: true, isValid: contactReady, hasError: contact.contactChoice === "existing" && !contact.selectedContactId },
      ]} />
      <form onSubmit={(event) => void onSubmit(event)} className="space-y-5">
        <fieldset disabled={locked || isSubmitting} className="space-y-5">
        {onAdmissionDayChange && (
          <JoiningDayField
            label="Admission day"
            value={admissionDay}
            onChange={onAdmissionDayChange}
            disabled={isSubmitting}
          />
        )}
        {classes && onClassIdChange && (
          <div className="animate-in fade-in slide-in-from-top-1">
            <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.1em] text-ui-fg-muted">
              Target Class
            </label>
            <select
              aria-label="Target class"
              value={selectedClassId ?? ""}
              onChange={(e) => onClassIdChange(e.target.value)}
              className="h-10 w-full rounded-lg border border-ui-border bg-[color:var(--melo-nav-selected)] px-3 text-sm font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-accent-fg"
              required
            >
              <option value="">Select a class</option>
              {classes.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name} ({c.level})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.1em] text-ui-fg-muted">
                First Name
              </label>
              <input
                aria-label="First name"
                ref={inputRef}
                type="text"
                value={studentFirstName}
                onChange={(event) => onStudentFirstNameChange(event.target.value)}
                onBlur={(event) => onStudentFirstNameBlur(event.target.value)}
                className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-accent-fg placeholder:text-ui-fg-muted"
                placeholder="Maryam"
                required
              />
            </div>
            <label className="text-[10px] font-bold text-ui-fg-muted">Middle name (optional)
              <input type="text" value={studentMiddleName} onChange={event => onStudentMiddleNameChange(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-ui-border px-3 text-sm text-ui-fg" />
            </label>
            <div>
              <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.1em] text-ui-fg-muted">
                Last Name
              </label>
              <input
                type="text"
                aria-label="Last name"
                value={studentLastName}
                onChange={(event) => onStudentLastNameChange(event.target.value)}
                onBlur={(event) => onStudentLastNameBlur(event.target.value)}
                className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-accent-fg placeholder:text-ui-fg-muted"
                placeholder="Hassan"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.1em] text-ui-fg-muted">
                Admission ID
              </label>
              {numberingPolicyLoading ? (
                <p role="status" className="text-xs font-medium text-ui-fg-muted">
                  Loading numbering policy…
                </p>
              ) : numberingPolicyConfigured ? (
                <fieldset className="space-y-2">
                  <legend className="sr-only">Admission number source</legend>
                  <label className="flex items-center gap-2 text-xs font-medium text-ui-fg">
                    <input
                      type="radio"
                      name={admissionNumberSourceName}
                      checked={admissionNumberMode === "automatic"}
                      onChange={() => onAdmissionNumberModeChange("automatic")}
                    />
                    Assign automatically on enrollment
                  </label>
                  <p className="rounded-lg bg-ui-surface-subtle px-3 py-2 font-mono text-xs font-bold text-ui-fg">
                    {numberingPreview ?? "Number assigned in the enrollment transaction"}
                  </p>
                  <label className="flex items-center gap-2 text-xs font-medium text-ui-fg">
                    <input
                      type="radio"
                      name={admissionNumberSourceName}
                      checked={admissionNumberMode === "manual"}
                      disabled={!canOverrideAdmissionNumber}
                      onChange={() => onAdmissionNumberModeChange("manual")}
                    />
                    Supply a historical or manual number
                  </label>
                  {admissionNumberMode === "manual" && (
                    <input
                      aria-label="Manual admission number"
                      type="text"
                      value={admissionNumber}
                      onChange={(event) => onAdmissionNumberChange(event.target.value)}
                      className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 font-mono text-xs font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-accent-fg placeholder:text-ui-fg-muted"
                      placeholder="Historical admission number"
                      required
                    />
                  )}
                </fieldset>
              ) : (
                <>
                  <input
                    type="text"
                    aria-label="Admission ID"
                    value={admissionNumber}
                    onChange={(event) => onAdmissionNumberChange(event.target.value)}
                    className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 font-mono text-xs font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-accent-fg placeholder:text-ui-fg-muted"
                    placeholder="4A-0951"
                    required
                  />
                  <p className="text-[11px] text-ui-fg-muted">
                    This branch has not configured automatic numbering, so its existing manual-ID workflow remains active.
                  </p>
                </>
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.1em] text-ui-fg-muted">
                Gender
              </label>
              <select
                aria-label="Gender"
                value={gender}
                onChange={(event) => onGenderChange(event.target.value)}
                className="h-10 w-auto min-w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-accent-fg"
                required
              >
                <option value="">Select</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
          </div>
        </div>

        {governedManualNumber && (
          <AdmissionNumberGovernanceFields
            canOverride={canOverrideAdmissionNumber}
            confirmed={overrideConfirmed}
            reason={overrideReason}
            counterDecision={overrideCounterDecision}
            advanceCounterTo={advanceCounterTo}
            policyConfigured={numberingPolicyConfigured}
            onConfirmedChange={onOverrideConfirmedChange}
            onReasonChange={onOverrideReasonChange}
            onCounterDecisionChange={onOverrideCounterDecisionChange}
            onAdvanceCounterToChange={onAdvanceCounterToChange}
          />
        )}

        <StudentPhotoPanel
          name={[studentFirstName, studentMiddleName, studentLastName].filter(Boolean).join(" ") || "Student photo"}
          uploadAvailable={true}
          previewUrl={photoPreviewUrl}
          onPhotoChange={onPhotoChange}
          onRemovePhoto={onRemovePhoto}
          helperText="Passport photo (Optional)"
          resetKey={photoResetKey}
          onProcessingChange={setIsPhotoProcessing}
          onValidationError={onPhotoValidationError}
        />

        <StudentCreationOptionalFields
          emergencyContactMode={emergencyContactMode}
          onEmergencyContactModeChange={onEmergencyContactModeChange}
          houseName={houseName}
          dateOfBirth={dateOfBirth}
          guardianName={guardianName}
          guardianPhone={guardianPhone}
          address={address}
          onHouseNameChange={onHouseNameChange}
          onDateOfBirthChange={onDateOfBirthChange}
          onGuardianNameChange={onGuardianNameChange}
          onGuardianPhoneChange={onGuardianPhoneChange}
          onAddressChange={onAddressChange}
        />

        <AdmissionContactFields schoolId={schoolId} value={contact} onChange={onContactChange} />
        {children}
        </fieldset>
        <div className="pt-2">
          <button
            type="submit"
            disabled={
              isSubmitting ||
              isPhotoProcessing ||
              !studentFirstName.trim() ||
              !studentLastName.trim() ||
              numberingPolicyLoading ||
              !admissionNumberReady ||
              !contactReady ||
              !gender.trim() ||
              !selectedClassId
            }
            className="group relative flex h-11 w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-ui-accent px-6 text-sm font-bold text-ui-accent-contrast transition-all hover:brightness-95 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4 text-ui-accent-fg" />
            <span>{isSubmitting ? "Admitting student..." : isPhotoProcessing ? "Preparing photo..." : locked ? "Retry reviewed admission" : "Admit student"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
