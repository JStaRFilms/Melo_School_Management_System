"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ResetPasswordView } from "@school/shared";

function PortalResetPasswordContent() {
  const searchParams = useSearchParams();
  return (
    <ResetPasswordView
      workspaceLabel="Family Portal"
      token={searchParams.get("token")}
      errorCode={searchParams.get("error")}
      signInHref="/sign-in"
      forgotPasswordHref="/forgot-password"
    />
  );
}

export default function PortalResetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <PortalResetPasswordContent />
    </Suspense>
  );
}
