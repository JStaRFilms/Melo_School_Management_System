"use client";

import { useParams } from "next/navigation";
import type { Id } from "@school/convex/_generated/dataModel";
import { SiteOperations } from "../../SiteOperations";

export default function SchoolSiteOperationsPage() {
  const schoolId = useParams().schoolId as Id<"schools">;
  return <SiteOperations key={schoolId} schoolId={schoolId} />;
}
