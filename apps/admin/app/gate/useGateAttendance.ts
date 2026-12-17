"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useConvex, useConvexConnectionState, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { gateLeaseState, gateStore, purgeGateStorage, replayGateQueue, type GateEvent, type GateRoster, type GateScope, type GateStudent } from "@/gate-store";

type Scope = GateScope & { schoolId: Id<"schools"> };
const gate = api.functions.gate;

function watchNetwork(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

export function useGateOnline() {
  const browserOnline = useSyncExternalStore(watchNetwork, () => navigator.onLine, () => false);
  return useConvexConnectionState().isWebSocketConnected && browserOnline;
}

export function gateAccessLost(error: unknown) {
  if (!(error instanceof ConvexError)) return false;
  const data: unknown = error.data;
  return typeof data === "object" && data !== null && "code" in data &&
    typeof data.code === "string" && ["FORBIDDEN", "UNAUTHENTICATED", "MODULE_DISABLED",
      "RECONCILIATION_REQUIRED", "WORKSPACE_SUSPENDED", "ACCOUNT_ARCHIVED"].includes(data.code);
}

export function useGateAttendance(scope: Scope, online: boolean) {
  const client = useConvex();
  const store = useMemo(() => gateStore(scope), [scope]);
  const [roster, setRoster] = useState<GateRoster | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string>();
  const [revoked, setRevoked] = useState(false);
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState(0);
  const [lastCapture, setLastCapture] = useState<GateEvent>();
  const [receipt, setReceipt] = useState<"queued" | "recorded" | "rejected">();
  const [refresh, setRefresh] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [now, setNow] = useState(Date.now);
  const work = useRef(Promise.resolve());
  const cache = useRef<GateRoster | null>(null);
  const loadedRefresh = useRef(-1);
  const captureBusy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [captureFailed, setCaptureFailed] = useState(false);
  const leaseQueries = useMemo((): RequestForQueries => online && ready && !revoked ? {
    expiry: { query: gate.getGateRosterLeaseExpiry, args: { schoolId: scope.schoolId, deviceId: scope.deviceId } },
  } : {}, [online, ready, revoked, scope.schoolId, scope.deviceId]);
  const { expiry }: { expiry?: number | Error } = useQueries(leaseQueries);
  const serverExpiry = typeof expiry === "number" ? expiry : undefined;
  const expiresAt = Math.min(roster?.expiresAt ?? 0, serverExpiry ?? Infinity);
  const lease = gateLeaseState(expiresAt, now);

  useEffect(() => {
    let stopped = false;
    store.open().then(async cached => {
      const rows = await store.list();
      if (stopped) return;
      cache.current = cached;
      setNow(Date.now());
      setRoster(cached);
      setPending(rows.filter(row => !row.conflict).length);
      setConflicts(rows.filter(row => row.conflict).length);
      setReady(true);
    }).catch(() => {
      if (!stopped) setError("Gate storage is unavailable. Allow browser storage and reload this page.");
    });
    return () => { stopped = true; };
  }, [store]);

  useEffect(() => {
    if (!roster || lease === "expired") return;
    const next = roster.expiresAt - (lease === "current" ? 12 * 60 * 60 * 1000 : 0);
    const update = () => {
      const checkedAt = Date.now();
      setNow(checkedAt);
      if (online && checkedAt >= roster.expiresAt) setRefresh(value => value + 1);
    };
    const timer = window.setTimeout(update, Math.max(0, next - Date.now()));
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [lease, online, roster]);

  useEffect(() => {
    if (online) setRefresh(value => value + 1);
    else setSyncing(false);
  }, [online]);

  useEffect(() => {
    if (online && gateAccessLost(expiry)) {
      setRevoked(true);
      setRoster(null);
      void purgeGateStorage(undefined, scope).catch(() => undefined);
    }
  }, [expiry, online, scope]);

  useEffect(() => {
    if (!online || serverExpiry !== 0 || !cache.current?.expiresAt) return;
    const stale = { ...cache.current, expiresAt: 0 };
    cache.current = stale;
    setRoster(stale);
    work.current = work.current.then(async () => { await store.saveRoster(stale); }).catch(() => {
      setError("Couldn’t update saved clearance on this device.");
    });
    setRefresh(value => value + 1);
  }, [online, serverExpiry, store]);

  useEffect(() => {
    if (!ready || !online || revoked) return;
    let stopped = false;
    const { schoolId, deviceId } = scope;
    const args = { schoolId, deviceId };
    work.current = work.current.then(async () => {
      if (stopped) return;
      setSyncing(true);
      setError(undefined);
      try {
        await replayGateQueue(store, async events => {
          const results = await client.mutation(api.functions.gateEvents.syncOfflineGateEvents, { ...args, events });
          const latest = lastCapture && results.find(result => result.clientEventId === lastCapture.clientEventId &&
            result.studentId === lastCapture.studentId);
          if (!stopped && latest) setReceipt(latest.status === "conflict" ? "rejected" : "recorded");
          return results;
        }, () => !stopped && navigator.onLine);
        if (stopped) return;
        const remaining = await store.list();
        if (stopped) return;
        setPending(remaining.filter(row => !row.conflict).length);
        setConflicts(remaining.filter(row => row.conflict).length);
        // Renew only after replay: the server keeps one lease per session/device.
        const previous = cache.current;
        if (!remaining.some(row => !row.conflict) &&
            (!previous || gateLeaseState(previous.expiresAt, Date.now()) !== "current")) {
          // Stop displaying the old lease before replacing it on the server.
          if (previous && previous.expiresAt !== 0) {
            const stale = { ...previous, expiresAt: 0 };
            cache.current = stale;
            setRoster(stale);
            await store.saveRoster(stale);
          }
          if (stopped) return;
          const { leaseExpiresAt } = await client.mutation(gate.startGateRosterLease, args);
          if (!stopped) await loadRoster(leaseExpiresAt);
        } else if (previous && !remaining.some(row => !row.conflict) && loadedRefresh.current !== refresh) {
          await loadRoster(previous.expiresAt);
        }
      } catch (failure) {
        if (stopped) return;
        if (gateAccessLost(failure)) {
          setRevoked(true);
          setRoster(null);
          await purgeGateStorage(undefined, scope).catch(() => undefined);
        } else {
          setError("Couldn’t sync Gate data. Try again when you’re connected.");
        }
      } finally {
        if (!stopped) setSyncing(false);
      }

      async function loadRoster(expiresAt: number) {
        let cursor: string | null = null;
        const students: GateStudent[] = [];
        do {
          const page: FunctionReturnType<typeof gate.getGateRoster> = await client.query(
            gate.getGateRoster, { ...args, paginationOpts: { cursor, numItems: 30 } },
          );
          if (page.pageStatus === "SplitRequired" || (!page.isDone && page.continueCursor === cursor)) {
            throw new Error("Incomplete Gate roster page");
          }
          if (stopped) return;
          for (const student of page.page) {
            expiresAt = Math.min(expiresAt, student.leaseExpiresAt);
            students.push(student);
          }
          cursor = page.isDone ? null : page.continueCursor;
        } while (cursor !== null);
        const next = { students, expiresAt };
        if (await store.saveRoster(next) && !stopped) {
          cache.current = next;
          loadedRefresh.current = refresh;
          setNow(Date.now());
          setRoster(next);
        }
      }
    });
    return () => { stopped = true; };
  }, [client, lastCapture, online, ready, refresh, revoked, scope, store]);

  async function capture(student: GateStudent, direction: GateEvent["direction"]) {
    if (captureBusy.current || !ready || revoked) return false;
    captureBusy.current = true;
    setSaving(true);
    setCaptureFailed(false);
    const capturedAt = Date.now();
    const event: GateEvent = {
      clientEventId: crypto.randomUUID(), studentId: student.studentId, capturedAt,
      captureMethod: "search", direction,
      ...(capturedAt < expiresAt ? { observedEntryStatus: student.entryStatus } : {}),
    };
    try {
      await store.enqueue(event);
      setLastCapture(event);
      setReceipt("queued");
      setPending(count => count + 1);
      return true;
    } catch {
      setCaptureFailed(true);
      return false;
    } finally {
      captureBusy.current = false;
      setSaving(false);
    }
  }

  return { roster, lease, pending, conflicts, receipt, lastCapture, saving, syncing: online && syncing,
    ready, error, revoked, capture, captureFailed,
    retry: () => setRefresh(value => value + 1),
  };
}
