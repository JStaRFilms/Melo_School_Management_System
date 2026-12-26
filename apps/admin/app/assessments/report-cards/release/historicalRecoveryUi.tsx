"use client";

import { useMemo, useRef, useState } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { getFunctionName, makeFunctionReference, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { ConvexError, convexToJson, jsonToConvex } from "convex/values";
import { workspaceInputClass } from "@school/ui";
import { api } from "../../../../../../packages/convex/_generated/api";

export const recovery = api.functions.academic.historicalRecovery;
export const studentSummary = api.functions.academic.studentEnrollment.getStudentRecordSummary;
export type RecoveryScope = FunctionArgs<typeof recovery.getHistoricalRecoveryDiagnostics>;
export type StudentSummary = FunctionReturnType<typeof studentSummary>;

export function useRecoveryQuery<Query extends FunctionReference<"query">>(
  query: Query, args: FunctionArgs<Query> | null,
): FunctionReturnType<Query> | Error | undefined {
  // Match Convex's useQuery argument identity while keeping useQueries' per-query errors.
  const queryName = getFunctionName(query);
  const argsKey = args === null ? null : JSON.stringify(convexToJson(args));
  const requests = useMemo((): RequestForQueries => {
    if (argsKey === null) return {};
    return { result: { query: makeFunctionReference<"query">(queryName), args: jsonToConvex(JSON.parse(argsKey)) as FunctionArgs<Query> } };
  }, [queryName, argsKey]);
  return useQueries(requests).result;
}

export function recoveryError(error: unknown, fallback: string) {
  if (!(error instanceof ConvexError)) return fallback;
  const data: unknown = error.data;
  const message = typeof data === "string" ? data
    : data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : "";
  return message.length <= 240 && !/[\n\r[\]{}]/.test(message) && message.trim() ? message.trim() : fallback;
}

export function RecoveryNotice({ text, error = false }: { text: string; error?: boolean }) {
  return <p role={error ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${error
    ? "border-dotted border-status-error-border bg-status-error-bg text-status-error-fg"
    : "border-ui-border bg-ui-surface-subtle text-ui-fg"}`}>{text}</p>;
}

export function RecoveryNote({ label, value, onChange, disabled }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  return <label className="block space-y-1 text-sm font-bold">
    <span>{label}</span>
    <textarea className={workspaceInputClass} value={value} onChange={event => onChange(event.target.value)}
      disabled={disabled} required maxLength={1000} rows={2} />
    <span className="block text-xs font-normal text-ui-fg-muted">Use a short source reference, not student names or sensitive notes.</span>
  </label>;
}

export function useRecoveryOperation() {
  const inFlight = useRef(false);
  const lastRequest = useRef<{ identity: string; key: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  function writeArgs(reviewedDigest: string, reason?: string) {
    const identity = JSON.stringify([reviewedDigest, reason]);
    if (lastRequest.current?.identity !== identity)
      lastRequest.current = { identity, key: crypto.randomUUID() };
    return { reviewedDigest, idempotencyKey: lastRequest.current.key };
  }

  async function run(task: () => Promise<void>, fallback: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try { await task(); }
    catch (error) { setError(recoveryError(error, fallback)); }
    finally { inFlight.current = false; setPending(false); }
  }

  return { pending, error, clearError: () => setError(""), writeArgs, run };
}
