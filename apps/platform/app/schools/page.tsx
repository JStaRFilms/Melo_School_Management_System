"use client";

import Link from "next/link";
import { useState, useMemo } from "react";
import { useMutation, useQuery } from "convex/react";
import { isConvexConfigured } from "@/convex-runtime";
import {
  SlidersHorizontal,
  KeyRound,
  UserCheck,
  Building2,
  CheckCircle2,
  Clock,
  Search,
  Plus,
  Ban,
  Play,
  AlertTriangle,
  Loader2,
  HardDrive,
  Mail,
} from "lucide-react";
import { FreeTrialStorageModal } from "./FreeTrialStorageModal";
import { Avatar, PLATFORM_MODULE_DEFINITIONS, type ProductModuleKey } from "@school/shared";
import { ManageFeaturesModal, type SchoolFeatureSet } from "./ManageFeaturesModal";
import {
  PlatformSheet,
  SheetFooterButtons,
  sheetPrimaryButton,
  sheetSecondaryButton,
} from "./PlatformSheet";
import { ResetSchoolAdminPasswordModal } from "./ResetSchoolAdminPasswordModal";
import { StudentCountValue } from "./StudentCountValue";
import { ChangeSchoolAdminEmailModal } from "./ChangeSchoolAdminEmailModal";
import { BranchLabelSheet } from "./BranchLabelSheet";
import { SchoolGovernanceModal } from "./SchoolGovernanceModal";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { useAutoAnimate } from "@school/shared";

interface SchoolItem {
  _id: Id<"schools">;
  name: string;
  slug: string;
  branchLabel?: string;
  status: string;
  createdAt: number;
  adminUserId: string | null;
  adminName: string | null;
  adminEmail: string | null;
  currentStudentCount: number | null;
  features: SchoolFeatureSet;
}

const MODULE_BADGE_STYLES: Record<ProductModuleKey, string> = {
  familyPortal: "border-status-info-border bg-status-info-bg text-status-info-fg",
  billing: "border-status-success-border bg-status-success-bg text-status-success-fg",
  curriculum: "border-ui-border bg-ui-surface-subtle text-ui-accent-fg",
  knowledgeLibrary: "border-status-warning-border bg-status-warning-bg text-status-warning-fg",
  admissions: "border-status-info-border bg-status-info-bg text-status-info-fg",
  collectionsV2: "border-status-success-border bg-status-success-bg text-status-success-fg",
  bulkCertification: "border-status-info-border bg-status-info-bg text-status-info-fg",
  admissionsCapacity: "border-status-info-border bg-status-info-bg text-status-info-fg",
  gateAttendance: "border-ui-border bg-ui-surface-subtle text-ui-fg",
  opsFinance: "border-status-warning-border bg-status-warning-bg text-status-warning-fg",
  mondayOps: "border-status-info-border bg-status-info-bg text-status-info-fg",
  payroll: "border-status-success-border bg-status-success-bg text-status-success-fg",
};

