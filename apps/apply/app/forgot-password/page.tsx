"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ForgotPasswordView } from "@school/shared";

function getSafeAdmissionsReturnTo(raw: string | null): string | null {
  if (!raw || !/^\/s\/[a-z0-9-]+\/account$/i.test(raw.trim())) return null;
  return raw.trim();
}

function ApplyForgotPasswordContent() {
  const searchParams = useSearchParams();
  const returnTo = getSafeAdmissionsReturnTo(searchParams.get("returnTo"));
  return (
    <ForgotPasswordView
      workspaceLabel="Admissions"
      signInHref={returnTo}
      resetReturnTo={returnTo}
    />
  );
}

export default function ApplyForgotPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <ApplyForgotPasswordContent />
    </Suspense>
  );
}
