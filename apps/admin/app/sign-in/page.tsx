"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAdminLandingRoute } from "@/useAdminLandingRoute";
import { AUTH_ERROR_MESSAGES } from "@school/auth";
import { appToast } from "@school/shared/toast";

function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [expectedSessionId, setExpectedSessionId] = useState<string | null>(null);
  const {
    authSessionId, workspaceAccess, signIn, isLoading, isAuthenticated, error, destination,
    selectedSchoolId, clearSelectedSchool,
  } = useAdminLandingRoute(searchParams.get("callbackUrl"), expectedSessionId);
  // Convex's auth status can still describe the previous session during a switch.
  const attemptVerified = Boolean(expectedSessionId && authSessionId === expectedSessionId &&
    isAuthenticated && workspaceAccess?.authSessionId === expectedSessionId);
  const attemptSettled = attemptVerified && !isLoading;
  const canReturnToDefault = attemptSettled && !destination && Boolean(selectedSchoolId);
  const waitingForLanding = Boolean(expectedSessionId) && !canReturnToDefault;
  const errorParam = searchParams.get("error");

  useEffect(() => {
    if (!expectedSessionId || attemptSettled) return;
    const timeout = window.setTimeout(() => {
      setExpectedSessionId(null);
      setLocalError(AUTH_ERROR_MESSAGES.retry);
    }, 15_000);
    return () => window.clearTimeout(timeout);
  }, [expectedSessionId, attemptSettled]);

  useEffect(() => {
    if (!attemptSettled) return;
    if (destination) {
      router.replace(destination);
    } else if (!canReturnToDefault) {
      setExpectedSessionId(null);
      setLocalError(workspaceAccess?.state === "reconciliation_required"
        ? "We couldn’t verify your school access. Ask your school administrator to review your account."
        : AUTH_ERROR_MESSAGES.unauthorizedArea);
    }
  }, [attemptSettled, destination, canReturnToDefault, router, workspaceAccess?.state]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setExpectedSessionId(null);

    if (!email || !password) {
      setLocalError(AUTH_ERROR_MESSAGES.missingCredentials);
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signIn(email, password);
      if (result.success) {
        setExpectedSessionId(result.sessionId);
        return;
      }

      setLocalError(result.error ?? AUTH_ERROR_MESSAGES.retry);
    } finally {
      setIsSubmitting(false);
    }
  };

  const displayError =
    localError ??
    error ??
    (errorParam === "unauthorized"
      ? AUTH_ERROR_MESSAGES.unauthorizedArea
      : null);

  useEffect(() => {
    if (!displayError) {
      return;
    }

    appToast.error("Unable to sign in", {
      id: "admin-sign-in-error",
      description: displayError,
    });
  }, [displayError]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="bg-white rounded-lg shadow-sm border border-slate-200 p-6">
          {/* Header */}
          <div className="text-center mb-6">
            <div className="w-10 h-10 bg-slate-900 rounded-md flex items-center justify-center text-white font-bold text-sm mx-auto mb-3">
              OS
            </div>
            <h1 className="text-xl font-bold text-slate-900">Admin Sign In</h1>
            <p className="text-sm text-slate-500 mt-1">
              Sign in to access admin controls
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="email"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Email
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@school.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                disabled={isSubmitting || waitingForLanding}
                autoComplete="email"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="password"
                  className="block text-sm font-medium text-slate-700"
                >
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                disabled={isSubmitting || waitingForLanding}
                autoComplete="current-password"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting || waitingForLanding}
              className="w-full py-2 px-4 bg-slate-900 text-white rounded-md text-sm font-medium hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isSubmitting || waitingForLanding ? "Signing in..." : "Sign In"}
            </button>
          </form>
          {canReturnToDefault && (
            <p className="mt-4 text-sm">
              You cannot open this workspace in the selected branch.{" "}
              <button type="button" className="underline" onClick={clearSelectedSchool}>
                Return to default branch
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function SignInFallback() {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="bg-white rounded-lg shadow-sm border border-slate-200 p-6">
          <div className="text-center">
            <h1 className="text-xl font-bold text-slate-900">Admin Sign In</h1>
            <p className="mt-2 text-sm text-slate-500">Loading sign-in form...</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={<SignInFallback />}>
      <SignInForm />
    </Suspense>
  );
}
