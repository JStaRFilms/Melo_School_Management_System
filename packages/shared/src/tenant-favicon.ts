export const fallbackFavicon = "/melo-favicon.png";

export function tenantFaviconHref(branding: { logoUrl?: string | null; logoUpdatedAt?: number } | null): string {
  if (!branding?.logoUrl) return fallbackFavicon;
  const url = new URL(branding.logoUrl);
  if (branding.logoUpdatedAt !== undefined) url.searchParams.set("v", String(branding.logoUpdatedAt));
  return url.href;
}
