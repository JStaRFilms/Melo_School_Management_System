"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, CheckCircle2, KeyRound, Mail, ShieldAlert } from "lucide-react";

export type PasswordResetWorkspaceLabel =
  | "Teacher"
  | "Family Portal"
  | "Admin"
  | "Platform"
  | "Admissions";

export interface ForgotPasswordViewProps {
  workspaceLabel: PasswordResetWorkspaceLabel;
  signInHref?: string | null;
  resetReturnTo?: string | null;
}

export function ForgotPasswordView({
  workspaceLabel,
  signInHref = "/sign-in",
  resetReturnTo,
}: ForgotPasswordViewProps) {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) {
      setError("Enter your email address.");
      return;
    }
    if (trimmed.endsWith(".local")) {
      setError(
        "School-issued .local login IDs do not have an email inbox. Ask your school administrator to reset this password.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const redirectUrl = new URL("/reset-password", window.location.origin);
      if (
        resetReturnTo &&
        resetReturnTo.startsWith("/") &&
        !resetReturnTo.startsWith("//") &&
        !resetReturnTo.includes("\\")
      ) {
        redirectUrl.searchParams.set("returnTo", resetReturnTo);
      }
      const response = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, redirectTo: redirectUrl.toString() }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(payload?.message || "Could not send a password reset email right now.");
      }
      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not send a password reset email right now.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
        <div className="space-y-1.5 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Mail className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-bold text-slate-950">Reset your password</h1>
          <p className="text-sm text-slate-500">
            Enter your {workspaceLabel} email and we&apos;ll send a reset link.
          </p>
        </div>

        {submitted ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs leading-relaxed text-emerald-900 flex gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" />
              <div>
                If an account exists for <span className="font-semibold">{email.trim()}</span>, a password reset link is on its way. Check your inbox and spam folder.
              </div>
            </div>
            {signInHref ? (
              <a
                href={signInHref}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition"
              >
                Back to sign in
              </a>
            ) : (
              <p className="text-center text-xs text-slate-500">
                Return to your school&apos;s {workspaceLabel.toLowerCase()} link to sign in.
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
              >
                {error}
              </div>
            )}
            <div>
              <label htmlFor="forgot-email" className="block text-xs font-semibold text-slate-700 mb-1">
                Email address
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                disabled={submitting}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-950 disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
            >
              {submitting ? "Sending reset link…" : "Send reset link"}
            </button>

            {signInHref && (
              <a
                href={signInHref}
                className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-950 transition"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </a>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

export interface ResetPasswordViewProps {
  workspaceLabel: PasswordResetWorkspaceLabel;
  token: string | null;
  errorCode?: string | null;
  signInHref?: string | null;
  forgotPasswordHref?: string;
}

export function ResetPasswordView({
  workspaceLabel,
  token,
  errorCode,
  signInHref = "/sign-in",
  forgotPasswordHref = "/forgot-password",
}: ResetPasswordViewProps) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm rounded-2xl border border-emerald-200 bg-white p-6 text-center shadow-sm space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-950">Password updated</h1>
            <p className="text-sm text-slate-600">
              Your Melo password has been reset.{" "}
              {signInHref
                ? `Sign in to continue to ${workspaceLabel}.`
                : `Return to your school's ${workspaceLabel.toLowerCase()} page to sign in.`}
            </p>
          </div>
          {signInHref && (
            <a
              href={signInHref}
              className="flex w-full items-center justify-center rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition"
            >
              Sign in
            </a>
          )}
        </div>
      </div>
    );
  }

  if (!token || errorCode === "INVALID_TOKEN") {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-700">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-950">Reset link expired or invalid</h1>
            <p className="text-sm text-slate-600">
              This password reset link is no longer valid. Request a fresh link to continue.
            </p>
          </div>
          <a
            href={forgotPasswordHref}
            className="flex w-full items-center justify-center rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition"
          >
            Request a new reset link
          </a>
        </div>
      </div>
    );
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError("Use at least 8 characters for your new password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword, token }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(payload?.message || "This reset link may have expired. Request a new one.");
      }
      setDone(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not reset your password. Request a new link and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
        <div className="space-y-1.5 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <KeyRound className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-bold text-slate-950">Choose a new password</h1>
          <p className="text-sm text-slate-500">
            Enter a new password for your Melo account.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 space-y-2"
            >
              <p>{error}</p>
              <a
                href={forgotPasswordHref}
                className="inline-block font-semibold underline hover:text-rose-950"
              >
                Request a new reset link
              </a>
            </div>
          )}
          <div>
            <label htmlFor="reset-new-password" className="block text-xs font-semibold text-slate-700 mb-1">
              New password
            </label>
            <input
              id="reset-new-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              disabled={submitting}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-950 disabled:opacity-50"
            />
          </div>
          <div>
            <label htmlFor="reset-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1">
              Confirm new password
            </label>
            <input
              id="reset-confirm-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              disabled={submitting}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-950 disabled:opacity-50"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
          >
            {submitting ? "Updating password…" : "Update password"}
          </button>
        </form>
      </div>
    </div>
  );
}
