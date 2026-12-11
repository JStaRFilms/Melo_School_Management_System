import { ArrowRight, Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/cn";
import { getPhoneHref, getWhatsAppHref, siteBrand, siteNavigation } from "@/site";
import { MeloWordmark } from "../components/public/melo-wordmark";
import { SiteHeaderNav } from "../components/public/site-header-nav";

export { cn };

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-content px-5 sm:px-8 lg:px-12", className)}>{children}</div>;
}

export function ButtonLink({
  href,
  children,
  variant = "solid",
  className,
  size = "default",
}: {
  href: string;
  children: ReactNode;
  variant?: "solid" | "highlight" | "outline" | "outline-on-dark" | "ghost";
  className?: string;
  size?: "default" | "lg";
}) {
  const sizes = {
    default: "px-5 py-3 text-sm",
    lg: "px-8 py-4 text-base",
  };
  const variants = {
    solid: "bg-ui-accent text-ui-accent-contrast hover:brightness-95",
    highlight: "bg-[var(--melo-lime)] text-[var(--melo-forest)] hover:brightness-95",
    outline: "border border-ui-border bg-transparent text-ui-fg hover:bg-ui-surface-subtle",
    "outline-on-dark":
      "border border-[var(--melo-cream)]/30 bg-transparent text-[var(--melo-cream)] hover:border-[var(--melo-lime)] hover:bg-[var(--melo-pine)]/40",
    ghost: "text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg",
  };

  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-full font-semibold transition-colors",
        sizes[size],
        variants[variant],
        className,
      )}
    >
      {children}
      {(variant === "solid" || variant === "highlight") && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
    </Link>
  );
}

export function SectionLabel({
  children,
  tone = "default",
  className,
}: {
  children: ReactNode;
  tone?: "default" | "on-dark";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em]",
        tone === "on-dark" ? "text-[var(--melo-lime)]" : "text-ui-accent-fg",
        className,
      )}
    >
      <span
        className={cn("h-px w-5", tone === "on-dark" ? "bg-[var(--melo-lime)]" : "bg-ui-accent")}
        aria-hidden="true"
      />
      {children}
    </span>
  );
}

export function SiteHeader() {
  return <SiteHeaderNav />;
}

export function SiteFooter() {
  const phoneHref = getPhoneHref();
  const whatsappHref = getWhatsAppHref();

  return (
    <footer className="border-t border-ui-border bg-[var(--melo-forest)] text-[var(--melo-cream)] [font-family:Manrope,system-ui,sans-serif]">
      <Container className="py-14 sm:py-16">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.35fr_0.75fr_0.95fr_0.95fr]">
          {/* Brand */}
          <div className="space-y-4">
            <MeloWordmark />
            <p className="max-w-sm text-sm leading-relaxed text-[var(--melo-cream)]/80">
              Manage school fees, student records, attendance and report cards with Melo.
            </p>
          </div>

          {/* Navigation */}
          <nav aria-label="Footer">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--melo-lime)]">Navigate</p>
            <div className="mt-4 flex flex-col gap-2.5">
              {siteNavigation.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="text-sm text-[var(--melo-cream)]/80 transition-colors hover:text-[var(--melo-cream)] hover:underline"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </nav>

          {/* Contact */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--melo-lime)]">Contact</p>
            <div className="mt-4 flex flex-col gap-3">
              <a
                href={`mailto:${siteBrand.email}`}
                className="inline-flex items-center gap-2 text-sm text-[var(--melo-cream)]/80 transition-colors hover:text-[var(--melo-cream)] hover:underline"
              >
                <Mail className="h-4 w-4 shrink-0 text-[var(--melo-lime)]" aria-hidden="true" />
                <span>{siteBrand.email}</span>
              </a>
              <a
                href={phoneHref}
                className="inline-flex items-center gap-2 text-sm text-[var(--melo-cream)]/80 transition-colors hover:text-[var(--melo-cream)] hover:underline"
              >
                <Phone className="h-4 w-4 shrink-0 text-[var(--melo-lime)]" aria-hidden="true" />
                <span>{siteBrand.phone}</span>
              </a>
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-sm text-[var(--melo-cream)]/80 transition-colors hover:text-[var(--melo-cream)] hover:underline"
              >
                <MessageCircle className="h-4 w-4 shrink-0 text-[var(--melo-lime)]" aria-hidden="true" />
                <span>WhatsApp</span>
              </a>
              <span className="inline-flex items-center gap-2 text-sm text-[var(--melo-cream)]/80">
                <MapPin className="h-4 w-4 shrink-0 text-[var(--melo-lime)]" aria-hidden="true" />
                <span>{siteBrand.address}</span>
              </span>
            </div>
          </div>

          {/* Demo CTA */}
          <div className="space-y-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--melo-lime)]">Walkthrough</p>
            <p className="text-sm leading-relaxed text-[var(--melo-cream)]/80">
              See the school and parent views with your team.
            </p>
            <ButtonLink href="/contact" variant="highlight">
              Request a demo
            </ButtonLink>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-12 flex flex-col items-center justify-between gap-3 border-t border-[var(--melo-pine)]/60 pt-7 text-xs text-[var(--melo-cream)]/70 sm:flex-row">
          <p>© {new Date().getFullYear()} Melo. Built by J StaR Films Studios.</p>
          <p>Built in {siteBrand.address}</p>
        </div>
      </Container>
    </footer>
  );
}
