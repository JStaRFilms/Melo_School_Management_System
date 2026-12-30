import type { ConvexReactClient, Watch, WatchQueryOptions } from "convex/react";
import { getFunctionName, type FunctionReference, type FunctionReturnType, type OptionalRestArgs } from "convex/server";
import { convexToJson, type Value } from "convex/values";

export interface WarmQueryCacheOptions {
  /** Maximum number of idle (recently unmounted) live subscriptions to keep warm. Default: 50. */
  maxIdleEntries?: number;
  /** Duration in milliseconds an idle subscription stays warm before unsubscribing. Default: 60_000 (60s). */
  expirationMs?: number;
  /** Optional predicate to exclude specific queries from warm caching. */
  shouldCache?: (queryName: string, args: Record<string, unknown>) => boolean;
}

export interface WarmQueryCacheController {
  /** Immediately unsubscribe all idle entries and advance generation so in-flight unmounts do not re-park. */
  clear(): void;
  /** Enable or disable warm caching. Disabling clears all idle entries and advances generation. */
  setEnabled(enabled: boolean): void;
  /** Scope key (e.g. accountId:sessionId:schoolId). Changing scope clears all idle entries immediately. */
  setScope(scopeKey: string | null): void;
  /** Current count of warm idle subscriptions held alive. */
  readonly idleSize: number;
  /** Total warm cache hits (reused live subscriptions) observed by this controller. */
  readonly hits: number;
  /** Total idle subscriptions evicted due to LRU cap, TTL expiration, or explicit clear. */
  readonly evictions: number;
  /** Restore wrapped client methods and unsubscribe all idle entries. */
  dispose(): void;
}

export type WarmableConvexClient = Pick<
  ConvexReactClient,
  "watchQuery" | "query" | "clearAuth" | "close"
>;

export const DEFAULT_WARM_QUERY_CACHE_OPTIONS = {
  maxIdleEntries: 50,
  expirationMs: 60_000,
} as const;

const NOOP = () => {};

/**
 * Default exclusion list for warm subscription retention:
 * - Gate queries manage their own strict lease & offline storage lifecycle and must never linger in memory.
 * - Ephemeral search, timestamp/refresh-busted, and non-first-page cursor queries cannot be meaningfully
 *   reused across route returns and would otherwise evict high-value dashboard/list subscriptions from the LRU.
 */
export function defaultShouldCacheQuery(
  queryName: string,
  args: Record<string, unknown>,
): boolean {
  if (
    queryName.startsWith("functions/gate") ||
    queryName.startsWith("functions/gateEvents") ||
    queryName.startsWith("functions/adminSearch:")
  ) {
    return false;
  }
  if (
    (typeof args.search === "string" && args.search.trim().length > 0) ||
    (typeof args.searchQuery === "string" && args.searchQuery.trim().length > 0)
  ) {
    return false;
  }
  if (
    typeof args.now === "number" ||
    typeof args.asOf === "number" ||
    typeof args.refreshKey === "number"
  ) {
    return false;
  }
  const paginationOpts = args.paginationOpts;
  if (typeof paginationOpts === "object" && paginationOpts !== null) {
    const opts = paginationOpts as { id?: unknown; cursor?: unknown };
    // usePaginatedQuery assigns a unique monotonic paginationOpts.id per mount,
    // and manual non-null cursors represent deep pages unlikely to be reused.
    if (typeof opts.id === "number" || opts.cursor != null) {
      return false;
    }
  }
  const historyPaginationOpts = args.historyPaginationOpts;
  if (
    typeof historyPaginationOpts === "object" &&
    historyPaginationOpts !== null &&
    (historyPaginationOpts as { cursor?: unknown }).cursor != null
  ) {
    return false;
  }
  return true;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalizeValue(record[key]);
    }
    return sorted;
  }
  return value;
}

function buildCacheKey(
  queryName: string,
  args: Record<string, unknown>,
  journal: unknown,
): string {
  let jsonArgs: unknown;
  try {
    jsonArgs = convexToJson(args as Value);
  } catch {
    jsonArgs = args;
  }
  return JSON.stringify([queryName, canonicalizeValue(jsonArgs), journal ?? null]);
}

function resolveQueryName(query: FunctionReference<"query"> | string): string {
  return typeof query === "string" ? query : getFunctionName(query);
}

