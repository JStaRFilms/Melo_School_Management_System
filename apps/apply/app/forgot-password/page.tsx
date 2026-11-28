"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ForgotPasswordView } from "@school/shared";

function getSafeReturnTo(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

function ApplyForgotPasswordContent() {
  const searchParams = useSearchParams();
  const returnTo = getSafeReturnTo(searchParams.get("returnTo"));
  return <ForgotPasswordView workspaceLabel="Admissions" signInHref={returnTo} />;
}

export default function ApplyForgotPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <ApplyForgotPasswordContent />
    </Suspense>
  );
}
