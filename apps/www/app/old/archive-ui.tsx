"use client";

import { siteBrand, siteNavigation } from "@/site";
import { ArrowRight,Mail,MapPin,Phone } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/* ─── Utilities ─── */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/* ─── Container ─── */
export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-content px-5 sm:px-8 lg:px-12", className)}>{children}</div>;
}

/* ─── Button Link ─── */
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
  const base =
    "inline-flex items-center justify-center gap-2 font-medium transition-all duration-300 cursor-pointer";

  const sizes = {
    default: "px-6 py-3 text-sm rounded-full",
    lg: "px-8 py-4 text-base rounded-full",
  };

  const variants = {
    solid:
      "bg-archive-ink text-white hover:bg-archive-ash shadow-soft hover:shadow-lift hover:-translate-y-px active:translate-y-0",
    outline:
      "border border-archive-border bg-transparent text-archive-stone hover:border-archive-stone hover:bg-archive-stone hover:text-white",
    ghost:
      "bg-transparent text-archive-muted hover:text-archive-stone hover:bg-stone-100",
  };

  return (
    <Link href={href} className={cn(base, sizes[size], variants[variant], className)}>
      {children}
      {variant === "solid" && <ArrowRight className="h-4 w-4" />}
    </Link>
  );
}

/* ─── Gold Button ─── */
export function GoldButton({
  href,
  children,
  className,
  size = "default",
}: {
  href: string;
  children: ReactNode;
  className?: string;
  size?: "default" | "lg";
}) {
  const sizes = {
    default: "px-6 py-3 text-sm",
    lg: "px-8 py-4 text-base",
  };

  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-full font-medium transition-all duration-300 cursor-pointer",
        "bg-archive-gold text-white hover:bg-amber-600 shadow-archive-glow hover:shadow-[0_0_64px_rgba(202,138,4,0.25)] hover:-translate-y-px active:translate-y-0",
        sizes[size],
        className,
      )}
    >
      {children}
      <ArrowRight className="h-4 w-4" />
    </Link>
  );
}

/* ─── Section Label ─── */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-archive-gold">
      <span className="inline-block h-px w-6 bg-archive-gold" />
      {children}
    </span>
  );
}

/* ─── Site Header ─── */
import { motion,useMotionValueEvent,useScroll } from "framer-motion";
import { CreditCard,Home,Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { AnimatedDock } from "./ui/animated-dock";

export function SiteHeader() {
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [canAutoHide, setCanAutoHide] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 640px)");
    const syncAutoHide = () => {
      setCanAutoHide(query.matches);
      if (!query.matches) {
        setHidden(false);
      }
    };

    syncAutoHide();
    query.addEventListener("change", syncAutoHide);

    return () => query.removeEventListener("change", syncAutoHide);
  }, []);

  useMotionValueEvent(scrollY, "change", (latest) => {
    const previous = scrollY.getPrevious() ?? 0;
    setScrolled(latest > 20);

    if (!canAutoHide) {
      setHidden(false);
      return;
    }

    if (latest > previous && latest > 150) {
      setHidden(true);
    } else {
      setHidden(false);
    }
  });

  const dockItems = [
    {
      link: "/",
      label: "Current homepage",
      Icon: <Home size={22} className="text-white drop-shadow-md" />,
    },
    {
      link: "/features",
      label: "Features",
      Icon: <Zap size={22} className="text-white drop-shadow-md" />,
    },
    {
      link: "/pricing",
      label: "Pricing",
      Icon: <CreditCard size={22} className="text-white drop-shadow-md" />,
    },
    {
      link: "/contact",
      label: "Contact",
      Icon: <Mail size={22} className="text-white drop-shadow-md" />,
    }
  ];

  return (
    <motion.header
      variants={{
        visible: { y: 0, opacity: 1 },
        hidden: { y: 120, opacity: 0 }
      }}
      animate={hidden ? "hidden" : "visible"}
      transition={{ duration: 0.35, ease: "easeInOut" }}
      className={cn(
        "fixed left-0 right-0 z-50 transition-all duration-300 px-4 pointer-events-none flex justify-center",
        "bottom-4 sm:bottom-auto",
        scrolled ? "sm:top-6" : "sm:top-10"
      )}
    >
      <div className="flex justify-center items-center relative w-full max-w-7xl pointer-events-auto">
        <div className="absolute left-0 sm:left-4 top-1/2 -translate-y-1/2 hidden md:flex items-center justify-center p-2 group hover:scale-105 transition-transform duration-300">
          <Link href="/">
            <div className="flex bg-white text-archive-ink h-10 w-10 items-center justify-center rounded-full text-base font-bold shadow-lg border border-archive-border/20">
              M
            </div>
          </Link>
        </div>

        <AnimatedDock items={dockItems} className="sm:mx-auto" />

        <div className="absolute right-0 sm:right-4 top-1/2 -translate-y-1/2 hidden md:flex items-center gap-2 pr-1">
          <Link
            href="/contact"
            className="flex items-center justify-center h-12 px-6 rounded-full bg-archive-gold text-white text-sm font-medium hover:bg-amber-600 transition-colors shadow-[0_0_20px_rgba(202,138,4,0.15)] hover:shadow-[0_0_25px_rgba(202,138,4,0.3)]"
          >
            Demo
          </Link>
        </div>
      </div>
    </motion.header>
  );
}

/* ─── Site Footer ─── */
export function SiteFooter() {
  return (
    <footer className="border-t border-archive-border bg-archive-ink text-white">
      <Container className="py-16 sm:py-20">
        <div className="grid gap-12 lg:grid-cols-[1.3fr_0.7fr_0.7fr_0.8fr]">
          {/* Brand */}
          <div className="space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-archive-gold text-white text-sm font-bold">
                M
              </div>
              <span className="font-serif text-2xl">Melo</span>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-stone-400">
              An earlier look at Melo’s school management software.
            </p>
          </div>

          {/* Nav */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Navigate</p>
            <div className="mt-5 flex flex-col gap-3">
              {siteNavigation.filter(({ href }) => href !== "/result-week").map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="text-sm text-stone-400 transition-colors duration-200 hover:text-white cursor-pointer"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>

          {/* Contact */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Contact</p>
            <div className="mt-5 flex flex-col gap-3">
              <a href={`mailto:${siteBrand.email}`} className="flex items-center gap-2 text-sm text-stone-400 transition-colors duration-200 hover:text-white cursor-pointer">
                <Mail className="h-3.5 w-3.5" />
                {siteBrand.email}
              </a>
              <a href={`tel:${siteBrand.phone.replace(/\s+/g, "")}`} className="flex items-center gap-2 text-sm text-stone-400 transition-colors duration-200 hover:text-white cursor-pointer">
                <Phone className="h-3.5 w-3.5" />
                {siteBrand.phone}
              </a>
              <span className="flex items-center gap-2 text-sm text-stone-400">
                <MapPin className="h-3.5 w-3.5" />
                {siteBrand.address}
              </span>
            </div>
          </div>

          {/* CTA */}
          <div className="space-y-4">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Ready?</p>
            <p className="text-sm text-stone-400">See how Melo works today.</p>
            <GoldButton href="/contact">Book a demo</GoldButton>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-16 flex flex-col items-center justify-between gap-4 border-t border-stone-800 pt-8 text-xs text-stone-500 sm:flex-row">
          <p>© {new Date().getFullYear()} Melo. Built by J StaR Films Studios.</p>
          <p>Built in Abuja, Nigeria 🇳🇬</p>
        </div>
      </Container>
    </footer>
  );
}
