import "server-only";
import { cache } from "react";
import { resolvePathForHost } from "../../core/gateway";
import { approvedIngressHost } from "../../core/ingress";
import { hostname, safePath } from "../../core/public";

// Only the RSC route imports this module. Proxy and endpoints use the uncached
// gateway. String keys share metadata/Page work despite separate Headers objects.
const resolveForRender = cache(resolvePathForHost);

export async function resolvePath(headers: Pick<Headers,"get">, path: string) {
  const host = hostname(headers);
  if (!safePath(path) || !host || !approvedIngressHost(host)) return {status:"unavailable"} as const;
  return resolveForRender(host,path);
}
