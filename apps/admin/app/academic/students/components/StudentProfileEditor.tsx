"use client";

import { getUserFacingErrorMessage, isValidPhoneNumber } from "@school/shared";
import { normalizePersonName, normalizeStructuredPersonName } from "@school/shared/name-format";
import { useDirtyForm } from "@school/shared/drafts";
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { CheckCircle2, Trash2, UserCog, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { ArchiveStudentConfirmation } from "./ArchiveStudentConfirmation";
import { StudentLifecyclePanel } from "./StudentLifecyclePanel";
import {
  AdmissionNumberGovernanceFields,
  hasCompleteAdmissionNumberOverride,
  type AdmissionCounterDecision,
} from "./AdmissionNumberGovernanceFields";
import { PortalCredentialPanel } from "./PortalCredentialPanel";
import { StudentFamilyPanel } from "./StudentFamilyPanel";
import { StudentPhotoPanel } from "./StudentPhotoPanel";
import { StudentProfileFormFields } from "./StudentProfileFormFields";
import { uploadStudentPhoto } from "./studentPhotoUpload";
import type { ClassSummary, EnrollmentNotice } from "./types";

interface StudentProfileEditorProps {
  studentId: string | null;
  classes: ClassSummary[];
  onNotice: (notice: EnrollmentNotice) => void;
  onStudentArchived?: (studentId: string) => void;
  onViewAttestation?: (studentId: string) => void;
  variant?: "inline" | "sheet";
  section?: "profile" | "placement" | "family" | "history";
  familyHref?: string;
  activeTab?: "profile" | "family";
  onTabChange?: (tab: "profile" | "family") => void;
}

type StudentProfile = FunctionReturnType<
  typeof api.functions.academic.studentEnrollment.getStudentProfile
>;

function toDateInput(value: number | null) {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

export function StudentProfileEditor({
  studentId,
  classes,
  onNotice,
  onStudentArchived,
  onViewAttestation,
  variant,
  section,
  familyHref,
  activeTab = "profile",
  onTabChange,
}: StudentProfileEditorProps) {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? workspaceAccess.branch.schoolId as Id<"schools">
      : null;
  const canOverrideAdmissionNumber = Boolean(
    workspaceAccess?.state === "ready" &&
      workspaceAccess.effectiveCapabilities.includes(
        "enrollment.admissions.override_number",
      ),
  );
  const studentProfile = useQuery(
    api.functions.academic.studentEnrollment.getStudentProfile,
    studentId
      ? {
          studentId: studentId as Id<"students">,
          ...(schoolId ? { schoolId: schoolId as Id<"schools"> } : {}),
        }
      : "skip",
  );
  const updateStudent = useMutation(
    "functions/academic/studentEnrollment:updateStudent" as never,
  );
  const saveStudentPhoto = useAction(
    "functions/academic/studentEnrollment:saveStudentPhoto" as never,
  );
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [fullName, setFullName] = useState("");
  const [structuredName, setStructuredName] = useState(false);
  const [addressMode, setAddressMode] = useState<"residential" | "different" | "legacy">("legacy");
  const [emergencyContactMode, setEmergencyContactMode] = useState<"primary" | "override" | "legacy">("legacy");
  const [lastName, setLastName] = useState("");
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);
  const [overrideCounterDecision, setOverrideCounterDecision] =
    useState<AdmissionCounterDecision>("");
  const [advanceCounterTo, setAdvanceCounterTo] = useState("");
  const [classId, setClassId] = useState("");
  const [classReview, setClassReview] = useState<{ classId: string; expectedClassId: string; expectedSessionId: string | null } | null>(null);
  const [houseName, setHouseName] = useState("");
  const [gender, setGender] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [guardianPhone, setGuardianPhone] = useState("");
  const [address, setAddress] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [isPhotoProcessing, setIsPhotoProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<{ studentId: string; schoolId: string } | null>(null);
  const admissionNumbering = useQuery(
    "functions/academic/admissionNumbers:getAdmissionNumberPolicy" as never,
    schoolId ? ({ schoolId } as never) : ("skip" as never),
  ) as { policy: { pattern: string } | null } | undefined;
  const selectedLevel = classes.find((item) => item._id === classId)?.level;
  const numbering = useQuery(
    "functions/academic/admissionNumbers:getAdmissionNumberPolicy" as never,
    schoolId && selectedLevel && advanceCounterTo
      ? ({ schoolId, level: selectedLevel } as never)
      : ("skip" as never),
  ) as
    | {
        version: number;
        formatVersion: string | null;
        counter: { key: string; configVersion: number } | null;
        activeSessionId: string | null;
        resetPeriod: string | null;
        nextSequence: number | null;
      }
    | undefined;

  const resetProfileFields = useCallback((profile: StudentProfile) => {
    setFirstName(profile.firstName ?? "");
    setMiddleName(profile.middleName ?? "");
    setFullName(profile.displayName);
    setStructuredName(Boolean(profile.firstName && profile.lastName));
    setAddressMode(profile.addressMode ?? "legacy");
    setEmergencyContactMode(profile.emergencyContactMode ?? "legacy");
    setLastName(profile.lastName ?? "");
    setAdmissionNumber(profile.admissionNumber ?? "");
    setOverrideReason("");
    setOverrideConfirmed(false);
    setOverrideCounterDecision("");
    setAdvanceCounterTo("");
    setClassId(profile.classId);
    setClassReview(null);
    setHouseName(profile.houseName ?? "");
    setGender(profile.gender ?? "");
    setDateOfBirth(toDateInput(profile.dateOfBirth));
    setGuardianName(profile.guardianName ?? "");
    setGuardianPhone(profile.guardianPhone ?? "");
    setAddress(profile.storedAddress ?? profile.address ?? "");
    setPhotoFile(null);
    setIsPhotoProcessing(false);
  }, []);

  useEffect(() => {
    if (studentProfile) resetProfileFields(studentProfile);
  }, [resetProfileFields, studentProfile]);

  useEffect(() => {
    setArchiveTarget(null);
  }, [studentId, schoolId]);

  const previewUrl = useMemo(() => {
    if (photoFile) return URL.createObjectURL(photoFile);
    return studentProfile?.photoUrl ?? null;
  }, [photoFile, studentProfile?.photoUrl]);

  const displayName = structuredName ? [firstName.trim(), middleName.trim(), lastName.trim()].filter(Boolean).join(" ") : fullName;
  const normalizeName = () => {
    const parts = normalizeStructuredPersonName({ firstName, middleName, lastName });
    setFirstName(parts.firstName ?? ""); setMiddleName(parts.middleName ?? ""); setLastName(parts.lastName ?? "");
  };
  const admissionNumberChanged = Boolean(
    studentProfile &&
    admissionNumber.trim() !== studentProfile.admissionNumber,
  );
  const profileDirty = Boolean(studentProfile && (
    fullName !== studentProfile.displayName || structuredName !== Boolean(studentProfile.firstName && studentProfile.lastName) ||
    middleName !== (studentProfile.middleName ?? "") ||
    addressMode !== (studentProfile.addressMode ?? "legacy") || emergencyContactMode !== (studentProfile.emergencyContactMode ?? "legacy") ||
    firstName !== (studentProfile.firstName ?? "") ||
    lastName !== (studentProfile.lastName ?? "") ||
    admissionChanged(admissionNumber, studentProfile.admissionNumber) ||
    classId !== studentProfile.classId ||
    houseName !== (studentProfile.houseName ?? "") ||
    gender !== (studentProfile.gender ?? "") ||
    dateOfBirth !== toDateInput(studentProfile.dateOfBirth) ||
    guardianName !== (studentProfile.guardianName ?? "") ||
    guardianPhone !== (studentProfile.guardianPhone ?? "") ||
    address !== (studentProfile.storedAddress ?? studentProfile.address ?? "") ||
    photoFile !== null ||
    overrideReason !== "" || overrideConfirmed ||
    overrideCounterDecision !== "" || advanceCounterTo !== ""
  ));
  useDirtyForm({
    name: "Student profile edits",
    isDirty: profileDirty || isSaving || isArchiving || isPhotoProcessing,
    discard: () => {
      if (isSaving || isArchiving || isPhotoProcessing)
        throw new Error("Wait for the student profile operation to finish before leaving.");
      if (studentProfile) resetProfileFields(studentProfile);
    },
  });
  const admissionNumberOverrideReady =
    !admissionNumberChanged ||
    hasCompleteAdmissionNumberOverride({
      canOverride: canOverrideAdmissionNumber,
      confirmed: overrideConfirmed,
      reason: overrideReason,
      counterDecision: overrideCounterDecision,
      advanceCounterTo,
    });

  useEffect(() => {
    return () => {
      if (photoFile) URL.revokeObjectURL(previewUrl ?? "");
    };
  }, [photoFile, previewUrl]);

  if (!studentId) {
    return (
      <div className="flex flex-col items-center justify-center h-40 rounded-2xl border-2 border-dashed border-ui-border bg-ui-surface-subtle text-center">
        <p className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-widest">
          Select Record
        </p>
        <p className="mt-1 text-xs text-ui-fg-muted max-w-[140px]">
          Select a student to edit their full profile details.
        </p>
      </div>
    );
  }

  if (studentProfile === undefined) {
    return (
      <div className="p-8 text-center text-xs font-bold text-ui-fg-muted uppercase tracking-widest animate-pulse">
        Syncing Record...
      </div>
    );
  }

  if (studentProfile.enrollmentStatus === "transferred_out") {
    return (
      <div className="space-y-5">
        <StudentLifecyclePanel key={studentProfile._id} profile={studentProfile} />
        <section className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
            Source-school profile
          </h3>
          <dl
            className="grid gap-3 sm:grid-cols-2"
            aria-label="Source-school student profile"
          >
            {[
              ["Name", studentProfile.displayName],
              ["Admission number", studentProfile.admissionNumber],
              ["Source class", studentProfile.className],
              ["House", studentProfile.houseName],
              ["Gender", studentProfile.gender],
              ["Birth date", toDateInput(studentProfile.dateOfBirth)],
              ["Address", studentProfile.address],
              [
                "Emergency contact",
                studentProfile.emergencyContact?.name ?? studentProfile.guardianName,
              ],
              [
                "Contact phone",
                studentProfile.emergencyContact?.phone ?? studentProfile.guardianPhone,
              ],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-lg border border-ui-border bg-ui-surface-subtle px-3 py-2"
              >
                <dt className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  {label}
                </dt>
                <dd className="mt-0.5 text-xs font-medium text-ui-fg break-words">
                  {value || "Not recorded"}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    );
  }

  const handleSave = async (review?: NonNullable<typeof classReview>) => {
    if (isSaving) return;
    if (classId !== studentProfile.classId && !review) {
      setClassReview({ classId, expectedClassId: studentProfile.classId, expectedSessionId: studentProfile.activeSessionId ?? null });
      return;
    }
    if (!admissionNumberOverrideReady) {
      onNotice({
        tone: "error",
        message:
          "Admission-number changes require override permission, an audit reason, confirmation, and an explicit counter decision.",
      });
      return;
    }

    if (guardianPhone !== (studentProfile.guardianPhone ?? "") && guardianPhone.trim() && !isValidPhoneNumber(guardianPhone)) {
      onNotice({
        tone: "error",
        message: "Enter a valid contact phone number (e.g. +234...).",
      });
      return;
    }

    const admissionChanged =
      admissionNumber.trim() !== studentProfile.admissionNumber;
    if (
      admissionChanged &&
      (!canOverrideAdmissionNumber ||
        !overrideConfirmed ||
        overrideReason.trim().length < 8)
    ) {
      onNotice({
        tone: "error",
        message:
          "Confirm the admission-number correction and provide an 8–240 character reason.",
      });
      return;
    }
    if (
      admissionChanged &&
      advanceCounterTo &&
      (!numbering?.formatVersion ||
        !numbering.counter ||
        numbering.nextSequence === null)
    ) {
      onNotice({
        tone: "error",
        message: "Review the current counter before explicitly advancing it.",
      });
      return;
    }

    setIsSaving(true);
    try {
      const submittedName = normalizeStructuredPersonName({ firstName, middleName, lastName });
      const savedDisplayName = structuredName
        ? [submittedName.firstName, submittedName.middleName, submittedName.lastName].filter(Boolean).join(" ")
        : normalizePersonName(fullName);
      await updateStudent({
        schoolId: schoolId ?? undefined,
        studentId,
        ...(structuredName ? (firstName !== studentProfile.firstName || middleName !== (studentProfile.middleName ?? "") || lastName !== studentProfile.lastName ? { firstName, middleName: middleName.trim() || null, lastName } : {}) : (fullName !== studentProfile.displayName || studentProfile.firstName ? { name: fullName } : {})),
        admissionNumber: admissionNumberChanged ? admissionNumber : undefined,
        overrideReason: admissionNumberChanged
          ? overrideReason.trim()
          : undefined,
        overrideConfirmed: admissionNumberChanged
          ? overrideConfirmed
          : undefined,
        overrideCounterDecision: admissionNumberChanged
          ? overrideCounterDecision || undefined
          : undefined,
        advanceCounterTo:
          admissionNumberChanged && overrideCounterDecision === "advance"
            ? Number(advanceCounterTo)
            : undefined,
        numberingVersion:
          admissionNumberChanged && overrideCounterDecision === "advance"
            ? numbering?.version
            : undefined,
        numberingFormatVersion:
          admissionNumberChanged && overrideCounterDecision === "advance"
            ? numbering?.formatVersion
            : undefined,
        numberingCounterKey:
          admissionNumberChanged && overrideCounterDecision === "advance"
            ? numbering?.counter?.key
            : undefined,
        numberingCounterVersion:
          admissionNumberChanged && overrideCounterDecision === "advance"
            ? numbering?.counter?.configVersion
            : undefined,
        numberingSessionId:
          admissionNumberChanged && overrideCounterDecision === "advance"
            ? numbering?.activeSessionId ?? undefined
            : undefined,
        numberingResetPeriod:
          admissionNumberChanged && overrideCounterDecision === "advance"
            ? numbering?.resetPeriod ?? undefined
            : undefined,
        ...(studentProfile.enrollmentStatus === "active" && review ? { classId: review.classId, confirmClassAssignment: true, expectedClassId: review.expectedClassId, expectedSessionId: review.expectedSessionId } : {}),
        houseName: houseName || null,
        gender: gender || null,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth).getTime() : null,
        guardianName: guardianName !== (studentProfile.guardianName ?? "") ? guardianName || null : undefined,
        guardianPhone: guardianPhone !== (studentProfile.guardianPhone ?? "") ? guardianPhone || null : undefined,
        address: address !== (studentProfile.storedAddress ?? studentProfile.address ?? "") ? address || null : undefined,
        addressMode: addressMode !== (studentProfile.addressMode ?? "legacy") && addressMode !== "legacy" ? addressMode : undefined,
        emergencyContactMode: emergencyContactMode !== (studentProfile.emergencyContactMode ?? "legacy") && emergencyContactMode !== "legacy" ? emergencyContactMode : undefined,
      } as never);
      setClassReview(null);

      let photoUploadError: string | null = null;
      if (photoFile) {
        try {
          await uploadStudentPhoto(photoFile, studentId, saveStudentPhoto, schoolId ?? undefined);
          setPhotoFile(null);
        } catch (photoErr) {
          photoUploadError = getUserFacingErrorMessage(photoErr, "Photo upload failed.");
        }
      }

      if (photoUploadError) {
        onNotice({
          tone: "warning",
          message: `${savedDisplayName} updated, but photo upload failed (${photoUploadError}). You can retry uploading the photo.`,
        });
      } else {
        onNotice({
          tone: "success",
          message: `${savedDisplayName} updated.`,
        });
      }
    } catch (error) {
      onNotice({
        tone: "error",
        message: `${getUserFacingErrorMessage(error, "Update failed.")} If the assignment changed, reload and review it before saving again.`,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleArchive = () => {
    if (schoolId) setArchiveTarget({ studentId, schoolId });
  };

  return (
    <div className="space-y-6">
      {!section && variant !== "sheet" && (
        <div className="flex items-center justify-between pb-4 border-b border-ui-border">
          <div className="flex items-center gap-2">
            <div className="rounded-lg bg-[color:var(--melo-nav-selected)] p-2 text-ui-accent-fg">
              <UserCog className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.1em] text-ui-fg">
                Student Profile
              </h2>
              <p className="text-xs font-medium text-ui-fg-muted">
                Editing <span className="font-bold text-ui-fg">{displayName}</span> ({studentProfile.className})
              </p>
            </div>
          </div>
        </div>
      )}

      {(!section || section === "history") && <StudentLifecyclePanel key={studentProfile._id} profile={studentProfile} />}

      {!section && <div className="flex rounded-xl bg-ui-surface-subtle p-1">
        <button
          type="button"
          onClick={() => onTabChange?.("profile")}
          className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all ${
            activeTab === "profile"
              ? "bg-ui-surface text-ui-fg shadow-xs"
              : "text-ui-fg-muted hover:text-ui-fg"
          }`}
        >
          Profile Details
        </button>
        <button
          type="button"
          onClick={() => onTabChange?.("family")}
          className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all ${
            activeTab === "family"
              ? "bg-ui-surface text-ui-fg shadow-xs"
              : "text-ui-fg-muted hover:text-ui-fg"
          }`}
        >
          Family & Contacts
        </button>
      </div>}

      {(section ?? activeTab) !== "history" && ((section ?? activeTab) !== "family" ? (
        <div className="space-y-6">
          {section && <h2 className="text-lg font-bold">{section === "placement" ? "Placement" : "Identity & photo"}</h2>}
          {section !== "placement" && studentProfile.enrollmentStatus === "graduated" && (
            <div className="rounded-2xl border border-status-success-border bg-status-success-bg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="inline-flex items-center rounded-full bg-status-success-bg px-2.5 py-0.5 text-xs font-bold text-status-success-fg uppercase tracking-wider">
                    Graduated Alumnus
                  </span>
                  <p className="mt-1 text-xs text-ui-fg-muted">
                    Graduated
                    {studentProfile.graduatingSessionName ? ` in ${studentProfile.graduatingSessionName}` : ""}
                    {studentProfile.graduatingClassName ? ` from ${studentProfile.graduatingClassName}` : ""}.
                  </p>
                </div>
                {onViewAttestation && (
                  <button
                    type="button"
                    onClick={() => onViewAttestation(studentProfile._id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-status-success-bg hover:bg-status-success-bg text-status-success-fg px-3 py-1.5 text-[11px] font-bold transition shadow-xs cursor-pointer"
                  >
                    <span>Official Letter of Attestation</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="space-y-6">
            {section !== "placement" && <StudentPhotoPanel
              name={displayName}
              uploadAvailable={true}
              previewUrl={previewUrl}
              onPhotoChange={(file) => {
                setPhotoFile(file);
              }}
              onRemovePhoto={() => {
                setPhotoFile(null);
              }}
              resetKey={studentProfile._id}
              onProcessingChange={setIsPhotoProcessing}
              onValidationError={(m) => onNotice({ tone: "error", message: m })}
            />}

            <StudentProfileFormFields section={section === "placement" ? "placement" : section ? "identity" : undefined}
              firstName={firstName}
              middleName={middleName} fullName={fullName} structuredName={structuredName}
              onMiddleNameChange={setMiddleName} onFullNameChange={setFullName} onStructuredNameChange={value => { setStructuredName(value); if (!value) { setFullName(studentProfile.displayName); setFirstName(studentProfile.firstName ?? ""); setMiddleName(studentProfile.middleName ?? ""); setLastName(studentProfile.lastName ?? ""); } }} onNameBlur={normalizeName}
              addressMode={addressMode} onAddressModeChange={setAddressMode}
              emergencyContactMode={emergencyContactMode} onEmergencyContactModeChange={setEmergencyContactMode}
              lastName={lastName}
              admissionNumber={admissionNumber}
              classId={classId}
              houseName={houseName}
              gender={gender}
              dateOfBirth={dateOfBirth}
              guardianName={guardianName}
              guardianPhone={guardianPhone}
              address={address}
              classes={classes}
              placementDisabled={studentProfile.enrollmentStatus !== "active"}
              onFirstNameChange={setFirstName}
              onLastNameChange={setLastName}
              onAdmissionNumberChange={setAdmissionNumber}
              onClassIdChange={setClassId}
              onHouseNameChange={setHouseName}
              onGenderChange={setGender}
              onDateOfBirthChange={setDateOfBirth}
              onGuardianNameChange={setGuardianName}
              onGuardianPhoneChange={setGuardianPhone}
              onAddressChange={setAddress}
            />

            {section !== "placement" && <p className="text-xs text-ui-fg-muted">Address on file: {studentProfile.address || "Not recorded"}.{studentProfile.emergencyContact?.name ? ` Emergency contact: ${studentProfile.emergencyContact.name}.` : ""}</p>}

            {section !== "placement" && admissionNumberChanged && (
              <AdmissionNumberGovernanceFields
                canOverride={canOverrideAdmissionNumber}
                confirmed={overrideConfirmed}
                reason={overrideReason}
                counterDecision={overrideCounterDecision}
                advanceCounterTo={advanceCounterTo}
                policyConfigured={Boolean(admissionNumbering?.policy)}
                onConfirmedChange={setOverrideConfirmed}
                onReasonChange={setOverrideReason}
                onCounterDecisionChange={setOverrideCounterDecision}
                onAdvanceCounterToChange={setAdvanceCounterTo}
              />
            )}

            {section !== "placement" && <PortalCredentialPanel
              schoolId={schoolId ?? undefined}
              title="Student Portal Access"
              description="Set or reset the student’s portal password. Use a different password for each account."
              userId={studentProfile.userId}
              userName={studentProfile.displayName}
              email={studentProfile.email}
              onNotice={onNotice}
            />}
          </div>

          <div className="flex flex-col gap-3 pt-4 border-t border-ui-border">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={isSaving || isArchiving || isPhotoProcessing || (structuredName ? !firstName.trim() || !lastName.trim() : !fullName.trim()) || !admissionNumber.trim() || !classId || !admissionNumberOverrideReady}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-ui-accent px-6 text-sm font-bold text-ui-accent-contrast transition-all hover:brightness-95 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4 text-status-success-fg" />
              <span>
                {isSaving
                  ? "Saving Changes..."
                  : isPhotoProcessing
                    ? "Preparing photo..."
                    : section ? "Save changes" : "Save Identity"}
              </span>
            </button>
            {section !== "placement" && <button
              type="button"
              onClick={() => void handleArchive()}
              disabled={isSaving || isArchiving}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-status-error-border bg-status-error-bg px-6 text-sm font-bold text-status-error-fg transition-all hover:bg-status-error-bg disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              <span>{isArchiving ? "Archiving…" : "Archive Record"}</span>
            </button>}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="rounded-lg bg-status-success-bg p-2 text-status-success-fg">
                <Users className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-bold uppercase tracking-[0.1em] text-ui-fg">
                Household record
              </h2>
            </div>
            <p className="text-xs font-medium text-ui-fg-muted line-clamp-2">
              Manage parents and household links for{" "}
              <span className="font-bold text-ui-fg">{displayName}</span>.
            </p>
          </div>

          <StudentFamilyPanel
            schoolId={schoolId ?? undefined}
            studentId={studentProfile._id}
            studentName={displayName}
            onNotice={onNotice}
            familyHref={familyHref}
          />
        </div>
      ))}

      <ConfirmationModal isOpen={classReview !== null} onClose={() => setClassReview(null)} onConfirm={() => { if (classReview) void handleSave(classReview); }} title="Are you sure?" description={`Change the effective active-session class from ${studentProfile.className} to ${classes.find(item => item._id === classReview?.classId)?.name ?? "the selected class"}? This replaces the current assignment and updates active-session subjects. Historical selections remain unchanged.`} confirmLabel="Confirm class change" isLoading={isSaving} />
      {archiveTarget?.studentId === studentId && archiveTarget.schoolId === schoolId && schoolId && <ArchiveStudentConfirmation
        key={`${schoolId}:${studentId}`}
        studentId={studentId}
        schoolId={schoolId}
        studentName={studentProfile.displayName}
        admissionNumber={studentProfile.admissionNumber}
        onClose={() => setArchiveTarget(null)}
        onArchived={id => onStudentArchived?.(id)}
        onNotice={onNotice}
        onPendingChange={setIsArchiving}
      />}
    </div>
  );
}

function admissionChanged(current: string, original: string) {
  return current.trim() !== original;
}
