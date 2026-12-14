"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getErrorMessage } from "@school/shared/toast";

export function LeadershipAlerts({ schoolId }: { schoolId: Id<"schools"> }) {
  const alerts = useQuery(api.functions.academic.audit.listAuditAlerts, {
    schoolId,
  });
  const dismiss = useMutation(api.functions.academic.audit.dismissAuditAlert);
  const [pending, setPending] = useState<Id<"auditAlerts">>();
  const [error, setError] = useState("");
  return (
    <section className="space-y-3 rounded-xl border border-ui-border bg-ui-surface p-5">
      <h2 className="text-lg font-semibold">Leadership alerts</h2>
      <p className="text-sm text-ui-fg-muted">
        Recent addressed in-app alerts, up to 20. Acknowledgement is shared
        leadership status and is audited; it does not edit the event. No email
        or SMS delivery is implied.
      </p>
      {alerts === undefined ? (
        <p role="status">Loading addressed alerts…</p>
      ) : !alerts.length ? (
        <p className="text-sm">
          No addressed alerts in the recent window. The explorer retains the
          full event history.
        </p>
      ) : (
        <ul className="divide-y divide-ui-border">
          {alerts.map((alert) => (
            <li key={alert._id} className="space-y-2 py-3">
              <h3 className="font-semibold">{alert.title}</h3>
              <p className="whitespace-pre-wrap break-words text-sm">
                {alert.message}
              </p>
              <button
                disabled={Boolean(pending)}
                className="rounded-lg border border-ui-border px-3 py-2 text-sm disabled:opacity-50"
                onClick={async () => {
                  setPending(alert._id);
                  setError("");
                  try {
                    await dismiss({ schoolId, alertDocId: alert._id });
                  } catch (e) {
                    setError(getErrorMessage(e));
                  } finally {
                    setPending(undefined);
                  }
                }}
              >
                {pending === alert._id ? "Acknowledging…" : "Acknowledge alert"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
