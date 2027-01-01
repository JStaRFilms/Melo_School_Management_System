"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useAction, useMutation, useQuery } from "convex/react";
import { isValidEmailAddress } from "@school/auth";
import {
  getUserFacingErrorMessage,
  hasAdminRouteCapability,
  hasEffectiveCapability,
  isValidPhoneNumber,
  MeloLoader,
} from "@school/shared";
import { WorkspaceDialog, WorkspacePanel, WorkspaceProfileIdentity, WorkspaceTabStrip, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { appToast } from "@school/shared/toast";
import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";

import {
  humanNameFinalStrict,
  humanNameTypingStrict,
} from "@/human-name";

import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { AttestationLetterModal } from "./components/AttestationLetterModal";
import type { AdmissionCounterDecision } from "./components/AdmissionNumberGovernanceFields";
import type { FunctionArgs } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { admissionParentGuardian, emptyAdmissionContact, restoreAdmissionContact } from "./components/admissionContact";
import { useDirtyForm, useOptionalDepartureGuard, type DraftPayload } from "@school/shared/drafts";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { PersistentFormDraftControls } from "@/components/drafts/PersistentFormDraftControls";
import { useDraftConnection } from "@/useDraftConnection";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePersistentFormDraft } from "@/usePersistentFormDraft";
import { GraduationConfirmationModal } from "./components/GraduationConfirmationModal";
import { PromotionConfirmationModal } from "./components/PromotionConfirmationModal";
import { StudentCreationForm } from "./components/StudentCreationForm";
import { STATUS_OPTIONS, StudentEnrollmentDirectory } from "./components/StudentEnrollmentDirectory";
import { StudentProfileEditor } from "./components/StudentProfileEditor";
import { QueryErrorBoundary } from "./components/QueryErrorBoundary";
import { studentCardClass, studentTextButtonClass } from "./components/studentEditorStyles";
import { LifecycleStatusBadge } from "@/components/lifecycle/LifecycleHistory";
import { StudentPromotionPanel, type PromotionSubjectMode } from "./components/StudentPromotionPanel";
import { StudentUnifiedEditorSheet } from "./components/StudentUnifiedEditorSheet";
import { StudentQuickDrawer } from "../../admin/records/StudentQuickDrawer";
import { QuickStudentSearch, type StudentSearchHit } from "../../admin/records/QuickStudentSearch";
import { ClassRoster, StudentsOverview } from "./components/StudentWorkspaceViews";
import { studentListReturn, studentWorkspaceHref } from "./student-workspace-links";
import { useStudentListValue } from "./student-list-state";
import { SubjectSelectionMatrix } from "./components/SubjectSelectionMatrix";
import { uploadStudentPhoto } from "./components/studentPhotoUpload";
import type {
  AttestationData,
  ClassSummary,
  EnrollmentMatrix,
  EnrollmentNotice,
  SessionSummary,
  TermSummary,
} from "./components/types";

const noClasses: ClassSummary[] = [];

function newEnrollmentRequestKey() {
  return globalThis.crypto.randomUUID();
}

export function StudentsWorkspace({ directory = false }: { directory?: boolean }) {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  if (!schoolId) return <StudentsPageFallback />;
  return (
    <Suspense fallback={<StudentsPageFallback />}>
      <StudentsWorkspaceRoute directory={directory} schoolId={schoolId} />
    </Suspense>
  );
}

function StudentsWorkspaceRoute({ directory, schoolId }: { directory: boolean; schoolId: Id<"schools"> }) {
  const params = useSearchParams();
  // Only the directory keeps its editor and draft across changes to class and term.
  const key = directory ? schoolId : [schoolId, ...["schoolId", "classId", "sessionId", "termId", "view"].map(name => params.get(name))].join(":");
  return <QueryErrorBoundary key={key} message="Couldn’t load the student workspace.">
    <StudentsPageContent directory={directory} schoolId={schoolId} />
  </QueryErrorBoundary>;
}

function StudentsPageFallback() {
  return (
    <div className="flex min-h-48 items-center justify-center p-6">
      <MeloLoader message="Loading student records…" />
    </div>
  );
}

