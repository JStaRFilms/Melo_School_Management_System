import type { SubjectRecord } from "@/types";
import { StatusBadge, workspaceControlClass, workspaceDangerTextClass } from "@school/ui";

interface SubjectCardProps {
  subject: SubjectRecord;
  isSelected: boolean;
  onSelect: () => void;
  onArchive: () => void;
}

export function SubjectCard({ subject, isSelected, onSelect, onArchive }: SubjectCardProps) {
  const added = new Date(subject.createdAt);

  return (
    <article className={`flex min-w-0 flex-col gap-3 rounded-lg border p-3 ${isSelected ? "border-ui-accent-fg bg-ui-surface-subtle" : "border-ui-border bg-ui-surface"}`}>
      <h3 className="text-sm font-extrabold leading-snug text-ui-fg [overflow-wrap:anywhere]">{subject.name}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 rounded-md border border-ui-border bg-ui-surface-subtle px-2 py-1 font-mono text-xs font-semibold text-ui-fg-muted [overflow-wrap:anywhere]">{subject.code}</code>
        <StatusBadge label="Active" tone="success" />
      </div>
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-x-2 border-t border-ui-border pt-1.5">
        <p className="text-xs text-ui-fg-muted">
          Added <time dateTime={added.toISOString()}>{added.toLocaleDateString(undefined, { month: "short", year: "numeric" })}</time>
        </p>
        <div className="flex gap-1">
          <button type="button" className={workspaceControlClass} aria-label={`Edit ${subject.name}`} onClick={onSelect}>Edit</button>
          <button type="button" className={workspaceDangerTextClass} aria-label={`Archive ${subject.name}`} onClick={onArchive}>Archive</button>
        </div>
      </footer>
    </article>
  );
}
