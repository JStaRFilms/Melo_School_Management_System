"use client";

import { PlatformPrivateFields, PlatformRedactable } from "@/StreamPrivacy";

import { PersonNameFields, emptyPersonName } from "@school/shared";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { Suspense, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAction, useQuery } from "convex/react";
import { isConvexConfigured } from "@/convex-runtime";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { ResetSchoolAdminPasswordModal } from "../../ResetSchoolAdminPasswordModal";
import { ManageFeaturesModal } from "../../ManageFeaturesModal";
import { SchoolGovernanceFields, type SchoolAuthority } from "../../SchoolGovernanceFields";

function AssignAdminForm() {
  const router = useRouter();
  const params = useParams();
  const schoolId = params.schoolId as Id<"schools">;

  const [person, setPerson] = useState(emptyPersonName);
  const parts = normalizeStructuredPersonName(person);
  const adminName = [parts.firstName, parts.middleName, parts.lastName].filter(Boolean).join(" ");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [startingAuthority, setStartingAuthority] = useState<SchoolAuthority>("primary_admin");
  const [displayTitle, setDisplayTitle] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [showFeaturesModal, setShowFeaturesModal] = useState(false);

  const school = useQuery(api.functions.platform.index.getSchoolForAdminAssignment, { schoolId });

  const provisionAdmin = useAction(
    api.functions.platform.index.provisionSchoolAdmin
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = adminName.trim();
    const trimmedEmail = adminEmail.trim().toLowerCase();

    if (!parts.firstName || !parts.lastName) {
      appToast.warning("Review required before assigning", {
        id: "platform-assign-admin-error",
        description: "Admin name is required.",
      });
      return;
    }

    if (!trimmedEmail) {
      appToast.warning("Review required before assigning", {
        id: "platform-assign-admin-error",
        description: "Admin email is required.",
      });
      return;
    }

    if (!adminPassword || adminPassword.length < 8) {
      appToast.warning("Review required before assigning", {
        id: "platform-assign-admin-error",
        description: "Password must be at least 8 characters.",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      await provisionAdmin({
        schoolId,
        adminName: trimmedName,
        firstName: parts.firstName,
        middleName: parts.middleName,
        lastName: parts.lastName,
        adminEmail: trimmedEmail,
        adminPassword,
        startingAuthority,
        displayTitle: displayTitle.trim() || undefined,
      });

      setSuccess(true);
      setTimeout(() => {
        router.push("/schools");
      }, 2000);
    } catch (error) {
      appToast.error("Unable to assign admin", {
        id: "platform-assign-admin-error",
        description: getErrorMessage(error, "Failed to assign school admin."),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Loading state
  if (school === undefined) {
    return (
      <div className="max-w-lg mx-auto">
        <div className="bg-ui-surface rounded-lg border border-ui-border p-8 text-center">
          <p className="text-ui-fg-muted">Loading school details...</p>
        </div>
      </div>
    );
  }

  // School not found
  if (!school) {
    return (
      <div className="max-w-lg mx-auto">
        <div className="bg-ui-surface rounded-lg border border-ui-border p-8 text-center">
          <h2 className="text-lg font-bold text-ui-fg mb-2">
            School Not Found
          </h2>
          <p className="text-sm text-ui-fg-muted mb-4">
            The requested school could not be found.
          </p>
          <button
            onClick={() => router.push("/schools")}
            className="px-4 py-2 bg-ui-accent text-ui-accent-contrast rounded-md text-sm font-bold hover:brightness-95 transition-colors"
          >
            Back to Schools
          </button>
        </div>
      </div>
    );
  }

  // Already has admin
  if (school.status === "active" && !success) {
    return (
      <div className="max-w-lg mx-auto">
        <div className="mb-6">
          <button
            onClick={() => router.push("/schools")}
            className="text-xs font-bold text-ui-fg-muted hover:text-ui-fg-muted transition-colors uppercase tracking-wider"
          >
            &larr; Back to Schools
          </button>
        </div>
        <div className="bg-ui-surface rounded-2xl border border-ui-border p-8 shadow-sm">
          <div className="w-12 h-12 bg-status-success-bg rounded-full flex items-center justify-center mx-auto mb-4 border border-status-success-border">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-status-success-fg"
            >
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <polyline points="16 11 18 13 22 9" />
            </svg>
          </div>
          <h2 className="text-lg font-bold text-ui-fg mb-1 text-center">
            Active School Administrator
          </h2>
          <div className="my-5 p-4 rounded-xl bg-ui-surface-subtle border border-ui-border text-left space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">Assigned Admin</div>
            <div className="font-bold text-ui-fg">{school.adminName && <PlatformRedactable id={`${school._id}:assign-page-admin`} kind="name" value={school.adminName} />}</div>
            <div className="text-xs font-mono text-ui-fg-muted">{school.adminEmail && <PlatformRedactable id={`${school._id}:assign-page-admin`} kind="email" value={school.adminEmail} />}</div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowResetModal(true)}
              className="py-2.5 px-3 bg-status-warning-bg text-status-warning-fg rounded-xl text-xs font-bold hover:bg-status-warning-bg transition-colors shadow-xs"
            >
              Reset Admin Password
            </button>
            <button
              type="button"
              onClick={() => setShowFeaturesModal(true)}
              className="py-2.5 px-3 border border-ui-border bg-ui-surface text-ui-fg rounded-xl text-xs font-bold hover:bg-ui-surface-subtle transition-colors shadow-xs"
            >
              Manage Modules
            </button>
          </div>

          <button
            onClick={() => router.push("/schools")}
            className="w-full mt-3 py-2 text-xs font-bold text-ui-fg-muted hover:text-ui-fg transition-colors"
          >
            Return to Schools Overview
          </button>
        </div>

        <ResetSchoolAdminPasswordModal
          isOpen={showResetModal}
          onClose={() => setShowResetModal(false)}
          school={school}
        />

        <ManageFeaturesModal
          isOpen={showFeaturesModal}
          onClose={() => setShowFeaturesModal(false)}
          school={school}
        />
      </div>
    );
  }

  // Success state
  if (success) {
    return (
      <div className="max-w-lg mx-auto">
        <div className="bg-ui-surface rounded-lg border border-ui-border p-6 text-center">
          <div className="w-12 h-12 bg-status-success-bg rounded-full flex items-center justify-center mx-auto mb-4">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-status-success-fg"
            >
              <polyline points="20,6 9,17 4,12" />
            </svg>
          </div>
          <h2 className="text-lg font-bold text-ui-fg mb-1">
            Admin Assigned
          </h2>
          <p className="text-sm text-ui-fg-muted">
            <PlatformRedactable id={`${school._id}:assign-success-admin`} kind="name" value={adminName} /> can now sign in to the admin app for{" "}
            <strong><PlatformRedactable id={`${school._id}:assign-success`} kind="name" value={school.name} /></strong>.
          </p>
          <p className="text-xs text-ui-fg-muted mt-2">
            Redirecting to schools list...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto">
      {/* Breadcrumb */}
      <div className="mb-6">
        <button
          onClick={() => router.push("/schools")}
          className="text-xs font-bold text-ui-fg-muted hover:text-ui-fg-muted transition-colors uppercase tracking-wider"
        >
          &larr; Back to Schools
        </button>
      </div>

      <div className="bg-ui-surface rounded-lg border border-ui-border shadow-sm">
        <div className="p-6 border-b border-ui-border">
          <h1 className="text-xl font-bold text-ui-fg">
            Assign School Admin
          </h1>
          <p className="text-sm text-ui-fg-muted mt-1">
            Create an admin account for <strong><PlatformRedactable id={`${school._id}:assign-page`} kind="name" value={school.name} /></strong>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <PlatformPrivateFields label="name fields"><PersonNameFields value={person} onChange={setPerson} disabled={isSubmitting} inputClassName="editor-input" /></PlatformPrivateFields>
          <SchoolGovernanceFields starting authority={startingAuthority} title={displayTitle} disabled={isSubmitting}
            onAuthority={setStartingAuthority} onTitle={setDisplayTitle} />

          {/* Admin Email */}
          <PlatformPrivateFields label="email field"><div>
            <label
              htmlFor="adminEmail"
              className="block text-xs font-bold text-ui-fg uppercase tracking-wider mb-1.5"
            >
              Admin Email *
            </label>
            <input
              id="adminEmail"
              type="email"
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              placeholder="e.g. admin@greenfield.edu"
              className="editor-input"
              disabled={isSubmitting}
            />
            <p className="text-xs text-ui-fg-muted mt-1">
              This email will be used for sign-in. Must be unique across the
              system.
            </p>
          </div></PlatformPrivateFields>

          {/* Temporary Password */}
          <div>
            <label
              htmlFor="adminPassword"
              className="block text-xs font-bold text-ui-fg uppercase tracking-wider mb-1.5"
            >
              Temporary Password *
            </label>
            <input
              id="adminPassword"
              type="password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="editor-input font-mono"
              disabled={isSubmitting}
            />
            <p className="text-xs text-ui-fg-muted mt-1">
              Share this password with the school admin securely. They can
              change it after first sign-in.
            </p>
          </div>

          {/* Submit */}
          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2.5 px-4 bg-ui-accent text-ui-accent-contrast rounded-md text-sm font-bold hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-ui-accent-fg focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isSubmitting ? "Provisioning..." : "Assign Admin"}
            </button>
            <button
              type="button"
              onClick={() => router.push("/schools")}
              disabled={isSubmitting}
              className="py-2.5 px-4 text-sm font-bold text-ui-fg-muted hover:bg-ui-surface-subtle rounded-md transition-colors"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function AssignAdminPage() {
  const isConfigured = isConvexConfigured();

  useEffect(() => {
    if (!isConfigured) {
      appToast.error("Unable to assign admin", {
        id: "platform-assign-admin-error",
        description: "Convex is not configured. Cannot assign admin.",
      });
    }
  }, [isConfigured]);

  if (!isConfigured) {
    return (
      <div className="max-w-lg mx-auto">
        <div className="bg-ui-surface rounded-lg border border-status-warning-border p-8 text-center">
          <h2 className="text-lg font-bold text-ui-fg mb-2">
            Convex Not Configured
          </h2>
          <p className="text-sm text-ui-fg-muted">
            Set <code>NEXT_PUBLIC_CONVEX_URL</code> to assign school admins.
          </p>
        </div>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="max-w-lg mx-auto">
          <div className="bg-ui-surface rounded-lg border border-ui-border p-8 text-center">
            <p className="text-ui-fg-muted">Loading...</p>
          </div>
        </div>
      }
    >
      <AssignAdminForm />
    </Suspense>
  );
}
