"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ResetPasswordView } from "@school/shared";

function ApplyResetPasswordContent() {
  const searchParams = useSearchParams();
  return (
    <ResetPasswordView
      workspaceLabel="Admissions"
      token={searchParams.get("token")}
      errorCode={searchParams.get("error")}
      signInHref="/"
      forgotPasswordHref="/forgot-password"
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
