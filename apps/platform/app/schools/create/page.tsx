"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { isConvexConfigured } from "@/convex-runtime";
import { PlatformPrivateFields, PlatformRedactable } from "@/StreamPrivacy";
import { appToast, getErrorMessage } from "@school/shared/toast";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
}

function CreateSchoolForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [isSlugManuallyEdited, setIsSlugManuallyEdited] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);

  const createSchool = useMutation(
    "functions/platform/index:createSchool" as never
  );

  const handleNameChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const newName = e.target.value;
      setName(newName);
      if (!isSlugManuallyEdited) {
        setSlug(slugify(newName));
      }
    },
    [isSlugManuallyEdited]
  );

  const handleSlugChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setIsSlugManuallyEdited(true);
      setSlug(slugify(e.target.value));
    },
    []
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedSlug = slug.trim().toLowerCase();

    if (!trimmedName) {
      appToast.warning("Review required before creating", {
        id: "platform-create-school-error",
        description: "School name is required.",
      });
      return;
    }

    if (!trimmedSlug) {
      appToast.warning("Review required before creating", {
        id: "platform-create-school-error",
        description: "School slug is required.",
      });
      return;
    }

    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(trimmedSlug)) {
      appToast.warning("Review required before creating", {
        id: "platform-create-school-error",
        description: "Use lowercase letters, numbers and hyphens (for example, my-school).",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      if (!isConvexConfigured()) {
        appToast.error("Unable to create school", {
          id: "platform-create-school-error",
          description: "The school directory is not connected.",
        });
        return;
      }

      await createSchool({ name: trimmedName, slug: trimmedSlug } as never);
      setSuccess(true);
      setTimeout(() => {
        router.push("/schools");
      }, 1500);
    } catch (error) {
      appToast.error("Unable to create school", {
        id: "platform-create-school-error",
        description: getErrorMessage(error, "Failed to create school."),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (success) {
    return <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Platform / Schools" title="School created" />
      <WorkspacePanel title="Created school" titleContent={<PlatformRedactable id="created-school-name" kind="name" value={name.trim()} />}>
        <div className="space-y-3 p-4" role="status">
          <StatusBadge label="Created" tone="success" />
          <p className="text-sm text-ui-fg-muted"><PlatformRedactable id="created-school-slug" kind="name" value={slug} /> · Returning to the school directory…</p>
        </div>
      </WorkspacePanel>
    </div>;
  }

  return <div className={workspaceContentClass}>
    <div><Link href="/schools" className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-ui-accent-fg underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">
      <span aria-hidden="true">←</span> Schools
    </Link></div>
    <PageHeader tone="first-bell" eyebrow="Platform / Schools" title="Create school"
      description="Set up a standalone school workspace." />
    <p className="text-sm text-ui-fg-muted">To create a branch within an existing group, go to <Link href="/groups" className="font-bold text-ui-accent-fg underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">School groups</Link>.</p>
    <WorkspacePanel title="School details" compact>
      <form onSubmit={handleSubmit} className="grid gap-3 px-3 pb-3 sm:px-4 sm:pb-4">
        <PlatformPrivateFields label="school name and slug fields">
          <label className="grid gap-1 text-sm font-bold">
            School name
            <input required value={name} onChange={handleNameChange} className={`${workspaceInputClass} max-sm:text-base`} disabled={isSubmitting} />
          </label>
          <div className="grid gap-1">
            <label className="grid gap-1 text-sm font-bold">
              School slug
              <input required value={slug} onChange={handleSlugChange} className={`${workspaceInputClass} max-sm:text-base`}
                aria-describedby="school-slug-help" autoCapitalize="none" spellCheck={false} disabled={isSubmitting} />
            </label>
            <p id="school-slug-help" className="text-xs text-ui-fg-muted">
              Suggested from the school name. The slug must be unique and cannot be changed after creation.
            </p>
          </div>
        </PlatformPrivateFields>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspaceControlClass} onClick={() => router.push("/schools")} disabled={isSubmitting}>Cancel</button>
          <button type="submit" className={workspacePrimaryClass} disabled={isSubmitting}>{isSubmitting ? "Creating…" : "Create school"}</button>
        </div>
      </form>
    </WorkspacePanel>
  </div>;
}

export default function CreateSchoolPage() {
  if (isConvexConfigured()) return <CreateSchoolForm />;
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Platform / Schools" title="Create school" />
    <WorkspacePanel title="School creation unavailable">
      <p role="alert" className="p-4 text-sm text-ui-fg-muted">This workspace is not connected to the school directory.</p>
    </WorkspacePanel>
  </div>;
}
