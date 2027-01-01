"use client";

import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { getUserFacingErrorMessage } from "@school/shared";
import { useDepartureGuard } from "@school/shared/drafts";
import { appToast } from "@school/shared/toast";
import { WorkspaceDialog } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { useDraftConnection } from "@/useDraftConnection";
import { TeacherCreationForm } from "./TeacherCreationForm";

export function TeacherOnboardingDrawer({ schoolId, onClose }: { schoolId: Id<"schools">; onClose: () => void }) {
  const { session } = useAuth();
  const connection = useDraftConnection();
  const { requestDeparture } = useDepartureGuard();
  const [busy, setBusy] = useState(false);
  const parents = useQuery(api.functions.academic.academicSetup.listPromotableParents, { schoolId });
  const invite = useMutation(api.functions.academic.invitations.createTeacherInvitation);
  const promote = useMutation(api.functions.academic.academicSetup.promoteParentToTeacher);
  const create = useAction(api.functions.academic.academicSetup.createTeacher);

  async function submit<T>(task: () => Promise<T>, errorTitle: string) {
    setBusy(true);
    try {
      return await task();
    } catch (error) {
      appToast.error(errorTitle, { description: getUserFacingErrorMessage(error, "Try again.") });
      throw error;
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog title="Add a teacher" placement="right" wide scrollBody onClose={onClose} closeDisabled={busy}
      beforeClose={() => requestDeparture({ kind: "close" })}>
      <TeacherCreationForm guided isSubmitting={busy} promotableParents={parents}
        draftContext={session?.user.id ? { schoolId, accountId: session.user.id, connection } : undefined}
        onInvite={(name, email, parts) => submit(async () => {
          const response = await invite({ schoolId, name: name.trim(), ...parts, email: email.trim().toLowerCase() });
          appToast.success("Invitation created", { description: `Invite link ready for ${response.email}.` });
          return response;
        }, "Could not create invitation")}
        onProvision={(name, email, password, draft, parts, joiningDay) => submit(async () => {
          const response = await create({ schoolId, name: name.trim(), ...parts, email: email.trim().toLowerCase(),
            temporaryPassword: password.trim(), origin: window.location.origin,
            draftId: draft?.draftId, expectedDraftRevision: draft?.expectedRevision, joiningDay });
          appToast.success("Teacher account created");
          return response;
        }, "Could not create account")}
        onPromoteParent={parentUserId => submit(async () => {
          const response = await promote({ schoolId, parentUserId });
          appToast.success("Teacher access granted", {
            description: response.alreadyHasLogin ? "They can use their existing login." : undefined,
          });
          if (response.alreadyHasLogin || !response.invitationId || !response.inviteUrl || !response.invitePath || response.expiresAt == null) return null;
          return { invitationId: response.invitationId, targetUserId: response.teacherId, email: response.email,
            invitePath: response.invitePath, inviteUrl: response.inviteUrl, expiresAt: response.expiresAt,
            deliveryState: response.deliveryState ?? "" };
        }, "Could not grant teacher access")}
      />
    </WorkspaceDialog>
  );
}
