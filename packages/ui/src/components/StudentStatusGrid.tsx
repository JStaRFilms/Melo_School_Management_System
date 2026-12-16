import { PAYMENT_STATUS_META } from "../tokens";
import type { UiPaymentStatus } from "../types";

interface StudentTile {
  id: string;
  name: string;
  photoUrl: string | null;
  statusLabel?: string;
  detail: string;
  status: StudentTileStatus;
}

type StudentTileStatus = UiPaymentStatus | "neutral" | "ready" | "needs_setup";

const statusColors = {
  paid: "text-status-success-fg",
  ready: "text-status-success-fg",
  part_paid: "text-status-warning-fg",
  needs_setup: "text-status-warning-fg",
  unpaid: "text-status-error-fg",
  neutral: "text-ui-fg-muted",
};
const photoBorder = {
  paid: "border-solid border-status-success-fg bg-status-success-bg",
  ready: "border-solid border-status-success-fg bg-status-success-bg",
  part_paid: "border-dashed border-status-warning-fg bg-status-warning-bg",
  needs_setup: "border-dashed border-status-warning-fg bg-status-warning-bg",
  unpaid: "border-dotted border-status-error-fg bg-status-error-bg",
  neutral: "border-solid border-ui-border bg-ui-surface-subtle",
};

export function StudentStatusAvatar({ name, photoUrl, status, className = "" }: Pick<StudentTile, "name" | "photoUrl"> & {
  status: StudentTileStatus;
  className?: string;
}) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center overflow-hidden rounded-full border-2 text-xs font-extrabold ${photoBorder[status]} ${statusColors[status]} ${className}`}>
      {photoUrl ? <img src={photoUrl} alt="" loading="lazy" className="size-full object-cover" /> : initials}
    </span>
  );
}

export function StudentStatusGrid({ students, selectedId, onSelect }: {
  students: StudentTile[];
  selectedId?: string;
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
}) {
  return (
    <ul className="grid grid-cols-2 gap-2 min-[721px]:grid-cols-4 min-[721px]:gap-2.5">
      {students.map(student => {
        const { status, statusLabel } = student;
        const setup = status === "ready" || status === "needs_setup";
        const tone = statusLabel && !setup ? "neutral" : status;
        const label = statusLabel ?? (setup ? (status === "ready" ? "All set" : "Needs setup")
          : status === "neutral" ? "No balance" : PAYMENT_STATUS_META[status].label);
        return <li key={student.id} className="min-w-0">
          <button type="button" aria-haspopup="dialog" onClick={event => onSelect(student.id, event.currentTarget)}
            className={`flex h-full min-h-[88px] w-full items-center gap-2 rounded-[14px] border p-2 text-left leading-tight hover:border-ui-accent-fg hover:bg-[color:var(--melo-nav-selected)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg min-[721px]:min-h-28 min-[721px]:gap-2.5 min-[721px]:p-3 ${selectedId === student.id ? "border-ui-accent-fg bg-[color:var(--melo-nav-selected)]" : "border-ui-border bg-ui-surface"}`}>
            <StudentStatusAvatar name={student.name} photoUrl={student.photoUrl} status={tone} className="size-9 min-[721px]:size-11" />
            <span className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
              <strong className="text-[13px] font-extrabold">{student.name}</strong>
              <span className={`text-[11px] font-extrabold ${statusColors[tone]}`}>{label}</span>
              <span className="text-xs font-[650] tabular-nums">{student.detail}</span>
            </span>
          </button>
        </li>;
      })}
    </ul>
  );
}
