"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ResetPasswordView } from "@school/shared";

function TeacherResetPasswordContent() {
  const searchParams = useSearchParams();
  return (
    <ResetPasswordView
      workspaceLabel="Teacher"
      token={searchParams.get("token")}
      errorCode={searchParams.get("error")}
      signInHref="/sign-in"
      forgotPasswordHref="/forgot-password"
    />
  );
}

export default function TeacherResetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <TeacherResetPasswordContent />
    </Suspense>
  );
}
