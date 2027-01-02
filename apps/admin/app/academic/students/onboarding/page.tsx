"use client";

import Link from "next/link";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { FunctionArgs } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { appToast } from "@school/shared/toast";
import { useDirtyForm, type DraftPayload } from "@school/shared/drafts";
import { useAuth } from "@/AuthProvider";
import { PersistentFormDraftControls } from "@/components/drafts/PersistentFormDraftControls";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { useDraftConnection } from "@/useDraftConnection";
import { usePersistentFormDraft } from "@/usePersistentFormDraft";
import type { AdmissionCounterDecision } from "../components/AdmissionNumberGovernanceFields";
import { admissionParentGuardian, emptyAdmissionContact, restoreAdmissionContact } from "../components/admissionContact";
import { StudentCreationForm } from "../components/StudentCreationForm";
import { PortalCredentialPanel } from "../components/PortalCredentialPanel";
import { uploadStudentPhoto } from "../components/studentPhotoUpload";
import type { EnrollmentNotice } from "../components/types";
import { studentWorkspaceHref } from "../student-workspace-links";

export default function StudentOnboardingPage() {
  const { workspaceAccess, session } = useAuth();
  if (workspaceAccess?.state !== "ready") return <p role="status">Checking school access…</p>;
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  return <StudentOnboarding key={`${schoolId}:${workspaceAccess.compatibility.legacyUserId}:${session?.user.id}`}
    schoolId={schoolId} accountId={session?.user.id}
    canOverrideAdmissionNumber={workspaceAccess.effectiveCapabilities.includes("enrollment.admissions.override_number")} />;
}

