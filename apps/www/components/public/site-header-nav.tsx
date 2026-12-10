"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, ArrowUpRight, Menu, X } from "lucide-react";
import { siteNavigation } from "@/site";
import { cn } from "@/cn";
import invoiceStyles from "./invoice-story/invoice-story.module.css";

const headerLinks = siteNavigation.filter(({ href }) => href !== "/");

export function SiteHeaderNav() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (pathname === "/") {
    return (
      <header className={invoiceStyles.mast}>
        <div className={invoiceStyles.mastInner}>
          <Link href="/" aria-label="Melo home" className={invoiceStyles.wordmark}>
            <Image src="/melo-favicon.png" width={32} height={32} alt="" />
            Melo
          </Link>
          <nav aria-label="Main">
            <a href="#what-melo-does">Skip to what Melo does</a>
            <Link href="/contact" className={invoiceStyles.demo}>
              Request a demo <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </nav>
        </div>
      </header>
    );
  }

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-40 border-b border-ui-border bg-ui-bg/95 backdrop-blur-sm">
      <div className="mx-auto flex w-full max-w-content items-center justify-between gap-x-4 px-5 py-3 sm:px-8 sm:py-4 lg:px-12">
        <Link
          href="/"
          aria-label="Melo home"
          onClick={() => setMobileOpen(false)}
          className="inline-flex min-h-11 items-center gap-2.5 font-serif text-3xl leading-none text-ui-fg sm:text-4xl"
        >
          <span
            aria-hidden="true"
            className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--melo-forest)] font-sans text-sm font-bold text-[var(--melo-lime)]"
          >
            M
          </span>
          Melo
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-x-1 md:flex">
          {headerLinks.map(({ href, label }) => {
            const active = isActive(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full px-3.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-ui-surface-subtle font-semibold text-ui-accent-fg"
                    : "text-ui-fg-muted hover:bg-ui-surface-subtle/70 hover:text-ui-fg",
                )}
              >
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            href="/contact"
            onClick={() => setMobileOpen(false)}
            className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-ui-accent px-4 py-2.5 text-sm font-semibold text-ui-accent-contrast transition-colors hover:brightness-95 sm:px-5"
          >
            Request a demo
            <ArrowRight className="hidden h-4 w-4 sm:block" aria-hidden="true" />
          </Link>

          <button
            type="button"
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileOpen}
            aria-controls="mobile-site-nav"
            onClick={() => setMobileOpen((open) => !open)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-ui-border bg-ui-surface text-ui-fg transition-colors hover:bg-ui-surface-subtle md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          id="mobile-site-nav"
          aria-label="Mobile"
          className="border-t border-ui-border bg-ui-surface px-5 py-3 md:hidden"
        >
          <div className="flex flex-col gap-1">
            {siteNavigation.map(({ href, label }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "flex min-h-11 items-center justify-between rounded-xl px-3.5 text-sm font-medium transition-colors",
                    active
                      ? "bg-ui-surface-subtle font-semibold text-ui-accent-fg"
                      : "text-ui-fg hover:bg-ui-surface-subtle/70",
                  )}
                >
                  {label}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </header>
  );
}