const clientControllers = new WeakMap<object, WarmQueryCacheController>();

/**
 * Attaches a bounded, TTL-expiring live subscription warm cache to a ConvexReactClient.
 *
 * When a React component unmounts its `useQuery`/`useQueries` subscription, this cache keeps the
 * underlying Convex WebSocket subscription alive via a reference-counted keepalive listener for
 * `expirationMs` (default 60s, LRU-capped at `maxIdleEntries` = 50). Returning to the route reads
 * the live reactive result synchronously (0ms) with zero stale financial/domain state, because
 * Convex continues pushing real-time server deltas while the subscription is warm.
 *
 * Calling `clear()`, changing `setScope(...)` (e.g. branch switch), calling `setEnabled(false)`
 * (e.g. sign-out), or calling `client.clearAuth()` / `client.close()` immediately unsubscribes
 * every warm entry and advances a generation counter so unmounting components from the old scope
 * never park stale subscriptions.
 */
export function attachWarmQueryCache<T extends WarmableConvexClient>(
  client: T,
  options?: WarmQueryCacheOptions,
): WarmQueryCacheController {
  const existing = clientControllers.get(client);
  if (existing) {
    return existing;
  }

  const maxIdleEntries = options?.maxIdleEntries ?? DEFAULT_WARM_QUERY_CACHE_OPTIONS.maxIdleEntries;
  const expirationMs = options?.expirationMs ?? DEFAULT_WARM_QUERY_CACHE_OPTIONS.expirationMs;
  const shouldCache = options?.shouldCache ?? defaultShouldCacheQuery;

  const rawWatchQuery = client.watchQuery.bind(client);
  const rawQuery = client.query.bind(client);
  const rawClearAuth = client.clearAuth.bind(client);
  const rawClose = client.close.bind(client);

  const activeCounts = new Map<string, number>();
  const idleEntries = new Map<
    string,
    { unsubscribe: () => void; timer: ReturnType<typeof setTimeout> }
  >();

  let generation = 0;
  let enabled = true;
  let currentScope: string | null = null;
  let disposed = false;
  let hitCount = 0;
  let evictionCount = 0;

  function evictEntry(key: string): void {
    const entry = idleEntries.get(key);
    if (!entry) return;
    idleEntries.delete(key);
    clearTimeout(entry.timer);
    evictionCount += 1;
    try {
      entry.unsubscribe();
    } catch {
      // Client may already be closed.
    }
  }

  function clear(): void {
    generation += 1;
    for (const key of Array.from(idleEntries.keys())) {
      evictEntry(key);
    }
  }

  function setEnabled(nextEnabled: boolean): void {
    if (nextEnabled === enabled) return;
    enabled = nextEnabled;
    if (!nextEnabled) {
      clear();
    }
  }

  function setScope(scopeKey: string | null): void {
    if (scopeKey === currentScope) return;
    currentScope = scopeKey;
    clear();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    enabled = false;
    clear();
    client.watchQuery = rawWatchQuery as T["watchQuery"];
    client.query = rawQuery as T["query"];
    client.clearAuth = rawClearAuth as T["clearAuth"];
    client.close = rawClose as T["close"];
    clientControllers.delete(client);
  }

  const wrappedWatchQuery: ConvexReactClient["watchQuery"] = <
    Query extends FunctionReference<"query">,
  >(
    query: Query,
    ...argsAndOptions: Parameters<ConvexReactClient["watchQuery"]> extends [
      unknown,
      ...infer Rest,
    ]
      ? Rest
      : never
  ): Watch<FunctionReturnType<Query>> => {
    const baseWatch = (rawWatchQuery as (
      q: Query,
      ...rest: unknown[]
    ) => Watch<FunctionReturnType<Query>>)(query, ...argsAndOptions);

    if (disposed || maxIdleEntries <= 0 || expirationMs <= 0) {
      return baseWatch;
    }

    const rawArgs = argsAndOptions[0];
    const watchOptions = argsAndOptions[1] as WatchQueryOptions | undefined;
    const argsObject =
      rawArgs && typeof rawArgs === "object"
        ? (rawArgs as Record<string, unknown>)
        : {};
    const queryName = resolveQueryName(query);

    if (!shouldCache(queryName, argsObject)) {
      return baseWatch;
    }

    const key = buildCacheKey(queryName, argsObject, watchOptions?.journal);

    return {
      ...baseWatch,
      onUpdate(callback: () => void) {
        // Subscribe the active consumer first so BaseConvexClient refcount increases before
        // we release any keepalive handle (1 -> 2 -> 1 with zero server unsubscribe).
        const unsubscribeListener = baseWatch.onUpdate(callback);
        const subscribedGeneration = generation;
        activeCounts.set(key, (activeCounts.get(key) ?? 0) + 1);

        const idle = idleEntries.get(key);
        if (idle) {
          hitCount += 1;
          idleEntries.delete(key);
          clearTimeout(idle.timer);
          try {
            idle.unsubscribe();
          } catch {
            // Ignore cleanup failure if already closed.
          }
        }

        let unsubscribed = false;
        return () => {
          if (unsubscribed) return;
          unsubscribed = true;

          const nextActive = (activeCounts.get(key) ?? 1) - 1;
          if (nextActive <= 0) {
            activeCounts.delete(key);
          } else {
            activeCounts.set(key, nextActive);
          }

          let canPark =
            !disposed &&
            enabled &&
            nextActive === 0 &&
            subscribedGeneration === generation &&
            !idleEntries.has(key);

          if (canPark) {
            try {
              const local = baseWatch.localQueryResult();
              if (local === undefined) {
                canPark = false;
              }
            } catch {
              // Never retain subscriptions whose last result was an error.
              canPark = false;
            }
          }

          if (!canPark) {
            unsubscribeListener();
            return;
          }

          // Hold keepalive before releasing consumer listener so refcount stays >= 1 continuously.
          const keepaliveUnsub = baseWatch.onUpdate(NOOP);
          unsubscribeListener();

          while (idleEntries.size >= maxIdleEntries) {
            const oldestKey = idleEntries.keys().next().value;
            if (oldestKey === undefined) break;
            evictEntry(oldestKey);
          }

          const timer = setTimeout(() => {
            evictEntry(key);
          }, expirationMs);
          if (
            typeof timer === "object" &&
            timer !== null &&
            "unref" in timer &&
            typeof timer.unref === "function"
          ) {
            timer.unref();
          }

          idleEntries.set(key, { unsubscribe: keepaliveUnsub, timer });
        };
      },
    };
  };

  // Bypass warm subscription retention for imperative one-shot client.query() calls
  // (such as Gate roster fetches) while still reading from any already-live local result.
  const wrappedQuery = (<Query extends FunctionReference<"query">>(
    query: Query,
    ...args: OptionalRestArgs<Query>
  ): Promise<FunctionReturnType<Query>> => {
    const watch = (rawWatchQuery as (
      q: Query,
      ...rest: unknown[]
    ) => Watch<FunctionReturnType<Query>>)(query, ...args);
    try {
      const existingResult = watch.localQueryResult();
      if (existingResult !== undefined) {
        return Promise.resolve(existingResult);
      }
    } catch (error) {
      return Promise.reject(error);
    }
    return new Promise((resolve, reject) => {
      const unsubscribe = watch.onUpdate(() => {
        try {
          const result = watch.localQueryResult();
          if (result === undefined) {
            return;
          }
          unsubscribe();
          resolve(result as FunctionReturnType<Query>);
        } catch (error) {
          unsubscribe();
          reject(error);
        }
      });
    });
  }) as T["query"];

  client.watchQuery = wrappedWatchQuery as T["watchQuery"];
  client.query = wrappedQuery;
  client.clearAuth = (() => {
    clear();
    return rawClearAuth();
  }) as T["clearAuth"];
  client.close = (() => {
    dispose();
    return rawClose();
  }) as T["close"];

  const controller: WarmQueryCacheController = {
    clear,
    setEnabled,
    setScope,
    get idleSize() {
      return idleEntries.size;
    },
    get hits() {
      return hitCount;
    },
    get evictions() {
      return evictionCount;
    },
    dispose,
  };

  clientControllers.set(client, controller);
  return controller;
}

export function getWarmQueryCache(
  client: object | null | undefined,
): WarmQueryCacheController | undefined {
  if (!client) return undefined;
  return clientControllers.get(client);
}

export function clearWarmQueryCache(client: object | null | undefined): void {
  getWarmQueryCache(client)?.clear();
}
