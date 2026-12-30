"use client";

import { useActiveBranch } from "@/useActiveBranch";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { getUserFacingErrorMessage } from "@school/shared";
import { SheetBase } from "@school/shared/components/SheetBase";
import { appToast } from "@school/shared/toast";
import { MetricCard, PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { SubjectCard } from "./components/SubjectCard";
import { SubjectCreationForm } from "./components/SubjectCreationForm";
import { SubjectEditForm } from "./components/SubjectEditForm";

const setup = api.functions.academic.academicSetup;

export default function SubjectsPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <SubjectsPageContent key={schoolId} schoolId={schoolId} /> : null;
}

function SubjectsPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const subjects = useQuery(setup.listSubjects, { schoolId });
  const createSubject = useMutation(setup.createSubject);
  const updateSubject = useMutation(setup.updateSubject);
  const archiveSubject = useMutation(setup.archiveSubject);

  const [search, setSearch] = useState("");
  const [selectedSubjectId, setSelectedSubjectId] = useState<Id<"subjects">>();
  const [subjectToArchive, setSubjectToArchive] = useState<NonNullable<typeof subjects>[number]>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  const selectedSubject = subjects?.find(subject => subject._id === selectedSubjectId);
  const query = search.trim().toLowerCase();
  const filteredSubjects = subjects?.filter(subject =>
    subject.name.toLowerCase().includes(query) || subject.code.toLowerCase().includes(query));
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const closeEditor = () => setSelectedSubjectId(undefined);

  async function handleCreate(name: string, code: string) {
    setIsSubmitting(true);
    try {
      await createSubject({ schoolId, name, code });
      appToast.success("Subject added");
      return true;
    } catch (error) {
      appToast.error(getUserFacingErrorMessage(error, "Couldn’t add the subject. Try again."));
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleUpdate(subjectId: Id<"subjects">, name: string, code: string) {
    setIsSaving(true);
    try {
      await updateSubject({ schoolId, subjectId, name, code });
      appToast.success("Subject details saved");
    } catch (error) {
      appToast.error(getUserFacingErrorMessage(error, "Couldn’t save subject details. Try again."));
    } finally {
      setIsSaving(false);
    }
  }

  async function executeArchive() {
    if (!subjectToArchive) return;
    setIsArchiving(true);
    try {
      await archiveSubject({ schoolId, subjectId: subjectToArchive._id });
      if (selectedSubjectId === subjectToArchive._id) closeEditor();
      setSubjectToArchive(undefined);
      appToast.success("Subject archived");
    } catch (error) {
      appToast.error(getUserFacingErrorMessage(error, "Couldn’t archive the subject. Try again."));
    } finally {
      setIsArchiving(false);
    }
  }

  const editor = selectedSubject && (
    <SubjectEditForm
      key={selectedSubject._id}
      subject={selectedSubject}
      onUpdate={(name, code) => handleUpdate(selectedSubject._id, name, code)}
      onArchive={() => setSubjectToArchive(selectedSubject)}
      isSaving={isSaving}
    />
  );

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Academics / Setup" title="Subject catalogue" />
      {subjects && filteredSubjects ? (
        <>
          <div className="grid grid-cols-2 divide-x divide-ui-border overflow-hidden rounded-xl border border-ui-border">
            <MetricCard compact grouped label="Active subjects" value={String(subjects.length)} />
            <MetricCard compact grouped label="Added in the last 7 days" value={String(subjects.filter(subject => subject.createdAt >= weekAgo).length)} />
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,19rem)]">
            <aside className="min-w-0 lg:order-last" aria-label="Manage subjects">
              {editor && !isMobile ? (
                <WorkspacePanel compact title="Edit subject" action={
                  <button type="button" className={workspaceControlClass} disabled={isSaving} onClick={closeEditor}>Close</button>
                }>
                  <div className="px-3 pb-3 pt-2">{editor}</div>
                </WorkspacePanel>
              ) : <SubjectCreationForm onCreate={handleCreate} isSubmitting={isSubmitting} />}
            </aside>
            <WorkspacePanel compact title="Subjects" stackActionOnMobile action={
              <input type="search" aria-label="Search subjects" value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Search subjects by name or code…" className={`${workspaceInputClass} min-[721px]:max-w-72`} />
            }>
              <div className="px-3 pb-3">
                {filteredSubjects.length ? (
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    {filteredSubjects.map(subject => (
                      <SubjectCard key={subject._id} subject={subject} isSelected={selectedSubjectId === subject._id}
                        onSelect={() => setSelectedSubjectId(subject._id)} onArchive={() => setSubjectToArchive(subject)} />
                    ))}
                  </div>
                ) : <p className="border-t border-ui-border py-3 text-sm text-ui-fg-muted">
                  {query ? "No subjects match your search." : "No subjects have been added yet."}
                </p>}
              </div>
            </WorkspacePanel>
          </div>
        </>
      ) : <p role="status" className="text-sm text-ui-fg-muted">Loading subjects…</p>}

      <ConfirmationModal
        isOpen={Boolean(subjectToArchive)}
        onClose={() => setSubjectToArchive(undefined)}
        onConfirm={executeArchive}
        title={`Archive ${subjectToArchive?.name ?? "subject"}?`}
        description="Archived subjects are removed from the active catalogue. Past results and transcripts are kept."
        confirmLabel="Archive subject"
        confirmVariant="danger"
        isLoading={isArchiving}
      />
      {isMobile && <SheetBase open={Boolean(editor)} onClose={closeEditor} title="Edit subject" dismissDisabled={isSaving}
        overlayClass="absolute inset-0 bg-[color:var(--melo-scrim)] transition-opacity duration-300"
        panelClass="flex w-full flex-col overflow-hidden rounded-t-2xl border border-ui-border bg-ui-surface text-ui-fg shadow-xl transition-all duration-300 sm:rounded-2xl"
        handleClass="hidden"
        headerClass="flex items-center justify-between gap-2 border-b border-ui-border p-3"
        titleClass="text-base font-extrabold"
        bodyClass="max-h-[80dvh] overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        closeButtonClass={workspaceControlClass} closeIconClass="size-4" closeLabel="Close subject editor">
        {editor}
      </SheetBase>}
    </div>
  );
}
