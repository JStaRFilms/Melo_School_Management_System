interface GradeBadgeProps {
  letter: string | null;
  colors?: { background: string; foreground: string };
}

export function GradeBadge({ letter, colors }: GradeBadgeProps) {
  if (!letter || !colors) return <span className="font-bold text-ui-fg">{letter ?? "--"}</span>;
  return <span className="inline-block rounded px-1.5 py-0.5 font-bold" style={{
    backgroundColor: colors.background,
    color: colors.foreground,
  }}>{letter}</span>;
}
