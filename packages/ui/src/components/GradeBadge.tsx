interface GradeBadgeProps {
  letter: string | null;
  colors?: { background: string; foreground: string };
  className?: string;
}

export function GradeBadge({ letter, colors, className }: GradeBadgeProps) {
  const typography = className ?? "font-bold";
  if (!letter || !colors) return <span className={`${typography} text-ui-fg`}>{letter ?? "--"}</span>;
  return <span className={`inline-block rounded px-1.5 py-0.5 ${typography}`} style={{
    backgroundColor: colors.background,
    color: colors.foreground,
  }}>{letter}</span>;
}