function EnabledModuleBadges({ features, align = "start" }: { features: SchoolFeatureSet; align?: "start" | "end" }) {
  const enabled = PLATFORM_MODULE_DEFINITIONS.filter((module) => features[module.key]);
  return (
    <div className={`flex items-center gap-1 flex-wrap${align === "end" ? " justify-end" : ""}`}>
      {enabled.map((module) => (
        <span
          key={module.key}
          className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${MODULE_BADGE_STYLES[module.key]}`}
        >
          {module.shortTitle}
        </span>
      ))}
    </div>
  );
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function SchoolsTable({
  schools,
  onManageFeatures,
  onManageGovernance,
  onResetPassword,
  onChangeEmail,
  onManageStorage,
  onToggleStatus,
  onEditBranchLabel,
}: {
  schools: SchoolItem[];
  onManageGovernance: (school: SchoolItem) => void;
  onManageFeatures: (school: SchoolItem) => void;
  onResetPassword: (school: SchoolItem) => void;
  onChangeEmail: (school: SchoolItem) => void;
  onManageStorage: (school: SchoolItem) => void;
  onToggleStatus: (school: SchoolItem) => void;
  onEditBranchLabel: (school: SchoolItem) => void;
}) {
  const [tableBodyRef] = useAutoAnimate<HTMLTableSectionElement>({
    duration: 200,
    easing: "ease-out",
  });

  return (
    <div className="w-full overflow-x-auto rounded-2xl border border-ui-border bg-ui-surface shadow-xs hidden md:block">
      <table className="w-full text-left border-collapse min-w-[1160px]">
        <thead>
          <tr className="border-b border-ui-border bg-ui-surface-subtle">
            <th className="min-w-[240px] px-5 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">School</th>
            <th className="min-w-[130px] px-4 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Slug</th>
            <th className="min-w-[100px] px-4 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Status</th>
            <th className="min-w-[100px] px-4 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Students</th>
            <th className="min-w-[200px] px-4 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Admin Account</th>
            <th className="min-w-[170px] px-4 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Modules</th>
            <th className="min-w-[100px] px-4 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Created</th>
            <th className="min-w-[240px] px-5 py-3.5 text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted text-right">Actions</th>
          </tr>
        </thead>
        <tbody ref={tableBodyRef} className="divide-y divide-ui-border">
          {schools.map((school) => {
            const isPending = school.status === "pending";
            const isSuspended = school.status === "suspended";

            return (
              <tr key={school._id} className="hover:bg-ui-surface-subtle transition-colors">
                <td className="px-5 py-4">
                  <div className="break-words font-bold text-sm text-ui-fg leading-snug">{school.name}{school.branchLabel && ` — ${school.branchLabel}`}</div>
                  <button type="button" className="min-h-8 text-xs font-semibold text-ui-accent-fg underline" onClick={() => onEditBranchLabel(school)}>Edit branch label</button>
                </td>
                <td className="px-4 py-4 whitespace-nowrap">
                  <span className="inline-block rounded-md bg-ui-surface-subtle px-2 py-0.5 text-xs font-mono font-medium text-ui-fg-muted border border-ui-border">
                    {school.slug}
                  </span>
                </td>
                <td className="px-4 py-4 whitespace-nowrap">
                  {isPending ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-status-warning-bg px-2.5 py-0.5 text-[11px] font-bold text-status-warning-fg border border-status-warning-border">
                      <span className="h-1.5 w-1.5 rounded-full bg-status-warning-border" />
                      Pending
                    </span>
                  ) : isSuspended ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-status-error-bg px-2.5 py-0.5 text-[11px] font-bold text-status-error-fg border border-status-error-border">
                      <span className="h-1.5 w-1.5 rounded-full bg-status-error-border" />
                      Suspended
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-status-success-bg px-2.5 py-0.5 text-[11px] font-bold text-status-success-fg border border-status-success-border">
                      <span className="h-1.5 w-1.5 rounded-full bg-status-success-border animate-pulse" />
                      Active
                    </span>
                  )}
                </td>
                <td className="px-4 py-4 text-sm whitespace-nowrap">
                  <StudentCountValue school={school} />
                </td>
                <td className="px-4 py-4">
                  {school.adminEmail ? (
                    <div className="text-xs space-y-0.5">
                      <div className="font-bold text-ui-fg leading-tight">{school.adminName || "Admin User"}</div>
                      <div className="text-ui-fg-muted font-mono text-[11px]">{school.adminEmail}</div>
                    </div>
                  ) : (
                    <span className="text-xs italic text-ui-fg-muted">Unassigned</span>
                  )}
                </td>
                <td className="px-4 py-4">
                  <EnabledModuleBadges features={school.features} />
                </td>
                <td className="px-4 py-4 text-xs text-ui-fg-muted font-medium whitespace-nowrap">
                  {formatDate(school.createdAt)}
                </td>
                <td className="px-5 py-4 text-right whitespace-nowrap">
                  <div className="inline-flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => onManageFeatures(school)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition-colors"
                      title="Manage Features"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Features
                    </button>
                    <Link href={`/schools/${school._id}/site`} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-ui-fg-muted hover:bg-ui-surface-subtle" aria-label={`Site operations for ${school.name}`}>Site & domains</Link>
                    {isPending ? (
                      <Link
                        href={`/schools/${school._id}/assign-admin`}
                        className="inline-flex items-center gap-1.5 px-3 py-1 bg-ui-accent text-ui-accent-contrast rounded-lg text-xs font-bold hover:brightness-95 transition-all shadow-xs"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        Assign Admin
                      </Link>
                    ) : (
                      <>
                        <button type="button" onClick={() => onManageGovernance(school)}
                          className="rounded-lg px-2.5 py-1 text-xs font-semibold text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg">
                          Owner &amp; Admin roles
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeEmail(school)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition-colors"
                          title="Change Admin Email"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          Email
                        </button>
                        <button
                          type="button"
                          onClick={() => onResetPassword(school)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition-colors"
                          title="Reset Admin Password"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Password
                        </button>
                        {school.status === "active" ? (
                          <button
                            type="button"
                            onClick={() => onManageStorage(school)}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition-colors"
                            title="Manage free-trial storage"
                          >
                            <HardDrive className="h-3.5 w-3.5" />
                            Storage
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onToggleStatus(school)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                            isSuspended
                              ? "text-status-success-fg hover:bg-status-success-bg hover:text-status-success-fg"
                              : "text-status-error-fg hover:bg-status-error-bg hover:text-status-error-fg"
                          }`}
                          title={isSuspended ? "Reactivate School" : "Suspend School"}
                        >
                          {isSuspended ? (
                            <>
                              <Play className="h-3.5 w-3.5 text-status-success-fg" />
                              Reactivate
                            </>
                          ) : (
                            <>
                              <Ban className="h-3.5 w-3.5 text-status-error-fg" />
                              Suspend
                            </>
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SchoolsCards({
  schools,
  onManageFeatures,
  onManageGovernance,
  onResetPassword,
  onChangeEmail,
  onManageStorage,
  onToggleStatus,
  onEditBranchLabel,
}: {
  schools: SchoolItem[];
  onManageGovernance: (school: SchoolItem) => void;
  onManageFeatures: (school: SchoolItem) => void;
  onResetPassword: (school: SchoolItem) => void;
  onChangeEmail: (school: SchoolItem) => void;
  onManageStorage: (school: SchoolItem) => void;
  onToggleStatus: (school: SchoolItem) => void;
  onEditBranchLabel: (school: SchoolItem) => void;
}) {
  const [cardsRef] = useAutoAnimate<HTMLDivElement>({
    duration: 200,
    easing: "ease-out",
  });

  return (
    <div ref={cardsRef} className="md:hidden space-y-4">
      {schools.map((school) => {
        const isPending = school.status === "pending";
        const isSuspended = school.status === "suspended";

        return (
          <div
            key={school._id}
            className="bg-ui-surface rounded-2xl border border-ui-border p-5 shadow-xs space-y-4"
          >
            {/* Header: Avatar, Name & Status */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <Avatar
                  name={school.name}
                  density="md"
                  fallback="SC"
                  className="shrink-0 bg-ui-surface-subtle text-ui-fg font-bold border border-ui-border shadow-2xs"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="break-words font-bold text-ui-fg text-sm leading-snug">{school.name}{school.branchLabel && ` — ${school.branchLabel}`}</h3>
                  <button type="button" className="min-h-11 text-xs font-semibold text-ui-accent-fg underline" onClick={() => onEditBranchLabel(school)}>Edit branch label</button>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className="rounded bg-ui-surface-subtle px-1.5 py-0.5 text-[10px] font-mono text-ui-fg-muted border border-ui-border truncate max-w-[160px]">
                      {school.slug}
                    </span>
                    <span className="text-[11px] text-ui-fg-muted font-medium">
                      {formatDate(school.createdAt)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="shrink-0">
                {isPending ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-status-warning-bg px-2.5 py-0.5 text-[10px] font-bold text-status-warning-fg border border-status-warning-border whitespace-nowrap">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-warning-border" />
                    Pending
                  </span>
                ) : isSuspended ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-status-error-bg px-2.5 py-0.5 text-[10px] font-bold text-status-error-fg border border-status-error-border whitespace-nowrap">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-error-border" />
                    Suspended
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-status-success-bg px-2.5 py-0.5 text-[10px] font-bold text-status-success-fg border border-status-success-border whitespace-nowrap">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-success-border animate-pulse" />
                    Active
                  </span>
                )}
              </div>
            </div>

            {/* Admin Info & Modules Strip */}
            <div className="rounded-xl bg-ui-surface-subtle p-3.5 border border-ui-border space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-wider shrink-0">Current students</span>
                <StudentCountValue school={school} />
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-ui-border pt-2">
                <span className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-wider shrink-0">Admin</span>
                {school.adminEmail ? (
                  <div className="text-right truncate">
                    <span className="font-bold text-ui-fg block truncate">{school.adminName || "Admin User"}</span>
                    <span className="text-[10px] text-ui-fg-muted font-mono block truncate">{school.adminEmail}</span>
                  </div>
                ) : (
                  <span className="text-ui-fg-muted italic">Unassigned</span>
                )}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-ui-border gap-2">
                <span className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-wider shrink-0">Modules</span>
                <EnabledModuleBadges features={school.features} align="end" />
              </div>
            </div>

            <Link href={`/schools/${school._id}/site`} className="block py-2 text-sm font-semibold text-ui-fg">Site & domains</Link>
            {/* Action Buttons Grid with Proper Spacing */}
            <div className="pt-2 border-t border-ui-border">
              {isPending ? (
                <Link
                  href={`/schools/${school._id}/assign-admin`}
                  className="block w-full text-center py-2.5 px-3 bg-ui-accent text-ui-accent-contrast rounded-xl text-xs font-bold hover:brightness-95 transition-colors shadow-xs"
                >
                  Assign Admin
                </Link>
              ) : (
                <div className="space-y-2">
                  <button type="button" onClick={() => onManageGovernance(school)} className={`${sheetSecondaryButton} w-full`}>
                    Owner &amp; Admin roles
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onManageFeatures(school)}
                      className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl border border-ui-border bg-ui-surface text-xs font-bold text-ui-fg hover:bg-ui-surface-subtle transition-colors shadow-2xs"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 text-ui-fg-muted" />
                      Features
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeEmail(school)}
                      className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl border border-ui-border bg-ui-surface text-xs font-bold text-ui-fg hover:bg-ui-surface-subtle transition-colors shadow-2xs"
                    >
                      <Mail className="h-3.5 w-3.5 text-ui-accent-fg" />
                      Email
                    </button>
                    <button
                      type="button"
                      onClick={() => onResetPassword(school)}
                      className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl border border-ui-border bg-ui-surface text-xs font-bold text-ui-fg hover:bg-ui-surface-subtle transition-colors shadow-2xs"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-status-warning-fg" />
                      Password
                    </button>
                    {school.status === "active" ? (
                      <button
                        type="button"
                        onClick={() => onManageStorage(school)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-ui-border bg-ui-surface px-2 py-2 text-xs font-bold text-ui-fg shadow-2xs transition-colors hover:bg-ui-surface-subtle"
                      >
                        <HardDrive className="h-3.5 w-3.5 text-ui-accent-fg" />
                        Storage
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onToggleStatus(school)}
                      className={`inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl border text-xs font-bold transition-colors shadow-2xs ${
                        isSuspended
                          ? "border-status-success-border bg-status-success-bg text-status-success-fg hover:bg-status-success-bg"
                          : "border-status-error-border bg-status-error-bg text-status-error-fg hover:bg-status-error-bg"
                      }`}
                    >
                    {isSuspended ? (
                      <>
                        <Play className="h-3.5 w-3.5 text-status-success-fg" />
                        Reactivate
                      </>
                    ) : (
                      <>
                        <Ban className="h-3.5 w-3.5 text-status-error-fg" />
                        Suspend
                      </>
                    )}
                  </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MetricStrip({ schools }: { schools: SchoolItem[] }) {
  const total = schools.length;
  const active = schools.filter((s) => s.status === "active").length;
  const pending = schools.filter((s) => s.status === "pending").length;
  const suspended = schools.filter((s) => s.status === "suspended").length;

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
      <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Total Schools</span>
          <Building2 className="h-4 w-4 text-ui-fg-muted" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="text-2xl font-bold text-ui-fg tracking-tight">{total}</span>
          <span className="text-[11px] font-medium text-ui-fg-muted">Registered</span>
        </div>
      </div>

      <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Live Tenants</span>
          <CheckCircle2 className="h-4 w-4 text-status-success-fg" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="text-2xl font-bold text-ui-fg tracking-tight">{active}</span>
          <span className="text-[11px] font-medium text-status-success-fg">Active</span>
        </div>
      </div>

      <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Pending Setup</span>
          <Clock className="h-4 w-4 text-status-warning-fg" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="text-2xl font-bold text-ui-fg tracking-tight">{pending}</span>
          <span className="text-[11px] font-medium text-status-warning-fg">Awaiting Admin</span>
        </div>
      </div>

      <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">Suspended Schools</span>
          <Ban className={`h-4 w-4 shrink-0 ${suspended > 0 ? "text-status-error-fg" : "text-ui-fg-muted"}`} />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className={`text-2xl font-bold tracking-tight ${suspended > 0 ? "text-status-error-fg" : "text-ui-fg"}`}>
            {suspended}
          </span>
          <span className={`text-[11px] font-medium ${suspended > 0 ? "text-status-error-fg" : "text-ui-fg-muted"}`}>
            {suspended === 1 ? "School suspended" : "Schools suspended"}
          </span>
        </div>
      </div>
    </div>
  );
}

function StatusConfirmModal({
  school,
  isOpen,
  onClose,
  onConfirm,
  isProcessing,
}: {
  school: SchoolItem | null;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  isProcessing: boolean;
}) {
  if (!isOpen || !school) return null;

  const isSuspending = school.status === "active";

  return (
    <PlatformSheet
      labelledBy="school-status-title"
      title={isSuspending ? "Suspend School Tenant?" : "Reactivate School Tenant?"}
      subtitle={school.name}
      closeLabel="Close school status dialog"
      dismissDisabled={isProcessing}
      onClose={onClose}
      icon={
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            isSuspending ? "bg-status-error-bg text-status-error-fg" : "bg-status-success-bg text-status-success-fg"
          }`}
        >
          {isSuspending ? <AlertTriangle className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
        </div>
      }
      footer={
        <SheetFooterButtons>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className={sheetSecondaryButton}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isProcessing}
            className={`${sheetPrimaryButton} ${
              isSuspending
                ? "border border-status-error-border bg-status-error-bg text-status-error-fg hover:brightness-95"
                : "border border-status-success-border bg-status-success-bg text-status-success-fg hover:brightness-95"
            }`}
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Updating...
              </>
            ) : isSuspending ? (
              "Confirm Suspension"
            ) : (
              "Confirm Reactivation"
            )}
          </button>
        </SheetFooterButtons>
      }
    >
      <p className="text-sm leading-relaxed text-ui-fg-muted">
        {isSuspending
          ? "Suspending this school will immediately block all administrators, teachers, parents, and students from accessing their dashboards and data."
          : "Reactivating this school will immediately restore full workspace access for all associated staff, students, and parents."}
      </p>
    </PlatformSheet>
  );
}

function SchoolsListPageWithConvex() {
  const [featureModalSchool, setFeatureModalSchool] = useState<SchoolItem | null>(null);
  const [resetPasswordSchool, setResetPasswordSchool] = useState<SchoolItem | null>(null);
  const [governanceSchool, setGovernanceSchool] = useState<SchoolItem | null>(null);
  const [changeEmailSchool, setChangeEmailSchool] = useState<SchoolItem | null>(null);
  const [branchLabelSchool, setBranchLabelSchool] = useState<SchoolItem | null>(null);
  const [storageModalSchool, setStorageModalSchool] = useState<SchoolItem | null>(null);
  const [statusModalSchool, setStatusModalSchool] = useState<SchoolItem | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "pending" | "suspended">("all");

  const schools = useQuery(
    "functions/platform/index:listSchools" as never,
    {} as never
  ) as SchoolItem[] | undefined;

  const setStatus = useMutation("functions/platform/index:setSchoolStatus" as never);

  const filteredSchools = useMemo(() => {
    if (!schools) return [];
    return schools.filter((s) => {
      const matchesStatus =
        statusFilter === "all" ? true : s.status === statusFilter;
      const q = searchQuery.toLowerCase().trim();
      const matchesQuery =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.branchLabel?.toLowerCase().includes(q) ||
        (s.adminEmail && s.adminEmail.toLowerCase().includes(q)) ||
        (s.adminName && s.adminName.toLowerCase().includes(q));
      return matchesStatus && matchesQuery;
    });
  }, [schools, searchQuery, statusFilter]);

  const handleConfirmStatusToggle = async () => {
    if (!statusModalSchool) return;

    const nextStatus = statusModalSchool.status === "active" ? "suspended" : "active";
    setIsUpdatingStatus(true);
    try {
      await setStatus({
        schoolId: statusModalSchool._id as never,
        status: nextStatus as never,
      } as never);

      appToast.success(
        nextStatus === "suspended" ? "School suspended" : "School reactivated",
        {
          description: `${statusModalSchool.name} is now ${nextStatus}.`,
        }
      );
      setStatusModalSchool(null);
    } catch (err) {
      appToast.error("Failed to update status", {
        description: getErrorMessage(err, "Could not change school status."),
      });
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  if (schools === undefined) {
    return (
      <div className="rounded-xl border border-ui-border bg-ui-surface p-12 text-center shadow-xs">
        <p className="text-sm text-ui-fg-muted font-medium">Loading platform schools...</p>
      </div>
    );
  }

  return (
    <>
      <MetricStrip schools={schools} />

      {/* Control Bar: Search, Status Filter & Create Action */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2 flex-1 max-w-md">
          <div className="relative w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ui-fg-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by school, slug, or admin email..."
              className="w-full rounded-xl border border-ui-border bg-ui-surface pl-9 pr-3.5 py-2 text-xs text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-border focus:outline-none shadow-2xs"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <div className="inline-flex rounded-lg bg-ui-surface-subtle p-0.5 border border-ui-border">
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                statusFilter === "all" ? "bg-ui-surface text-ui-fg shadow-2xs" : "text-ui-fg-muted hover:text-ui-fg"
              }`}
            >
              All ({schools.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("active")}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                statusFilter === "active" ? "bg-ui-surface text-status-success-fg shadow-2xs" : "text-ui-fg-muted hover:text-ui-fg"
              }`}
            >
              Active ({schools.filter((s) => s.status === "active").length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("pending")}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                statusFilter === "pending" ? "bg-ui-surface text-status-warning-fg shadow-2xs" : "text-ui-fg-muted hover:text-ui-fg"
              }`}
            >
              Pending ({schools.filter((s) => s.status === "pending").length})
            </button>
            {schools.some((s) => s.status === "suspended") && (
              <button
                type="button"
                onClick={() => setStatusFilter("suspended")}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                  statusFilter === "suspended" ? "bg-ui-surface text-status-error-fg shadow-2xs" : "text-ui-fg-muted hover:text-ui-fg"
                }`}
              >
                Suspended ({schools.filter((s) => s.status === "suspended").length})
              </button>
            )}
          </div>

          <Link
            href="/schools/create"
            className="inline-flex items-center gap-1.5 rounded-xl bg-ui-accent px-3.5 py-2 text-xs font-bold text-ui-accent-contrast shadow-xs hover:brightness-95 transition-all"
          >
            <Plus className="h-3.5 w-3.5" />
            Create School
          </Link>
        </div>
      </div>

      {/* Empty States */}
      {filteredSchools.length === 0 ? (
        <div className="rounded-xl border border-ui-border bg-ui-surface p-12 text-center shadow-xs">
          <Building2 className="mx-auto h-8 w-8 text-ui-fg-muted mb-2" />
          <h3 className="text-sm font-bold text-ui-fg">No schools matching filter</h3>
          <p className="text-xs text-ui-fg-muted mt-1">Try refining your search query or clear the filter.</p>
        </div>
      ) : (
        <>
          <SchoolsTable
            schools={filteredSchools}
            onManageGovernance={setGovernanceSchool}
            onManageFeatures={(school) => setFeatureModalSchool(school)}
            onResetPassword={(school) => setResetPasswordSchool(school)}
            onChangeEmail={(school) => setChangeEmailSchool(school)}
            onManageStorage={(school) => setStorageModalSchool(school)}
            onToggleStatus={(school) => setStatusModalSchool(school)}
            onEditBranchLabel={setBranchLabelSchool}
          />
          <SchoolsCards
            schools={filteredSchools}
            onManageGovernance={setGovernanceSchool}
            onManageFeatures={(school) => setFeatureModalSchool(school)}
            onResetPassword={(school) => setResetPasswordSchool(school)}
            onChangeEmail={(school) => setChangeEmailSchool(school)}
            onManageStorage={(school) => setStorageModalSchool(school)}
            onToggleStatus={(school) => setStatusModalSchool(school)}
            onEditBranchLabel={setBranchLabelSchool}
          />
        </>
      )}

      {/* Modals */}
      {governanceSchool && <SchoolGovernanceModal key={governanceSchool._id} school={governanceSchool}
        onClose={() => setGovernanceSchool(null)} />}
      {branchLabelSchool && <BranchLabelSheet schoolId={branchLabelSchool._id as Id<"schools">} name={branchLabelSchool.name}
        slug={branchLabelSchool.slug} branchLabel={branchLabelSchool.branchLabel} onClose={() => setBranchLabelSchool(null)} />}
      <ManageFeaturesModal
        isOpen={Boolean(featureModalSchool)}
        onClose={() => setFeatureModalSchool(null)}
        school={featureModalSchool}
      />

      <ChangeSchoolAdminEmailModal
        isOpen={Boolean(changeEmailSchool)}
        onClose={() => setChangeEmailSchool(null)}
        school={changeEmailSchool}
      />

      <ResetSchoolAdminPasswordModal
        isOpen={Boolean(resetPasswordSchool)}
        onClose={() => setResetPasswordSchool(null)}
        school={resetPasswordSchool}
      />

      {storageModalSchool ? (
        <FreeTrialStorageModal
          school={storageModalSchool}
          onClose={() => setStorageModalSchool(null)}
        />
      ) : null}

      <StatusConfirmModal
        school={statusModalSchool}
        isOpen={Boolean(statusModalSchool)}
        onClose={() => setStatusModalSchool(null)}
        onConfirm={handleConfirmStatusToggle}
        isProcessing={isUpdatingStatus}
      />
    </>
  );
}

function ConvexNotConfiguredNotice() {
  return (
    <div className="bg-ui-surface rounded-xl border border-status-warning-border p-8 text-center shadow-xs">
      <h2 className="text-base font-bold text-ui-fg mb-1">Convex Not Configured</h2>
      <p className="text-xs text-ui-fg-muted">
        Set <code>NEXT_PUBLIC_CONVEX_URL</code> in <code>.env.local</code> to connect.
      </p>
    </div>
  );
}

export default function SchoolsListPage() {
  return (
    <div className="max-w-7xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ui-fg">School Tenants</h1>
        <p className="text-xs font-medium text-ui-fg-muted mt-0.5">
          Manage tenant provisioning, administrator credentials, and modular workspace features.
        </p>
      </div>

      {isConvexConfigured() ? (
        <SchoolsListPageWithConvex />
      ) : (
        <ConvexNotConfiguredNotice />
      )}
    </div>
  );
}
