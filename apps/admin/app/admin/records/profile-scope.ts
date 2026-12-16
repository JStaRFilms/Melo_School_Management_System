export function reportReturnHref(value: string | null) {
  return value?.startsWith("/assessments/report-cards?") && !/[\\\s\p{Cc}]/u.test(value) ? value : null;
}
