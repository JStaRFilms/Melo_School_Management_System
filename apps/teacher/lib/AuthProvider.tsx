"use client";

import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useConvexAuth, useQuery } from "convex/react";
import { makeFunctionReference } from "convex/server";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import { persistFaviconBranch } from "@school/shared/tenant-favicon";
import type { BranchSummary } from "@school/shared";
import type { Id } from "@school/convex/_generated/dataModel";

import type { AuthSession } from "@school/auth";
import { authClient } from "@/lib/auth-client";
import { isConvexConfigured } from "@/lib/convex-runtime";
import {
  AUTH_ERROR_MESSAGES,
  getSignInErrorMessage,
  isValidEmailAddress,
  useWarmQueryCache,
} from "@school/auth";

const viewerAccessQuery = makeFunctionReference<"query", { schoolId?: Id<"schools"> }, WorkspaceAccessSummary>("functions/auth:getViewerAccess");
const userBranchesQuery = makeFunctionReference<"query", Record<string, never>, BranchSummary[]>("functions/academic/groups:listUserBranches");
const selectedSchoolKey = (accountId: string) => `melo:selected-school:${accountId}`;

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

function sameBranchDirectory(
  a: BranchSummary[] | undefined,
  b: BranchSummary[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every(
    (item, index) =>
      item.schoolId === b[index]?.schoolId &&
      item.name === b[index]?.name &&
      item.slug === b[index]?.slug &&
      item.branchLabel === b[index]?.branchLabel &&
      item.address === b[index]?.address &&
      item.status === b[index]?.status &&
      item.isHeadquarters === b[index]?.isHeadquarters &&
      item.membershipRoleTitle === b[index]?.membershipRoleTitle &&
      item.legacyRole === b[index]?.legacyRole &&
      item.groupName === b[index]?.groupName &&
      item.groupSlug === b[index]?.groupSlug,
  );
}

class BranchDirectoryErrorBoundary extends Component<
  { resetKey: string; onError: (key: string) => void; children: ReactNode },
  { hasError: boolean; resetKey: string }
> {
  constructor(props: { resetKey: string; onError: (key: string) => void; children: ReactNode }) {
    super(props);
    this.state = { hasError: false, resetKey: props.resetKey };
  }

  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { hasError: boolean; resetKey: string },
  ) {
    return props.resetKey !== state.resetKey
      ? { hasError: false, resetKey: props.resetKey }
      : null;
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError(this.props.resetKey);
  }

  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

function BranchDirectorySubscription({
  enabled,
  queryKey,
  onBranches,
}: {
  enabled: boolean;
  queryKey: string;
  onBranches: (key: string, branches: BranchSummary[] | undefined) => void;
}) {
  const branches = useQuery(userBranchesQuery, enabled ? {} : "skip");
  useEffect(() => {
    if (!enabled) return;
    onBranches(queryKey, branches);
  }, [branches, enabled, onBranches, queryKey]);
  return null;
}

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
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(null);
  const [selectionAccountId, setSelectionAccountId] = useState<string | null>(null);
  const warmQueryCache = useWarmQueryCache();
  const { data: session, isPending, error: sessionError, refetch } = authClient.useSession();
  const accountId = session?.user?.id ?? null;
  const authSessionId = session?.session?.id;

  useEffect(() => {
    if (!accountId) {
      setIsSigningOut(false);
      setSelectedSchoolId(null);
      setSelectionAccountId(null);
      return;
    }
    const key = selectedSchoolKey(accountId);
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(key);
    } catch {
      // Persistence is optional; both server contracts remain authoritative.
    }
    setSelectedSchoolId(stored);
    setSelectionAccountId(accountId);
    const sync = (event: StorageEvent) => {
      if (event.key === key) {
        warmQueryCache?.clear();
        setSelectedSchoolId(event.newValue);
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [accountId, warmQueryCache]);

  const selectionReady = Boolean(accountId && selectionAccountId === accountId);
  const canQueryConvex =
    isConfigured &&
    !isSigningOut &&
    Boolean(session?.user) &&
    selectionReady &&
    !convexAuth.isLoading &&
    convexAuth.isAuthenticated;

  const [branchDirectory, setBranchDirectory] = useState<{
    key: string;
    branches: BranchSummary[] | undefined;
    unavailable: boolean;
  }>({ key: "", branches: undefined, unavailable: false });

  const resolvedWorkspaceAccess = useQuery(
    viewerAccessQuery,
    canQueryConvex
      ? selectedSchoolId
        ? { schoolId: selectedSchoolId as Id<"schools"> }
        : {}
      : "skip",
  );
  const shouldQueryBranches =
    canQueryConvex &&
    (!resolvedWorkspaceAccess || resolvedWorkspaceAccess.state === "ready");
  const branchQueryKey = `${accountId ?? ""}:${selectedSchoolId ?? ""}:${shouldQueryBranches ? "1" : "0"}`;
  const activeBranchDirectory =
    canQueryConvex &&
    resolvedWorkspaceAccess?.state === "ready" &&
    branchDirectory.key === branchQueryKey
      ? branchDirectory
      : null;
  const availableBranches = activeBranchDirectory?.branches;
  const branchesUnavailable = activeBranchDirectory?.unavailable === true;
  const handleBranchesData = useCallback((key: string, branches: BranchSummary[] | undefined) => {
    setBranchDirectory((prev) =>
      prev.key === key && !prev.unavailable && sameBranchDirectory(prev.branches, branches)
        ? prev
        : { key, branches, unavailable: false },
    );
  }, []);
  const handleBranchesError = useCallback((key: string) => {
    setBranchDirectory((prev) =>
      prev.key === key && prev.unavailable
        ? prev
        : { key, branches: undefined, unavailable: true },
    );
  }, []);
  const selectedIsValidated =
    !selectedSchoolId ||
    (!branchesUnavailable &&
      (availableBranches === undefined ||
        availableBranches.some((branch) => branch.schoolId === selectedSchoolId)));
  const isSelectedDefaultSchool =
    Boolean(selectedSchoolId) &&
    availableBranches !== undefined &&
    selectedIsValidated &&
    resolvedWorkspaceAccess?.state === "ready" &&
    resolvedWorkspaceAccess.compatibility.legacyDefaultSchoolId === selectedSchoolId;
  const effectiveSelectedSchoolId = isSelectedDefaultSchool ? null : selectedSchoolId;
  const resolvedMatchesSelection = !selectedSchoolId || resolvedWorkspaceAccess?.state !== "ready" ||
    resolvedWorkspaceAccess.branch.schoolId === selectedSchoolId;
  const workspaceAccess = useMemo<WorkspaceAccessSummary | undefined>(() => {
    if (!canQueryConvex) return undefined;
    return !selectedIsValidated
      ? { state: "reconciliation_required", message: "The saved branch is no longer an active membership. No branch data was opened. Return to your default branch or ask an administrator to review access." }
      : resolvedMatchesSelection ? resolvedWorkspaceAccess : undefined;
  }, [canQueryConvex, resolvedMatchesSelection, resolvedWorkspaceAccess, selectedIsValidated]);

  useEffect(() => {
    if (!accountId || !selectedSchoolId || (availableBranches === undefined && !branchesUnavailable) || selectedIsValidated) return;
    try {
      window.localStorage.removeItem(selectedSchoolKey(accountId));
    } catch {
      // Keep this session fail-closed even when stale persistence cannot be cleaned up.
    }
  }, [accountId, availableBranches, branchesUnavailable, selectedIsValidated, selectedSchoolId]);

  useEffect(() => {
    if (!accountId || !selectedSchoolId || !isSelectedDefaultSchool) return;
    try {
      window.localStorage.removeItem(selectedSchoolKey(accountId));
    } catch {
      // In-memory reset still exits branch-switched mode when the selected branch becomes default.
    }
    setSelectedSchoolId(null);
  }, [accountId, isSelectedDefaultSchool, selectedSchoolId]);

  const faviconSessionId = session?.session?.id;
  const faviconSessionExpiresAt = session?.session?.expiresAt;
  useEffect(() => {
    if (!workspaceAccess) return;
    persistFaviconBranch(
      faviconSessionId,
      workspaceAccess.state === "ready" ? effectiveSelectedSchoolId : null,
      faviconSessionExpiresAt,
    );
  }, [effectiveSelectedSchoolId, faviconSessionExpiresAt, faviconSessionId, workspaceAccess]);

  const viewerName = workspaceAccess?.state === "ready" ? workspaceAccess.viewerName : undefined;

  const selectSchool = useCallback((schoolId: string) => {
    if (!accountId || !availableBranches?.some((branch) => branch.schoolId === schoolId)) {
      throw new Error("Target branch is not in the server-validated branch directory.");
    }
    const defaultSchoolId = resolvedWorkspaceAccess?.state === "ready"
      ? resolvedWorkspaceAccess.compatibility.legacyDefaultSchoolId
      : null;
    const persisted = schoolId === defaultSchoolId ? null : schoolId;
    if (resolvedWorkspaceAccess?.state !== "ready" || schoolId !== resolvedWorkspaceAccess.branch.schoolId) {
      warmQueryCache?.clear();
    }
    if (persisted) window.localStorage.setItem(selectedSchoolKey(accountId), persisted);
    else window.localStorage.removeItem(selectedSchoolKey(accountId));
    setSelectedSchoolId(persisted);
  }, [accountId, availableBranches, resolvedWorkspaceAccess, warmQueryCache]);

  const clearSelectedSchool = useCallback(() => {
    if (effectiveSelectedSchoolId) warmQueryCache?.clear();
    if (accountId) {
      try {
        window.localStorage.removeItem(selectedSchoolKey(accountId));
      } catch {
        // In-memory reset still returns to the server-resolved default.
      }
    }
    setSelectedSchoolId(null);
  }, [accountId, effectiveSelectedSchoolId, warmQueryCache]);
  const isConvexAuthPending =
    isConfigured && Boolean(session?.user) && convexAuth.isLoading;
  const isConvexUnauthenticated =
    isConfigured &&
    Boolean(session?.user) &&
    !convexAuth.isLoading &&
    !convexAuth.isAuthenticated;

  const mappedSession = useMemo(
    () => isConvexUnauthenticated || isConvexAuthPending
      ? null
      : mapSession(session, workspaceAccess?.state === "ready" &&
          workspaceAccess.compatibility.legacyDefaultSchoolId === workspaceAccess.branch.schoolId ? {
          role: workspaceAccess.compatibility.legacyRole ?? undefined,
          schoolId: workspaceAccess.branch.schoolId,
        } : null, viewerName),
    [isConvexAuthPending, isConvexUnauthenticated, session, workspaceAccess, viewerName]
  );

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
    setAuthError(null);
    // Drop the warm cache and active subscriptions before the sign-out request can invalidate the session.
    warmQueryCache?.setEnabled(false);
    flushSync(() => setIsSigningOut(true));
    try {
      const result = await authClient.signOut();
      if (result && typeof result === "object" && "error" in result && result.error) {
        warmQueryCache?.setEnabled(true);
        setIsSigningOut(false);
        return;
      }
      // Better Auth schedules its session refresh after the sign-out response.
      if (result?.data) await refetch?.();
    } catch {
      // The session may still be active. Let the workspace recover and allow a retry.
      warmQueryCache?.setEnabled(true);
      setIsSigningOut(false);
    }
  }, [refetch, warmQueryCache]);

  const activeBranchSchoolId =
    workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId : null;
  const cacheScopeKey =
    canQueryConvex && activeBranchSchoolId
      ? `${accountId ?? ""}:${authSessionId ?? ""}:${activeBranchSchoolId}`
      : null;
  useEffect(() => {
    if (!warmQueryCache) return;
    warmQueryCache.setEnabled(Boolean(canQueryConvex));
    warmQueryCache.setScope(cacheScopeKey);
  }, [warmQueryCache, canQueryConvex, cacheScopeKey]);

  const isConvexAuthLoading =
    isConfigured && Boolean(session?.user) && convexAuth.isLoading;
  const isWaitingForConvexData =
    isConfigured &&
    Boolean(session?.user) &&
    !convexAuth.isLoading &&
    convexAuth.isAuthenticated &&
    (!selectionReady ||
      workspaceAccess === undefined ||
      (Boolean(selectedSchoolId) &&
        resolvedWorkspaceAccess?.state === "ready" &&
        !branchesUnavailable &&
        availableBranches === undefined));
  const isLoading = isSigningOut || isPending || isConvexAuthLoading || isWaitingForConvexData;

  const error = authError ?? sessionError?.message ?? null;
  const value = useMemo<AuthContextValue>(
    () => ({
      session: mappedSession,
      workspaceAccess,
      availableBranches,
      selectedSchoolId: effectiveSelectedSchoolId,
      selectSchool,
      clearSelectedSchool,
      isLoading,
      isAuthenticated: Boolean(mappedSession),
      signIn,
      signOut,
      error,
    }),
    [
      mappedSession,
      workspaceAccess,
      availableBranches,
      effectiveSelectedSchoolId,
      selectSchool,
      clearSelectedSchool,
      isLoading,
      signIn,
      signOut,
      error,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      <BranchDirectoryErrorBoundary
        resetKey={branchQueryKey}
        onError={handleBranchesError}
      >
        <BranchDirectorySubscription
          enabled={shouldQueryBranches}
          queryKey={branchQueryKey}
          onBranches={handleBranchesData}
        />
      </BranchDirectoryErrorBoundary>
      {children}
    </AuthContext.Provider>
  );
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
