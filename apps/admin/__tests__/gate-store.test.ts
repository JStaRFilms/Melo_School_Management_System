import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { gateLeaseState, gateStore, purgeGateStorage, replayGateQueue, type GateEvent, type GateScope } from "../lib/gate-store";

const scope = { schoolId: "school", branchId: "branch", sessionId: "session", deviceId: "device" };
const event: GateEvent = {
  clientEventId: "event", studentId: "student" as GateEvent["studentId"],
  capturedAt: 123, captureMethod: "search", direction: "out",
};
const roster = { students: [], expiresAt: 1000 };

beforeEach(() => purgeGateStorage());

it("does not share rosters or queued events across any of the four scope dimensions", async () => {
  const store = gateStore(scope);
  await store.open();
  await store.saveRoster(roster);
  await store.enqueue(event);
  for (const dimension of ["schoolId", "branchId", "sessionId", "deviceId"] satisfies (keyof GateScope)[]) {
    const other = gateStore({ ...scope, [dimension]: "other" });
    expect(await other.open()).toBeNull();
    expect(await other.list()).toEqual([]);
  }
  expect(await gateStore({ ...scope }).open()).toEqual(roster);
  expect(await gateStore({ ...scope }).list()).toEqual([{ event }]);
});

it("purges both records and queue and does not reconnect in-flight writes to a deleted scope", async () => {
  const store = gateStore(scope);
  await store.open();
  await store.saveRoster(roster);
  await store.enqueue(event);
  const nextScope = { ...scope, branchId: "other" };
  const newStore = gateStore(nextScope);
  await newStore.open();
  await newStore.saveRoster(roster);
  await purgeGateStorage(nextScope);
  expect(await store.saveRoster(roster)).toBe(false);
  await expect(store.enqueue(event)).rejects.toThrow("Gate scope closed");
  await store.settle([event], [{ clientEventId: event.clientEventId, studentId: event.studentId, status: "conflict", code: "invalid_event" }]);
  expect(await store.list()).toEqual([]);
  expect(await store.open()).toBeNull();
  expect(await newStore.open()).toEqual(roster);
  await purgeGateStorage();
  expect(await newStore.open()).toBeNull();
});

it("warns at exactly 12 hours and suppresses clearance at exactly 24 hours", () => {
  const hour = 3600_000;
  expect(gateLeaseState(24 * hour, 12 * hour - 1)).toBe("current");
  expect(gateLeaseState(24 * hour, 12 * hour)).toBe("warning");
  expect(gateLeaseState(24 * hour, 24 * hour - 1)).toBe("warning");
  expect(gateLeaseState(24 * hour, 24 * hour)).toBe("expired");
});

it("replays the original capture after a lost response and removes it only on a server acknowledgement", async () => {
  const store = gateStore(scope);
  await store.open();
  await store.enqueue(event);
  const send = vi.fn<Parameters<Parameters<typeof replayGateQueue>[1]>, ReturnType<Parameters<typeof replayGateQueue>[1]>>()
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce([{ clientEventId: event.clientEventId, studentId: event.studentId, status: "duplicate" }]);
  await expect(replayGateQueue(store, send, () => true)).rejects.toThrow("Connection lost");
  expect(await store.list()).toEqual([{ event }]);
  await replayGateQueue(store, send, () => true);
  expect(send.mock.calls).toEqual([[[event]], [[event]]]);
  expect(await store.list()).toEqual([]);
});
