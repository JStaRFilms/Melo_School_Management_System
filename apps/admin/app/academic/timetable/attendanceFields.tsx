import { workspaceInputClass } from "@school/ui";
import { formatMinute, minuteFromInput } from "./schedule";

export const reasonLabels = { sick: "Sick", official_duty: "Official duty", personal: "Personal", training: "Training", other: "Other" } as const;
type Reason = keyof typeof reasonLabels;

export function ReasonSelect({ initial = "other" }: { initial?: Reason }) {
  return <label className="grid gap-1 text-sm font-semibold">Reason<select className={workspaceInputClass} name="reason" defaultValue={initial}>
    {Object.entries(reasonLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select></label>;
}

export function readReason(fields: FormData): Reason {
  const value = fields.get("reason");
  return value === "sick" || value === "official_duty" || value === "personal" || value === "training" ? value : "other";
}

export function TimeField({ label, name, initial, required, endOfDay }: {
  label: string; name: string; initial?: number; required?: boolean; endOfDay?: boolean;
}) {
  return <label className="grid gap-1 text-sm font-semibold">{label}<input name={name} className={workspaceInputClass}
    type={endOfDay ? "text" : "time"} pattern={endOfDay ? "(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00" : undefined}
    placeholder={endOfDay ? "HH:MM" : undefined} required={required} defaultValue={initial === undefined ? undefined : formatMinute(initial)} /></label>;
}

export function readMinute(fields: FormData, name: string) {
  const value = fields.get(name);
  return typeof value === "string" && value ? minuteFromInput(value) ?? undefined : undefined;
}
