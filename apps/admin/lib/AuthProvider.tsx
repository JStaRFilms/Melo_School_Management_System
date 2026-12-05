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
import { useConvexAuth, useQueries, useQuery, type RequestForQueries } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { makeFunctionReference } from "convex/server";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import type { BranchSummary } from "@school/shared";
import type { Id } from "@school/convex/_generated/dataModel";

import type { AuthSession } from "@school/auth";
import { authClient } from "@/auth-client";
import { isConvexConfigured } from "@/convex-runtime";
import {
  AUTH_ERROR_MESSAGES,
  getSignInErrorMessage,
  isValidEmailAddress,
} from "@school/auth";

const viewerAccessQuery = makeFunctionReference<"query", { schoolId?: Id<"schools"> }, WorkspaceAccessSummary>("functions/auth:getViewerAccess");
const userBranchesQuery = makeFunctionReference<"query", Record<string, never>, BranchSummary[]>("functions/academic/groups:listUserBranches");
const selectedSchoolKey = (accountId: string) => `melo:selected-school:${accountId}`;

type SignInResult =
  | { success: true; sessionId: string }
  | { success: false; error: string };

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
  viewerContext: ViewerContext,
  storedName?: string,
): AuthSession | null {
  if (!session?.user || !session?.session) {
    return null;
  }

  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      name: isConvexConfigured() ? storedName ?? "" : session.user.name,
      role: isConvexConfigured() ? viewerContext?.role : session.user.role,
      schoolId: isConvexConfigured() ? viewerContext?.schoolId : session.user.schoolId,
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
  authSessionId: string | undefined;
  workspaceAccess: WorkspaceAccessSummary | undefined;
  availableBranches: BranchSummary[] | undefined;
  selectedSchoolId: string | null;
  selectSchool: (schoolId: string) => void;
  clearSelectedSchool: () => void;
  isLoading: boolean;
  isAuthenticated: boolean;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<void>;
  error: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface ConvexAuthState {
  isLoading: boolean;
  isAuthenticated: boolean;
}

const UNCONFIGURED_CONVEX_AUTH: ConvexAuthState = {
  isLoading: false,
  isAuthenticated: false,
};

interface AuthProviderInternalProps {
  children: ReactNode;
  convexAuth: ConvexAuthState;
  isConfigured: boolean;
}

function AuthProviderInternal({
  children,
  convexAuth,
  isConfigured,
}: AuthProviderInternalProps) {
  const [authError, setAuthError] = useState<string | null>(null);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(null);
  const [selectionAccountId, setSelectionAccountId] = useState<string | null>(null);
  const { data: session, isPending, error: sessionError } = authClient.useSession();
  const accountId = session?.user?.id ?? null;
  const authSessionId = session?.session?.id;

  useEffect(() => {
    if (!accountId) {
      setSelectedSchoolId(null);
      setSelectionAccountId(null);
      return;
    }
    const key = selectedSchoolKey(accountId);
    const load = () => {
      let stored: string | null = null;
      try {
        stored = window.localStorage.getItem(key);
      } catch {
        // Storage is optional; server validation remains authoritative.
      }
      setSelectedSchoolId(stored);
      setSelectionAccountId(accountId);
    };
    load();
    const sync = (event: StorageEvent) => {
      if (event.key === key) setSelectedSchoolId(event.newValue);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [accountId]);

  const selectionReady = Boolean(accountId && selectionAccountId === accountId);

  // Requirement 1: Gate both viewerAccessQuery and userBranchesQuery on:
  // - Better Auth session available
  // - account selection hydrated
  // - Convex auth no longer loading
  // - Convex isAuthenticated === true
  const canQueryConvex =
    isConfigured &&
    Boolean(session?.user) &&
    selectionReady &&
    !convexAuth.isLoading &&
    convexAuth.isAuthenticated;

  const resolvedWorkspaceAccess = useQuery(
    viewerAccessQuery,
    canQueryConvex
      ? selectedSchoolId
        ? { schoolId: selectedSchoolId as Id<"schools"> }
        : {}
      : "skip",
  );
  const accessMatchesSession = !resolvedWorkspaceAccess?.authSessionId || resolvedWorkspaceAccess.authSessionId === authSessionId;
  const canListBranches = canQueryConvex && accessMatchesSession && resolvedWorkspaceAccess?.state === "ready";
  const branchQueries = useMemo((): RequestForQueries => {
    if (!canListBranches) return {};
    return { branches: { query: userBranchesQuery, args: {} } };
  }, [canListBranches]);
  const { branches: branchResult }: { branches?: BranchSummary[] | Error } = useQueries(branchQueries);
  const directoryFailed = branchResult instanceof Error;
  const availableBranches = directoryFailed ? undefined : branchResult;
  const selectedIsInvalid = Boolean(selectedSchoolId && availableBranches && !availableBranches.some(branch => branch.schoolId === selectedSchoolId));
  const resolvedMatchesSelection =
    !selectedSchoolId ||
    resolvedWorkspaceAccess?.state !== "ready" ||
    resolvedWorkspaceAccess.branch.schoolId === selectedSchoolId;
  const workspaceAccess = useMemo<WorkspaceAccessSummary | undefined>(() => {
    if (!canQueryConvex || !resolvedWorkspaceAccess || !accessMatchesSession) return undefined;
    if (resolvedWorkspaceAccess.state !== "ready") return resolvedWorkspaceAccess;
    if (directoryFailed) {
      return {
        state: "reconciliation_required",
        message: "We couldn’t verify your branch access. Try signing in again or ask your school administrator to review your account.",
        authSessionId: resolvedWorkspaceAccess.authSessionId,
      };
    }
    if (selectedSchoolId && availableBranches === undefined) return undefined;
    if (selectedIsInvalid) {
      return {
        state: "reconciliation_required",
        message:
          "The saved branch is no longer an active membership. No branch data was opened. Return to your default branch or ask an administrator to review access.",
        authSessionId: resolvedWorkspaceAccess.authSessionId,
      };
    }
    return resolvedMatchesSelection ? resolvedWorkspaceAccess : undefined;
  }, [accessMatchesSession, availableBranches, canQueryConvex, directoryFailed, resolvedMatchesSelection, resolvedWorkspaceAccess, selectedIsInvalid, selectedSchoolId]);

  useEffect(() => {
    if (!accountId || !selectedIsInvalid) return;
    try {
      window.localStorage.removeItem(selectedSchoolKey(accountId));
    } catch {
      // The invalid selection stays fail-closed for this session even if cleanup is unavailable.
    }
  }, [accountId, selectedIsInvalid]);

  const storedIdentity = useQuery(api.functions.auth.getViewerContext,
    workspaceAccess?.state === "ready" ? { schoolId: workspaceAccess.branch.schoolId as Id<"schools"> } : "skip");

  const selectSchool = useCallback(
    (schoolId: string) => {
      if (!accountId || !availableBranches?.some((branch) => branch.schoolId === schoolId)) {
        throw new Error("Target branch is not in the server-validated branch directory.");
      }
      const defaultSchoolId =
        resolvedWorkspaceAccess?.state === "ready"
          ? resolvedWorkspaceAccess.compatibility.legacyDefaultSchoolId
          : null;
      const persisted = schoolId === defaultSchoolId ? null : schoolId;
      if (persisted) window.localStorage.setItem(selectedSchoolKey(accountId), persisted);
      else window.localStorage.removeItem(selectedSchoolKey(accountId));
      setSelectedSchoolId(persisted);
    },
    [accountId, availableBranches, resolvedWorkspaceAccess]
  );

  const clearSelectedSchool = useCallback(() => {
    if (accountId) {
      try {
        window.localStorage.removeItem(selectedSchoolKey(accountId));
      } catch {
        // In-memory reset still safely returns to server-resolved default access.
      }
    }
    setSelectedSchoolId(null);
  }, [accountId]);

  const isConvexAuthPending =
    isConfigured && Boolean(session?.user) && convexAuth.isLoading;
  const isConvexUnauthenticated =
    isConfigured &&
    Boolean(session?.user) &&
    !convexAuth.isLoading &&
    !convexAuth.isAuthenticated;

  const mappedSession = useMemo(() => {
    if (isConvexUnauthenticated || isConvexAuthPending) {
      return null;
    }
    return mapSession(
      session,
      workspaceAccess?.state === "ready" &&
        workspaceAccess.compatibility.legacyDefaultSchoolId ===
          workspaceAccess.branch.schoolId
        ? {
            role: workspaceAccess.compatibility.legacyRole ?? undefined,
            schoolId: workspaceAccess.branch.schoolId,
          }
        : null,
      storedIdentity?.name,
    );
  }, [isConvexAuthPending, isConvexUnauthenticated, session, workspaceAccess, storedIdentity?.name]);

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
          // The sign-in response contains a token, not the new session ID.
          const current = await authClient.getSession({ query: { disableCookieCache: true } });
          const newSession = current.data?.session;
          if (newSession && newSession.token === result.data.token) {
            return { success: true, sessionId: newSession.id };
          }
          setAuthError(AUTH_ERROR_MESSAGES.retry);
          return { success: false, error: AUTH_ERROR_MESSAGES.retry };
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
      await authClient.signOut();
    } catch {}
  }, []);

  // Requirement 3: While Convex authentication is loading, expose isLoading: true.
  // Requirement 4: If Better Auth has a session but Convex finishes unauthenticated:
  // - do not remain in an infinite loading state.
  const isConvexAuthLoading =
    isConfigured && Boolean(session?.user) && convexAuth.isLoading;

  const isWaitingForConvexData =
    isConfigured &&
    Boolean(session?.user) &&
    !convexAuth.isLoading &&
    convexAuth.isAuthenticated &&
    (!selectionReady || workspaceAccess === undefined);

  const isLoading =
    isPending || isConvexAuthLoading || isWaitingForConvexData;

  const value: AuthContextValue = {
    session: mappedSession,
    authSessionId,
    workspaceAccess,
    availableBranches,
    selectedSchoolId,
    selectSchool,
    clearSelectedSchool,
    isLoading,
    isAuthenticated: Boolean(mappedSession),
    signIn,
    signOut,
    error: authError ?? sessionError?.message ?? null,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function ConfiguredAuthProvider({ children }: { children: ReactNode }) {
  const convexAuth = useConvexAuth();
  return (
    <AuthProviderInternal convexAuth={convexAuth} isConfigured={true}>
      {children}
    </AuthProviderInternal>
  );
}

function UnconfiguredAuthProvider({ children }: { children: ReactNode }) {
  return (
    <AuthProviderInternal
      convexAuth={UNCONFIGURED_CONVEX_AUTH}
      isConfigured={false}
    >
      {children}
    </AuthProviderInternal>
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  if (isConvexConfigured()) {
    return <ConfiguredAuthProvider>{children}</ConfiguredAuthProvider>;
  }

  return <UnconfiguredAuthProvider>{children}</UnconfiguredAuthProvider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
