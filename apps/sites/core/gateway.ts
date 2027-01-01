import "server-only";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../../packages/convex/_generated/api";
import { admitSite, hostname, routeForPath, safePath, type SiteResult } from "./public";
import { approvedIngressHost } from "./ingress";

const MAX_PUBLIC_ASSET_BYTES = 5_000_000;
const ASSET_CACHE_CONTROL = "private, no-store";

function config(): { url: string; siteUrl: string; secret: string } | null {
  const url = process.env.CONVEX_URL;
  const siteUrl = process.env.CONVEX_SITE_URL;
  const secret = process.env.SITES_GATEWAY_SECRET;
  if (!url || !siteUrl || !secret || secret.length < 32 || !/^https:\/\/[a-z0-9.-]+$/i.test(url) || !/^https:\/\/[a-z0-9.-]+$/i.test(siteUrl)) return null;
  return { url, siteUrl, secret };
}

export async function resolve(headers: Pick<Headers, "get">, routeId: string): Promise<SiteResult> {
  const host = hostname(headers);
  const c = config();
  if (!host || !approvedIngressHost(host) || !c) return { status: "unavailable" };
  try {
    const client = new ConvexHttpClient(c.url);
    const result = await client.action(api.functions.sites.public.resolvePublicSite, { hostname: host, routeId, gatewaySecret: c.secret });
    return admitSite(result, routeId, host);
  } catch {
    return { status: "unavailable" };
  }
}

export async function resolvePathForHost(host: string, path: string): Promise<SiteResult & { routeId?: string }> {
  const normalizedHost = hostname({ get: () => host });
  const c = config();
  if (!safePath(path) || !normalizedHost || !approvedIngressHost(normalizedHost) || !c) return { status: "unavailable" };
  try {
    const client = new ConvexHttpClient(c.url);
    const result = await client.action(api.functions.sites.public.resolvePublicPath, { hostname: normalizedHost, path, gatewaySecret: c.secret });
    if (result.status !== "available") return { status: "unavailable" };
    const routeId = routeForPath(path, result.site.rendererKey, result.site.rendererSchemaVersion);
    if (!routeId) return { status: "unavailable" };
    const admitted = admitSite(result, routeId, normalizedHost);
    return admitted.status === "available" ? { ...admitted, routeId } : admitted;
  } catch {
    return { status: "unavailable" };
  }
}

export async function resolvePath(headers: Pick<Headers, "get">, path: string): Promise<SiteResult & { routeId?: string }> {
  const host = hostname(headers);
  return host ? resolvePathForHost(host, path) : { status: "unavailable" };
}

export async function assetBytes(headers: Pick<Headers, "get">, id: string): Promise<Response> {
  const denied = () =>
    new Response(null, {
      status: 404,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  const host = hostname(headers);
  const c = config();
  if (!host || !approvedIngressHost(host) || !c || !/^[a-zA-Z0-9_-]{8,100}$/.test(id)) return denied();
  try {
    const upstream = await fetch(`${c.siteUrl}/sites/asset-bytes`, {
      method: "POST",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-Sites-Gateway-Secret": c.secret,
        "X-Sites-Hostname": host,
      },
      body: JSON.stringify({ assetId: id }),
      signal: AbortSignal.timeout(10000),
    });
    const hasContentLength = upstream.headers.has("content-length");
    const length = Number(upstream.headers.get("content-length"));
    const mime = upstream.headers.get("content-type");
    if (
      upstream.status !== 200 ||
      !mime ||
      !["image/png"].includes(mime) ||
      (hasContentLength && (!Number.isSafeInteger(length) || length < 0 || length > MAX_PUBLIC_ASSET_BYTES))
    ) {
      await upstream.body?.cancel();
      return denied();
    }
    if (!upstream.body) return denied();

    let size = 0;
    const limiter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > MAX_PUBLIC_ASSET_BYTES || (hasContentLength && size > length)) {
          controller.error(new Error("Asset exceeds maximum allowed size"));
          return;
        }
        controller.enqueue(chunk);
      },
      flush(controller) {
        if (hasContentLength && size !== length) {
          controller.error(new Error("Asset length mismatch"));
        }
      },
    });

    const responseHeaders: Record<string, string> = {
      "Content-Type": mime,
      "Cache-Control": ASSET_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    };
    if (hasContentLength) {
      responseHeaders["Content-Length"] = String(length);
    }

    return new Response(upstream.body.pipeThrough(limiter), {
      status: 200,
      headers: responseHeaders,
    });
  } catch {
    return denied();
  }
}
