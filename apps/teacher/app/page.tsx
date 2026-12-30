"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { useContext } from "react";
import { useAuth } from "@/lib/AuthProvider";
import { isConvexConfigured } from "@/lib/convex-runtime";
import { TeacherRouteAccessContext } from "@/lib/TeacherRouteAccessContext";
import { MeloLoader } from "@school/shared";
import { PageHeader, WorkspacePanel, useThemePreference, workspaceContentClass, workspaceControlClass } from "@school/ui";

const teacherTools = [
  {
    title: "Score entry",
    description: "Enter scores for assigned classes and subjects",
    href: "/assessments/exams/entry",
    action: "Open score entry",
  },
  {
    title: "Report card workbench",
    description: "Review remarks, attendance, and traits for assigned classes",
    href: "/assessments/report-card-workbench",
    action: "Open workbench",
  },
  {
    title: "Report cards",
    description: "Preview student report cards",
    href: "/assessments/report-cards",
    action: "Open report cards",
  },
  {
    title: "Lesson plans",
    description: "Plan lessons and teaching materials",
    href: "/planning/lesson-plans",
    action: "Open plans",
  },
  {
    title: "Knowledge library",
    description: "Browse school curriculum and teaching resources",
    href: "/planning/library",
    action: "Open library",
  },
  {
    title: "Subject enrollment",
    description: "Manage student subject selections",
    href: "/enrollment/subjects",
    action: "Open enrollment",
  },
];

export default function HomePage() {
  const { isAuthenticated, isLoading, session, workspaceAccess } = useAuth();
  const canOpenRoute = useContext(TeacherRouteAccessContext);

  useThemePreference(isLoading);
  if (isLoading) return <MeloLoader fullScreen message="Preparing your teacher workspace…" />;

  if (!isConvexConfigured) {
    redirect("/planning");
  }

  if (!isAuthenticated) {
    redirect("/sign-in");
  }

  const userName = session?.user?.name?.trim() || "Teacher";
  const schoolName = workspaceAccess?.state === "ready"
    ? workspaceAccess.branch.name
    : "your school";
  const availableTools = teacherTools.filter(({ href }) => canOpenRoute(href));

  return (
    <div className={`${workspaceContentClass} mx-auto max-w-4xl`}>
      <PageHeader tone="first-bell" eyebrow="Teacher home" title={userName} description={schoolName} />
      <WorkspacePanel compact headingTone="hero" eyebrow="Available in your workspace" title="Teacher tools">
        {availableTools.length ? (
          <ul className="divide-y divide-ui-border px-3.5">
            {availableTools.map(({ href, title, description, action }) => (
              <li key={href} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 py-2">
                <div>
                  <h3 className="text-[13px] font-extrabold leading-snug text-ui-fg">{title}</h3>
                  <p className="mt-0.5 text-xs leading-snug text-ui-fg-muted">{description}</p>
                </div>
                <Link href={href} className={workspaceControlClass}>
                  <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
                  {action}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-3.5 text-sm text-ui-fg-muted">No teacher tools are available with your current access.</p>
        )}
      </WorkspacePanel>
    </div>
  );
}
