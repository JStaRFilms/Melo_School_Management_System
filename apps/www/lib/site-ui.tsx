import { siteBrand, siteNavigation } from "@/site";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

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
  variant?: "solid" | "outline" | "ghost";
  className?: string;
  size?: "default" | "lg";
}) {
  const sizes = {
    default: "px-5 py-3 text-sm",
    lg: "px-8 py-4 text-base",
  };
  const variants = {
    solid: "bg-ui-accent text-ui-accent-contrast hover:brightness-90",
    outline: "border border-ui-border text-ui-fg hover:bg-ui-surface-subtle",
    ghost: "text-ui-fg-muted hover:text-ui-fg",
  };

  return (
    <Link href={href} className={cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-full font-semibold transition-colors", sizes[size], variants[variant], className)}>
      {children}
      {variant === "solid" && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
    </Link>
  );
}

// Keep the legacy name for callers on pages outside the payment story.
export { ButtonLink as GoldButton };

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-ui-accent-fg">
      <span className="h-px w-5 bg-ui-accent" aria-hidden="true" />
      {children}
    </span>
  );
}

export function SiteHeader() {
  return (
    <header className="border-b border-ui-border">
      <Container className="flex items-center justify-between gap-x-4 py-3 sm:py-4">
        <Link href="/" aria-label="Melo home" className="inline-flex min-h-11 items-center gap-2 font-serif text-4xl leading-none">
          <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-lg bg-ui-highlight font-sans text-sm font-bold text-[var(--melo-forest)]">M</span>
          Melo
        </Link>
        <nav aria-label="Main" className="hidden gap-x-6 text-sm font-medium text-ui-fg-muted sm:flex">
          {siteNavigation.filter(({ href }) => href === "/features" || href === "/pricing").map(({ href, label }) => (
            <Link key={href} href={href} className="inline-flex min-h-11 items-center hover:text-ui-fg hover:underline">{label}</Link>
          ))}
        </nav>
        <ButtonLink href="/contact" className="whitespace-nowrap max-sm:px-3 max-sm:[&>svg]:hidden">Request a demo</ButtonLink>
      </Container>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-ui-border bg-ui-surface-subtle text-ui-fg-muted">
      <Container className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4 py-7 text-sm">
        <p>© {new Date().getFullYear()} Melo · {siteBrand.address}</p>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
          {siteNavigation.map(({ href, label }) => (
            <Link key={href} href={href} className="hover:text-ui-fg hover:underline">{label}</Link>
          ))}
          <a href={`mailto:${siteBrand.email}`} className="hover:text-ui-fg hover:underline">Email Melo</a>
        </nav>
      </Container>
    </footer>
  );
}