function StudentsPageContent({ directory, schoolId }: { directory: boolean; schoolId: Id<"schools"> }) {
  const { workspaceAccess, session } = useAuth();
  const draftConnection = useDraftConnection();
  const departureGuard = useOptionalDepartureGuard();
  const isMobileDirectory = useIsMobile(721) && directory;
  const editorRef = useRef<HTMLDivElement>(null);
  const directoryRef = useRef<HTMLDivElement>(null);
  const directoryOrigin = useRef<{ trigger?: HTMLButtonElement; scrollTop: number } | null>(null);
  const canOverrideAdmissionNumber = Boolean(
    workspaceAccess?.state === "ready" &&
      workspaceAccess.effectiveCapabilities.includes(
        "enrollment.admissions.override_number",
      ),
  );
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlClassId = searchParams.get("classId");
  const urlSessionId = searchParams.get("sessionId");
  const urlTermId = searchParams.get("termId");
  const wrongBranch = isDifferentClassBranch(searchParams, schoolId);
  const needsClassOptions = !wrongBranch && (directory || Boolean(urlClassId));
  const classOptions = useQuery(api.functions.academic.academicSetup.listClassOptions, needsClassOptions ? { schoolId } : "skip");
  const classes = needsClassOptions ? classOptions : noClasses;
  const sessions = useQuery(
    "functions/academic/academicSetup:listSessions" as never,
    { schoolId } as never,
  ) as SessionSummary[] | undefined;
  const canOpenOnboarding = hasAdminRouteCapability("/academic/students/onboarding", workspaceAccess);
  const schoolAdmin = workspaceAccess?.state === "ready" && workspaceAccess.compatibility?.legacyIsSchoolAdmin;
  const canOpenCorrections = schoolAdmin && hasAdminRouteCapability("/academic/students/profile-corrections", workspaceAccess);
  const canOpenFamily = hasAdminRouteCapability(studentWorkspaceHref("family"), workspaceAccess);
  const transferWorkspace = useQuery(
    api.functions.academic.transfers.getTransferPilotAccess,
    directory && hasAdminRouteCapability("/academic/students/transfers", workspaceAccess) ? { schoolId } : "skip",
  );

  const createStudent = useMutation(
    api.functions.academic.studentEnrollment.createStudent
  );
  const saveStudentPhoto = useAction(
    "functions/academic/studentEnrollment:saveStudentPhoto" as never
  );
  const setStudentSubjectSelections = useMutation(
    "functions/academic/studentEnrollment:setStudentSubjectSelections" as never
  );
  const promoteStudents = useMutation(
    "functions/academic/studentEnrollment:promoteStudents" as never
  );
  const graduateStudents = useMutation(
    "functions/academic/studentEnrollment:graduateStudents" as never
  );
  const cancelStudentGraduation = useMutation(api.functions.academic.studentEnrollment.cancelStudentGraduation);
  const urlStudentId = searchParams.get("studentId");
  const urlTab = searchParams.get("tab");
  const view = searchParams.get("view");
  const showAssignments = Boolean(urlClassId && (view === "subjects" || view === "promotion" || urlTab === "subjects"));
  const canManageStudents = hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage");
  const selectedClass = directory && urlClassId === null ? classes?.[0] : classes?.find(item => item._id === urlClassId);
  const selectedSession = urlSessionId === null ? sessions?.find(item => item.isActive) ?? sessions?.[0]
    : sessions?.find(item => item._id === urlSessionId);
  const invalidClassOrSession = Boolean(wrongBranch || (urlClassId && classes && !selectedClass) ||
    (urlSessionId && sessions && !selectedSession));
  const selectedClassId = invalidClassOrSession ? null : selectedClass?._id ?? null;
  const selectedSessionId = invalidClassOrSession ? null : selectedSession?._id ?? null;
  const classTerms = useQuery(api.functions.academic.adminSelectors.getTermsBySession,
    selectedSessionId ? { schoolId, sessionId: selectedSessionId as Id<"academicSessions">, excludeArchived: true } : "skip");
  const linkedTerm = classTerms?.find(term => term.id === urlTermId);
  const pendingTerm = urlTermId !== null && (sessions === undefined || (Boolean(selectedSessionId) && classTerms === undefined));
  const invalidTerm = urlTermId !== null && !pendingTerm && !linkedTerm;
  const invalidContext = invalidClassOrSession || invalidTerm;
  const [studentFirstName, setStudentFirstName] = useState("");
  const [studentMiddleName, setStudentMiddleName] = useState("");
  const [contact, setContact] = useState(emptyAdmissionContact);
  const [emergencyContactMode, setEmergencyContactMode] = useState<"primary" | "override" | "legacy">("primary");
  const [studentLastName, setStudentLastName] = useState("");
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [admissionDay, setAdmissionDay] = useState("");
  const [admissionNumberMode, setAdmissionNumberMode] = useState<
    "automatic" | "manual"
  >("automatic");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);
  const [overrideCounterDecision, setOverrideCounterDecision] =
    useState<AdmissionCounterDecision>("");
  const [advanceCounterTo, setAdvanceCounterTo] = useState("");
  const [gender, setGender] = useState("");
  const [houseName, setHouseName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [guardianPhone, setGuardianPhone] = useState("");
  const [address, setAddress] = useState("");
  const { parentFirstName, parentLastName, parentEmail, parentPhone, parentRelationship, isParentPrimaryContact } = contact;
  const [studentPhotoFile, setStudentPhotoFile] = useState<File | null>(null);
  const [studentPhotoResetKey, setStudentPhotoResetKey] = useState(0);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(urlStudentId);
  const [searchSelection, setSearchSelection] = useState<StudentSearchHit | null>(null);
  const [directoryFilter, setDirectoryStatus] = useStudentListValue("directory-status");
  const directoryStatus = STATUS_OPTIONS.find(option => option.value === directoryFilter)?.value ?? "active";
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPromoting, setIsPromoting] = useState(false);
  const [promotionStudentIds, setPromotionStudentIds] = useState<string[]>([]);
  const [promotionTargetClassId, setPromotionTargetClassId] = useState("");
  const [promotionTargetSessionId, setPromotionTargetSessionId] = useState("");
  const [promotionSubjectMode, setPromotionSubjectMode] =
    useState<PromotionSubjectMode>("all_target_class_subjects");

  // Graduation States
  const [isGraduationConfirmOpen, setIsGraduationConfirmOpen] = useState(false);
  // Stable timestamp captured when the graduation modal opens — prevents Date.now() drift on re-renders
  const stableGraduationDate = useMemo(() => Date.now(), [isGraduationConfirmOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const [graduationDraft, setGraduationDraft] = useState<{
    graduationDate?: number;
    certificateNumber?: string;
    honorsOrRemarks?: string;
  }>({});
  const [isGraduating, setIsGraduating] = useState(false);
  const [cancellingGraduationStudent, setCancellingGraduationStudent] = useState<{
    studentId: string;
    studentName: string;
  } | null>(null);
  const [isCancellingGraduation, setIsCancellingGraduation] = useState(false);
  const [attestationStudentId, setAttestationStudentId] = useState<string | null>(null);
  const [isAttestationModalOpen, setIsAttestationModalOpen] = useState(false);

  const [isSubjectEditorOpen, setIsSubjectEditorOpen] = useState(Boolean(showAssignments && urlStudentId && urlTab === "subjects"));
  const [activeTab, setActiveTab] = useState<"profile" | "family" | "placement" | "history">(urlTab === "family" ? "family" : "profile");
  const [isCreationSheetOpen, setIsCreationSheetOpen] = useState(directory && urlTab === "new" && urlClassId !== null);
  const [isDirectoryEditorOpen, setIsDirectoryEditorOpen] = useState(Boolean(urlStudentId));
  const editingOnPhone = isMobileDirectory && isDirectoryEditorOpen && Boolean(selectedStudentId) &&
    !isCreationSheetOpen && !invalidContext && !pendingTerm && classes !== undefined && sessions !== undefined;

  // The list stays mounted, but replacing the visible pane changes the shell's scroll range.
  useLayoutEffect(() => {
    if (editingOnPhone) {
      directoryOrigin.current ??= { scrollTop: 0 };
      editorRef.current?.focus({ preventScroll: true });
    }
    const origin = directoryOrigin.current;
    if (!origin || !directoryRef.current) return;
    const scroller = directoryRef.current.closest("main") ?? document.scrollingElement;
    if (scroller) scroller.scrollTop = editingOnPhone ? 0 : origin.scrollTop;
    if (!editingOnPhone) {
      directoryOrigin.current = null;
      const target = origin.trigger?.isConnected ? origin.trigger : directoryRef.current.querySelector<HTMLInputElement>('input[type="search"]');
      target?.focus({ preventScroll: true });
    }
  }, [editingOnPhone]);

  const [isDuplicateParentLinkConfirmOpen, setIsDuplicateParentLinkConfirmOpen] = useState(false);
  const admissionInFlight = useRef(false);
  const submittedAdmission = useRef<FunctionArgs<typeof api.functions.academic.studentEnrollment.createStudent> | null>(null);
  const [enrollmentRequestKey, setEnrollmentRequestKey] = useState(newEnrollmentRequestKey);
  const [familyDraftInstanceKey, setFamilyDraftInstanceKey] = useState(0);

  const selectedClassLevel = classes?.find(
    (classDoc) => classDoc._id === selectedClassId,
  )?.level;
  const admissionNumbering = useQuery(
    "functions/academic/admissionNumbers:getAdmissionNumberPolicy" as never,
    directory && isCreationSheetOpen && !invalidContext && !pendingTerm
      ? ({
          schoolId,
          ...(selectedClassLevel ? { level: selectedClassLevel } : {}),
        } as never)
      : ("skip" as never),
  ) as
    | {
        policy: { pattern: string } | null;
        version: number;
        formatVersion: string | null;
        counter: { key: string; configVersion: number } | null;
        activeSessionId: Id<"academicSessions"> | null;
        resetPeriod: string | null;
        preview: string | null;
      }
    | undefined;
  const numberingPolicyConfigured = Boolean(admissionNumbering?.policy);
  const useAutomaticAdmissionNumber =
    numberingPolicyConfigured && admissionNumberMode === "automatic";

  const studentFormRef = useRef<HTMLDivElement>(null);
  const studentNameInputRef = useRef<HTMLInputElement>(null);

  const updateUrlParams = useCallback(
    (updates: {
      classId?: string | null;
      sessionId?: string | null;
      termId?: string | null;
      schoolId?: string | null;
      studentId?: string | null;
      tab?: string | null;
    }) => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);

      for (const [key, value] of Object.entries(updates)) {
        if (typeof value === "string") params.set(key, value);
        else if (value === null) params.delete(key);
      }

      const queryString = params.toString();
      const newUrl = queryString ? `${pathname}?${queryString}` : pathname;
      window.history.replaceState(null, "", newUrl);
    },
    [pathname]
  );

  const showNotice = useCallback((nextNotice: EnrollmentNotice) => {
    if (nextNotice.tone === "success") {
      appToast.success(nextNotice.message);
      return;
    }

    if (nextNotice.tone === "warning") {
      appToast.warning(nextNotice.message);
      return;
    }

    appToast.error(nextNotice.message);
  }, []);

  const matrix = useQuery(
    "functions/academic/studentEnrollment:getClassStudentSubjectMatrix" as never,
    !directory && showAssignments && !invalidContext && !pendingTerm && selectedClassId && selectedSessionId
      ? ({ schoolId, classId: selectedClassId, sessionId: selectedSessionId } as never)
      : ("skip" as never)
  ) as EnrollmentMatrix | undefined;
  const selectedSessionTerms = useQuery(
    "functions/academic/academicSetup:listTermsBySession" as never,
    selectedSessionId
      ? ({ schoolId, sessionId: selectedSessionId } as never)
      : ("skip" as never)
  ) as TermSummary[] | undefined;
  const attestationData = useQuery(
    "functions/academic/studentEnrollment:getStudentAttestationData" as never,
    attestationStudentId
      ? ({ schoolId, studentId: attestationStudentId } as never)
      : ("skip" as never)
  ) as AttestationData | undefined;

  const shouldShowPromotionPanel = useMemo(() => {
    const activeTerm = selectedSessionTerms?.find((term) => term.isActive);

    return canManageStudents && activeTerm?.reportCardCalculationMode === "cumulative_annual";
  }, [canManageStudents, selectedSessionTerms]);

  useEffect(() => {
    if (!sessions || promotionTargetSessionId) {
      return;
    }

    const nextSession = sessions.find((session) => !session.isActive);
    if (nextSession) {
      setPromotionTargetSessionId(nextSession._id);
    }
  }, [promotionTargetSessionId, sessions]);

  // Matrix filters do not own the selected identity. Departures and filter changes keep its profile open.
  useEffect(() => {
    const visibleStudentIds = new Set(matrix?.students.map((student) => student._id) ?? []);
    setPromotionStudentIds((current) =>
      current.filter((studentId) => visibleStudentIds.has(studentId))
    );
  }, [matrix]);

  const cancelStudentPromotion = useMutation(api.functions.academic.studentEnrollment.cancelStudentPromotion);

  const promotedStudentsCount = useMemo(() => {
    if (!matrix?.students) return 0;
    return matrix.students.filter((s) => s.promotionStatus?.isPromoted).length;
  }, [matrix]);

  const unpromotedStudentsCount = useMemo(() => {
    if (!matrix?.students) return 0;
    return matrix.students.filter(
      (s) => !s.promotionStatus?.isPromoted && !s.graduationStatus?.isGraduated
    ).length;
  }, [matrix]);

  const graduatedStudentsCount = useMemo(() => {
    if (!matrix?.students) return 0;
    return matrix.students.filter((s) => s.graduationStatus?.isGraduated).length;
  }, [matrix]);

  const handleSelectUnpromotedOnly = useCallback(() => {
    if (!matrix?.students) return;
    const unpromotedIds = matrix.students
      .filter((s) => !s.promotionStatus?.isPromoted && !s.graduationStatus?.isGraduated)
      .map((s) => s._id);
    setPromotionStudentIds(unpromotedIds);
  }, [matrix]);

  const handleGraduateRequest = useCallback(
    (data: {
      graduationDate?: number;
      certificateNumber?: string;
      honorsOrRemarks?: string;
    }) => {
      if (!selectedClassId || !selectedSessionId || promotionStudentIds.length === 0) {
        showNotice({
          tone: "warning",
          message: "Select at least one student from the roster to graduate.",
        });
        return;
      }
      setGraduationDraft(data);
      setIsGraduationConfirmOpen(true);
    },
    [promotionStudentIds.length, selectedClassId, selectedSessionId, showNotice]
  );

  const executeGraduation = useCallback(async () => {
    if (!selectedClassId || !selectedSessionId || promotionStudentIds.length === 0) return;
    setIsGraduating(true);
    try {
      await graduateStudents({
        schoolId,
        studentIds: promotionStudentIds,
        classId: selectedClassId,
        sessionId: selectedSessionId,
        graduationDate: graduationDraft.graduationDate,
        certificateNumber: graduationDraft.certificateNumber,
        honorsOrRemarks: graduationDraft.honorsOrRemarks,
      } as never);
      showNotice({
        tone: "success",
        message: `Successfully graduated ${promotionStudentIds.length} student${promotionStudentIds.length === 1 ? "" : "s"}.`,
      });
      setIsGraduationConfirmOpen(false);
      setPromotionStudentIds([]);
    } catch (err) {
      showNotice({
        tone: "error",
        message: getUserFacingErrorMessage(err, "Failed to graduate cohort."),
      });
    } finally {
      setIsGraduating(false);
    }
  }, [graduateStudents, graduationDraft, promotionStudentIds, schoolId, selectedClassId, selectedSessionId, showNotice]);

  const handleCancelGraduation = useCallback(
    (studentId: string) => {
      if (!selectedSessionId) return;
      const student = matrix?.students.find((s) => s._id === studentId);
      const studentName = student?.studentName ?? "this student";
      setCancellingGraduationStudent({ studentId, studentName });
    },
    [matrix, selectedSessionId]
  );

  const executeCancelGraduation = async () => {
    if (!cancellingGraduationStudent || !selectedSessionId) return;
    const { studentId, studentName } = cancellingGraduationStudent;
    setIsCancellingGraduation(true);
    try {
      await cancelStudentGraduation({
        schoolId,
        studentId: studentId as Id<"students">,
        sessionId: selectedSessionId as Id<"academicSessions">,
      });
      showNotice({
        tone: "success",
        message: `Restored active enrollment for ${studentName}.`,
      });
      setCancellingGraduationStudent(null);
    } catch (err) {
      showNotice({
        tone: "error",
        message: getUserFacingErrorMessage(err, "Failed to restore student status."),
      });
    } finally {
      setIsCancellingGraduation(false);
    }
  };

  const handleOpenAttestation = useCallback((studentId: string) => {
    setAttestationStudentId(studentId);
    setIsAttestationModalOpen(true);
  }, []);

  const [cancellingPromotionStudent, setCancellingPromotionStudent] = useState<{
    studentId: string;
    studentName: string;
  } | null>(null);
  const [isCancellingPromotion, setIsCancellingPromotion] = useState(false);

  const handleCancelPromotion = useCallback(
    (studentId: string) => {
      if (!selectedSessionId) return;
      const student = matrix?.students.find((s) => s._id === studentId);
      const studentName = student?.studentName ?? "this student";
      setCancellingPromotionStudent({ studentId, studentName });
    },
    [matrix, selectedSessionId]
  );

  const executeCancelPromotion = async () => {
    if (!cancellingPromotionStudent || !selectedSessionId) return;
    const { studentId, studentName } = cancellingPromotionStudent;
    setIsCancellingPromotion(true);
    try {
      await cancelStudentPromotion({
        schoolId,
        studentId: studentId as Id<"students">,
        fromSessionId: selectedSessionId as Id<"academicSessions">,
      });
      showNotice({
        tone: "success",
        message: `Cancelled promotion for ${studentName}.`,
      });
      setPromotionStudentIds((prev) => prev.filter((id) => id !== studentId));
      setCancellingPromotionStudent(null);
    } catch (err) {
      showNotice({
        tone: "error",
        message: getUserFacingErrorMessage(err, "Failed to cancel promotion."),
      });
    } finally {
      setIsCancellingPromotion(false);
    }
  };

  const selectedClassName =
    classes?.find((classDoc) => classDoc._id === selectedClassId)?.name ??
    "Select Class";
  const matrixSummary = useMemo(() => {
    if (!matrix) {
      return {
        studentsWithNoSubjects: 0,
        totalStudents: 0,
        totalSubjects: 0,
      };
    }

    return {
      studentsWithNoSubjects: matrix.students.filter(
        (student) => student.selectedSubjectIds.length === 0
      ).length,
      totalStudents: matrix.students.length,
      totalStudentsWithNoSubjectsLabel: matrix.students.filter(
        (student) => student.selectedSubjectIds.length === 0
      ).length === 1 ? "student" : "students",
      totalSubjects: matrix.subjects.length,
    };
  }, [matrix]);

  const studentPhotoPreviewUrl = useMemo(() => {
    if (!studentPhotoFile) {
      return null;
    }

    return URL.createObjectURL(studentPhotoFile);
  }, [studentPhotoFile]);

  useEffect(() => {
    return () => {
      if (studentPhotoFile && studentPhotoPreviewUrl) {
        URL.revokeObjectURL(studentPhotoPreviewUrl);
      }
    };
  }, [studentPhotoFile, studentPhotoPreviewUrl]);

  const resetStudentCreationForm = useCallback(() => {
    submittedAdmission.current = null;
    setStudentFirstName("");
    setStudentLastName("");
    setAdmissionNumber("");
    setAdmissionDay("");
    setAdmissionNumberMode("automatic");
    setOverrideReason("");
    setOverrideConfirmed(false);
    setOverrideCounterDecision("");
    setAdvanceCounterTo("");
    setGender("");
    setHouseName("");
    setDateOfBirth("");
    setGuardianName("");
    setGuardianPhone("");
    setAddress("");
    setStudentMiddleName("");
    setContact(emptyAdmissionContact);
    setEmergencyContactMode("primary");
    setStudentPhotoFile(null);
    setStudentPhotoResetKey((key) => key + 1);
    setEnrollmentRequestKey(newEnrollmentRequestKey());
  }, []);

  const familyDraftData = useMemo<DraftPayload<"family_onboarding">>(() => ({
    studentFirstName,
    studentMiddleName,
    ...contact,
    emergencyContactMode,
    addressMode: "residential",
    studentLastName,
    admissionNumber,
    admissionNumberMode,
    overrideReason,
    overrideConfirmed,
    overrideCounterDecision,
    advanceCounterTo,
    gender,
    classId: selectedClassId ?? "",
    houseName,
    dateOfBirth,
    guardianName,
    guardianPhone,
    address,
    parentFirstName,
    parentLastName,
    parentEmail,
    parentPhone,
    parentRelationship,
    isParentPrimaryContact,
    enrollmentRequestKey,
  }), [contact, emergencyContactMode, studentMiddleName, address, admissionNumber, admissionNumberMode, advanceCounterTo, dateOfBirth, enrollmentRequestKey, gender, guardianName, guardianPhone, houseName, isParentPrimaryContact, overrideConfirmed, overrideCounterDecision, overrideReason, parentEmail, parentFirstName, parentLastName, parentPhone, parentRelationship, selectedClassId, studentFirstName, studentLastName]);
  const familyDraftIsDirty = (isSubmitting || Boolean(
    studentFirstName || studentMiddleName || contact.contactChoice !== "none" || studentLastName || admissionNumber || admissionNumberMode !== "automatic" || overrideReason || overrideConfirmed || overrideCounterDecision || advanceCounterTo || gender || houseName || dateOfBirth || guardianName ||
    guardianPhone || address || parentFirstName || parentLastName || parentEmail || parentPhone ||
    parentRelationship || !isParentPrimaryContact || studentPhotoFile
  ));
  const familyDraft = usePersistentFormDraft({
    formKey: "family_onboarding",
    schoolId: directory ? schoolId : undefined,
    accountId: session?.user.id,
    connection: draftConnection,
    currentData: familyDraftData,
    isDirty: familyDraftIsDirty,
    instanceKey: familyDraftInstanceKey,
    onRestore: (payload) => {
      setIsCreationSheetOpen(true);
      setStudentFirstName(payload.studentFirstName);
      setStudentMiddleName(payload.studentMiddleName ?? "");
      setContact(restoreAdmissionContact(payload));
      setEmergencyContactMode(payload.emergencyContactMode ?? (payload.guardianName || payload.guardianPhone ? "legacy" : "primary"));
      setStudentLastName(payload.studentLastName);
      setAdmissionNumber(payload.admissionNumber);
      setAdmissionNumberMode(payload.admissionNumberMode);
      setOverrideReason(payload.overrideReason);
      setOverrideConfirmed(payload.overrideConfirmed);
      setOverrideCounterDecision(payload.overrideCounterDecision);
      setAdvanceCounterTo(payload.advanceCounterTo);
      setGender(payload.gender);
      updateUrlParams({ classId: classes?.some(item => item._id === payload.classId) ? payload.classId : null });
      setHouseName(payload.houseName);
      setDateOfBirth(payload.dateOfBirth);
      setGuardianName(payload.guardianName);
      setGuardianPhone(payload.guardianPhone);
      setAddress(payload.address);
      setEnrollmentRequestKey(payload.enrollmentRequestKey ?? newEnrollmentRequestKey());
      setStudentPhotoFile(null);
    },
  });

  const creationIsDirty = isSubmitting || Boolean(studentMiddleName || contact.contactChoice !== "none" || studentFirstName || studentLastName || admissionNumber || admissionNumberMode !== "automatic" || overrideReason || overrideConfirmed || overrideCounterDecision || advanceCounterTo || gender || houseName || dateOfBirth || guardianName || guardianPhone || address || parentFirstName || parentLastName || parentEmail || parentPhone || parentRelationship || !isParentPrimaryContact || studentPhotoFile);
  const requestCreationDeparture = useDirtyForm({
    name: "Student admission",
    isDirty: creationIsDirty,
    save: familyDraft.retrySave,
    discard: async () => {
      if (isSubmitting) throw new Error("Wait for enrollment to finish before leaving.");
      await familyDraft.handleDiscardDraft();
      resetStudentCreationForm();
      setFamilyDraftInstanceKey((key) => key + 1);
    },
  });
  const closeCreationSheet = async () => {
    if (await requestCreationDeparture({ kind: "close" })) {
      setIsCreationSheetOpen(false);
      if (urlTab === "new") updateUrlParams({ tab: null });
    }
  };

  const submitStudent = async (confirmDuplicateLink = false) => {
    if (admissionInFlight.current) return;
    const normalizedStudentFirstName = humanNameFinalStrict(studentFirstName);
    const normalizedStudentLastName = humanNameFinalStrict(studentLastName);
    const normalizedName = normalizeStructuredPersonName({ firstName: normalizedStudentFirstName, middleName: studentMiddleName, lastName: normalizedStudentLastName });
    const normalizedStudentName = [normalizedName.firstName, normalizedName.middleName, normalizedName.lastName].filter(Boolean).join(" ");
    const trimmedHouseName = houseName.trim();
    const trimmedGuardianName = guardianName.trim();
    const trimmedGuardianPhone = guardianPhone.trim();
    const trimmedAddress = address.trim();
    const normalizedParentFirstName = humanNameFinalStrict(parentFirstName);
    const normalizedParentLastName = humanNameFinalStrict(parentLastName);
    const normalizedParentEmail = parentEmail.trim().toLowerCase();
    const shouldLinkParent = contact.contactChoice !== "none";
    const missingOptionalFields = [
      !trimmedHouseName ? "house" : null,
      !dateOfBirth ? "date of birth" : null,
      !trimmedAddress ? "address" : null,
      !studentPhotoFile ? "student photo" : null,
    ].filter(Boolean) as string[];

    if (
      !selectedClassId ||
      !normalizedStudentName ||
      admissionNumbering === undefined ||
      (!useAutomaticAdmissionNumber && !admissionNumber.trim()) ||
      !gender.trim()
    ) {
      return;
    }

    if (trimmedGuardianPhone && !isValidPhoneNumber(trimmedGuardianPhone)) {
      showNotice({
        tone: "error",
        message: "Enter a valid guardian contact phone number (e.g. +234...).",
      });
      return;
    }

    if (contact.contactChoice === "new") {
      if (!normalizedParentFirstName || !normalizedParentLastName || !normalizedParentEmail) {
        showNotice({
          tone: "error",
          message: "Parent first name, last name, and email are required to link family details during admission.",
        });
        return;
      }

      if (!isValidEmailAddress(normalizedParentEmail)) {
        showNotice({
          tone: "error",
          message: "Enter a valid parent email address before linking family details.",
        });
        return;
      }

      if (parentPhone.trim() && !isValidPhoneNumber(parentPhone)) {
        showNotice({
          tone: "error",
          message: "Enter a valid parent phone number (e.g. +234...).",
        });
        return;
      }
    }

    const isFamilySubmission = true;
    let draftClosure: Awaited<ReturnType<typeof familyDraft.prepareSubmission>> = null;
    if (isFamilySubmission) {
      try {
        draftClosure = await familyDraft.prepareSubmission();
      } catch {
        showNotice({
          tone: "error",
          message: "Save the recoverable family draft before submitting. Your current edits are still here.",
        });
        return;
      }
    }

    if (admissionInFlight.current) return;
    admissionInFlight.current = true;
    setIsSubmitting(true);

    try {
      submittedAdmission.current ??= {
        schoolId,
        requestKey: enrollmentRequestKey,
        admissionDay: admissionDay || undefined,
        firstName: normalizedName.firstName,
        middleName: normalizedName.middleName || undefined,
        lastName: normalizedName.lastName,
        admissionNumber: useAutomaticAdmissionNumber
          ? ""
          : admissionNumber.trim(),
        numberingVersion: numberingPolicyConfigured
          ? admissionNumbering?.version
          : undefined,
        numberingFormatVersion: numberingPolicyConfigured
          ? admissionNumbering?.formatVersion ?? undefined
          : undefined,
        numberingCounterKey: numberingPolicyConfigured
          ? admissionNumbering?.counter?.key
          : undefined,
        numberingCounterVersion: numberingPolicyConfigured
          ? admissionNumbering?.counter?.configVersion
          : undefined,
        numberingSessionId: numberingPolicyConfigured
          ? admissionNumbering?.activeSessionId ?? undefined
          : undefined,
        numberingResetPeriod: numberingPolicyConfigured
          ? admissionNumbering?.resetPeriod ?? undefined
          : undefined,
        draftId: draftClosure?.draftId,
        expectedDraftRevision: draftClosure?.expectedRevision,
        draftFormKey: draftClosure ? "family_onboarding" : undefined,
        overrideReason:
          numberingPolicyConfigured && admissionNumberMode === "manual"
            ? overrideReason.trim()
            : undefined,
        overrideConfirmed:
          numberingPolicyConfigured && admissionNumberMode === "manual"
            ? overrideConfirmed
            : undefined,
        overrideCounterDecision:
          numberingPolicyConfigured && admissionNumberMode === "manual"
            ? overrideCounterDecision || undefined
            : undefined,
        advanceCounterTo:
          numberingPolicyConfigured &&
          admissionNumberMode === "manual" &&
          overrideCounterDecision === "advance"
            ? Number(advanceCounterTo)
            : undefined,
        classId: selectedClassId as Id<"classes">,
        gender,
        houseName: trimmedHouseName || null,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth).getTime() : null,
        guardianName: trimmedGuardianName || null,
        guardianPhone: trimmedGuardianPhone || null,
        address: trimmedAddress || null,
        parentGuardian: admissionParentGuardian(contact),
        addressMode: contact.contactChoice === "none" ? undefined : "residential",
        emergencyContactMode: emergencyContactMode === "legacy" ? undefined : emergencyContactMode,
      };
      if (confirmDuplicateLink) {
        submittedAdmission.current = { ...submittedAdmission.current, confirmDuplicateLink: true };
      }
      const createdStudentId = await createStudent(submittedAdmission.current);

      let photoUploadError: string | null = null;
      if (studentPhotoFile) {
        try {
          await uploadStudentPhoto(
            studentPhotoFile,
            createdStudentId,
            saveStudentPhoto,
            schoolId,
          );
        } catch (photoErr) {
          photoUploadError = getUserFacingErrorMessage(photoErr, "Photo upload failed.");
        }
      }

      if (draftClosure) familyDraft.submissionSucceeded();
      resetStudentCreationForm();
      setFamilyDraftInstanceKey((key) => key + 1);
      setIsCreationSheetOpen(false);
      setSelectedStudentId(createdStudentId);
      setIsDirectoryEditorOpen(true);
      updateUrlParams({ studentId: createdStudentId, tab: null });

      if (photoUploadError) {
        showNotice({
          tone: "warning",
          message: `${normalizedStudentName} added, but photo upload failed (${photoUploadError}). You can upload the photo from the student profile.`,
        });
      } else {
        showNotice({
          tone: missingOptionalFields.length > 0 ? "warning" : "success",
          message:
            missingOptionalFields.length > 0
              ? `${normalizedStudentName} added. Missing: ${joinFieldLabels(missingOptionalFields)}.`
              : `${normalizedStudentName} added successfully to ${selectedClassName}${shouldLinkParent ? " · family linked" : ""}.`,
        });
      }
    } catch (err) {
      if (isFamilySubmission) familyDraft.submissionFailed();
      const message = getUserFacingErrorMessage(err, "Account creation failed.");
      if (message.includes("Review the duplicate-link details and confirm")) {
        setIsDuplicateParentLinkConfirmOpen(true);
        return;
      }
      showNotice({
        tone: "error",
        message,
      });
    } finally {
      admissionInFlight.current = false;
      setIsSubmitting(false);
    }
  };

  const normalizeAdmissionName = () => {
    const name = normalizeStructuredPersonName({ firstName: studentFirstName, middleName: studentMiddleName, lastName: studentLastName });
    setStudentFirstName(name.firstName ?? ""); setStudentMiddleName(name.middleName ?? ""); setStudentLastName(name.lastName ?? "");
  };
  const handleCreateStudent = async (event: FormEvent) => {
    event.preventDefault();
    await submitStudent();
  };

  const handleToggleSubject = useCallback(
    async (studentId: string, subjectId: string) => {
      if (!selectedClassId || !selectedSessionId || !matrix) {
        return;
      }

      const student = matrix.students.find((entry) => entry._id === studentId);
      if (!student) {
        return;
      }

      const nextSubjectIds = student.selectedSubjectIds.includes(subjectId)
        ? student.selectedSubjectIds.filter((id) => id !== subjectId)
        : [...student.selectedSubjectIds, subjectId];

      try {
        await setStudentSubjectSelections({
          schoolId,
          studentId,
          classId: selectedClassId,
          sessionId: selectedSessionId,
          subjectIds: nextSubjectIds,
        } as never);
        showNotice({
          tone: "success",
          message: `Saved subjects for ${humanNameFinalStrict(student.studentName)}.`,
        });
      } catch (err) {
        showNotice({
          tone: "error",
          message: getUserFacingErrorMessage(
            err,
            "Failed to update subject."
          ),
        });
      }
    },
    [matrix, schoolId, selectedClassId, selectedSessionId, setStudentSubjectSelections, showNotice]
  );

  const handleSetStudentSubjects = useCallback(
    async (studentId: string, subjectIds: string[]) => {
      if (!selectedClassId || !selectedSessionId || !matrix) {
        return;
      }

      const student = matrix.students.find((entry) => entry._id === studentId);
      if (!student) {
        return;
      }

      try {
        await setStudentSubjectSelections({
          schoolId,
          studentId,
          classId: selectedClassId,
          sessionId: selectedSessionId,
          subjectIds,
        } as never);
        showNotice({
          tone: "success",
          message: `Batch update saved for ${humanNameFinalStrict(student.studentName)}.`,
        });
      } catch (err) {
        showNotice({
          tone: "error",
          message: getUserFacingErrorMessage(
            err,
            "Failed to update subjects."
          ),
        });
      }
    },
    [matrix, schoolId, selectedClassId, selectedSessionId, setStudentSubjectSelections, showNotice]
  );

  const handleTogglePromotionStudent = useCallback((studentId: string) => {
    setPromotionStudentIds((current) =>
      current.includes(studentId)
        ? current.filter((id) => id !== studentId)
        : [...current, studentId]
    );
  }, []);

  const handleSelectAllVisibleForPromotion = useCallback(() => {
    if (!matrix?.students) {
      return;
    }

    setPromotionStudentIds(matrix.students.map((student) => student._id));
  }, [matrix]);

  const [isPromotionConfirmOpen, setIsPromotionConfirmOpen] = useState(false);

  const handlePromoteStudents = useCallback(() => {
    if (
      !selectedClassId ||
      !selectedSessionId ||
      !promotionTargetClassId ||
      !promotionTargetSessionId ||
      promotionStudentIds.length === 0
    ) {
      showNotice({
        tone: "warning",
        message: "Choose students, target class, and target session to promote.",
      });
      return;
    }

    if (
      selectedClassId === promotionTargetClassId &&
      selectedSessionId === promotionTargetSessionId
    ) {
      showNotice({
        tone: "warning",
        message: "Choose a different target class or session before promoting.",
      });
      return;
    }

    setIsPromotionConfirmOpen(true);
  }, [
    promotionStudentIds.length,
    promotionTargetClassId,
    promotionTargetSessionId,
    selectedClassId,
    selectedSessionId,
    showNotice,
  ]);

  const executePromotion = useCallback(async () => {
    if (
      !selectedClassId ||
      !selectedSessionId ||
      !promotionTargetClassId ||
      !promotionTargetSessionId ||
      promotionStudentIds.length === 0
    ) {
      return;
    }

    const targetClassName =
      classes?.find((classDoc) => classDoc._id === promotionTargetClassId)?.name ??
      "the target class";

    setIsPromoting(true);
    try {
      await promoteStudents({
        schoolId,
        studentIds: promotionStudentIds,
        fromClassId: selectedClassId,
        fromSessionId: selectedSessionId,
        toClassId: promotionTargetClassId,
        toSessionId: promotionTargetSessionId,
        subjectEnrollmentMode: promotionSubjectMode,
      } as never);
      showNotice({
        tone: "success",
        message: `Promoted ${promotionStudentIds.length} student${promotionStudentIds.length === 1 ? "" : "s"} to ${targetClassName}.`,
      });
      setPromotionStudentIds([]);
      setIsPromotionConfirmOpen(false);
    } catch (err) {
      showNotice({
        tone: "error",
        message: getUserFacingErrorMessage(err, "Promotion failed."),
      });
    } finally {
      setIsPromoting(false);
    }
  }, [
    classes,
    promoteStudents,
    promotionStudentIds,
    promotionSubjectMode,
    promotionTargetClassId,
    promotionTargetSessionId,
    schoolId,
    selectedClassId,
    selectedSessionId,
    showNotice,
  ]);

  const handleClassChange = useCallback(
    (nextClassId: string | null) => {
      updateUrlParams({ classId: nextClassId ?? "", sessionId: selectedSessionId ?? "", schoolId });
    },
    [schoolId, selectedSessionId, updateUrlParams]
  );

  const handleSessionChange = useCallback(
    (nextSessionId: string | null) => {
      updateUrlParams({ classId: directory ? selectedClassId ?? "" : null, sessionId: nextSessionId, termId: null, schoolId,
        ...(!directory && { studentId: null, tab: null }) });
    },
    [directory, schoolId, selectedClassId, updateUrlParams]
  );

  const handleSelectStudent = useCallback(
    (studentId: string | null) => {
      setSelectedStudentId(studentId);
      setSearchSelection(null);
      setIsSubjectEditorOpen(false);
      if (directory) setIsDirectoryEditorOpen(Boolean(studentId));
      updateUrlParams({ studentId, tab: null });
    },
    [directory, updateUrlParams]
  );

  async function returnToDirectory() {
    if (departureGuard && !await departureGuard.requestDeparture({ kind: "close" })) return;
    setIsDirectoryEditorOpen(false);
  }

  const openSubjectEditor = useCallback(
    (studentId: string) => {
      setSelectedStudentId(studentId);
      setIsSubjectEditorOpen(true);
      updateUrlParams({ studentId, tab: "subjects" });
    },
    [updateUrlParams]
  );

  const handleNewAdmission = useCallback(async () => {
    if (departureGuard && !await departureGuard.requestDeparture({ kind: "close" })) return;
    setSelectedStudentId(null);
    setIsCreationSheetOpen(true);
    updateUrlParams({ studentId: null, tab: null });
    setTimeout(() => {
      studentNameInputRef.current?.focus();
    }, 300);
  }, [departureGuard, updateUrlParams]);

  const promotionSourceClassName =
    classes?.find((c) => c._id === selectedClassId)?.name ?? "Current Class";
  const promotionSourceSessionName =
    sessions?.find((s) => s._id === selectedSessionId)?.name ?? "Current Session";
  const promotionTargetClassName =
    classes?.find((c) => c._id === promotionTargetClassId)?.name ?? "Target Class";
  const promotionTargetSessionName =
    sessions?.find((s) => s._id === promotionTargetSessionId)?.name ?? "Target Session";

  const alreadyPromotedStudentsList = useMemo(() => {
    if (!matrix?.students) return [];
    return matrix.students.filter(
      (s) => promotionStudentIds.includes(s._id) && s.promotionStatus?.isPromoted
    );
  }, [matrix, promotionStudentIds]);

  if (invalidContext) return <div className="p-4"><UnavailableClassSelection onChoose={() => {
    setSelectedStudentId(null);
    setIsSubjectEditorOpen(false);
    updateUrlParams({ schoolId: null, classId: "", sessionId: null, termId: null, studentId: null, tab: null });
  }} /></div>;

  if (pendingTerm || classes === undefined || sessions === undefined) {
    return (
      <div className="mx-auto max-w-[1600px] px-2.5 py-6 md:px-6 animate-pulse">
        <div className="h-10 w-48 rounded-lg bg-ui-surface-subtle" />
        <div className="mt-8 grid gap-10 lg:grid-cols-3">
          <div className="lg:col-span-2 h-96 rounded-xl bg-ui-surface-subtle" />
          <div className="h-96 rounded-xl bg-ui-surface-subtle" />
        </div>
      </div>
    );
  }

  const rosterTerm = linkedTerm ?? classTerms?.find(term => term.id === selectedSessionTerms?.find(option => option.isActive)?._id) ?? classTerms?.[0];
  const context = {
    schoolId,
    classId: selectedClassId ?? (urlClassId === "" ? "" : undefined),
    sessionId: selectedSessionId ?? (urlSessionId === "" ? "" : undefined),
    termId: rosterTerm?.id,
    studentId: selectedStudentId ?? undefined,
  };
  const classScope = { schoolId, classId: selectedClassId ?? undefined, sessionId: selectedSessionId ?? undefined, termId: rosterTerm?.id };
  const overviewScope = { schoolId, sessionId: classScope.sessionId, termId: linkedTerm?.id };
  const inClass = !directory && selectedClass && selectedSession;
  const classView = view === "promotion" ? "promotion" : showAssignments ? "assignments" : "students";
  const listHref = inClass ? studentWorkspaceHref(classView, classScope) : studentWorkspaceHref("students", overviewScope);
  const editorScope = { ...(inClass ? classScope : { ...overviewScope, classId: "" }), returnTo: listHref };
  const editorHref = canManageStudents ? studentWorkspaceHref("editor", editorScope) : undefined;
  const fromClass = Boolean(urlClassId && selectedClass);
  const origin = studentListReturn(searchParams.get("returnTo"), schoolId);
  const showDirectoryHeading = !isCreationSheetOpen && (isMobileDirectory ? !editingOnPhone : !selectedStudentId);
  const importHref = studentWorkspaceHref("import");
  const canImport = schoolAdmin && hasAdminRouteCapability(importHref, workspaceAccess);
  const importLink = canImport && <Link href={importHref} className={workspaceControlClass}>Import students</Link>;
  const directoryBackAction = editingOnPhone ? <button type="button" className={workspaceControlClass} onClick={returnToDirectory}>
    <ArrowLeft size={14} aria-hidden="true" /> Back to directory
  </button> : <Link className={studentTextButtonClass} href={origin?.href ?? studentWorkspaceHref("students", fromClass ? classScope
    : { schoolId, sessionId: classScope.sessionId, termId: classScope.termId })}>
    <ArrowLeft size={14} aria-hidden="true" /> {origin?.label ?? (fromClass ? "Back to class" : "Back to students")}
  </Link>;
  const classActions = <>
    <Link href={studentWorkspaceHref("students", { schoolId, sessionId: classScope.sessionId, termId: classScope.termId })} className={workspaceControlClass}>
      <ArrowLeft size={14} aria-hidden="true" /> All classes
    </Link>
    {canManageStudents && selectedSession?.isActive && <Link href={studentWorkspaceHref("editor", editorScope, "new")} className={workspacePrimaryClass}>
      <Plus size={14} aria-hidden="true" /> Add student
    </Link>}
  </>;
  return (
    <div className={workspaceContentClass}>
      {directory && (
        <PersistentFormDraftControls
            draft={familyDraft}
            formTitle="family enrollment"
            isDirty={familyDraftIsDirty}
            excludedFieldsNotice="Drafts include approved student, enrollment, and family contact fields only. Photos and raw documents are not saved; reselect any photo after recovery."
            onDiscard={async () => {
              await familyDraft.handleDiscardDraft();
              resetStudentCreationForm();
              setFamilyDraftInstanceKey((key) => key + 1);
            }}
          />
      )}

      {!directory && isSubjectEditorOpen && selectedStudentId && (
        <QueryErrorBoundary
          key={`${schoolId}:${selectedStudentId}:subjects`}
          message="This student record isn’t available."
          fallback={
            <WorkspaceDialog title="Student profile" placement="right" dismissOnBackdrop onClose={() => handleSelectStudent(null)}>
              <div className="space-y-3">
                <p role="alert" className="text-sm text-status-error-fg">This student record isn’t available.</p>
                <button type="button" className={workspaceControlClass} onClick={() => handleSelectStudent(null)}>Clear selection</button>
              </div>
            </WorkspaceDialog>
          }
        >
          <SelectedStudentSubjectSheet
            schoolId={schoolId}
            studentId={selectedStudentId as Id<"students">}
            matrix={matrix}
            totalSubjects={matrixSummary.totalSubjects}
            classes={classes}
            onClose={() => handleSelectStudent(null)}
            onToggle={handleToggleSubject}
            onSetStudentSubjects={handleSetStudentSubjects}
            onNotice={showNotice}
          />
        </QueryErrorBoundary>
      )}

      {directory ? (
        <PageHeader tone="first-bell" eyebrow={showDirectoryHeading ? "People / Students" : "People / Student directory"} title={showDirectoryHeading ? "Student directory" : "Student editor"}
          description={showDirectoryHeading ? "Find and edit student records in this branch." : undefined}
          actions={<>{directoryBackAction}{showDirectoryHeading && importLink}</>} />
      ) : inClass ? <>
        {(showAssignments || !rosterTerm) && <PageHeader tone="first-bell" eyebrow="People / Students"
          title={showAssignments ? (classView === "promotion" ? "Student promotion" : "Subject assignments") : selectedClass.name}
          description={[workspaceAccess?.state === "ready" ? workspaceAccess.branch.name : null, showAssignments ? selectedClass.name : null, selectedSession.name, rosterTerm?.name].filter(Boolean).join(" · ")}
          actions={classActions} />}
        {rosterTerm && <ClassWorkspaceContext
          selection={{ schoolId, classId: selectedClass._id, sessionId: selectedSession._id, termId: rosterTerm.id }}
          className={selectedClass.name} sessionName={selectedSession.name} termName={rosterTerm.name}
          eyebrow={showAssignments ? undefined : "People / Students"} tabsOnly={showAssignments} actions={classActions} />}
        <nav aria-label="Class student views" className="flex flex-wrap gap-x-1 border-b border-ui-border">
          {[[studentWorkspaceHref("students", classScope), "Roster", !showAssignments] as const,
            [studentWorkspaceHref("assignments", classScope), "Subject assignments", showAssignments] as const,
            ...(editorHref ? [[editorHref, "Directory", false] as const] : []),
          ].map(([href, label, active]) =>
            <Link key={label} href={href} aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center border-b-2 px-2.5 text-xs font-extrabold focus-visible:outline focus-visible:outline-ui-accent-fg ${active
                ? "border-ui-accent-fg bg-[color:var(--melo-nav-selected)] text-ui-fg" : "border-transparent text-ui-accent-fg hover:bg-ui-surface-subtle"}`}>{label}</Link>)}
        </nav>
      </> : <PageHeader tone="first-bell" className="sm:!items-end" eyebrow="People / Students" title="Students"
        description="See enrolment across classes, spot setup gaps and find a student."
        actions={canManageStudents && <>
          {editorHref && <Link className={workspaceControlClass} href={editorHref}>Student directory</Link>}
          <Link href={studentWorkspaceHref("editor", editorScope, "new")} className={workspacePrimaryClass}>
            <Plus size={14} aria-hidden="true" /> Add student
          </Link>
        </>} />}
      {directory ? (!isCreationSheetOpen && <>
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(260px,300px)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-3" ref={directoryRef} hidden={editingOnPhone}>
            <StudentEnrollmentDirectory schoolId={schoolId} status={directoryStatus} onStatusChange={setDirectoryStatus} classes={classes}
              context={fromClass && selectedClass && selectedSession ? `${selectedClass.name} · ${selectedSession.name}` : undefined}
              action={<button type="button" className={workspacePrimaryClass} onClick={handleNewAdmission}><Plus size={14} aria-hidden="true" /> New admission</button>}
              selectedStudentId={selectedStudentId} onSelect={async (studentId, trigger) => {
                if (studentId !== selectedStudentId && departureGuard && !await departureGuard.requestDeparture({ kind: "close" })) return;
                if (isMobileDirectory) {
                  const scroller = trigger.closest("main") ?? document.scrollingElement;
                  directoryOrigin.current = { trigger, scrollTop: scroller?.scrollTop ?? 0 };
                }
                if (studentId !== selectedStudentId) {
                  handleSelectStudent(studentId);
                  setActiveTab("profile");
                }
                if (isMobileDirectory) setIsDirectoryEditorOpen(true);
                else requestAnimationFrame(() => editorRef.current?.focus());
              }} />
            {(canOpenOnboarding || canOpenCorrections || transferWorkspace?.allowed || (!showDirectoryHeading && canImport)) && <nav aria-label="More student tools" className="flex flex-wrap gap-2">
              {canOpenOnboarding && <Link href="/academic/students/onboarding" className={workspaceControlClass}>Student onboarding</Link>}
              {canOpenCorrections && <Link href="/academic/students/profile-corrections" className={workspaceControlClass}>Profile corrections</Link>}
              {transferWorkspace?.allowed && <Link href="/academic/students/transfers" className={workspaceControlClass}>Student transfers</Link>}
              {!showDirectoryHeading && importLink}
            </nav>}
          </div>
          <div className="min-w-0 space-y-4 focus:outline-none" ref={editorRef} tabIndex={-1} hidden={isMobileDirectory && !editingOnPhone}
            role={editingOnPhone ? "region" : undefined} aria-label={editingOnPhone ? "Student editor" : undefined}>
            {selectedStudentId && (!isMobileDirectory || editingOnPhone) ? <QueryErrorBoundary
              key={`${schoolId}:${selectedStudentId}:editor`}
              message="This student record isn’t available."
              fallback={
                <div className={`${studentCardClass} space-y-3 p-4`}>
                  <p role="alert" className="text-sm text-status-error-fg">This student record isn’t available.</p>
                  <button type="button" className={workspaceControlClass} onClick={() => handleSelectStudent(null)}>Clear selection</button>
                </div>
              }
            >
              <DirectoryStudentHeader schoolId={schoolId} studentId={selectedStudentId as Id<"students">}>
                <WorkspaceTabStrip id="student-editor" label="Student editor sections" fill active={activeTab} tabs={editorTabs}
                  onSelect={async section => {
                    if (section !== activeTab && (!departureGuard || await departureGuard.requestDeparture({ kind: "close" }))) setActiveTab(section);
                  }} />
              </DirectoryStudentHeader>
              <div role="tabpanel" id={`student-editor-${activeTab}-panel`} aria-labelledby={`student-editor-${activeTab}`}>
                <StudentProfileEditor key={selectedStudentId} studentId={selectedStudentId} classes={classes} onNotice={showNotice}
                  onStudentArchived={() => handleSelectStudent(null)} onViewAttestation={handleOpenAttestation}
                  section={activeTab} familyHref={canOpenFamily ? studentWorkspaceHref("family", {
                    ...context, returnTo: studentWorkspaceHref("editor", { ...context, returnTo: origin?.href }, "family"),
                  }) : undefined} />
              </div>
            </QueryErrorBoundary> : <p className={`${studentCardClass} p-6 text-center text-sm text-ui-fg-muted`}>Select a student to open their record.</p>}
          </div>
        </div>
      </>) : showAssignments && inClass && selectedClassId && selectedSessionId ? (
        <WorkspacePanel compact title="Class subjects" description="Subject choices apply to the class and session, not just this term. Each change is saved separately.">
            <div className="space-y-4 p-3 sm:p-4">
              {shouldShowPromotionPanel && matrix ? (
                <StudentPromotionPanel
                  defaultExpanded={view === "promotion"}
                  classes={classes}
                  sessions={sessions}
                  selectedCount={promotionStudentIds.length}
                  totalRosterCount={matrix.students.length}
                  promotedCount={promotedStudentsCount}
                  unpromotedCount={unpromotedStudentsCount}
                  graduatedCount={graduatedStudentsCount}
                  sourceClassId={selectedClassId}
                  sourceSessionId={selectedSessionId}
                  targetClassId={promotionTargetClassId}
                  targetSessionId={promotionTargetSessionId}
                  subjectMode={promotionSubjectMode}
                  isPromoting={isPromoting || isGraduating}
                  onTargetClassChange={setPromotionTargetClassId}
                  onTargetSessionChange={setPromotionTargetSessionId}
                  onSubjectModeChange={setPromotionSubjectMode}
                  onSelectAllVisible={handleSelectAllVisibleForPromotion}
                  onSelectUnpromotedOnly={handleSelectUnpromotedOnly}
                  onClearSelection={() => setPromotionStudentIds([])}
                  onPromote={handlePromoteStudents}
                  onGraduate={handleGraduateRequest}
                />
              ) : null}
              <SubjectSelectionMatrix
                searchScope={`${selectedClassId}:${selectedSessionId}`}
                matrix={matrix}
                totalStudents={matrixSummary.totalStudents}
                totalSubjects={matrixSummary.totalSubjects}
                isIssueVisible={matrixSummary.studentsWithNoSubjects > 0}
                studentsWithNoSubjects={matrixSummary.studentsWithNoSubjects}
                selectedStudentId={selectedStudentId}
                promotionStudentIds={promotionStudentIds}
                isPromotionMode={shouldShowPromotionPanel}
                onSelectStudent={handleSelectStudent}
                onTogglePromotionStudent={handleTogglePromotionStudent}
                onCancelPromotion={handleCancelPromotion}
                onCancelGraduation={handleCancelGraduation}
                onViewAttestation={handleOpenAttestation}
                onOpenSubjectEditor={openSubjectEditor}
                onToggle={handleToggleSubject}
                onSetStudentSubjects={handleSetStudentSubjects}
              />
            </div>
        </WorkspacePanel>
      ) : inClass && selectedClassId && selectedSessionId ? (
        <QueryErrorBoundary message="Couldn’t load the class roster.">
          <ClassRoster schoolId={schoolId} classId={selectedClassId as Id<"classes">} sessionId={selectedSessionId as Id<"academicSessions">}
            selectedStudentId={selectedStudentId} onSelect={handleSelectStudent}
            actions={shouldShowPromotionPanel && <Link className={workspaceControlClass} href={studentWorkspaceHref("promotion", classScope)}>Promote students</Link>} />
        </QueryErrorBoundary>
      ) : <>
        <div className="grid max-w-[625px] gap-2 sm:grid-cols-[minmax(145px,175px)_minmax(0,1fr)]">
          <label className="grid gap-1 text-xs font-extrabold">Session
            <select className={workspaceInputClass} value={selectedSessionId ?? ""} disabled={!sessions.length} onChange={event => handleSessionChange(event.target.value)}>
              {!selectedSessionId && <option value="">No sessions available</option>}
              {sessions.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
            </select>
          </label>
          <QuickStudentSearch schoolId={schoolId} sessionId={selectedSessionId ? selectedSessionId as Id<"academicSessions"> : undefined}
            onSelect={hit => { handleSelectStudent(hit.studentId); setSearchSelection(hit); }} />
        </div>
        {selectedSessionId ? <QueryErrorBoundary message="Couldn’t load complete student totals for this session.">
          <StudentsOverview schoolId={schoolId} sessionId={selectedSessionId as Id<"academicSessions">}
            termId={linkedTerm?.id as Id<"academicTerms"> | undefined} directoryHref={editorHref} />
        </QueryErrorBoundary> : <p className="text-sm text-ui-fg-muted">No academic session is available for this branch.</p>}
      </>}
      {!directory && selectedStudentId && !isSubjectEditorOpen && <StudentQuickDrawer context="students" schoolId={schoolId} editorReturnTo={listHref}
        key={selectedStudentId} studentId={selectedStudentId as Id<"students">}
        contextClassName={searchSelection?.className ?? (searchSelection ? "Class not recorded for this session" : selectedClass?.name)}
        initialPeriod={{ sessionId: context.sessionId, termId: context.termId, classId: searchSelection?.classId ?? (inClass ? selectedClassId ?? undefined : undefined) }}
        onClose={() => handleSelectStudent(null)} />}

      {directory && isCreationSheetOpen && <WorkspacePanel title="New admission" description={selectedClassName}
        action={<button type="button" className={workspaceControlClass} onClick={() => void closeCreationSheet()}>Back to directory</button>}>
        <div className="p-4">
          <StudentCreationForm
                  schoolId={schoolId}
                  selectedClassName={selectedClassName}
                  admissionDay={admissionDay}
                  onAdmissionDayChange={setAdmissionDay}
                  studentFirstName={studentFirstName}
                  studentMiddleName={studentMiddleName}
                  locked={submittedAdmission.current !== null}
                  onStudentMiddleNameChange={setStudentMiddleName}
                  contact={contact}
                  onContactChange={setContact}
                  emergencyContactMode={emergencyContactMode}
                  onEmergencyContactModeChange={setEmergencyContactMode}
                  studentLastName={studentLastName}
                  admissionNumber={admissionNumber}
                  gender={gender}
                  houseName={houseName}
                  dateOfBirth={dateOfBirth}
                  guardianName={guardianName}
                  guardianPhone={guardianPhone}
                  address={address}
                  photoPreviewUrl={studentPhotoPreviewUrl}
                  photoResetKey={studentPhotoResetKey}
                  isSubmitting={isSubmitting}
                  sectionRef={studentFormRef}
                  inputRef={studentNameInputRef}
                  onStudentFirstNameChange={(v) => setStudentFirstName(humanNameTypingStrict(v))}
                  onStudentFirstNameBlur={normalizeAdmissionName}
                  onStudentLastNameChange={(v) => setStudentLastName(humanNameTypingStrict(v))}
                  onStudentLastNameBlur={normalizeAdmissionName}
                  onAdmissionNumberChange={setAdmissionNumber}
                  admissionNumberMode={admissionNumberMode}
                  numberingPolicyConfigured={numberingPolicyConfigured}
                  numberingPolicyLoading={admissionNumbering === undefined}
                  numberingPreview={admissionNumbering?.preview ?? null}
                  canOverrideAdmissionNumber={canOverrideAdmissionNumber}
                  overrideReason={overrideReason}
                  overrideConfirmed={overrideConfirmed}
                  overrideCounterDecision={overrideCounterDecision}
                  advanceCounterTo={advanceCounterTo}
                  onAdmissionNumberModeChange={setAdmissionNumberMode}
                  onOverrideReasonChange={setOverrideReason}
                  onOverrideConfirmedChange={setOverrideConfirmed}
                  onOverrideCounterDecisionChange={setOverrideCounterDecision}
                  onAdvanceCounterToChange={setAdvanceCounterTo}
                  onGenderChange={setGender}
                  onHouseNameChange={setHouseName}
                  onDateOfBirthChange={setDateOfBirth}
                  onGuardianNameChange={setGuardianName}
                  onGuardianPhoneChange={setGuardianPhone}
                  onAddressChange={setAddress}
                  onPhotoChange={setStudentPhotoFile}
                  onRemovePhoto={() => setStudentPhotoFile(null)}
                  onPhotoValidationError={(m) => showNotice({ tone: "error", message: m })}
                  onSubmit={handleCreateStudent}
                  classes={classes}
                  selectedClassId={selectedClassId}
                  onClassIdChange={handleClassChange}
                />

        </div>
      </WorkspacePanel>}

      <ConfirmationModal
        isOpen={isDuplicateParentLinkConfirmOpen}
        onClose={() => setIsDuplicateParentLinkConfirmOpen(false)}
        onConfirm={async () => {
          setIsDuplicateParentLinkConfirmOpen(false);
          await submitStudent(true);
        }}
        title="Confirm Existing Parent Link"
        description="This email belongs to an existing parent or staff account. Confirm only if this is the intended household contact."
        confirmLabel="Confirm Link"
        isLoading={isSubmitting}
      />

      {/* Cohort Promotion Confirmation Modal */}
      <PromotionConfirmationModal
        isOpen={isPromotionConfirmOpen}
        onClose={() => setIsPromotionConfirmOpen(false)}
        onConfirm={executePromotion}
        isPromoting={isPromoting}
        studentCount={promotionStudentIds.length}
        sourceClassName={promotionSourceClassName}
        sourceSessionName={promotionSourceSessionName}
        targetClassName={promotionTargetClassName}
        targetSessionName={promotionTargetSessionName}
        subjectMode={promotionSubjectMode}
        alreadyPromotedStudents={alreadyPromotedStudentsList}
      />

      {/* Terminal Cohort Graduation Confirmation Modal */}
      <GraduationConfirmationModal
        isOpen={isGraduationConfirmOpen}
        onClose={() => setIsGraduationConfirmOpen(false)}
        onConfirm={executeGraduation}
        isGraduating={isGraduating}
        studentCount={promotionStudentIds.length}
        sourceClassName={promotionSourceClassName}
        sourceSessionName={promotionSourceSessionName}
        graduationDate={graduationDraft.graduationDate ?? stableGraduationDate}
        certificateNumber={graduationDraft.certificateNumber}
        honorsOrRemarks={graduationDraft.honorsOrRemarks}
      />

      {/* Official Letter of Attestation Modal */}
      <AttestationLetterModal
        isOpen={isAttestationModalOpen}
        onClose={() => {
          setIsAttestationModalOpen(false);
          setAttestationStudentId(null);
        }}
        data={attestationData ?? null}
      />

      {/* Cancel Staged Promotion Confirmation Dialog */}
      <ConfirmationModal
        isOpen={Boolean(cancellingPromotionStudent)}
        onClose={() => setCancellingPromotionStudent(null)}
        onConfirm={executeCancelPromotion}
        title="Cancel Staged Promotion"
        description={`Are you sure you want to cancel the staged promotion for ${cancellingPromotionStudent?.studentName}? The student will remain enrolled in their current class.`}
        confirmLabel="Cancel Promotion"
        confirmVariant="danger"
        isLoading={isCancellingPromotion}
      />

      {/* Cancel Graduation Confirmation Dialog */}
      <ConfirmationModal
        isOpen={Boolean(cancellingGraduationStudent)}
        onClose={() => setCancellingGraduationStudent(null)}
        onConfirm={executeCancelGraduation}
        title="Cancel Graduation"
        description={`Are you sure you want to cancel graduation and restore active enrollment status for ${cancellingGraduationStudent?.studentName}?`}
        confirmLabel="Restore Active Status"
        confirmVariant="danger"
        isLoading={isCancellingGraduation}
      />
    </div>
  );
}

function joinFieldLabels(fields: string[]) {
  if (fields.length === 0) return "";
  if (fields.length === 1) return fields[0];
  if (fields.length === 2) return `${fields[0]} and ${fields[1]}`;
  return `${fields.slice(0, -1).join(", ")}, and ${fields[fields.length - 1]}`;
}

function SelectedStudentSubjectSheet({
  schoolId,
  studentId,
  matrix,
  totalSubjects,
  classes,
  onClose,
  onToggle,
  onSetStudentSubjects,
  onNotice,
}: {
  schoolId?: Id<"schools">;
  studentId: Id<"students">;
  matrix: EnrollmentMatrix | undefined;
  totalSubjects: number;
  classes: ClassSummary[] | undefined;
  onClose: () => void;
  onToggle: (studentId: string, subjectId: string) => void;
  onSetStudentSubjects: (studentId: string, subjectIds: string[]) => void;
  onNotice: (notice: EnrollmentNotice) => void;
}) {
  const selectedProfile = useQuery(
    api.functions.academic.studentEnrollment.getStudentProfile,
    { studentId, schoolId },
  );
  const matrixStudent = matrix?.students.find(s => s._id === selectedProfile?._id);
  const activeStudent = selectedProfile
    ? {
        _id: selectedProfile._id,
        studentName: selectedProfile.displayName,
        admissionNumber: selectedProfile.admissionNumber,
        selectedSubjectIds: matrixStudent?.selectedSubjectIds ?? [],
        photoUrl: selectedProfile.photoUrl,
        enrollmentStatus: selectedProfile.enrollmentStatus,
      }
    : null;
  return (
    <StudentUnifiedEditorSheet
      activeStudent={activeStudent}
      subjects={matrix?.subjects ?? []}
      totalSubjects={totalSubjects}
      isOpen
      onClose={onClose}
      onToggle={onToggle}
      onSetStudentSubjects={onSetStudentSubjects}
      classes={classes ?? []}
      onNotice={onNotice}
      initialTab="subjects"
      subjectsOnly
      canEditSubjects={selectedProfile?.enrollmentStatus === "active" && Boolean(matrixStudent)}
    />
  );
}

const editorTabs = [
  { value: "profile", label: "Identity & photo" },
  { value: "placement", label: "Placement" },
  { value: "family", label: "Parents & contacts" },
  { value: "history", label: "Enrollment history" },
] as const;

function DirectoryStudentHeader({
  schoolId,
  studentId,
  children,
}: {
  schoolId?: Id<"schools">;
  studentId: Id<"students">;
  children: React.ReactNode;
}) {
  const profile = useQuery(api.functions.academic.studentEnrollment.getStudentProfile, { studentId, schoolId });
  return (
    <section aria-label="Student record" className={studentCardClass}>
      <div className="p-4">
        {profile ? <WorkspaceProfileIdentity name={profile.displayName} photoUrl={profile.photoUrl}
          badge={<LifecycleStatusBadge status={profile.enrollmentStatus} />}
          detail={`${profile.admissionNumber} · ${profile.className}`} />
          : <p role="status" className="text-sm text-ui-fg-muted">Loading student record…</p>}
      </div>
      <div className="border-t border-ui-border">{children}</div>
    </section>
  );
}
