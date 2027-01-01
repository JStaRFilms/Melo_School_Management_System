"use client";

import { useEffect, useState, type ReactNode } from "react";
import Image from "next/image";
import { useConvexConnectionState } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, CreditCard, KeyRound, Layers, LogOut, Menu, Plus, School, ShieldCheck } from "lucide-react";
import { ChangePasswordModal, MeloLoader } from "@school/shared";
import { ConnectionIndicator, ThemeToggle, useThemePreference, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { authClient } from "@/auth-client";
import { isConvexConfigured } from "@/convex-runtime";
import { PlatformRedactable, StreamPrivacyToggle } from "@/StreamPrivacy";

const destinations = [
  { href: "/schools", label: "Schools", icon: School },
  { href: "/groups", label: "School groups", icon: Layers },
  { href: "/audit", label: "Audit", icon: ShieldCheck },
  { href: "/commercial", label: "Commercial", icon: CreditCard },
  { href: "/services", label: "Services", icon: Activity },
];
const shellFont = "font-[family-name:var(--melo-font-ui)]";

export function PlatformLayoutClient({ children, pageOwnsMain = false }: { children: ReactNode; pageOwnsMain?: boolean }) {
  const { session, signOut, isAuthenticated, isLoading, isPlatformAdmin } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [menu, setMenu] = useState<{ path: string; kind: "platform" | "account" }>();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const configured = isConvexConfigured();
  const openMenu = menu && menu.path === pathname ? menu.kind : undefined;
  const { preference, onChange } = useThemePreference(!configured || isLoading || (isAuthenticated && isPlatformAdmin));

  useEffect(() => {
    if (!configured || isLoading) return;
    if (!isAuthenticated) router.replace(`/sign-in?callbackUrl=${encodeURIComponent(pathname)}`);
    else if (!isPlatformAdmin) router.replace("/sign-in?error=unauthorized");
  }, [configured, isAuthenticated, isLoading, isPlatformAdmin, pathname, router]);

  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      window.location.href = "/sign-in";
    } finally {
      setSigningOut(false);
    }
  }

  if (configured && isLoading) return <MeloLoader fullScreen message="Checking Platform access…" />;
  if (configured && (!isAuthenticated || !isPlatformAdmin)) {
    return <div className={`grid min-h-screen place-items-center bg-ui-bg text-ui-fg ${shellFont}`}>
      <p role="status">{isAuthenticated ? "This account does not have Platform access." : "Sign in to open Melo Platform."}</p>
    </div>;
  }

  const userLabel = session?.user?.name || session?.user?.email;
  const closeMenu = () => { setMenu(undefined); setConfirmSignOut(false); };
  const links = (inMenu: boolean) => destinations.map(({ href, label, icon: Icon }) => {
    const active = pathname === href || pathname.startsWith(`${href}/`);
    return <Link key={href} href={href} aria-current={active ? "page" : undefined} onClick={inMenu ? closeMenu : undefined}
      className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${active ? "border-ui-border bg-[color:var(--melo-nav-selected)]" : inMenu ? "border-ui-border hover:bg-ui-surface-subtle" : "border-transparent hover:bg-ui-surface-subtle"}`}>
      {!inMenu && <Icon className="size-4 shrink-0" aria-hidden="true" />}{label}
    </Link>;
  });
  const accountActions = <>
    <button className={workspaceControlClass} type="button" onClick={() => { closeMenu(); setPasswordOpen(true); }}><KeyRound className="size-4" aria-hidden="true" /> Change password</button>
    <button className={workspaceControlClass} type="button" onClick={() => setConfirmSignOut(true)}><LogOut className="size-4" aria-hidden="true" /> Sign out</button>
  </>;

  return <div className={`min-h-screen bg-ui-bg text-ui-fg ${shellFont}`}>
    <header className={`sticky top-0 z-40 border-b border-ui-border bg-ui-surface text-ui-fg ${shellFont}`}>
      <a href="#platform-main" className={`sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-2 focus:z-50 ${workspaceControlClass}`}>Skip to content</a>
      <div className="mx-auto flex min-h-16 w-full max-w-[1440px] items-center justify-between gap-2 px-3 lg:min-h-[69px] lg:px-7">
        <div className="flex min-w-0 items-center gap-2.5">
          <Image src="/melo-favicon.png" width={36} height={36} alt="" className="size-8 shrink-0 rounded-full lg:size-9" />
          <div className="min-w-0"><p className="text-sm font-extrabold">Melo Platform</p><p className="text-xs font-semibold text-ui-fg-muted">Super Admin</p></div>
        </div>
        <nav className="hidden items-center gap-1 xl:flex" aria-label="Platform navigation">{links(false)}</nav>
        <div className="flex shrink-0 items-center gap-2">
          {configured && <PlatformConnection />}
          <div className="hidden items-center gap-2 xl:flex">
            <ThemeToggle preference={preference} onChange={onChange} label="Appearance" />
            <StreamPrivacyToggle />
            <button type="button" className={workspaceControlClass} aria-haspopup="dialog" aria-expanded={openMenu === "account"} onClick={() => setMenu({ path: pathname, kind: "account" })}>Account</button>
          </div>
          <button className={`${workspaceControlClass} shrink-0 xl:hidden`} type="button" aria-haspopup="dialog" aria-expanded={openMenu === "platform"} onClick={() => setMenu({ path: pathname, kind: "platform" })}><Menu className="size-4" aria-hidden="true" /> Platform menu</button>
        </div>
      </div>
    </header>
    {openMenu && <WorkspaceDialog dismissOnBackdrop title={confirmSignOut ? "Sign out" : openMenu === "platform" ? "Platform menu" : "Account"}
      description="Melo Platform · Super Admin" placement="right" closeDisabled={signingOut} onClose={closeMenu}>
      {confirmSignOut ? (
        <div className="grid gap-3">
          <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm">
            <p className="font-bold">End this Platform session?</p>
            <p className="mt-1 text-ui-fg-muted">You’ll need to sign in again to use Melo Platform.</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={workspaceControlClass} disabled={signingOut} onClick={() => setConfirmSignOut(false)}>Back</button>
            <button type="button" className={workspacePrimaryClass} disabled={signingOut} onClick={handleSignOut}>{signingOut ? "Signing out…" : "Sign out"}</button>
          </div>
        </div>
      ) : <div className="grid gap-3">
        {openMenu === "platform" && <WorkspacePanel title="Workspace" compact>
          <nav className="grid gap-2 px-3 pb-3" aria-label="Platform navigation">{links(true)}</nav>
        </WorkspacePanel>}
        <WorkspacePanel title={openMenu === "platform" ? "Account" : "Your account"} compact>
          <div className="grid gap-3 px-3 pb-3">
            <Link href="/schools/create" className={workspaceControlClass} onClick={closeMenu}><Plus className="size-4" aria-hidden="true" /> New school</Link>
            <p className="text-sm text-ui-fg-muted [overflow-wrap:anywhere]">
              {userLabel ? <PlatformRedactable id="platform-account" kind={userLabel.includes("@") ? "email" : "name"} value={userLabel} /> : "Super Admin"}
            </p>
            {openMenu === "platform" && <div className="flex flex-wrap gap-2">
              <ThemeToggle label="Change appearance" preference={preference} onChange={onChange} placement="above-start" />
              <StreamPrivacyToggle />
            </div>}
            <div className="flex flex-wrap gap-2">{accountActions}</div>
          </div>
        </WorkspacePanel>
      </div>}
    </WorkspaceDialog>}
    {pageOwnsMain ? children : <main id="platform-main" tabIndex={-1} className="platform-content scroll-mt-20">{children}</main>}
    <ChangePasswordModal tone="first-bell" isOpen={passwordOpen} onClose={() => setPasswordOpen(false)} onChangePassword={args => authClient.changePassword(args)} />
  </div>;
}

function PlatformConnection() {
  return <ConnectionIndicator connected={useConvexConnectionState().isWebSocketConnected} />;
}
