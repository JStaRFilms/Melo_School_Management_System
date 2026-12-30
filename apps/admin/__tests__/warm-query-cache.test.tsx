import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Watch } from "convex/react";
import { getFunctionName, makeFunctionReference as makeRef, type FunctionReference } from "convex/server";
import {
  attachWarmQueryCache,
  clearWarmQueryCache,
  defaultShouldCacheQuery,
  getWarmQueryCache,
  type WarmableConvexClient,
} from "@school/auth";

interface SubscriptionRecord {
  refCount: number;
  subscribeCount: number;
  unsubscribeCount: number;
  value: unknown;
  error: Error | null;
  listeners: Set<() => void>;
}

function createFakeConvexClient() {
  const subs = new Map<string, SubscriptionRecord>();
  const clearAuthSpy = vi.fn();
  const closeSpy = vi.fn(async () => {});

  const keyFor = (query: unknown, args: unknown) =>
    `${typeof query === "string" ? query : getFunctionName(query as FunctionReference<"query">)}:${JSON.stringify(args ?? {})}`;

  const getOrCreate = (key: string): SubscriptionRecord => {
    let record = subs.get(key);
    if (!record) {
      record = {
        refCount: 0,
        subscribeCount: 0,
        unsubscribeCount: 0,
        value: undefined,
        error: null,
        listeners: new Set(),
      };
      subs.set(key, record);
    }
    return record;
  };

  const client: WarmableConvexClient & {
    pushValue: (query: unknown, args: unknown, value: unknown) => void;
    pushError: (query: unknown, args: unknown, error: Error) => void;
    getRecord: (query: unknown, args: unknown) => SubscriptionRecord | undefined;
    clearAuthSpy: typeof clearAuthSpy;
    closeSpy: typeof closeSpy;
  } = {
    watchQuery(query: FunctionReference<"query">, ...argsAndOptions: unknown[]) {
      const [args] = argsAndOptions;
      const key = keyFor(query, args);
      const record = getOrCreate(key);
      return {
        onUpdate(callback: () => void) {
          if (record.refCount === 0) {
            record.subscribeCount += 1;
          }
          record.refCount += 1;
          record.listeners.add(callback);
          let active = true;
          return () => {
            if (!active) return;
            active = false;
            record.listeners.delete(callback);
            record.refCount -= 1;
            if (record.refCount === 0) {
              record.unsubscribeCount += 1;
              // Simulate BaseConvexClient dropping local result when refCount reaches 0.
              record.value = undefined;
              record.error = null;
            }
          };
        },
        localQueryResult() {
          if (record.error) throw record.error;
          return record.value as never;
        },
        localQueryLogs() {
          return undefined;
        },
        journal() {
          return undefined;
        },
      } as Watch<never>;
    },
    query(query: FunctionReference<"query">, ...args: unknown[]) {
      const watch = client.watchQuery(query, ...(args as []));
      const existing = watch.localQueryResult();
      if (existing !== undefined) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const unsub = watch.onUpdate(() => {
          unsub();
          try {
            resolve(watch.localQueryResult());
          } catch (error) {
            reject(error);
          }
        });
      });
    },
    clearAuth: clearAuthSpy,
    close: closeSpy,
    pushValue(query, args, value) {
      const record = getOrCreate(keyFor(query, args));
      record.error = null;
      record.value = value;
      for (const cb of record.listeners) cb();
    },
    pushError(query, args, error) {
      const record = getOrCreate(keyFor(query, args));
      record.error = error;
      for (const cb of record.listeners) cb();
    },
    getRecord(query, args) {
      return subs.get(keyFor(query, args));
    },
    clearAuthSpy,
    closeSpy,
  };

  return client;
}

const billingQuery = makeRef<"query", { schoolId: string }, { balanceMinor: number }>(
  "functions/billing:getBillingDashboard",
);
const settlementsQuery = makeRef<"query", { schoolId: string }, string[]>(
  "functions/academic/commercial:getSettlementLedger",
);
const gateRosterQuery = makeRef<"query", { schoolId: string }, string[]>(
  "functions/gate:getGateRoster",
);
const paginatedQuery = makeRef<
  "query",
  { schoolId: string; paginationOpts: { numItems: number; cursor: string | null; id: number } },
  string[]