function StudentOnboarding({ schoolId, accountId, canOverrideAdmissionNumber }: {
  schoolId: Id<"schools">;
  accountId?: string;
  canOverrideAdmissionNumber: boolean;
}) {
  const classes = useQuery(api.functions.academic.academicSetup.listClassOptions, { schoolId });
  const createStudent = useMutation(api.functions.academic.studentEnrollment.createStudent);
  const saveStudentPhoto = useAction(api.functions.academic.studentEnrollment.saveStudentPhoto);
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [admissionNumberMode, setAdmissionNumberMode] = useState<"automatic" | "manual">("automatic");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);
  const [overrideCounterDecision, setOverrideCounterDecision] = useState<AdmissionCounterDecision>("");
  const [advanceCounterTo, setAdvanceCounterTo] = useState("");
  const [gender, setGender] = useState("");
  const [houseName, setHouseName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [guardianPhone, setGuardianPhone] = useState("");
  const [emergencyContactMode, setEmergencyContactMode] = useState<"primary" | "override" | "legacy">("primary");
  const [address, setAddress] = useState("");
  const [selectedClassId, setSelectedClassId] = useState("");
  const [contact, setContact] = useState(emptyAdmissionContact);
  const [studentPhotoFile, setStudentPhotoFile] = useState<File | null>(null);
  const [studentPhotoResetKey, setStudentPhotoResetKey] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitting = useRef(false);
  const [duplicateReview, setDuplicateReview] = useState(false);
  const [hasReviewedRequest, setHasReviewedRequest] = useState(false);
  const [enrollmentRequestKey, setEnrollmentRequestKey] = useState(() => crypto.randomUUID());
  const [draftInstanceKey, setDraftInstanceKey] = useState(0);
  const [completedStudentId, setCompletedStudentId] = useState<Id<"students"> | null>(null);
  const submittedArgs = useRef<FunctionArgs<typeof api.functions.academic.studentEnrollment.createStudent> | null>(null);
  const firstNameInputRef = useRef<HTMLInputElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const connection = useDraftConnection();
  const selectedClassLevel = classes?.find(item => item._id === selectedClassId)?.level;
  const numbering = useQuery(api.functions.academic.admissionNumbers.getAdmissionNumberPolicy, { schoolId, ...(selectedClassLevel ? { level: selectedClassLevel } : {}) });
  const profile = useQuery(api.functions.academic.studentEnrollment.getStudentProfile, completedStudentId ? { schoolId, studentId: completedStudentId } : "skip");
  const family = useQuery(api.functions.academic.studentEnrollment.getStudentFamilyProfile, completedStudentId ? { schoolId, studentId: completedStudentId } : "skip");
  const draftData = useMemo<DraftPayload<"student_onboarding">>(() => ({
    firstName, middleName, lastName, admissionNumber, admissionNumberMode, overrideReason, overrideConfirmed,
    overrideCounterDecision, advanceCounterTo, reviewedNumbering: null, gender, houseName, dateOfBirth,
    guardianName, guardianPhone, emergencyContactMode, address, addressMode: "residential", classId: selectedClassId,
    ...contact, provisionStudentPortalAccess: false, provisionParentPortalAccess: false, enrollmentRequestKey,
  }), [firstName, middleName, lastName, admissionNumber, admissionNumberMode, overrideReason, overrideConfirmed, overrideCounterDecision, advanceCounterTo, gender, houseName, dateOfBirth, guardianName, guardianPhone, emergencyContactMode, address, selectedClassId, contact, enrollmentRequestKey]);
  const dirty = isSubmitting || Boolean(firstName || middleName || lastName || admissionNumber || gender || houseName || dateOfBirth || guardianName || guardianPhone || address || selectedClassId || contact.contactChoice !== "none" || studentPhotoFile || admissionNumberMode !== "automatic" || overrideReason || overrideConfirmed || overrideCounterDecision || advanceCounterTo || emergencyContactMode !== "primary");
  const draft = usePersistentFormDraft({
    formKey: "student_onboarding", schoolId, accountId, connection, currentData: draftData,
    isDirty: dirty, instanceKey: draftInstanceKey,
    onRestore: payload => {
      setFirstName(payload.firstName); setMiddleName(payload.middleName ?? ""); setLastName(payload.lastName);
      setAdmissionNumber(payload.admissionNumber); setAdmissionNumberMode(payload.admissionNumberMode);
      setOverrideReason(payload.overrideReason); setOverrideConfirmed(payload.overrideConfirmed);
      setOverrideCounterDecision(payload.overrideCounterDecision); setAdvanceCounterTo(payload.advanceCounterTo);
      setGender(payload.gender); setHouseName(payload.houseName); setDateOfBirth(payload.dateOfBirth);
      setGuardianName(payload.guardianName); setGuardianPhone(payload.guardianPhone);
      setEmergencyContactMode(payload.emergencyContactMode ?? (payload.guardianName || payload.guardianPhone ? "legacy" : "primary"));
      setAddress(payload.address); setSelectedClassId(payload.classId); setContact(restoreAdmissionContact(payload));
      setEnrollmentRequestKey(payload.enrollmentRequestKey ?? crypto.randomUUID()); setStudentPhotoFile(null);
      setCompletedStudentId(null); submittedArgs.current = null; setHasReviewedRequest(false);
    },
  });
  const resetForm = () => {
    setFirstName(""); setMiddleName(""); setLastName(""); setAdmissionNumber(""); setAdmissionNumberMode("automatic");
    setOverrideReason(""); setOverrideConfirmed(false); setOverrideCounterDecision(""); setAdvanceCounterTo("");
    setGender(""); setHouseName(""); setDateOfBirth(""); setGuardianName(""); setGuardianPhone("");
    setEmergencyContactMode("primary"); setAddress(""); setSelectedClassId(""); setContact(emptyAdmissionContact);
    setStudentPhotoFile(null); setStudentPhotoResetKey(key => key + 1); setEnrollmentRequestKey(crypto.randomUUID());
    submittedArgs.current = null; setHasReviewedRequest(false);
  };
  const requestDeparture = useDirtyForm({ name: "Student admission", isDirty: dirty, save: studentPhotoFile || isSubmitting ? undefined : draft.retrySave, discard: async () => {
    if (submitting.current) throw new Error("Wait for admission to finish.");
    await draft.handleDiscardDraft(); resetForm(); setCompletedStudentId(null);
  } });
  const showNotice = (notice: EnrollmentNotice) => {
    const options = { description: notice.message };
    if (notice.tone === "success") appToast.success("Success", options);
    else if (notice.tone === "warning") appToast.warning("Review required", options);
    else appToast.error("Something went wrong", options);
  };
  const previewUrl = useMemo(() => studentPhotoFile ? URL.createObjectURL(studentPhotoFile) : null, [studentPhotoFile]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  const normalizeName = () => {
    const name = normalizeStructuredPersonName({ firstName, middleName, lastName });
    setFirstName(name.firstName ?? ""); setMiddleName(name.middleName ?? ""); setLastName(name.lastName ?? "");
  };
  const submit = async (confirmDuplicateLink = false) => {
    if (submitting.current || !numbering || !selectedClassId) return;
    submitting.current = true; setIsSubmitting(true);
    try {
      if (!submittedArgs.current) {
        const name = normalizeStructuredPersonName({ firstName, middleName, lastName });
        const parentGuardian = admissionParentGuardian(contact);
        const closure = await draft.prepareSubmission();
        const governed = Boolean(numbering.policy);
        submittedArgs.current = {
          schoolId, requestKey: enrollmentRequestKey, firstName: name.firstName, middleName: name.middleName || undefined, lastName: name.lastName,
          admissionNumber: governed && admissionNumberMode === "automatic" ? "" : admissionNumber.trim(),
          classId: selectedClassId as Id<"classes">, gender, houseName: houseName.trim() || null,
          dateOfBirth: dateOfBirth ? new Date(dateOfBirth).getTime() : null, address: address.trim() || null,
          addressMode: parentGuardian.kind === "none" ? undefined : "residential", guardianName: guardianName.trim() || null, guardianPhone: guardianPhone.trim() || null,
          emergencyContactMode: emergencyContactMode === "legacy" ? undefined : emergencyContactMode, parentGuardian,
          ...(governed ? { numberingVersion: numbering.version, numberingFormatVersion: numbering.formatVersion ?? undefined,
            numberingCounterKey: numbering.counter?.key, numberingCounterVersion: numbering.counter?.configVersion,
            numberingSessionId: numbering.activeSessionId ?? undefined, numberingResetPeriod: numbering.resetPeriod ?? undefined } : {}),
          ...(governed && admissionNumberMode === "manual" ? { overrideReason: overrideReason.trim(), overrideConfirmed,
            overrideCounterDecision: overrideCounterDecision || undefined, advanceCounterTo: overrideCounterDecision === "advance" ? Number(advanceCounterTo) : undefined } : {}),
          ...(closure ? { draftId: closure.draftId, expectedDraftRevision: closure.expectedRevision, draftFormKey: "student_onboarding" } : {}),
        };
        setHasReviewedRequest(true);
      }
      if (confirmDuplicateLink) {
        submittedArgs.current = { ...submittedArgs.current, confirmDuplicateLink: true };
      }
      const id = await createStudent(submittedArgs.current);
      setCompletedStudentId(id); draft.submissionSucceeded();
      let photoError: string | null = null;
      if (studentPhotoFile) {
        try { await uploadStudentPhoto(studentPhotoFile, id, saveStudentPhoto, schoolId); }
        catch (error) { photoError = getUserFacingErrorMessage(error, "Photo upload failed."); }
      }
      resetForm(); setDraftInstanceKey(key => key + 1);
      showNotice({ tone: photoError ? "warning" : "success", message: photoError ? `Student admitted. Photo upload failed (${photoError}). Upload it from the profile.` : "Student admitted. Open the completed record below for portal access." });
    } catch (error) {
      draft.submissionFailed();
      const message = getUserFacingErrorMessage(error, "Admission failed. Retry the reviewed request.");
      if (message.includes("Review the duplicate-link details and confirm")) setDuplicateReview(true);
      else showNotice({ tone: "error", message });
    } finally { submitting.current = false; setIsSubmitting(false); }
  };
  const onSubmit = async (event: FormEvent) => { event.preventDefault(); await submit(); };
  if (!classes) return <p role="status">Loading onboarding...</p>;
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="People / Students" title="New student"
      description="Enter student and family details, then choose a class." />
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
    <WorkspacePanel compact title="Student details">
      <div className="space-y-4 border-t border-ui-border p-3 sm:p-4">
    <PersistentFormDraftControls draft={draft} formTitle="student admission" isDirty={dirty} excludedFieldsNotice="Photos and passwords are not saved. Reselect the photo after recovery." onDiscard={async () => { await draft.handleDiscardDraft(); resetForm(); setDraftInstanceKey(key => key + 1); }} />
    {hasReviewedRequest && !isSubmitting && <p role="status">A reviewed request is pending. Retry sends the same details. Discard the form before starting a different admission.</p>}
      <StudentCreationForm schoolId={schoolId} selectedClassName={classes.find(item => item._id === selectedClassId)?.name ?? "Select class"}
        classes={classes} selectedClassId={selectedClassId} onClassIdChange={setSelectedClassId}
        draftStatus={draft.status} draftLastSavedAt={draft.lastSavedAt}
        locked={hasReviewedRequest}
        studentFirstName={firstName} studentMiddleName={middleName} studentLastName={lastName}
        onStudentFirstNameChange={setFirstName} onStudentFirstNameBlur={normalizeName} onStudentMiddleNameChange={setMiddleName}
        onStudentLastNameChange={setLastName} onStudentLastNameBlur={normalizeName}
        admissionNumber={admissionNumber} admissionNumberMode={admissionNumberMode} numberingPolicyConfigured={Boolean(numbering?.policy)}
        numberingPolicyLoading={numbering === undefined} numberingPreview={numbering?.preview ?? null} canOverrideAdmissionNumber={canOverrideAdmissionNumber}
        overrideReason={overrideReason} overrideConfirmed={overrideConfirmed} overrideCounterDecision={overrideCounterDecision} advanceCounterTo={advanceCounterTo}
        onAdmissionNumberChange={setAdmissionNumber} onAdmissionNumberModeChange={setAdmissionNumberMode} onOverrideReasonChange={setOverrideReason}
        onOverrideConfirmedChange={setOverrideConfirmed} onOverrideCounterDecisionChange={setOverrideCounterDecision} onAdvanceCounterToChange={setAdvanceCounterTo}
        gender={gender} onGenderChange={setGender} houseName={houseName} onHouseNameChange={setHouseName} dateOfBirth={dateOfBirth} onDateOfBirthChange={setDateOfBirth}
        guardianName={guardianName} onGuardianNameChange={setGuardianName} guardianPhone={guardianPhone} onGuardianPhoneChange={setGuardianPhone}
        emergencyContactMode={emergencyContactMode} onEmergencyContactModeChange={setEmergencyContactMode} address={address} onAddressChange={setAddress}
        contact={contact} onContactChange={setContact} photoPreviewUrl={previewUrl} photoResetKey={studentPhotoResetKey} onPhotoChange={setStudentPhotoFile}
        onRemovePhoto={() => setStudentPhotoFile(null)} onPhotoValidationError={message => showNotice({ tone: "error", message })}
        sectionRef={sectionRef} inputRef={firstNameInputRef} isSubmitting={isSubmitting} onSubmit={onSubmit} />
    <button type="button" className={workspaceControlClass} onClick={() => void requestDeparture({ kind: "close" })}>Discard admission</button>
      </div>
    </WorkspacePanel>
    <WorkspacePanel compact title="Enrollment">
      <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
        <p className="text-sm text-ui-fg-muted">{classes.find(item => item._id === selectedClassId)?.name ?? "Choose a class to enroll this student."}</p>
    {completedStudentId && profile && <section className="space-y-3 border-t border-ui-border pt-4">
      <h2 className="font-bold">Completed admission: {profile.displayName}</h2>
      <Link href={studentWorkspaceHref("editor", { schoolId, studentId: completedStudentId, classId: profile.classId })}>Open student profile</Link>
      <PortalCredentialPanel key={profile.userId} schoolId={schoolId} title="Student portal access" userId={profile.userId} userName={profile.displayName} email={profile.email} onNotice={showNotice} />
      {family?.parents.map(parent => <PortalCredentialPanel key={parent.parentUserId} schoolId={schoolId} title={`Portal access for ${parent.name}`} userId={parent.parentUserId} userName={parent.name} email={parent.email} onNotice={showNotice} />)}
    </section>}
      </div>
    </WorkspacePanel>
    </div>
    <ConfirmationModal isOpen={duplicateReview} onClose={() => setDuplicateReview(false)} onConfirm={() => { setDuplicateReview(false); void submit(true); }} title="Join existing household?" description="The contact already belongs to a household. This student will join that household. Stored identity and credentials will not change. Any confirmed primary-contact change affects all linked students." confirmLabel="Confirm household link" confirmVariant="warning" />
  </main>;
}
