"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ResetPasswordView } from "@school/shared";

function getSafeAdmissionsReturnTo(raw: string | null): string | null {
  if (!raw || !/^\/s\/[a-z0-9-]+\/account$/i.test(raw.trim())) return null;
  return raw.trim();
}

function ApplyResetPasswordContent() {
  const searchParams = useSearchParams();
  const returnTo = getSafeAdmissionsReturnTo(searchParams.get("returnTo"));
  return (
    <ResetPasswordView
      workspaceLabel="Admissions"
      token={searchParams.get("token")}
      errorCode={searchParams.get("error")}
      signInHref={returnTo}
      forgotPasswordHref={
        returnTo
          ? `/forgot-password?returnTo=${encodeURIComponent(returnTo)}`
          : "/forgot-password"
      }
    />
  );
}

export default function ApplyResetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <ApplyResetPasswordContent />
    </Suspense>
  );
}
