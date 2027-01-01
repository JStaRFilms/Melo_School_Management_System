import { getToken } from "@/auth-server";
import { encodeSiteUploadMetadata, readSiteUploadMetadata } from "@school/shared/site-upload-metadata";

export const runtime = "nodejs";
const kinds = new Set(["logo", "favicon", "hero", "gallery", "staff", "facility", "social_share"]);
const types = new Set(["image/png", "image/jpeg"]);
const MAX_UPLOAD_BYTES = 5_000_000;
const denied = (status: number) => Response.json({ error: "Upload unavailable" }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const token = await getToken();
  if (!token) return denied(401);
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site") return denied(403);
  const site = process.env.CONVEX_SITE_URL;
  if (!site || !/^https:\/\/[^/?#]+$/.test(site)) return denied(503);
  const schoolId = request.headers.get("x-site-school") ?? "";
  const kind = request.headers.get("x-site-kind") ?? "";
  const metadata = readSiteUploadMetadata(request.headers);
  const type = request.headers.get("content-type") ?? "";
  const length = Number(request.headers.get("content-length"));
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(schoolId) || !kinds.has(kind) || !types.has(type) || !metadata || !Number.isSafeInteger(length) || length < 12 || length > MAX_UPLOAD_BYTES) return denied(400);
  if (!request.body) return denied(400);
  let streamedBytes = 0;
  const boundedBody = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        streamedBytes += chunk.byteLength;
        if (streamedBytes > length || streamedBytes > MAX_UPLOAD_BYTES) {
          controller.error(new Error("Upload byte limit exceeded"));
          return;
        }
        controller.enqueue(chunk);
      },
      flush(controller) {
        if (streamedBytes !== length) {
          controller.error(new Error("Upload byte length mismatch"));
        }
      },
    }),
  );
  try {
    const encoded = encodeSiteUploadMetadata(metadata.fileName, metadata.altText);
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": type,
        "Content-Length": String(length),
        "X-Site-School": schoolId,
        "X-Site-Kind": kind,
        ...encoded,
        "X-Site-Decorative": request.headers.get("x-site-decorative") === "true" ? "true" : "false",
      },
      body: boundedBody,
      duplex: "half",
    };
    const upstream = await fetch(`${site}/sites/asset-upload`, init);
    if (!upstream.ok) return denied(upstream.status >= 500 ? 502 : upstream.status);
    const result: unknown = await upstream.json();
    if (!result || typeof result !== "object" || !("assetId" in result) || typeof result.assetId !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(result.assetId)) return denied(502);
    return Response.json({ assetId: result.assetId }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch { return denied(502); }
}
