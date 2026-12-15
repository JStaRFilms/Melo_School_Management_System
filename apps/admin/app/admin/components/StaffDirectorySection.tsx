"use client";

import Link from "next/link";
import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { Archive, X } from "lucide-react";
import { WorkspacePanel } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { ADMIN_PERMISSIONS_PATH, getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useAuth } from "@/AuthProvider";
import { useDraftConnection } from "@/useDraftConnection";
import { useIsMobile } from "@/hooks/useIsMobile";
import { AdminSheet } from "@/components/ui/AdminSheet";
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
    <WorkspacePanel compact title="Other staff" description="Browse non-teaching staff and review their access.">
      <div className="space-y-4 border-t border-ui-border p-3 sm:p-4">
      <div className={`grid items-start gap-3 ${detail && !isMobile ? "2xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" : ""}`}>
        <StaffServiceDirectory
          schoolId={schoolId}
          role="staff"
          selectedUserId={userId ?? null}
          onSelect={setUserId}
        />
        {!isMobile && detail}
      </div>

      <AdminSheet
        isOpen={isMobile && Boolean(userId)}
        onClose={() => setUserId(undefined)}
        title="Other staff service"
      >
        {detail}
      </AdminSheet>

      {canOnboard && session?.user.id && (
        <div className="border-t border-ui-border pt-5">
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
                  schoolId,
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
            className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-fg"
          >
            {archiveError}
          </p>
        )}
      </ConfirmationModal>
      </div>
    </WorkspacePanel>
  );
}
