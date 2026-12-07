export const fallbackFavicon = "/melo-favicon.png";

export function tenantFaviconHref(branding: { logoUrl?: string | null; logoUpdatedAt?: number } | null): string {
  if (!branding?.logoUrl) return fallbackFavicon;
  try {
    const url = new URL(branding.logoUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return fallbackFavicon;
    if (branding.logoUpdatedAt !== undefined) url.searchParams.set("v", String(branding.logoUpdatedAt));
    return url.href;
  } catch {
    return fallbackFavicon;
  }
}

export const faviconBranchCookie = "melo-favicon-branch";
export const faviconStudentHeader = "x-melo-favicon-student";

export function faviconBranchForSession(hint: string | undefined, sessionId: string | undefined) {
  const match = /^([a-zA-Z0-9_-]{1,128})\.([a-z0-9]{1,64})$/.exec(hint ?? "");
  return match && match[1] === sessionId ? match[2] : undefined;
}

export function persistFaviconBranch(sessionId: string | undefined, schoolId: string | null) {
  const hint = sessionId && schoolId ? `${sessionId}.${schoolId}` : "";
  const value = faviconBranchForSession(hint, sessionId) ? hint : "";
  document.cookie = `${faviconBranchCookie}=${value}; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}${value ? "" : "; Max-Age=0"}`;
}

export function syncTenantFavicon(target: Document, href: string) {
  const links = Array.from(target.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]'));
  const icon = links.find(link => link.rel === "icon") ?? target.createElement("link");
  icon.rel = "icon";
  if (icon.getAttribute("href") !== href) {
    icon.removeAttribute("sizes");
    icon.removeAttribute("type");
    icon.href = href;
  }
  if (!icon.isConnected) target.head.appendChild(icon);
  links.filter(link => link !== icon).forEach(link => link.remove());
}
