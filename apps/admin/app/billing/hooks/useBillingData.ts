import { useQuery } from "convex/react";
import { useMemo } from "react";
import type { Id } from "@school/convex/_generated/dataModel";
import type { BillingDashboardData, DashboardFilters, ClassOption, SessionOption, TermOption, FeePlanApplicationDraft } from "../types";

export function useBillingData(
  filters: DashboardFilters,
  schoolId: Id<"schools"> | undefined,
  feePlanApplicationDraft: Pick<FeePlanApplicationDraft, "sessionId">,
  canLoadAcademicOptions: boolean,
  canManageFeePlans: boolean,
  classScoped = false,
  bulkApplicationOpen = false,
) {
  const trimmedSearch = filters.search.trim();
  const dashboardArgs = {
    schoolId,
    ...(classScoped ? { classPaymentsSeparate: true } : {}),
    omitDiagnosticRows: true,
    ...(filters.classId ? { classId: filters.classId as never } : {}),
    ...(filters.sessionId ? { sessionId: filters.sessionId as never } : {}),
    ...(filters.termId ? { termId: filters.termId as never } : {}),
    ...(filters.status ? { status: filters.status as never } : {}),
    ...(trimmedSearch ? { search: trimmedSearch } : {}),
  };

  const data = useQuery("functions/billing:getBillingDashboard" as never, schoolId ? dashboardArgs as never : "skip") as
    | BillingDashboardData
    | undefined;

  const classes = useQuery(
    "functions/academic/academicSetup:listClasses" as never,
    schoolId && canLoadAcademicOptions ? ({ schoolId } as never) : "skip",
  ) as ClassOption[] | undefined;

  const feePlanClasses = useQuery(
    "functions/billing:listFeePlanClassOptions" as never,
    schoolId && !canLoadAcademicOptions && canManageFeePlans ? ({ schoolId } as never) : "skip",
  ) as ClassOption[] | undefined;

  const sessions = useQuery(
    "functions/academic/academicSetup:listSessions" as never,
    schoolId && canLoadAcademicOptions && bulkApplicationOpen ? ({ schoolId } as never) : "skip",
  ) as SessionOption[] | undefined;

  const applicationTerms = useQuery(
    "functions/academic/academicSetup:listTermsBySession" as never,
    schoolId && canLoadAcademicOptions && bulkApplicationOpen && feePlanApplicationDraft.sessionId
      ? ({ schoolId, sessionId: feePlanApplicationDraft.sessionId } as never) : "skip"
  ) as TermOption[] | undefined;

  const availableClasses = classes ?? feePlanClasses;
  const classNameById = useMemo(
    () => new Map((availableClasses ?? []).map((classOption) => [classOption._id, classOption.name])),
    [availableClasses]
  );

  return {
    data,
    classes: availableClasses,
    sessions,
    applicationTerms,
    classNameById,
  };
}