>("functions/billingCollections:getCollectionsContributionPage");

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Warm Convex query cache", () => {
  it("keeps unmounted subscriptions live for instant 0ms hits and delivers real-time updates without stale money", () => {
    const client = createFakeConvexClient();
    const cache = attachWarmQueryCache(client, { maxIdleEntries: 10, expirationMs: 60_000 });
    expect(getWarmQueryCache(client)).toBe(cache);

    // 1. Mount Billing Invoices page and receive initial server data.
    const watch1 = client.watchQuery(billingQuery, { schoolId: "school-a" });
    const listener1 = vi.fn();
    const unsub1 = watch1.onUpdate(listener1);
    client.pushValue(billingQuery, { schoolId: "school-a" }, { balanceMinor: 50_000 });
    expect(watch1.localQueryResult()).toEqual({ balanceMinor: 50_000 });

    // 2. Navigate away (unmount Billing page). Subscription stays alive in warm cache!
    unsub1();
    expect(cache.idleSize).toBe(1);
    const record = client.getRecord(billingQuery, { schoolId: "school-a" })!;
    expect(record.refCount).toBe(1);
    expect(record.subscribeCount).toBe(1);
    expect(record.unsubscribeCount).toBe(0);

    // 3. A payment posts on the server while user is on another tab: live subscription updates!
    client.pushValue(billingQuery, { schoolId: "school-a" }, { balanceMinor: 0 });

    // 4. Navigate back to Billing: synchronous 0ms read gets the FRESH live balance (0, never stale 50_000)!
    const watch2 = client.watchQuery(billingQuery, { schoolId: "school-a" });
    expect(watch2.localQueryResult()).toEqual({ balanceMinor: 0 });
    const listener2 = vi.fn();
    const unsub2 = watch2.onUpdate(listener2);

    expect(cache.hits).toBe(1);
    expect(cache.idleSize).toBe(0);
    // Underlying Convex subscription never dropped or re-subscribed!
    expect(record.refCount).toBe(1);
    expect(record.subscribeCount).toBe(1);
    expect(record.unsubscribeCount).toBe(0);

    unsub2();
    cache.dispose();
  });

  it("evicts idle entries after expirationMs and enforces LRU maxIdleEntries cap", () => {
    const client = createFakeConvexClient();
    const cache = attachWarmQueryCache(client, { maxIdleEntries: 2, expirationMs: 30_000 });

    const subscribeAndUnmount = (schoolId: string) => {
      const watch = client.watchQuery(billingQuery, { schoolId });
      const unsub = watch.onUpdate(() => {});
      client.pushValue(billingQuery, { schoolId }, { balanceMinor: 100 });
      unsub();
    };

    subscribeAndUnmount("s1");
    subscribeAndUnmount("s2");
    expect(cache.idleSize).toBe(2);

    // Adding s3 evicts oldest (s1) immediately.
    subscribeAndUnmount("s3");
    expect(cache.idleSize).toBe(2);
    expect(client.getRecord(billingQuery, { schoolId: "s1" })?.refCount).toBe(0);
    expect(client.getRecord(billingQuery, { schoolId: "s2" })?.refCount).toBe(1);
    expect(client.getRecord(billingQuery, { schoolId: "s3" })?.refCount).toBe(1);

    // Advancing past expirationMs evicts remaining entries.
    vi.advanceTimersByTime(30_001);
    expect(cache.idleSize).toBe(0);
    expect(client.getRecord(billingQuery, { schoolId: "s2" })?.refCount).toBe(0);
    expect(client.getRecord(billingQuery, { schoolId: "s3" })?.refCount).toBe(0);

    cache.dispose();
  });

  it("clears immediately on branch/school scope change, sign-out (setEnabled(false)), and clearAuth()", () => {
    const client = createFakeConvexClient();
    const cache = attachWarmQueryCache(client, { maxIdleEntries: 10, expirationMs: 60_000 });

    cache.setScope("user-1:session-1:school-a");

    // Mount two queries in school-a; unmount one into warm cache, keep one active during switch.
    const watchIdle = client.watchQuery(billingQuery, { schoolId: "school-a" });
    const unsubIdle = watchIdle.onUpdate(() => {});
    client.pushValue(billingQuery, { schoolId: "school-a" }, { balanceMinor: 10_000 });
    unsubIdle();

    const watchActive = client.watchQuery(settlementsQuery, { schoolId: "school-a" });
    const unsubActive = watchActive.onUpdate(() => {});
    client.pushValue(settlementsQuery, { schoolId: "school-a" }, ["tx-1"]);
    expect(cache.idleSize).toBe(1);

    // Branch switch to school-b clears existing idle entries AND prevents the unmounting
    // old-branch active subscription from parking into the new branch's cache!
    cache.setScope("user-1:session-1:school-b");
    expect(cache.idleSize).toBe(0);
    expect(client.getRecord(billingQuery, { schoolId: "school-a" })?.refCount).toBe(0);

    unsubActive();
    expect(cache.idleSize).toBe(0);
    expect(client.getRecord(settlementsQuery, { schoolId: "school-a" })?.refCount).toBe(0);

    // Park a school-b query, then simulate sign-out via setEnabled(false).
    const watchB = client.watchQuery(billingQuery, { schoolId: "school-b" });
    const unsubB = watchB.onUpdate(() => {});
    client.pushValue(billingQuery, { schoolId: "school-b" }, { balanceMinor: 500 });
    unsubB();
    expect(cache.idleSize).toBe(1);

    cache.setEnabled(false);
    expect(cache.idleSize).toBe(0);
    expect(client.getRecord(billingQuery, { schoolId: "school-b" })?.refCount).toBe(0);

    // Re-enable, park again, then verify client.clearAuth() & clearWarmQueryCache() flush it.
    cache.setEnabled(true);
    const watchC = client.watchQuery(billingQuery, { schoolId: "school-b" });
    const unsubC = watchC.onUpdate(() => {});
    client.pushValue(billingQuery, { schoolId: "school-b" }, { balanceMinor: 750 });
    unsubC();
    expect(cache.idleSize).toBe(1);

    client.clearAuth();
    expect(client.clearAuthSpy).toHaveBeenCalledTimes(1);
    expect(cache.idleSize).toBe(0);

    const watchD = client.watchQuery(billingQuery, { schoolId: "school-b" });
    const unsubD = watchD.onUpdate(() => {});
    client.pushValue(billingQuery, { schoolId: "school-b" }, { balanceMinor: 900 });
    unsubD();
    expect(cache.idleSize).toBe(1);

    clearWarmQueryCache(client);
    expect(cache.idleSize).toBe(0);

    cache.dispose();
  });

  it("never caches Gate queries, errored/unresolved queries, paginated mount-id queries, or one-shot client.query calls", async () => {
    const client = createFakeConvexClient();
    const cache = attachWarmQueryCache(client, { maxIdleEntries: 10, expirationMs: 60_000 });

    // Gate query excluded.
    const gateWatch = client.watchQuery(gateRosterQuery, { schoolId: "school-a" });
    const unsubGate = gateWatch.onUpdate(() => {});
    client.pushValue(gateRosterQuery, { schoolId: "school-a" }, ["student-1"]);
    unsubGate();
    expect(cache.idleSize).toBe(0);

    // Paginated query with monotonic mount id excluded.
    const pagedWatch = client.watchQuery(paginatedQuery, {
      schoolId: "school-a",
      paginationOpts: { numItems: 50, cursor: null, id: 1 },
    });
    const unsubPaged = pagedWatch.onUpdate(() => {});
    client.pushValue(
      paginatedQuery,
      { schoolId: "school-a", paginationOpts: { numItems: 50, cursor: null, id: 1 } },
      ["row-1"],
    );
    unsubPaged();
    expect(cache.idleSize).toBe(0);

    // Unresolved (undefined) query excluded.
    const unresolvedWatch = client.watchQuery(billingQuery, { schoolId: "pending" });
    const unsubUnresolved = unresolvedWatch.onUpdate(() => {});
    unsubUnresolved();
    expect(cache.idleSize).toBe(0);

    // Errored query excluded, and imperative client.query() against a live errored query
    // rejects asynchronously (never throws synchronously).
    const errWatch = client.watchQuery(billingQuery, { schoolId: "forbidden" });
    const unsubErr = errWatch.onUpdate(() => {});
    client.pushError(billingQuery, { schoolId: "forbidden" }, new Error("FORBIDDEN"));
    let syncThrew = false;
    let rejectedPromise: Promise<unknown> | null = null;
    try {
      rejectedPromise = client.query(billingQuery, { schoolId: "forbidden" });
    } catch {
      syncThrew = true;
    }
    expect(syncThrew).toBe(false);
    await expect(rejectedPromise).rejects.toThrow("FORBIDDEN");
    unsubErr();
    expect(cache.idleSize).toBe(0);

    // One-shot imperative client.query() bypasses warm cache and ignores transient undefined updates.
    const queryPromise = client.query(billingQuery, { schoolId: "oneshot" });
    client.pushValue(billingQuery, { schoolId: "oneshot" }, undefined);
    client.pushValue(billingQuery, { schoolId: "oneshot" }, { balanceMinor: 42 });
    await expect(queryPromise).resolves.toEqual({ balanceMinor: 42 });
    expect(cache.idleSize).toBe(0);

    cache.dispose();
  });

  it("excludes ephemeral search, timestamp/refresh, and non-null cursor queries while keeping base list queries warm", () => {
    expect(defaultShouldCacheQuery("functions/adminSearch:searchAll", { query: "ada" })).toBe(false);
    expect(defaultShouldCacheQuery("functions/students:list", { search: "ada" })).toBe(false);
    expect(defaultShouldCacheQuery("functions/students:list", { searchQuery: "ada" })).toBe(false);
    expect(defaultShouldCacheQuery("functions/billing:list", { now: Date.now() })).toBe(false);
    expect(defaultShouldCacheQuery("functions/billing:list", { refreshKey: 1 })).toBe(false);
    expect(
      defaultShouldCacheQuery("functions/billing:list", {
        paginationOpts: { numItems: 25, cursor: "cursor_page_2" },
      }),
    ).toBe(false);
    expect(
      defaultShouldCacheQuery("functions/billing:list", {
        historyPaginationOpts: { numItems: 25, cursor: "cursor_hist_2" },
      }),
    ).toBe(false);

    // Default empty search and initial first-page manual pagination (without monotonic id) remain cacheable.
    expect(defaultShouldCacheQuery("functions/students:list", { search: "" })).toBe(true);
    expect(defaultShouldCacheQuery("functions/students:list", { searchQuery: "   " })).toBe(true);
    expect(
      defaultShouldCacheQuery("functions/billing:list", {
        paginationOpts: { numItems: 25, cursor: null },
        historyPaginationOpts: { numItems: 10, cursor: null },
      }),
    ).toBe(true);
  });
});
