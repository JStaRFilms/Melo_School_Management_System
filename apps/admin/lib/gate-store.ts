import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { api } from "@school/convex/_generated/api";

export type GateStudent = FunctionReturnType<typeof api.functions.gate.getGateRoster>["page"][number];
export type GateEvent = FunctionArgs<typeof api.functions.gateEvents.syncOfflineGateEvents>["events"][number];
type SyncResult = FunctionReturnType<typeof api.functions.gateEvents.syncOfflineGateEvents>;
export type GateScope = { schoolId: string; branchId: string; sessionId: string; deviceId: string };
export type GateRoster = { students: GateStudent[]; expiresAt: number };
export type QueuedGateEvent = { event: GateEvent; conflict?: true };

const databaseName = "melo-gate";
const deviceKey = "melo:gate-device";
const hour = 60 * 60 * 1000;

export function gateLeaseState(expiresAt: number, now: number): "current" | "warning" | "expired" {
  if (now >= expiresAt) return "expired";
  return expiresAt - now <= 12 * hour ? "warning" : "current";
}

export function gateDeviceId() {
  const saved = localStorage.getItem(deviceKey);
  if (saved) return saved;
  const id = crypto.randomUUID();
  localStorage.setItem(deviceKey, id);
  return id;
}

function scopeKey(scope: GateScope) {
  return JSON.stringify([scope.schoolId, scope.branchId, scope.sessionId, scope.deviceId]);
}

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

async function transaction<T>(mode: IDBTransactionMode, run: (rosters: IDBObjectStore, queue: IDBObjectStore) => Promise<T>) {
  const open = indexedDB.open(databaseName, 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("rosters");
    open.result.createObjectStore("queue");
  };
  const db = await request(open);
  try {
    const tx = db.transaction(["rosters", "queue"], mode);
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Gate storage transaction cancelled"));
    });
    const result = run(tx.objectStore("rosters"), tx.objectStore("queue")).catch(error => {
      tx.abort();
      throw error;
    });
    const [value] = await Promise.all([result, committed]);
    return value;
  } finally {
    db.close();
  }
}

export async function purgeGateStorage(keep?: Pick<GateScope, "schoolId" | "branchId" | "sessionId">, only?: GateScope) {
  if (typeof indexedDB === "undefined") return;
  const scopeToDelete = only && scopeKey(only);
  const keepPrefix = keep && `${JSON.stringify([keep.schoolId, keep.branchId, keep.sessionId]).slice(0, -1)},`;
  const shouldDelete = (key: IDBValidKey) => typeof key === "string" &&
    (scopeToDelete ? key === scopeToDelete : !keepPrefix || !key.startsWith(keepPrefix));
  await transaction("readwrite", async (rosters, queue) => {
    const [rosterKeys, queueKeys] = await Promise.all([request(rosters.getAllKeys()), request(queue.getAllKeys())]);
    for (const key of rosterKeys) if (shouldDelete(key)) rosters.delete(key);
    for (const key of queueKeys) if (Array.isArray(key) && shouldDelete(key[0])) queue.delete(key);
  });
}

export function gateStore(scope: GateScope) {
  const key = scopeKey(scope);
  return {
    open: () => transaction("readwrite", async rosters => {
      const existing: GateRoster | null | undefined = await request(rosters.get(key));
      if (existing === undefined) rosters.add(null, key);
      return existing ?? null;
    }),
    saveRoster: (roster: GateRoster) => transaction("readwrite", async rosters => {
      if (await request(rosters.getKey(key)) === undefined) return false;
      rosters.put(roster, key);
      return true;
    }),
    enqueue: (event: GateEvent) => transaction("readwrite", async (rosters, queue) => {
      if (await request(rosters.getKey(key)) === undefined) throw new Error("Gate scope closed");
      queue.add({ event } satisfies QueuedGateEvent, [key, event.clientEventId]);
    }),
    list: () => transaction<QueuedGateEvent[]>("readonly", async (_rosters, queue) =>
      request(queue.getAll(IDBKeyRange.bound([key], [key, []])))),
    settle: (sent: GateEvent[], results: SyncResult) => transaction("readwrite", async (_rosters, queue) => {
      const byId = new Map(sent.map(event => [event.clientEventId, event]));
      for (const result of results) {
        const event = byId.get(result.clientEventId);
        if (!event || event.studentId !== result.studentId) continue;
        const eventKey = [key, result.clientEventId];
        if (result.status !== "conflict") queue.delete(eventKey);
        // Never recreate a row erased by a concurrent sign-out or branch switch.
        else if (await request(queue.getKey(eventKey)) !== undefined) {
          queue.put({ event, conflict: true } satisfies QueuedGateEvent, eventKey);
        }
      }
    }),
  };
}

export async function replayGateQueue(
  store: ReturnType<typeof gateStore>,
  send: (events: GateEvent[]) => Promise<SyncResult>,
  canContinue: () => boolean,
) {
  const pending = (await store.list()).filter(row => !row.conflict)
    .map(row => row.event).sort((a, b) => a.capturedAt - b.capturedAt);
  for (let offset = 0; offset < pending.length && canContinue(); offset += 25) {
    const batch = pending.slice(offset, offset + 25);
    await store.settle(batch, await send(batch));
  }
}
