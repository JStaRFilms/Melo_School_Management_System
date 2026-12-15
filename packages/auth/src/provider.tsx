"use client";

import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ConvexReactClient } from "convex/react";
import type { AppAuthClient } from "./client";
import {
  attachWarmQueryCache,
  type WarmQueryCacheController,
  type WarmQueryCacheOptions,
} from "./warm-query-cache";

export const WarmQueryCacheContext = createContext<WarmQueryCacheController | null>(null);

export function useWarmQueryCache(): WarmQueryCacheController | null {
  return useContext(WarmQueryCacheContext);
}

interface BetterAuthConvexProviderProps {
  children: ReactNode;
  client: ConvexReactClient;
  authClient: AppAuthClient;
  initialToken?: string | null;
  /** Enable or configure the live warm Convex query cache (enabled by default). */
  warmQueryCache?: boolean | WarmQueryCacheOptions;
}

export function BetterAuthConvexProvider({
  children,
  client,
  authClient,
  initialToken,
  warmQueryCache = true,
}: BetterAuthConvexProviderProps) {
  const cacheController = useMemo(() => {
    if (warmQueryCache === false) return null;
    return attachWarmQueryCache(
      client,
      typeof warmQueryCache === "object" ? warmQueryCache : undefined,
    );
  }, [client, warmQueryCache]);

  return (
    <WarmQueryCacheContext.Provider value={cacheController}>
      <ConvexBetterAuthProvider
        client={client}
        authClient={authClient}
        initialToken={initialToken}
      >
        {children}
      </ConvexBetterAuthProvider>
    </WarmQueryCacheContext.Provider>
  );
}
