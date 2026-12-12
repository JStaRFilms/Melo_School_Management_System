"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useConvexConnectionState, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDialog, WorkspacePanel } from "@school/ui";

const contributions = api.functions.eventContributions;
type Invitation = FunctionReturnType<typeof contributions.listOwnOptionalContributions>[number];

export function OptionalContributions({ studentId }: { studentId: Id<"students"> }) {
  const { isWebSocketConnected, connectionCount } = useConvexConnectionState();
  const [asOf, setAsOf] = useState(Date.now);
  const args = { studentId, asOf };
  const invitations = useQuery(contributions.listOwnOptionalContributionSummaries, isWebSocketConnected ? args : "skip");
  const load = useAction(contributions.listOwnOptionalContributions);
  const [open, setOpen] = useState<{ id: Id<"eventContributions">; connection: number; details?: Invitation; unavailable?: boolean }>();
  const request = useRef(0);
  const nextExpiry = invitations?.reduce((expiry, row) => Math.min(expiry, row.expiresAt), Infinity) ?? Infinity;
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => setAsOf(Date.now()), Math.max(0, Math.min(nextExpiry - Date.now(), 2_147_483_647)));
    return () => clearTimeout(timer);
  }, [nextExpiry, asOf]);

  async function view(id: Id<"eventContributions">) {
    if (!isWebSocketConnected) return;
    const current = ++request.current;
    setOpen({ id, connection: connectionCount });
    try {
      const details = (await load({ studentId })).find(row => row.contributionId === id);
      if (request.current === current) setOpen({ id, connection: connectionCount, details, unavailable: !details });
    } catch {
      if (request.current === current) setOpen({ id, connection: connectionCount, unavailable: true });
    }
  }

  const available = !!open && isWebSocketConnected && open.connection === connectionCount &&
    invitations?.some(row => row.contributionId === open.id && row.expiresAt > asOf);
  return <>
    {!!invitations?.length && <WorkspacePanel title="Optional school contributions" description="Giving does not affect fees owed, clearance or attendance.">
      <ul className="divide-y divide-ui-border">
        {invitations.map(row => <li key={row.contributionId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
          <span className="font-semibold">{row.eventTitle}</span>
          <button type="button" className="min-h-11 rounded-lg border border-ui-border px-3 font-semibold text-ui-accent-fg"
            onClick={() => void view(row.contributionId)}>View school transfer details</button>
        </li>)}
      </ul>
    </WorkspacePanel>}
    {open && <WorkspaceDialog title="School transfer details" onClose={() => { request.current++; setOpen(undefined); }}>
      {!available || open.unavailable ? <p role="status" className="text-sm text-ui-fg-muted">These transfer details are unavailable. Check with the school before giving.</p> :
        !open.details ? <p role="status" className="text-sm text-ui-fg-muted">Checking the school account…</p> : <>
          <p className="font-semibold">{open.details.eventTitle} · Optional</p>
          <dl className="my-4 space-y-3 text-sm">
            <div><dt className="text-ui-fg-muted">Account name</dt><dd>{open.details.accountName}</dd></div>
            <div><dt className="text-ui-fg-muted">Bank</dt><dd>{open.details.bankName}</dd></div>
            <div><dt className="text-ui-fg-muted">Account number</dt><dd className="tabular-nums">{open.details.accountNumber}</dd></div>
          </dl>
          <p className="text-sm text-ui-fg-muted">Give through your bank if you choose. Your school handles any acknowledgment. Melo does not track the transfer or issue a receipt.</p>
        </>}
    </WorkspaceDialog>}
  </>;
}
