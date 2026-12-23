import "server-only";
import { cache } from "react";
import { resolvePathForHost } from "../../core/gateway";
import { approvedIngressHost } from "../../core/ingress";
import { hostname, safePath, type SiteResult } from "../../core/public";

type ResolvedPathResult = SiteResult & { routeId?: string };

// Per-request React.cache deduplicates generateMetadata + Page work despite separate Headers objects,
// while checking publication eligibility fresh on every request.
const resolveForRender = cache(resolvePathForHost);

export async function resolvePath(headers: Pick<Headers, "get">, path: string): Promise<ResolvedPathResult> {
  const host = hostname(headers);
  if (!safePath(path) || !host || !approvedIngressHost(host)) return { status: "unavailable" } as const;
  return resolveForRender(host, path);
}
