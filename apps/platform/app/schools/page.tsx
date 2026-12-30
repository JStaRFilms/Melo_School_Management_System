"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useMutation, useQuery } from "convex/react";
import { isConvexConfigured } from "@/convex-runtime";
import { PlatformPrivateFields, PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";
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
import { SiteOperations } from "./SiteOperations";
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

function directoryName(school: SchoolItem) { return school.branchLabel ? `${school.name} — ${school.branchLabel}` : school.name; }

type OpenSite = (school: SchoolItem, trigger: HTMLButtonElement) => void;

function SchoolSiteButton({ school, onOpenSite }: { school: SchoolItem; onOpenSite: OpenSite }) {
  const { isRedacted } = useStreamPrivacy();
  const name = directoryName(school);
  return <button type="button" className={workspacePrimaryClass} aria-haspopup="dialog"
    aria-label={isRedacted(`name:${school._id}:directory`, name) ? undefined : `Site & domains for ${name}`}
    onClick={event => onOpenSite(school, event.currentTarget)}>Site &amp; domains</button>;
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
  onOpenSite,
}: {
  schools: SchoolItem[];
  onManageGovernance: (school: SchoolItem) => void;
  onManageFeatures: (school: SchoolItem) => void;
  onResetPassword: (school: SchoolItem) => void;
  onChangeEmail: (school: SchoolItem) => void;
  onManageStorage: (school: SchoolItem) => void;
  onToggleStatus: (school: SchoolItem) => void;
  onEditBranchLabel: (school: SchoolItem) => void;
  onOpenSite: OpenSite;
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
                  <div className="break-words font-bold text-sm text-ui-fg leading-snug"><PlatformRedactable id={`${school._id}:directory`} kind="name" value={directoryName(school)} /></div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3">
                    <SchoolSiteButton school={school} onOpenSite={onOpenSite} />
                    <button type="button" className="min-h-8 text-xs font-semibold text-ui-accent-fg underline" onClick={() => onEditBranchLabel(school)}>Edit branch label</button>
                  </div>
                </td>
                <td className="px-4 py-4 whitespace-nowrap">
                  <span className="inline-block rounded-md bg-ui-surface-subtle px-2 py-0.5 text-xs font-mono font-medium text-ui-fg-muted border border-ui-border">
                    <PlatformRedactable id={`${school._id}:directory-slug`} kind="name" value={school.slug} />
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
                      <div className="font-bold text-ui-fg leading-tight">{school.adminName ? <PlatformRedactable id={`${school._id}:directory-admin`} kind="name" value={school.adminName} /> : "Admin User"}</div>
                      <div className="text-ui-fg-muted font-mono text-[11px]"><PlatformRedactable id={`${school._id}:directory-admin`} kind="email" value={school.adminEmail} /></div>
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
  onOpenSite,
}: {
  schools: SchoolItem[];
  onManageGovernance: (school: SchoolItem) => void;
  onManageFeatures: (school: SchoolItem) => void;
  onResetPassword: (school: SchoolItem) => void;
  onChangeEmail: (school: SchoolItem) => void;
  onManageStorage: (school: SchoolItem) => void;
  onToggleStatus: (school: SchoolItem) => void;
  onEditBranchLabel: (school: SchoolItem) => void;
  onOpenSite: OpenSite;
}) {
  const { isRedacted } = useStreamPrivacy();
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
                  name={isRedacted(`name:${school._id}:directory`, directoryName(school)) ? undefined : school.name}
                  density="md"
                  fallback="SC"
                  className="shrink-0 bg-ui-surface-subtle text-ui-fg font-bold border border-ui-border shadow-2xs"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="break-words font-bold text-ui-fg text-sm leading-snug"><PlatformRedactable id={`${school._id}:directory`} kind="name" value={directoryName(school)} /></h3>
                  <button type="button" className="min-h-11 text-xs font-semibold text-ui-accent-fg underline" onClick={() => onEditBranchLabel(school)}>Edit branch label</button>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className="rounded bg-ui-surface-subtle px-1.5 py-0.5 text-[10px] font-mono text-ui-fg-muted border border-ui-border truncate max-w-[160px]">
                      <PlatformRedactable id={`${school._id}:directory-slug`} kind="name" value={school.slug} />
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

            <SchoolSiteButton school={school} onOpenSite={onOpenSite} />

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
                    <span className="font-bold text-ui-fg block truncate">{school.adminName ? <PlatformRedactable id={`${school._id}:directory-admin`} kind="name" value={school.adminName} /> : "Admin User"}</span>
                    <span className="text-[10px] text-ui-fg-muted font-mono block truncate"><PlatformRedactable id={`${school._id}:directory-admin`} kind="email" value={school.adminEmail} /></span>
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
      subtitle={<PlatformRedactable id={`${school._id}:status-dialog`} kind="name" value={school.name} />}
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
  const [siteSchool, setSiteSchool] = useState<SchoolItem | null>(null);
  const siteTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!siteSchool) siteTrigger.current?.focus();
  }, [siteSchool]);
  const openSite: OpenSite = (school, trigger) => {
    siteTrigger.current = trigger;
    setSiteSchool(school);
  };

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
          description: `The school is now ${nextStatus}.`,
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
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(10rem,1fr)]">
        <div><PlatformPrivateFields label="school search"><label className="grid min-w-0 gap-1 text-sm font-bold">
          Search schools
          <span className="relative">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ui-fg-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name, branch, slug or admin email"
              className={`${workspaceInputClass} pl-9 max-sm:text-base`}
            />
          </span>
        </label></PlatformPrivateFields></div>

        <label className="grid min-w-0 gap-1 text-sm font-bold">
          Tenant status
          <select className={`${workspaceInputClass} max-sm:text-base`} value={statusFilter} onChange={event => {
            const value = event.target.value;
            if (value === "all" || value === "active" || value === "pending" || value === "suspended") setStatusFilter(value);
          }}>
            <option value="all">All schools</option>
            <option value="active">Active</option>
            <option value="pending">Pending</option>
            <option value="suspended">Suspended</option>
          </select>
        </label>
      </div>

      {/* Empty States */}
      {filteredSchools.length === 0 ? (
        <div className="rounded-xl border border-ui-border bg-ui-surface p-12 text-center shadow-xs">
          <Building2 className="mx-auto h-8 w-8 text-ui-fg-muted mb-2" />
          <h2 className="text-sm font-bold text-ui-fg">{schools.length ? "No schools match these filters" : "No schools on record"}</h2>
          {schools.length > 0 && <p className="mt-1 text-xs text-ui-fg-muted">Try a different search or status.</p>}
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
            onOpenSite={openSite}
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
            onOpenSite={openSite}
          />
        </>
      )}

      <div className="mt-6"><MetricStrip schools={schools} /></div>

      {siteSchool && <SiteOperations key={siteSchool._id} schoolId={siteSchool._id} drawer={{
        schoolName: siteSchool.branchLabel ? `${siteSchool.name} (${siteSchool.branchLabel})` : siteSchool.name,
        onClose: () => setSiteSchool(null),
      }} />}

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
      <h2 className="text-base font-bold text-ui-fg">Schools are unavailable</h2>
      <p className="mt-1 text-sm text-ui-fg-muted">This workspace is not connected to the school directory.</p>
    </div>
  );
}

export default function SchoolsListPage() {
  const configured = isConvexConfigured();
  return (
    <div className="mx-auto min-w-0 max-w-7xl">
      <PageHeader className="mb-5" tone="first-bell" eyebrow="Platform / Schools" title="School tenants"
        description="Find a school and open its site and domain settings."
        actions={configured && <Link href="/schools/create" className={workspacePrimaryClass}>
          <Plus aria-hidden="true" className="size-4" /> Create school
        </Link>} />

      {configured ? (
        <SchoolsListPageWithConvex />
      ) : (
        <ConvexNotConfiguredNotice />
      )}
    </div>
  );
}
