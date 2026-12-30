import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { PlatformPrivateFields } from "@/StreamPrivacy";
import { StatusBadge, workspaceDangerTextClass, workspaceInputClass } from "@school/ui";

export const groups = api.functions.academic.groups;

export type GroupOverview = FunctionReturnType<typeof groups.getGroupOverview>;
export type Campus = GroupOverview["branches"][number];
export type LinkableSchool = FunctionReturnType<typeof groups.listLinkableSchools>["page"][number];

export const groupEyebrow = <span className="font-mono text-[10px] uppercase tracking-[.13em]">Platform / School groups</span>;
export const groupFieldClass = "grid gap-1 text-sm font-semibold";
export const groupHintClass = "text-xs font-normal text-ui-fg-muted";
export const groupNoteClass = "space-y-1 rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm";
export const groupDangerClass = workspaceDangerTextClass + " border border-status-error-border no-underline";
export const groupSlugPattern = "[a-z0-9]+(?:-[a-z0-9]+)*";

export function suggestSlug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 80).replace(/-+$/, "");
}

export function RecordStatus({ status }: { status: string }) {
  return <StatusBadge label={status.charAt(0).toUpperCase() + status.slice(1)} tone={status === "active" ? "success" : "neutral"} />;
}

export function GroupError({ message }: { message: string }) {
  return <p role="alert" className="whitespace-pre-line rounded-lg border border-status-error-border bg-status-error-bg p-3 text-sm text-status-error-fg">{message}</p>;
}

export function SlugConfirmation({ slug, value, onChange }: { slug: string; value: string; onChange: (value: string) => void }) {
  const mismatch = value !== "" && value !== slug;
  return (
    <PlatformPrivateFields label="slug confirmation"><div className="space-y-1">
      <label className={groupFieldClass}>
        <span>Type <code className="break-all">{slug}</code> to confirm</span>
        <input required value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={mismatch || undefined} autoComplete="off" autoCapitalize="none" spellCheck={false} className={workspaceInputClass} />
      </label>
      <p className={mismatch ? "text-xs text-status-error-fg" : groupHintClass}>The slug must match exactly.</p>
    </div></PlatformPrivateFields>
  );
}
