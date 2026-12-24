"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ConvexReactClient, useMutation } from "convex/react";
import { BetterAuthConvexProvider, useWarmQueryCache } from "@school/auth";
import { getOrCreateGuardianIdentityRef } from "@school/convex/functions/admissions/refs";
import { authClient } from "./auth-client";

export interface ApplySessionContextValue {
  guardianScopeKey: string | null;
  verifiedGuardianScopeKey: string | null;
  ensureGuardianIdentity: (scopeKey: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const ApplySessionContext = createContext<ApplySessionContextValue | null>(null);

export function useApplySession(): ApplySessionContextValue | null {
  return useContext(ApplySessionContext);
}

function ApplySessionBridge({ children }: { children: ReactNode }) {
  const warmQueryCache = useWarmQueryCache();
  const { data: session } = authClient.useSession();
  const createIdentity = useMutation(getOrCreateGuardianIdentityRef);

  const guardianScopeKey =
    session?.user?.id && session?.session?.id
      ? `${session.user.id}:${session.session.id}`
      : null;

  const [verifiedGuardianScopeKey, setVerifiedGuardianScopeKey] = useState<string | null>(null);
  const currentScopeRef = useRef<string | null>(guardianScopeKey);
  currentScopeRef.current = guardianScopeKey;
  const inFlightRef = useRef<{ scopeKey: string; promise: Promise<void> } | null>(null);

  useEffect(() => {
    if (!warmQueryCache) return;
    warmQueryCache.setEnabled(Boolean(guardianScopeKey));
    warmQueryCache.setScope(guardianScopeKey);
  }, [warmQueryCache, guardianScopeKey]);

  useEffect(() => {
    if (verifiedGuardianScopeKey !== null && verifiedGuardianScopeKey !== guardianScopeKey) {
      setVerifiedGuardianScopeKey(null);
    }
    if (inFlightRef.current && inFlightRef.current.scopeKey !== guardianScopeKey) {
      inFlightRef.current = null;
    }
  }, [guardianScopeKey, verifiedGuardianScopeKey]);

  const ensureGuardianIdentity = useCallback(
    async (scopeKey: string) => {
      if (verifiedGuardianScopeKey === scopeKey) {
        return;
      }
      if (inFlightRef.current?.scopeKey === scopeKey) {
        return inFlightRef.current.promise;
      }
      const promise = createIdentity({})
        .then(() => {
          if (currentScopeRef.current === scopeKey) {
            setVerifiedGuardianScopeKey(scopeKey);
          }
        })
        .finally(() => {
          if (inFlightRef.current?.scopeKey === scopeKey && inFlightRef.current.promise === promise) {
            inFlightRef.current = null;
          }
        });
      inFlightRef.current = { scopeKey, promise };
      return promise;
    },
    [createIdentity, verifiedGuardianScopeKey],
  );

  const signOut = useCallback(async () => {
    try {
      warmQueryCache?.setEnabled(false);
      inFlightRef.current = null;
      setVerifiedGuardianScopeKey(null);
      await authClient.signOut();
    } catch {
      warmQueryCache?.setEnabled(Boolean(guardianScopeKey));
    }
  }, [guardianScopeKey, warmQueryCache]);

  const value = useMemo<ApplySessionContextValue>(
    () => ({
      guardianScopeKey,
      verifiedGuardianScopeKey,
      ensureGuardianIdentity,
      signOut,
    }),
    [guardianScopeKey, verifiedGuardianScopeKey, ensureGuardianIdentity, signOut],
  );

  return (
    <ApplySessionContext.Provider value={value}>
      {children}
    </ApplySessionContext.Provider>
  );
}

export function ApplyProvider({ children, initialToken }: { children: ReactNode; initialToken?: string | null }) {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  const client = useMemo(() => {
    if (!url) return null;
    try { const parsed = new URL(url); return parsed.protocol === "https:" || parsed.hostname === "localhost" ? new ConvexReactClient(url) : null; } catch { return null; }
  }, [url]);
  if (!client) return <main className="apply-shell"><section className="apply-card"><h1>Application service unavailable</h1><p>This service is unavailable. Contact the school if this continues.</p></section></main>;
  return (
    <BetterAuthConvexProvider client={client} authClient={authClient} initialToken={initialToken}>
      <ApplySessionBridge>{children}</ApplySessionBridge>
    </BetterAuthConvexProvider>
  );
}
