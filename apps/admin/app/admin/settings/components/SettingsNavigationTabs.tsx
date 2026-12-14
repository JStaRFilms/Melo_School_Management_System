"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Mail, Network, Hash, Globe } from "lucide-react";

interface SettingsNavTab {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SETTINGS_TABS: SettingsNavTab[] = [
  { label: "School site", href: "/admin/settings/site", icon: Globe },
  {
    label: "School Profile & Branding",
    href: "/admin/settings",
    icon: Building2,
  },
  {
    label: "Institutional Email",
    href: "/admin/settings/email-domains",
    icon: Mail,
  },
  {
    label: "Group Defaults",
    href: "/admin/settings/group-defaults",
    icon: Network,
  },
  {
    label: "Admission Numbering",
    href: "/admin/settings/admission-numbering",
    icon: Hash,
  },
];

export function SettingsNavigationTabs() {
  const pathname = usePathname();
  const currentPath = pathname ?? "";

  return (
    <nav
      aria-label="Settings sub-navigation"
      className="flex items-center gap-1.5 overflow-x-auto border-b border-ui-border pb-2 custom-scrollbar"
    >
      {SETTINGS_TABS.map((tab) => {
        const isActive =
          tab.href === "/admin/settings"
            ? currentPath === "/admin/settings"
            : currentPath.startsWith(tab.href);
        const Icon = tab.icon;

        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`inline-flex min-h-11 items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-colors shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${
              isActive
                ? "bg-ui-accent text-ui-accent-contrast shadow-xs"
                : "text-ui-fg-muted hover:text-ui-fg hover:bg-ui-surface-subtle"
            }`}
          >
            <Icon className={`h-3.5 w-3.5 ${isActive ? "text-ui-accent-contrast" : "text-ui-fg-muted"}`} />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
