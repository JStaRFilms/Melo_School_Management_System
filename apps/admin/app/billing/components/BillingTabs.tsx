import { Banknote, BookOpen, ClipboardCheck, ClipboardList, FileText, HandCoins, Layers, Settings2 } from "lucide-react";

export type BillingTab = "overview" | "invoices" | "payments" | "plans" | "settings" | "approvals" | "my-requests" | "sponsors" | "guide";

const tabs = [
  { id: "overview", label: "Overview", icon: ClipboardList },
  { id: "invoices", label: "Invoices", icon: FileText },
  { id: "payments", label: "Payments", icon: Banknote },
  { id: "sponsors", label: "Sponsor payments", icon: HandCoins },
  { id: "approvals", label: "Approvals", icon: ClipboardCheck },
  { id: "my-requests", label: "My requests", icon: ClipboardList },
  { id: "plans", label: "Fee plans", icon: Layers },
  { id: "guide", label: "Billing guide", icon: BookOpen },
  { id: "settings", label: "Settings", icon: Settings2 },
] as const;

export function BillingTabs({ activeTab, onTabChange, showSettings, showApprovals, showOwnRequests, showSponsors, showGuide, classScoped = false }: {
  activeTab: BillingTab; onTabChange: (tab: BillingTab) => void; showSettings: boolean; showApprovals: boolean; showOwnRequests: boolean; showSponsors: boolean; showGuide?: boolean; classScoped?: boolean;
}) {
  return <nav aria-label="Billing views" className="flex min-w-0 items-center gap-0.5 overflow-x-auto border-b border-ui-border">
    {tabs.filter(tab => classScoped ? tab.id === "invoices" || tab.id === "payments" : (showGuide || tab.id !== "guide") && (showSettings || tab.id !== "settings") && (showApprovals || tab.id !== "approvals") && (showOwnRequests || tab.id !== "my-requests") && (showSponsors || tab.id !== "sponsors")).map(({ id, label, icon: Icon }) => <button
      key={id} type="button" aria-current={activeTab === id ? "page" : undefined} onClick={() => onTabChange(id)}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2 text-xs font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg min-[721px]:px-3 ${activeTab === id ? "border-ui-accent-fg text-ui-accent-fg" : "border-transparent text-ui-fg-muted hover:bg-ui-surface-subtle"}`}>
      <Icon aria-hidden="true" className="hidden size-3.5 min-[721px]:block" />{label}
    </button>)}
  </nav>;
}
