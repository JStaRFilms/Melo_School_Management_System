"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Mail, Network, Hash, Globe } from "lucide-react";
import { getAdminWorkspaceAccess, hasAdminRouteCapability, WORKSPACE_ROUTE_REGISTRY } from "@school/shared";
import { useAuth } from "@/AuthProvider";

const settingsLinks = [
  { id: "school-site", label: "School website", Icon: Globe },
  { id: "school-settings", label: "School profile and branding", Icon: Building2 },
  { id: "institutional-email", label: "Institutional email", Icon: Mail },
  { id: "group-defaults", label: "Group defaults", Icon: Network },
  { id: "admission-numbering", label: "Admission numbering", Icon: Hash },
];

export function SettingsNavigationTabs() {
  const pathname = usePathname();
  const currentPath = pathname?.replace(/\/$/, "");
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const links = settingsLinks.flatMap(({ id, label, Icon }) => {
    const route = WORKSPACE_ROUTE_REGISTRY.find(route => route.workspace === "admin" && route.id === id);
    if (!route || !hasAdminRouteCapability(route.path, workspaceAccess) ||
      getAdminWorkspaceAccess(route.path, workspaceAccess, Boolean(selectedSchoolId)).state !== "allowed") return [];
    return [{ href: route.path, label, Icon }];
  });
  if (!links.length) return null;

  return (
    <nav
      aria-label="Settings sub-navigation"
      className="flex items-center gap-1.5 overflow-x-auto border-b border-ui-border pb-2 custom-scrollbar"
    >
      {links.map(({ href, label, Icon }) => {
        const isActive = currentPath === href;
        return (
          <Link
            key={href}
            href={href}
            aria-current={isActive ? "page" : undefined}
            className={`inline-flex min-h-11 items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-colors shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${
              isActive
                ? "bg-ui-accent text-ui-accent-contrast shadow-xs"
                : "text-ui-fg-muted hover:text-ui-fg hover:bg-ui-surface-subtle"
            }`}
          >
            <Icon aria-hidden="true" className={`h-3.5 w-3.5 ${isActive ? "text-ui-accent-contrast" : "text-ui-fg-muted"}`} />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
