import { Archive, ArrowRightLeft, Crown, RotateCcw, Sparkles, UserMinus } from "lucide-react";
import { AdminSurface } from "@/components/ui/AdminSurface";

type AdminRecord = {
  _id: string;
  name: string;
  email: string;
  isArchived: boolean;
  employmentStatus?: "active" | "departed";
  isLeadAdmin: boolean;
  managerUserId: string | null;
  managerName: string | null;
  createdAt: number;
};

export function AdminCard({
  admin,
  viewerUserId,
  viewerIsLead,
  leadAdminId,
  busyAdminId,
  canManagePermissions,
  canSuspendAdmins,
  onPromote,
  onDemote,
  onArchive,
  onRestore,
  onTransferLeadership,
}: {
  admin: AdminRecord;
  viewerUserId: string | null;
  viewerIsLead: boolean;
  leadAdminId: string | null;
  busyAdminId: string | null;
  canManagePermissions: boolean;
  canSuspendAdmins: boolean;
  onPromote: () => void;
  onDemote?: () => void;
  onArchive: () => void;
  onRestore?: () => void;
  onTransferLeadership: () => void;
}) {
  const isViewerSelf = admin._id === viewerUserId;
  const canPromote =
    canManagePermissions &&
    admin.employmentStatus !== "departed" &&
    !admin.isArchived &&
    !isViewerSelf;
  const canDemote =
    canManagePermissions &&
    admin.employmentStatus !== "departed" &&
    !admin.isArchived &&
    !admin.isLeadAdmin &&
    !isViewerSelf;
  const canArchive = canSuspendAdmins && !admin.isArchived && !admin.isLeadAdmin && !isViewerSelf;
  const canTransfer =
    canManagePermissions &&
    viewerIsLead &&
    leadAdminId === viewerUserId &&
    !admin.isArchived &&
    admin.employmentStatus !== "departed" &&
    !admin.isLeadAdmin &&
    admin.managerUserId === leadAdminId;

  return (
    <AdminSurface
      as="article"
      intensity={admin.isLeadAdmin ? "high" : "medium"}
      rounded="lg"
      className={`relative p-3 sm:p-4 transition-all duration-300 group ${
        admin.isArchived ? "opacity-60 grayscale-[0.3]" : "hover:shadow-md hover:shadow-slate-200/40"
      }`}
    >
      <div className="flex items-center sm:items-start justify-between gap-3">
        <div className="min-w-0 space-y-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="font-display text-sm sm:text-base font-bold tracking-tight text-ui-fg truncate">
              {admin.name}
            </h3>
            {admin.isLeadAdmin && (
              <span className="inline-flex items-center gap-1 rounded-md bg-ui-accent px-1.5 py-0.5 text-[7px] font-bold uppercase tracking-widest text-ui-accent-contrast ring-1 ring-ui-border">
                <Crown className="h-2 w-2" />
                Lead
              </span>
            )}
            {admin.employmentStatus === "departed" && (
              <span className="inline-flex items-center gap-1 rounded-md bg-status-error-bg px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-status-error-fg ring-1 ring-status-error-border">
                Departed
              </span>
            )}
            {admin.isArchived && (
              <span className="inline-flex items-center gap-1 rounded-md bg-status-error-bg px-1.5 py-0.5 text-[7px] font-bold uppercase tracking-widest text-status-error-fg ring-1 ring-status-error-border">
                Archived
              </span>
            )}
          </div>
          <p className="text-[10px] font-medium text-ui-fg-muted truncate">
            {admin.email}
          </p>
        </div>
        
        <div className="hidden shrink-0 text-right sm:block">
          <p className="text-[8px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
            Since
          </p>
          <p className="font-display text-[10px] font-bold text-ui-fg-muted">
            {new Date(admin.createdAt).getFullYear()}
          </p>
        </div>
      </div>

      <div className="mt-3 sm:mt-4 flex flex-col sm:block space-y-3">
          <div className="flex items-center gap-4 border-t border-ui-border pt-2.5 sm:pt-3">
          <Meta label="Reporting">
            {admin.isLeadAdmin ? "Board" : admin.managerName ?? "None"}
          </Meta>
          <div className="hidden sm:flex h-4 w-px bg-ui-surface-subtle md:hidden" />
          <Meta label="Role" className="hidden sm:block md:hidden">
            {admin.isLeadAdmin ? "Root" : admin.isArchived ? "Revoked" : "Admin"}
          </Meta>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {canSuspendAdmins && admin.isArchived && onRestore && (
            <button
              type="button"
              onClick={onRestore}
              disabled={busyAdminId === admin._id}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-status-success-border bg-status-success-bg px-2 text-[9px] font-bold uppercase tracking-widest text-status-success-fg transition-all hover:border-status-success-border hover:bg-status-success-bg disabled:opacity-50"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Restore
            </button>
          )}

          {canPromote && (
            <button
              type="button"
              onClick={onPromote}
              disabled={busyAdminId === admin._id}
              className="group/btn inline-flex h-7 items-center gap-1 rounded-lg border border-ui-border bg-ui-surface px-2 text-[9px] font-bold uppercase tracking-widest text-ui-fg-muted transition-all hover:border-ui-border hover:bg-ui-surface-subtle disabled:opacity-50"
            >
              <Sparkles className="h-2.5 w-2.5 text-ui-fg-muted group-hover/btn:text-brand-accent transition-colors" />
              Promote
            </button>
          )}

          {canTransfer && (
            <button
              type="button"
              onClick={onTransferLeadership}
              disabled={busyAdminId === admin._id}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-ui-accent px-2 text-[9px] font-bold uppercase tracking-widest text-ui-accent-contrast transition-all hover:brightness-95 disabled:opacity-50"
            >
              <ArrowRightLeft className="h-2.5 w-2.5 text-ui-accent-contrast" />
              Transfer
            </button>
          )}

          {canDemote && onDemote && (
            <button
              type="button"
              onClick={onDemote}
              disabled={busyAdminId === admin._id}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-ui-border bg-ui-surface px-2 text-[9px] font-bold uppercase tracking-widest text-ui-fg-muted transition-all hover:border-status-warning-border hover:bg-status-warning-bg hover:text-status-warning-fg disabled:opacity-50"
              title="Downgrade admin to teacher"
            >
              <UserMinus className="h-2.5 w-2.5 text-ui-fg-muted group-hover:text-status-warning-fg transition-colors" />
              To Teacher
            </button>
          )}

          {canArchive && (
            <button
              type="button"
              onClick={onArchive}
              disabled={busyAdminId === admin._id}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-ui-border bg-ui-surface px-2 text-[9px] font-bold uppercase tracking-widest text-status-error-fg transition-all hover:border-status-error-border hover:bg-status-error-bg disabled:opacity-50"
            >
              <Archive className="h-2.5 w-2.5 opacity-60" />
              Archive
            </button>
          )}
        </div>
      </div>
    </AdminSurface>
  );
}

function Meta({
  label,
  children,
  className = "",
}: {
  label: string;
  children: string;
  className?: string;
}) {
  return (
    <div className={`min-w-0 flex-1 ${className}`}>
      <p className="text-[8px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
        {label}
      </p>
      <p className="mt-0.5 truncate text-[11px] font-bold text-ui-fg-muted tracking-tight">
        {children}
      </p>
    </div>
  );
}

