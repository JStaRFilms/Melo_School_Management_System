"use client";

import Link from "next/link";
import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { Archive, Users, X } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { ADMIN_PERMISSIONS_PATH, getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useAuth } from "@/AuthProvider";
import { useDraftConnection } from "@/useDraftConnection";
import { useIsMobile } from "@/hooks/useIsMobile";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import {
  lifecycleButton,
  lifecycleDangerButton,
} from "@/components/lifecycle/LifecycleContextFields";
import { TeacherCreationForm } from "../../academic/teachers/components/TeacherCreationForm";
import { StaffServiceDirectory } from "./StaffServiceDirectory";
import { StaffLifecyclePanel } from "./StaffLifecyclePanel";

export function StaffDirectorySection({ schoolId }: { schoolId: Id<"schools"> }) {
  const { workspaceAccess, session } = useAuth();
  const connection = useDraftConnection();
  const isMobile = useIsMobile();
  const [userId, setUserId] = useState<Id<"users">>();
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  const createStaff = useAction(api.functions.academic.academicSetup.createStaff);
  const archive = useMutation(
    api.functions.academic.academicSetup.setStaffAccountArchive,
  );
  const canOnboard = hasEffectiveCapability(workspaceAccess, "staff.onboard");
  const canReviewPermissions = useQuery(
    api.functions.academic.rbac.hasViewerCapability,
    canOnboard && session?.user.id && workspaceAccess?.state === "ready" && workspaceAccess.branch.schoolId === schoolId
      ? { schoolId, capability: "staff.permissions.manage" }
      : "skip",
  );
  const canArchive = hasEffectiveCapability(
    workspaceAccess,
    "staff.account.suspend",
  );

  if (!hasEffectiveCapability(workspaceAccess, "staff.list.view")) return null;

  const detail = userId && (
    <div className="space-y-3">
      <StaffLifecyclePanel key={userId} schoolId={schoolId} userId={userId} />
      <div className="flex flex-wrap items-center gap-2">
        {canArchive && (
          <button
            type="button"
            className={lifecycleDangerButton}
            onClick={() => {
              setArchiveError("");
              setArchiveOpen(true);
            }}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            Archive other staff account
          </button>
        )}
        {!isMobile && (
          <button
            type="button"
            className={lifecycleButton}
            onClick={() => setUserId(undefined)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Close staff profile
          </button>
        )}
      </div>
    </div>
  );

  return (
    <AdminSurface
      intensity="medium"
      rounded="xl"
      className="p-4 md:p-6 space-y-5"
      aria-label="Other staff"
    >
      <div className="flex items-start gap-3 border-b border-slate-200/60 pb-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
          <Users className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-950">Other staff</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Non-teaching school staff accounts. Joining, departure, and reviewed rehire preserve the same identity.
          </p>
        </div>
      </div>

      <StaffServiceDirectory
        schoolId={schoolId}
        role="staff"
        selectedUserId={userId ?? null}
        onSelect={setUserId}
      />

      {!isMobile && detail}

      <AdminSheet
        isOpen={isMobile && Boolean(userId)}
        onClose={() => setUserId(undefined)}
        title="Other staff service"
      >
        {detail}
      </AdminSheet>

      {canOnboard && session?.user.id && (
        <div className="border-t border-slate-200/60 pt-5">
          <TeacherCreationForm
            key={schoolId}
            accountKind="staff"
            renderProvisionAction={result => canReviewPermissions && "membershipId" in result && result.membershipId && (
              <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-ui-accent-fg underline" href={`${ADMIN_PERMISSIONS_PATH}?${new URLSearchParams({ membershipId: result.membershipId })}`}>
                Review permissions for this staff member
              </Link>
            )}
            isSubmitting={busy}
            draftContext={{ schoolId, accountId: session.user.id, connection }}
            onProvision={async (
              name,
              email,
              password,
              draft,
              parts,
              joiningDay,
            ) => {
              if (!draft)
                throw new Error("An active staff onboarding draft is required.");
              setBusy(true);
              try {
                const result = await createStaff({
                  name: name.trim(),
                  ...parts,
                  email: email.trim().toLowerCase(),
                  temporaryPassword: password.trim(),
                  origin: window.location.origin,
                  draftId: draft.draftId,
                  expectedDraftRevision: draft.expectedRevision,
                  joiningDay,
                });
                appToast.success("Other staff account created");
                return result;
              } catch (err) {
                appToast.error(
                  getUserFacingErrorMessage(
                    err,
                    "Could not create the staff account.",
                  ),
                );
                throw err;
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
      )}

      <ConfirmationModal
        isOpen={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        title="Archive other staff account"
        description="Archive restricts visibility and access. It does not record departure. Restore does not rehire staff or override independent restrictions."
        confirmLabel="Archive account"
        confirmVariant="danger"
        isLoading={archiving}
        onConfirm={() => {
          if (!userId || archiving) return;
          setArchiving(true);
          void archive({ schoolId, userId, archived: true })
            .then(() => {
              setArchiveOpen(false);
              setUserId(undefined);
              appToast.success("Staff account archived");
            })
            .catch((err) =>
              setArchiveError(
                getUserFacingErrorMessage(
                  err,
                  "Archive failed. Resolve any active assignment or leadership blockers first.",
                ),
              ),
            )
            .finally(() => setArchiving(false));
        }}
      >
        {archiveError && (
          <p
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {archiveError}
          </p>
        )}
      </ConfirmationModal>
    </AdminSurface>
  );
}
