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
  const dashboardArgs = {
    schoolId,
    ...(classScoped ? { classPaymentsSeparate: true } : {}),
    omitDiagnosticRows: true,
    classId: filters.classId ? (filters.classId as never) : (null as never),
    sessionId: filters.sessionId ? (filters.sessionId as never) : (null as never),
    termId: filters.termId ? (filters.termId as never) : (null as never),
    status: filters.status ? (filters.status as never) : (null as never),
    search: filters.search.trim() ? filters.search.trim() : undefined,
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
