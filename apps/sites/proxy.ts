import { NextRequest, NextResponse } from "next/server";
import { safePath, safeQuery } from "./core/public";

export const SITES_SEARCH_HEADER = "x-sites-search";

export function proxy(request: NextRequest) {
  const denied = () =>
    new NextResponse(null, {
      status: 400,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  const path = request.nextUrl.pathname;
  const query = request.nextUrl.search;
  if (!safePath(path) || !safeQuery(query)) return denied();

  const headers = new Headers(request.headers);
  headers.delete(SITES_SEARCH_HEADER);
  if (query) headers.set(SITES_SEARCH_HEADER, query);
  return NextResponse.next({ request: { headers } });
}

// Keep health/marker, framework, APIs and technical metadata out of tenant routing.
export const config = {
  matcher: [
    "/((?!_next/|api/|\\.well-known/|robots\\.txt$|sitemap\\.xml$|manifest\\.webmanifest$|favicon\\.ico$|.*\\.[^/]+$).*)",
  ],
};
