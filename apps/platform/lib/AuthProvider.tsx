"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "convex/react";
import type { AuthSession } from "@school/auth";
import { authClient } from "@/auth-client";
import { isConvexConfigured } from "@/convex-runtime";
import {
  AUTH_ERROR_MESSAGES,
  getSignInErrorMessage,
  isValidEmailAddress,
  useWarmQueryCache,
} from "@school/auth";

export interface SignInResult {
  success: boolean;
  error: string | null;
}

type RawSession = {
  user?: {
    id: string;
    email: string;
    name: string;
    role?: string;
    schoolId?: string;
    image?: string | null;
  } | null;
  session?: {
    id: string;
    userId?: string | null;
    expiresAt: Date | string;
  } | null;
} | null | undefined;

type ViewerContext = {
  role?: string;
  schoolId?: string;
} | null | undefined;

function mapSession(
  session: RawSession,
  viewerContext: ViewerContext
): AuthSession | null {
  if (!session?.user || !session?.session) {
    return null;
  }

  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      role: viewerContext?.role ?? session.user.role,
      schoolId: viewerContext?.schoolId ?? session.user.schoolId,
      image: session.user.image,
    },
    session: {
      id: session.session.id,
      userId: session.session.userId,
      expiresAt: session.session.expiresAt,
    },
  };
}

interface AuthContextValue {
  session: AuthSession | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isPlatformAdmin: boolean;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<void>;
  error: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  if (!isConvexConfigured()) {
    return <AuthProviderWithoutConvex>{children}</AuthProviderWithoutConvex>;
  }

  return <AuthProviderWithConvex>{children}</AuthProviderWithConvex>;
}

function useAuthClientActions() {
  const [authError, setAuthError] = useState<string | null>(null);
  const warmQueryCache = useWarmQueryCache();
  const { data: session, isPending, error: sessionError } = authClient.useSession();

  const cacheScopeKey =
    session?.user && session?.session
      ? `${session.user.id}:${session.session.id}`
      : null;
  useEffect(() => {
    if (!warmQueryCache) return;
    warmQueryCache.setEnabled(Boolean(cacheScopeKey));
    warmQueryCache.setScope(cacheScopeKey);
  }, [warmQueryCache, cacheScopeKey]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<SignInResult> => {
      setAuthError(null);

      const normalizedEmail = email.trim().toLowerCase();
      if (!normalizedEmail || !password) {
        const message = AUTH_ERROR_MESSAGES.missingCredentials;
        setAuthError(message);
        return { success: false, error: message };
      }

      if (!isValidEmailAddress(normalizedEmail)) {
        const message = AUTH_ERROR_MESSAGES.invalidEmail;
        setAuthError(message);
        return { success: false, error: message };
      }

      try {
        const result = await authClient.signIn.email({
          email: normalizedEmail,
          password,
        });

        if ((result as { error?: unknown } | undefined)?.error) {
          const message = getSignInErrorMessage(
            (result as { error?: unknown }).error
          );
          setAuthError(message);
          return { success: false, error: message };
        }

        if (result?.data) {
          return { success: true, error: null };
        }

        const message = AUTH_ERROR_MESSAGES.invalidCredentials;
        setAuthError(message);
        return { success: false, error: message };
      } catch (err) {
        const message = getSignInErrorMessage(err);
        setAuthError(message);
        return { success: false, error: message };
      }
    },
    []
  );

  const signOut = useCallback(async () => {
    try {
      setAuthError(null);
      warmQueryCache?.setEnabled(false);
      await authClient.signOut();
    } catch {
      warmQueryCache?.setEnabled(Boolean(cacheScopeKey));
    }
  }, [cacheScopeKey, warmQueryCache]);

  return { signIn, signOut, authError, sessionError, isPending, session };
}

function AuthProviderWithConvex({ children }: { children: ReactNode }) {
  const { signIn, signOut, authError, sessionError, isPending, session } =
    useAuthClientActions();

  // Fetch enriched viewer context from Convex when authenticated
  const viewerContext = useQuery(
    "functions/auth:getPlatformViewerContext" as never,
    isConvexConfigured() && session?.user ? ({} as never) : ("skip" as never)
  ) as { role?: string; schoolId?: string } | null | undefined;

  const mappedSession = useMemo(
    () => mapSession(session, viewerContext),
    [session, viewerContext]
  );
  const sessionRole =
    (session?.user as { role?: string } | undefined)?.role ?? null;

  const hasResolvedMembership = useMemo(() => {
    if (!isConvexConfigured()) {
      return true;
    }

    if (!session?.user) {
      return true;
    }

    if (viewerContext !== undefined) {
      return true;
    }

    return Boolean(sessionRole);
  }, [session, sessionRole, viewerContext]);

  const isPlatformAdmin = useMemo(() => {
    return mappedSession?.user?.role === "platformAdmin";
  }, [mappedSession]);

  const isLoading = isPending || (Boolean(session?.user) && !hasResolvedMembership);

  const error = authError ?? sessionError?.message ?? null;
  const value = useMemo<AuthContextValue>(
    () => ({
      session: mappedSession,
      isLoading,
      isAuthenticated: Boolean(mappedSession),
      isPlatformAdmin,
      signIn,
      signOut,
      error,
    }),
    [mappedSession, isLoading, isPlatformAdmin, signIn, signOut, error],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function AuthProviderWithoutConvex({ children }: { children: ReactNode }) {
  const { signIn, signOut, authError, sessionError, isPending, session } =
    useAuthClientActions();

  const mappedSession = useMemo(() => mapSession(session, null), [session]);

  const isPlatformAdmin = useMemo(() => {
    // With Convex unconfigured, platform admin status is based solely on the raw auth session.
    return mappedSession?.user?.role === "platformAdmin";
  }, [mappedSession]);

  const error = authError ?? sessionError?.message ?? null;
  const value = useMemo<AuthContextValue>(
    () => ({
      session: mappedSession,
      isLoading: isPending,
      isAuthenticated: Boolean(mappedSession),
      isPlatformAdmin,
      signIn,
      signOut,
      error,
    }),
    [mappedSession, isPending, isPlatformAdmin, signIn, signOut, error],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
