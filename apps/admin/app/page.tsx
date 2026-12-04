"use client";

import { redirect } from "next/navigation";
import { useAdminLandingRoute } from "@/useAdminLandingRoute";
import { isConvexConfigured } from "@/convex-runtime";
import { AuthoritativeForbiddenView, MeloLoader } from "@school/shared";

export default function HomePage() {
  const { isAuthenticated, isLoading, destination, selectedSchoolId, clearSelectedSchool } = useAdminLandingRoute();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen w-full">
        <MeloLoader message="Preparing your admin workspace..." />
      </div>
    );
  }

  if (!isConvexConfigured()) {
    redirect("/admin/dashboard");
  }

  if (!isAuthenticated) {
    redirect("/sign-in");
  }

  if (!destination && selectedSchoolId) {
    return <AuthoritativeForbiddenView
      moduleTitle="Admin workspace"
      state="forbidden"
      message="You cannot open this workspace in the selected branch."
      returnLabel="Return to default branch"
      onReturnToDashboard={clearSelectedSchool}
    />;
  }

  redirect(destination ?? "/sign-in?error=unauthorized");
}
