"use client";

import { redirect } from "next/navigation";
import { useAdminLandingRoute } from "@/useAdminLandingRoute";
import { isConvexConfigured } from "@/convex-runtime";
import { MeloLoader } from "@school/shared";

export default function HomePage() {
  const { isAuthenticated, isLoading, destination } = useAdminLandingRoute();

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

  redirect(destination ?? "/sign-in?error=unauthorized");
}
