import { NextResponse } from "next/server";
import { resolvePath } from "../../core/gateway";
import { applyDestination, safeQuery } from "../../core/public";

export const dynamic = "force-dynamic";

const NO_STORE_NOINDEX = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export async function GET(request: Request) {
  const denied = () => new NextResponse(null, { status: 400, headers: NO_STORE_NOINDEX });
  const query = new URL(request.url).search;
  if (!safeQuery(query)) return denied();

  const result = await resolvePath(request.headers, "/");
  if (result.status !== "available") {
    return new NextResponse(null, { status: 404, headers: NO_STORE_NOINDEX });
  }
  const target = applyDestination(result.site);
  return target
    ? NextResponse.redirect(target, { status: 307, headers: NO_STORE_NOINDEX })
    : denied();
}
