// School Management System - Shared Package

export * from "./name-format";
export * from "./errors";
export * from "./workspace-navigation";
export * from "./product-modules";
export * from "./workspace-access";
export * from "./capability-labels";
export { normalizeCapability } from "./capability-contract";
export * from "./workspace-route-access";
export * from "./workspace-route-registry";
export * from "./audit-export";
export * from "./components/AuditExplorerView";
export * from "./report-card-routes";
export * from "./report-card-pdf";
export * from "./planning-routes";
export * from "./planning-context";
export * from "./toast";

// Components
export { RelationshipField } from "./components/RelationshipField";
export { PersonNameFields, emptyPersonName } from "./components/PersonNameFields";
export type { PersonNameValue } from "./components/PersonNameFields";
export { NarrativeSubjectEntry } from "./features/narrative";
export type { CommentRow } from "./features/narrative";
export { WorkspaceNavbar } from "./components/WorkspaceNavbar";
export type { WorkspaceNavbarProps } from "./components/WorkspaceNavbar";
export { ReportCardSheet } from "./components/ReportCardSheet";
export type { ReportCardSheetData } from "./components/ReportCardSheet";
export { ReportCardBatchPreflight } from "./components/ReportCardBatchPreflight";
export { evaluateReportCardReadiness } from "./report-card-readiness";
export { ReportCardDigitalView } from "./components/ReportCardDigitalView";
export { ReportCardSignatures } from "./components/ReportCardSignatures";
export { ReportCardPreview } from "./components/ReportCardPreview";
export { ReportCardPdfPrintView } from "./components/ReportCardPdfPrintView";
export type { ReportCardPdfPrintViewProps } from "./components/ReportCardPdfPrintView";
export { ReportCardToolbar, ReportCardPrintBlockedNotice } from "./components/ReportCardToolbar";
export { ReportScoringPrintWarning } from "./components/ReportScoringPrintWarning";
export { ReportCardBatchNavigator } from "./components/ReportCardBatchNavigator";
export type { ReportCardBatchStudent } from "./components/ReportCardBatchNavigator";
export { ReportCardPrintStack } from "./components/ReportCardPrintStack";
export { ReportCardBatchPrintStackV2 } from "./components/ReportCardBatchPrintStackV2";
export { MeloLoader } from "./components/MeloLoader";
export { ConfirmModal, ConfirmDialog } from "./components/ConfirmModal";
export type { ConfirmModalProps, ConfirmDialogProps } from "./components/ConfirmModal";
export { SheetBase } from "./components/SheetBase";
export type { SheetBaseProps } from "./components/SheetBase";
export { Avatar, getInitials } from "./components/Avatar";
export type { AvatarDensity, AvatarProps } from "./components/Avatar";
export { EmptyState } from "./components/EmptyState";
export type { EmptyStateProps } from "./components/EmptyState";
export {
  KnowledgeMaterialUploadForm,
  MAX_KNOWLEDGE_MATERIAL_UPLOAD_BYTES,
  MAX_KNOWLEDGE_MATERIAL_PDF_PAGES,
  inferKnowledgeMaterialContentType,
  validateKnowledgeMaterialPdfSelection,
  resolveKnowledgeMaterialUploadEndpoint,
} from "./components/KnowledgeMaterialUploadForm";
export type {
  KnowledgeMaterialUploadInput,
  KnowledgeMaterialUploadIntent,
  KnowledgeMaterialUploadOption,
  KnowledgeMaterialUploadReadiness,
  KnowledgeMaterialUploadSubject,
} from "./components/KnowledgeMaterialUploadForm";
export { ChangePasswordModal } from "./components/ChangePasswordModal";
export type { ChangePasswordModalProps } from "./components/ChangePasswordModal";
export { SchoolSuspendedLockScreen } from "./components/SchoolSuspendedLockScreen";
export type { SuspendedSchoolDetails } from "./components/SchoolSuspendedLockScreen";
export { AuthoritativeForbiddenView } from "./components/AuthoritativeForbiddenView";
export type { AuthoritativeForbiddenViewProps } from "./components/AuthoritativeForbiddenView";
export { formatBranchName } from "./branch-display";
export { BranchSwitcher } from "./components/BranchSwitcher";
export type { BranchSwitcherProps, BranchSummary } from "./components/BranchSwitcher";
export { InviteClaimView } from "./components/InviteClaimView";
export type { InviteClaimViewProps, InspectedInvitationState } from "./components/InviteClaimView";
export { ForgotPasswordView, ResetPasswordView } from "./components/PasswordResetViews";
export type { ForgotPasswordViewProps, ResetPasswordViewProps } from "./components/PasswordResetViews";
export { UnsavedBranchSwitchModal } from "./components/UnsavedBranchSwitchModal";
export type { UnsavedBranchSwitchModalProps } from "./components/UnsavedBranchSwitchModal";
export { MobileProgressIndicator } from "./components/MobileProgressIndicator";
export type {
  MobileProgressIndicatorProps,
  MobileProgressMode,
  WizardSection,
} from "./components/MobileProgressIndicator";
export { useAutoAnimate } from "@formkit/auto-animate/react";

// Theme & Branding Primitives (F6 / MX-05)
export * from "./theme";

// Draft Persistence & Recovery (H6 / MX-10)
export * from "./drafts";

// Exam Recording Domain
export * from "./exam-recording";
export * from "./cumulative-results";
export * from "./subject-aggregation";
export * from "./admissions-foundation";
export * from "./academic-timeline";
export * from "./migration";
export * from "./components/migration";
export * from "./components/InvoicePaymentInstructions";
