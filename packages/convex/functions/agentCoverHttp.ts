import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import type { CoverCall } from "./agentCover";
import { coverAgentEnabled, coverSecretDigest } from "./agentCoverCredentials";

const MAX_BODY_BYTES = 2_048;
const tokenFormat = /^melo_cover_[0-9a-f]{64}$/;
const invalid = { kind: "invalid" } as const;

async function readCall(request: Request): Promise<CoverCall> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return invalid;
  const reader = request.body?.getReader();
  if (!reader) return invalid;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return invalid;
      }
      body += decoder.decode(value, { stream: true });
    }
    const data: unknown = JSON.parse(body + decoder.decode());
    if (!data || typeof data !== "object" || Array.isArray(data)) return invalid;
    if (!("kind" in data) || (data.kind !== "preview" && data.kind !== "propose") ||
        !("slotId" in data) || typeof data.slotId !== "string" || data.slotId.length > 128 ||
        !("coverTeacherId" in data) || typeof data.coverTeacherId !== "string" || data.coverTeacherId.length > 128 ||
        !("expectedSlotVersion" in data) || typeof data.expectedSlotVersion !== "number") return invalid;
    const fields = { slotId: data.slotId, coverTeacherId: data.coverTeacherId, expectedSlotVersion: data.expectedSlotVersion };
    const fieldCount = Object.keys(data).length;
    if (data.kind === "preview" && fieldCount === 4) return { kind: "preview", ...fields };
    if (data.kind === "propose" && fieldCount === 5 && "idempotencyKey" in data && typeof data.idempotencyKey === "string") {
      return { kind: "propose", ...fields, idempotencyKey: data.idempotencyKey };
    }
    return invalid;
  } catch {
    return invalid;
  } finally {
    reader.releaseLock();
  }
}

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const response = (status: number, error: string) => Response.json({ error }, { status, headers });

export const handleAgentCoverHttp = httpAction(async (ctx, request) => {
  if (!coverAgentEnabled()) return response(404, "Not found.");
  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!tokenFormat.test(token)) return response(401, "Class Cover credential required.");
  const result = await ctx.runMutation(internal.functions.agentCover.handleCoverCall, {
    secretDigest: await coverSecretDigest(token), call: await readCall(request),
  });
  switch (result.status) {
    case "disabled": return response(404, "Not found.");
    case "unauthorized": return response(401, "Class Cover credential required.");
    case "invalid": return response(400, "Invalid Class Cover request.");
    case "limited": return Response.json({ error: "Too many requests. Try again in a minute." }, { status: 429, headers: { ...headers, "Retry-After": "60" } });
    case "conflict": return Response.json({ error: "The cover request could not be accepted. Review the current timetable and request key.",
      conflictSlotIds: result.conflictSlotIds ?? [] }, { status: 409, headers });
    case "preview": return Response.json(result, { status: 200, headers });
    case "proposal": return Response.json(result, { status: result.replayed ? 200 : 201, headers });
  }
});
