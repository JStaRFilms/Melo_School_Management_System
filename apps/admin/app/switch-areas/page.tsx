"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
/**
 * Legacy bookmarks resolve through the same landing route as sign-in.
 * Area switching lives inline in the shared navbar.
 */
export default function AdminSwitchAreasPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/");
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="text-slate-400" style={{ fontSize: 13 }}>Redirecting...</div>
    </div>
  );
}
