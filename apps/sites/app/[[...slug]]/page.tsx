import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, permanentRedirect } from "next/navigation";
import { resolvePath } from "./resolve";
import { hasRenderer, renderSite } from "../../core/registry";
import { legacyDemoFromHeaders, LegacyDemo } from "../../core/legacy";
import { canonicalRedirect, safePath, safeQuery } from "../../core/public";
import { deniedMetadata, jsonLd, seo } from "../../core/seo";
import { SITES_SEARCH_HEADER } from "../../proxy";

export const dynamic = "force-dynamic";

type SearchParamsRecord = Record<string, string | string[] | undefined>;
type Props = {
  params: Promise<{ slug?: string[] }>;
  searchParams?: Promise<SearchParamsRecord>;
};

const pathname = (slug?: string[]) => {
  const path = slug?.length ? `/${slug.join("/")}` : "/";
  return safePath(path) ? path : null;
};

function serializeSearchParams(record?: SearchParamsRecord): string {
  if (!record) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(record)) {
    if (Array.isArray(value)) {
      for (const item of value) search.append(key, item);
    } else if (value !== undefined) {
      search.set(key, value);
    }
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : "";
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const path = pathname((await params).slug);
  if (!path) return deniedMetadata;
  const requestHeaders = await headers();
  const result = await resolvePath(requestHeaders, path);
  if (result.status === "available" && result.routeId && !result.site.redirectToCanonical && hasRenderer(result.site)) {
    return seo(result.site, result.routeId);
  }
  const demo = path === "/" ? legacyDemoFromHeaders(requestHeaders) : null;
  return demo ? { title: demo.name, robots: { index: false, follow: false } } : deniedMetadata;
}

export default async function Page({ params, searchParams }: Props) {
  const path = pathname((await params).slug);
  if (!path) notFound();
  const requestHeaders = await headers();
  const result = await resolvePath(requestHeaders, path);
  if (result.status !== "available" || !result.routeId) {
    const demo = path === "/" ? legacyDemoFromHeaders(requestHeaders) : null;
    if (demo) return <LegacyDemo name={demo.name} />;
    notFound();
  }
  if (result.site.redirectToCanonical) {
    const rawQuery = requestHeaders.get(SITES_SEARCH_HEADER) ?? serializeSearchParams(searchParams ? await searchParams : undefined);
    if (!safeQuery(rawQuery)) notFound();
    const destination = canonicalRedirect(result.site, path, rawQuery);
    if (destination) permanentRedirect(destination);
    notFound();
  }
  if (!hasRenderer(result.site)) notFound();
  const structured = jsonLd(result.site, result.routeId);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structured }} />
      {renderSite(result.site, result.routeId)}
    </>
  );
}
