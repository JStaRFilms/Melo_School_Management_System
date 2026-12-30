import { useState } from "react";
import type { Id } from "@school/convex/_generated/dataModel";
import { workspaceInputClass } from "@school/ui";
import { reportFlags, type Option } from "./leadership-data";

type ChoiceProps<I extends string> = { items?: Option<I>[]; ids: I[]; onChange: (ids: I[]) => void };
type Picker = ({ kind: "subjects" } & ChoiceProps<Id<"subjects">>) | ({ kind: "classes" } & ChoiceProps<Id<"classes">>);
type Membership = Id<"branchMemberships">;

export function ScopeFields({ name, setName, code, setCode, department, picker, staff, membershipIds, setMembershipIds,
  canGrantReports, hadReportAccess, certify, setCertify, publish, setPublish, busy }: {
  name: string; setName: (name: string) => void; code: string; setCode: (code: string) => void;
  department: boolean; picker: Picker; staff?: Option<Membership>[]; membershipIds: Membership[];
  setMembershipIds: (ids: Membership[]) => void; canGrantReports: boolean; hadReportAccess: boolean;
  certify: boolean; setCertify: (flag: boolean) => void; publish: boolean; setPublish: (flag: boolean) => void; busy: boolean;
}) {
  return <fieldset disabled={busy} className="min-w-0 space-y-4">
    <label className="block space-y-1 text-sm font-bold"><span>Name</span>
      <input className={workspaceInputClass} required maxLength={100} value={name} onChange={event => setName(event.target.value)} />
    </label>
    {department && <label className="block space-y-1 text-sm font-bold"><span>Code <span className="font-normal text-ui-fg-muted">(optional)</span></span>
      <input className={workspaceInputClass} maxLength={24} value={code} onChange={event => setCode(event.target.value)} />
    </label>}
    {picker.kind === "subjects" ? <Choices {...picker} title="Subjects" limit={32} /> : <>
      <Choices {...picker} title="Classes" limit={32} />
      <p className="text-xs text-ui-fg-muted">A class can belong to more than one section.</p>
    </>}
    <Choices title={department ? "Heads of Department" : "Section Heads"} items={staff} ids={membershipIds} limit={12} onChange={setMembershipIds} />
    <p className="text-xs text-ui-fg-muted">This replaces the entire assignment list. Assigning leadership does not grant branch-wide permissions.</p>
    {!department && <fieldset className="space-y-1" disabled={!canGrantReports}>
      <legend className="text-sm font-bold">Report access for these classes only</legend>
      {reportFlags.map(([field, label]) => {
        const isCertification = field === "canCertifyReports";
        return <label key={field} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="accent-ui-accent-fg" checked={isCertification ? certify : publish}
            onChange={event => (isCertification ? setCertify : setPublish)(event.target.checked)} /> {label}
        </label>;
      })}
      <p className="text-xs text-ui-fg-muted">{canGrantReports
        ? "Publishing is off unless you select it for this save. Certification does not make reports visible to families."
        : hadReportAccess
          ? "Only someone who can publish reports for the branch can keep or grant report access here. Saving turns off this section's report access."
          : "You need branch-wide permission to publish reports to turn on either setting."}</p>
    </fieldset>}
  </fieldset>;
}

function Choices<I extends string>({ title, items, ids, onChange, limit }: ChoiceProps<I> & { title: string; limit: number }) {
  const [filter, setFilter] = useState("");
  const selected = new Set(ids);
  const archived = items ? ids.filter(id => !items.some(item => item._id === id)) : [];
  const filtered = items?.filter(item => selected.has(item._id) || item.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <fieldset className="min-w-0 space-y-2">
    <legend className="text-sm font-bold">{title}</legend>
    <p className="text-xs text-ui-fg-muted">{ids.length} selected · Up to {limit}</p>
    {items && items.length > 8 && <input type="search" className={workspaceInputClass} aria-label={`Find ${title.toLowerCase()}`}
      value={filter} onChange={event => setFilter(event.target.value)} placeholder={`Find ${title.toLowerCase()}`} />}
    {filtered ? <div className="max-h-48 divide-y divide-ui-border overflow-y-auto rounded-lg border border-ui-border">
      {[...filtered, ...archived.map(id => ({ _id: id, name: "Unavailable selection (uncheck to remove)" }))].map((item: Option<I>) =>
        <label key={item._id} className="flex min-h-11 items-center gap-2 px-2.5 py-1 text-sm">
          <input type="checkbox" className="accent-ui-accent-fg" checked={selected.has(item._id)} disabled={!selected.has(item._id) && ids.length >= limit}
            onChange={event => onChange(event.target.checked ? [...ids, item._id] : ids.filter(id => id !== item._id))} />
          <span className="min-w-0 break-words">{item.name}{item.detail && <small className="block text-ui-fg-muted">{item.detail}</small>}</span>
        </label>)}
      {!filtered.length && !archived.length && <p className="p-2 text-sm text-ui-fg-muted">{items?.length ? "No matching choices." : "No eligible choices."}</p>}
    </div> : <p className="text-sm text-ui-fg-muted">Choices aren&apos;t available yet.</p>}
  </fieldset>;
}
