import type { ReactNode } from "react";

export interface PageHeaderProps {
  eyebrow?: ReactNode;
  tone?: "default" | "first-bell";
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  eyebrow,
  tone = "default",
  title,
  description,
  actions,
  className = "",
}: PageHeaderProps) {
  const firstBell = tone === "first-bell";
  return (
    <header
      className={[
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="min-w-0 space-y-1">
        {eyebrow ? (
          <p className={`text-xs text-ui-fg-muted ${firstBell ? "flex flex-wrap items-center gap-1.5 font-[750]" : "font-medium"}`}>
            {eyebrow}
          </p>
        ) : null}
        <h1 className={firstBell ? "text-[31px] font-extrabold leading-[1.04] tracking-[-.056em] min-[721px]:text-[42px]" : "font-sans text-2xl font-semibold tracking-tight text-ui-fg sm:text-3xl"}>
          {title}
        </h1>
        {description ? (
          <p className={firstBell ? "text-xs font-[650] text-ui-fg-muted min-[721px]:text-[13px]" : "max-w-3xl text-sm leading-relaxed text-ui-fg-muted sm:text-base"}>{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      ) : null}
    </header>
  );
}
