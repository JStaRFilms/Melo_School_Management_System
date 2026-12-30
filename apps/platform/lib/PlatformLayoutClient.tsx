"use client";

import { useEffect, useState, type ReactNode } from "react";
import Image from "next/image";
import { useConvexConnectionState } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, CreditCard, KeyRound, Layers, LogOut, Menu, Plus, School, ShieldCheck } from "lucide-react";
import { ChangePasswordModal, MeloLoader } from "@school/shared";
import { ConnectionIndicator, ThemeToggle, useThemePreference, WorkspaceDialog, workspaceControlClass } from "@school/ui";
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
const shellFont = "font-[Manrope,system-ui,sans-serif]";

export function PlatformLayoutClient({ children, pageOwnsMain = false }: { children: ReactNode; pageOwnsMain?: boolean }) {
  const { session, signOut, isAuthenticated, isLoading, isPlatformAdmin } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [menuAt, setMenuAt] = useState<string>();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const configured = isConvexConfigured();
  const menuOpen = menuAt === pathname;
  const { preference, onChange } = useThemePreference(!configured || isLoading || (isAuthenticated && isPlatformAdmin));

  useEffect(() => {
    if (!configured || isLoading) return;
    if (!isAuthenticated) router.replace(`/sign-in?callbackUrl=${encodeURIComponent(pathname)}`);
    else if (!isPlatformAdmin) router.replace("/sign-in?error=unauthorized");
  }, [configured, isAuthenticated, isLoading, isPlatformAdmin, pathname, router]);

  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  async function handleSignOut() {
    await signOut();
    window.location.href = "/sign-in";
  }

  if (configured && isLoading) return <MeloLoader fullScreen message="Checking Platform access…" />;
  if (configured && (!isAuthenticated || !isPlatformAdmin)) {
    return <div className={`grid min-h-screen place-items-center bg-ui-bg text-ui-fg ${shellFont}`}>
      <p role="status">{isAuthenticated ? "This account does not have Platform access." : "Sign in to open Melo Platform."}</p>
    </div>;
  }

  const user = session?.user;
  const userLabel = user?.name || user?.email;
  const closeMenu = () => setMenuAt(undefined);
  const links = (inMenu: boolean) => destinations.map(({ href, label, icon: Icon }) => {
    const active = pathname === href || pathname.startsWith(`${href}/`);
    return <Link key={href} href={href} aria-current={active ? "page" : undefined} onClick={inMenu ? closeMenu : undefined}
      className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${active ? "border-ui-border bg-ui-surface-subtle text-ui-accent-fg" : "border-transparent text-ui-fg hover:bg-ui-surface-subtle"}`}>
      <Icon className="size-4 shrink-0" aria-hidden="true" />{label}
    </Link>;
  });
  const accountActions = <>
    <button className={workspaceControlClass} type="button" onClick={() => { closeMenu(); setPasswordOpen(true); }}><KeyRound className="size-4" aria-hidden="true" /> Change password</button>
    <button className={workspaceControlClass} type="button" onClick={handleSignOut}><LogOut className="size-4" aria-hidden="true" /> Sign out</button>
  </>;

  return <div className={`min-h-screen bg-ui-bg text-ui-fg ${shellFont}`}>
    <header className={`sticky top-0 z-40 border-b border-ui-border bg-ui-surface text-ui-fg ${shellFont}`}>
      <div className="mx-auto flex min-h-16 w-full max-w-[1440px] items-center justify-between gap-2 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <Image src="/melo-favicon.png" width={36} height={36} alt="" className="size-9 shrink-0 rounded-lg" />
          <div className="min-w-0"><p className="text-sm font-extrabold">Melo Platform</p><p className="text-xs font-semibold text-ui-fg-muted">Super Admin</p></div>
        </div>
        <nav className="hidden items-center gap-1 xl:flex" aria-label="Platform navigation">{links(false)}</nav>
        <div className="flex shrink-0 items-center gap-2">
          {configured && <PlatformConnection />}
          <div className="hidden items-center gap-2 xl:flex"><ThemeToggle preference={preference} onChange={onChange} /><StreamPrivacyToggle />{accountActions}</div>
          <button className={`${workspaceControlClass} shrink-0 xl:hidden`} type="button" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuAt(pathname)}><Menu className="size-4" aria-hidden="true" /> Platform menu</button>
        </div>
      </div>
    </header>
    {menuOpen && <div className={shellFont}><WorkspaceDialog dismissOnBackdrop title="Platform menu" description="Melo Platform · Super Admin" placement="right" onClose={closeMenu}>
      <nav className="grid gap-1" aria-label="Platform navigation">{links(true)}</nav>
      <Link href="/schools/create" className={`${workspaceControlClass} my-4`} onClick={closeMenu}><Plus className="size-4" aria-hidden="true" /> New school</Link>
      <section className="space-y-2 border-t border-ui-border pt-3" aria-label="Account">
        <p className="font-extrabold">Account</p><p className="text-sm text-ui-fg-muted [overflow-wrap:anywhere]">{userLabel ? <PlatformRedactable id="platform-account" kind={userLabel.includes("@") ? "email" : "name"} value={userLabel} /> : "Super Admin"}</p>
        <div className="flex flex-wrap gap-2"><ThemeToggle preference={preference} onChange={onChange} placement="above-start" /><StreamPrivacyToggle />{accountActions}</div>
      </section>
    </WorkspaceDialog></div>}
    {pageOwnsMain ? children : <main className="mx-auto w-full max-w-7xl px-4 py-6 pb-12 sm:px-8 sm:py-8 lg:px-12">{children}</main>}
    <div className="text-[var(--melo-forest)] [color-scheme:light]">
      <ChangePasswordModal isOpen={passwordOpen} onClose={() => setPasswordOpen(false)} onChangePassword={args => authClient.changePassword(args)} />
    </div>
  </div>;
}

function PlatformConnection() {
  return <ConnectionIndicator connected={useConvexConnectionState().isWebSocketConnected} />;
}
