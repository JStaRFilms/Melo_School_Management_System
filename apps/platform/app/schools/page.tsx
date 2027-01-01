"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  MetricCard,
  PageHeader,
  StatusBadge,
  WorkspaceDialog,
  WorkspacePanel,
  workspaceContentClass,
  workspaceControlClass,
  workspaceDangerTextClass,
  workspaceInputClass,
  workspacePrimaryClass,
} from "@school/ui";
import { useMutation, useQuery } from "convex/react";
import { isConvexConfigured } from "@/convex-runtime";
import { PlatformPrivateFields, PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";
import { AlertTriangle, CheckCircle2, Loader2, Plus } from "lucide-react";
import { FreeTrialStorageModal } from "./FreeTrialStorageModal";
import { PLATFORM_MODULE_DEFINITIONS } from "@school/shared";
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

function SchoolStatus({ status }: { status: string }) {
  switch (status) {
    case "active": return <StatusBadge label="Active" tone="success" />;
    case "pending": return <StatusBadge label="Pending" tone="warning" borderStyle="dashed" />;
    case "suspended": return <StatusBadge label="Suspended" tone="error" borderStyle="dotted" />;
    default: return <StatusBadge label="Status unavailable" />;
  }
}

type OpenSite = (school: SchoolItem, trigger: HTMLButtonElement) => void;

function schoolActionLabel(school: SchoolItem, action: string, isRedacted: ReturnType<typeof useStreamPrivacy>["isRedacted"]) {
  if (isRedacted(`name:${school._id}:directory`, school.name)) return undefined;
  const branchLabel = school.branchLabel && !isRedacted(`name:${school._id}:directory-branch`, school.branchLabel) ? `, ${school.branchLabel}` : "";
  return `${action} for ${school.name}${branchLabel}`;
}

function SchoolSiteButton({ school, onOpenSite }: { school: SchoolItem; onOpenSite: OpenSite }) {
  const { isRedacted } = useStreamPrivacy();
  return <button type="button" className={workspaceControlClass} aria-haspopup="dialog"
    aria-label={schoolActionLabel(school, "Site & domains", isRedacted)}
    onClick={event => onOpenSite(school, event.currentTarget)}>Site &amp; domains</button>;
}

function SchoolDirectory({ schools, onOpenActions, onOpenSite }: {
  schools: SchoolItem[];
  onOpenActions: (school: SchoolItem) => void;
  onOpenSite: OpenSite;
}) {
  const { isRedacted } = useStreamPrivacy();
  const identity = (school: SchoolItem) => <>
    <p className="font-bold [overflow-wrap:anywhere]"><PlatformRedactable id={`${school._id}:directory`} kind="name" value={school.name} /></p>
    <p className="mt-0.5 text-xs text-ui-fg-muted [overflow-wrap:anywhere]">
      {school.branchLabel && <><PlatformRedactable id={`${school._id}:directory-branch`} kind="name" value={school.branchLabel} /> · </>}
      <PlatformRedactable id={`${school._id}:directory-slug`} kind="name" value={school.slug} />
    </p>
  </>;
  const actions = (school: SchoolItem) => <>
    {school.status === "pending" && <Link className={workspacePrimaryClass} href={`/schools/${school._id}/assign-admin`}>Assign admin</Link>}
    <button className={workspaceControlClass} type="button" aria-haspopup="dialog"
      aria-label={schoolActionLabel(school, "Actions", isRedacted)}
      onClick={() => onOpenActions(school)}>Actions</button>
  </>;

  return (
    <div className="rounded-lg border border-ui-border">
      <table className="hidden w-full text-left text-sm md:table">
        <thead className="bg-ui-surface-subtle text-xs text-ui-fg-muted">
          <tr>{["School", "Status", "Current students", "Actions"].map(column =>
            <th key={column} scope="col" className="px-3 py-2.5 font-bold">{column}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-ui-border border-t border-ui-border">
          {schools.map(school => <tr key={school._id}>
            <td className="w-1/3 px-3 py-2.5">
              {identity(school)}
              <div className="mt-2"><SchoolSiteButton school={school} onOpenSite={onOpenSite} /></div>
            </td>
            <td className="px-3 py-2.5"><SchoolStatus status={school.status} /></td>
            <td className="px-3 py-2.5"><StudentCountValue school={school} /></td>
            <td className="px-3 py-2.5"><div className="flex flex-wrap gap-2">{actions(school)}</div></td>
          </tr>)}
        </tbody>
      </table>
      <ul className="divide-y divide-ui-border md:hidden">
        {schools.map(school => <li key={school._id} className="grid gap-2 p-3 text-sm">
          <div>{identity(school)}</div>
          <div><SchoolStatus status={school.status} /></div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-xs text-ui-fg-muted">Current students</span>
            <StudentCountValue school={school} />
          </div>
          <div className="flex flex-wrap gap-2">
            {actions(school)}
            <SchoolSiteButton school={school} onOpenSite={onOpenSite} />
          </div>
        </li>)}
      </ul>
    </div>
  );
}

function MetricStrip({ schools }: { schools: SchoolItem[] }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="School totals">
    <MetricCard compact label="Total schools" value={schools.length.toLocaleString()} />
    <MetricCard compact label="Active" value={schools.filter(school => school.status === "active").length.toLocaleString()} />
    <MetricCard compact label="Pending setup" value={schools.filter(school => school.status === "pending").length.toLocaleString()} />
    <MetricCard compact label="Suspended" value={schools.filter(school => school.status === "suspended").length.toLocaleString()} />
  </div>;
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
      title={isSuspending ? "Suspend school?" : "Reactivate school?"}
      subtitle={<PlatformRedactable id={`${school._id}:status-dialog`} kind="name" value={school.branchLabel ? `${school.name} · ${school.branchLabel}` : school.name} />}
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
  const [actionsSchool, setActionsSchool] = useState<SchoolItem | null>(null);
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
      <WorkspacePanel title="School directory">
        <p role="status" className="p-4 text-sm text-ui-fg-muted">Loading schools…</p>
      </WorkspacePanel>
    );
  }

  return (
    <>
      <div className="grid gap-3 rounded-xl border border-ui-border bg-ui-surface p-3 sm:grid-cols-[minmax(0,1fr)_minmax(11rem,20%)] sm:p-4">
        <div className="min-w-0"><PlatformPrivateFields label="school search"><label className="grid min-w-0 gap-1 text-sm font-bold">
          Search schools
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Name, branch label, slug or administrator"
            className={`${workspaceInputClass} max-sm:text-base`}
          />
        </label></PlatformPrivateFields></div>

        <label className="grid min-w-0 gap-1 text-sm font-bold">
          Tenant status
          <select className={`${workspaceInputClass} max-sm:text-base`} value={statusFilter} onChange={event => {
            const value = event.target.value;
            if (value === "all" || value === "active" || value === "pending" || value === "suspended") setStatusFilter(value);
          }}>
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="pending">Pending</option>
            <option value="suspended">Suspended</option>
          </select>
        </label>
      </div>

      <WorkspacePanel title="School directory" description="Search and status narrow the directory as you type or select." compact>
        <div className="px-3 pb-3 sm:px-4 sm:pb-4">
          {filteredSchools.length ? (
            <SchoolDirectory schools={filteredSchools} onOpenActions={setActionsSchool} onOpenSite={openSite} />
          ) : (
            <p role="status" className="rounded-lg border border-ui-border bg-ui-surface-subtle p-4 text-sm">
              {schools.length ? "No schools match these filters. Try a different search or status." : "No schools on record."}
            </p>
          )}
        </div>
      </WorkspacePanel>

      <MetricStrip schools={schools} />

      {actionsSchool && <WorkspaceDialog title="School actions" description={<PlatformRedactable id={`${actionsSchool._id}:school-actions`} kind="name" value={actionsSchool.branchLabel ? `${actionsSchool.name} · ${actionsSchool.branchLabel}` : actionsSchool.name} />}
        placement="right" scrollBody dismissOnBackdrop onClose={() => setActionsSchool(null)}>
        <div className="grid gap-4">
          <dl className="grid gap-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><dt>Status</dt><dd><SchoolStatus status={actionsSchool.status} /></dd></div>
            <div><dt className="text-xs text-ui-fg-muted">Administrator</dt><dd className="[overflow-wrap:anywhere]">{actionsSchool.adminName && <PlatformRedactable id={`${actionsSchool._id}:school-actions-admin`} kind="name" value={actionsSchool.adminName} />}
              {actionsSchool.adminName && actionsSchool.adminEmail && " · "}
              {actionsSchool.adminEmail && <PlatformRedactable id={`${actionsSchool._id}:school-actions-admin`} kind="email" value={actionsSchool.adminEmail} />}
              {!actionsSchool.adminName && !actionsSchool.adminEmail && "Unassigned"}</dd></div>
            <div><dt className="text-xs text-ui-fg-muted">Enabled modules</dt><dd>{PLATFORM_MODULE_DEFINITIONS.filter(module => actionsSchool.features[module.key]).map(module => module.shortTitle).join(", ") || "None"}</dd></div>
            <div><dt className="text-xs text-ui-fg-muted">Created</dt><dd>{new Date(actionsSchool.createdAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</dd></div>
          </dl>
          <div className="grid justify-items-start gap-2">
            <button type="button" className={workspaceControlClass} onClick={() => { setBranchLabelSchool(actionsSchool); setActionsSchool(null); }}>Edit branch label</button>
            <button type="button" className={workspaceControlClass} onClick={() => { setFeatureModalSchool(actionsSchool); setActionsSchool(null); }}>Manage features</button>
            {actionsSchool.status !== "pending" && <>
              <button type="button" className={workspaceControlClass} onClick={() => { setGovernanceSchool(actionsSchool); setActionsSchool(null); }}>Owner &amp; Admin roles</button>
              <button type="button" className={workspaceControlClass} onClick={() => { setChangeEmailSchool(actionsSchool); setActionsSchool(null); }}>Change admin email</button>
              <button type="button" className={workspaceControlClass} onClick={() => { setResetPasswordSchool(actionsSchool); setActionsSchool(null); }}>Reset admin password</button>
              {actionsSchool.status === "active" && <button type="button" className={workspaceControlClass} onClick={() => { setStorageModalSchool(actionsSchool); setActionsSchool(null); }}>Manage free-trial storage</button>}
              {(actionsSchool.status === "active" || actionsSchool.status === "suspended") &&
                <button type="button" className={actionsSchool.status === "active" ? workspaceDangerTextClass : workspaceControlClass}
                  onClick={() => { setStatusModalSchool(actionsSchool); setActionsSchool(null); }}>
                  {actionsSchool.status === "active" ? "Suspend school" : "Reactivate school"}
                </button>}
            </>}
          </div>
        </div>
      </WorkspaceDialog>}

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
    <div className={workspaceContentClass}>
      <PageHeader className="sm:items-end" tone="first-bell" eyebrow="Platform / Schools" title="Schools"
        description="Create school workspaces and manage school access, modules and sites."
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
