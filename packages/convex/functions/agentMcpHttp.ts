import { reportConvexError } from "@school/observability/convex";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { httpAction, internalMutation } from "../_generated/server";
import { activeMcpCredentialActor, agentMcpEnabled, auditMcp, limitMcpRequest, mcpSecretDigest, mcpTokenFormat } from "./agentControlCredentials";
import { availableMcpTools, isObject, toolDefinitions } from "./agentMcpTools";
import { executeChangeTool, isChangeTool } from "./agentMcpChangeSets";
import { isSchoolModuleEnabledForSchool } from "./foundation/moduleAccess";

const protocolVersion = "2025-03-26";
const supportedVersions = [protocolVersion, "2024-11-05"];
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const maxBytes = 64 * 1024;
type RpcId = string | number | null;

function reply(status: number, id: RpcId, code: number, message: string, extra?: Record<string, string>) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status, headers: { ...headers, ...extra } });
}

async function readJson(request: Request) {
  if (Number(request.headers.get("Content-Length")) > maxBytes) return { status: 413 as const };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 as const };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { status: 413 as const };
      }
      body += decoder.decode(value, { stream: true });
    }
    const value: unknown = JSON.parse(body + decoder.decode());
    return { status: 200 as const, value };
  } catch {
    return { status: 400 as const };
  } finally {
    reader.releaseLock();
  }
}

const mcpError = (code: number, message: string, status = 200) => ({ status, code, message });
type DispatchResult = ReturnType<typeof mcpError> & { retryAfter?: number } | { status: 202 } | { status: 200; resultJson: string };
const success = (data: object): DispatchResult => ({ status: 200, resultJson: JSON.stringify(data) });
const invalidParams = () => mcpError(-32602, "Invalid params.");

export const dispatchMcp = internalMutation({
  args: { secretDigest: v.string(), method: v.optional(v.string()), paramsJson: v.optional(v.string()), notification: v.boolean(),
    rejected: v.optional(v.union(v.literal("content_type"), v.literal("too_large"), v.literal("parse"), v.literal("protocol"))) },
  handler: async (ctx, { secretDigest, method, paramsJson, notification, rejected }): Promise<DispatchResult> => {
    if (!agentMcpEnabled()) return mcpError(-32600, "Not found.", 404);
    const credential = await ctx.db.query("agentMcpCredentials")
      .withIndex("by_secret_digest", (q) => q.eq("secretDigest", secretDigest)).unique();
    if (!credential) return mcpError(-32001, "Agent Control credential required.", 401);
    const now = Date.now();
    const actor = await activeMcpCredentialActor(ctx, credential, now);
    const deny = async (result: ReturnType<typeof mcpError>, summary: string): Promise<DispatchResult> => {
      await auditMcp(ctx, credential, "agent_mcp.request.denied", "denied", summary);
      return result;
    };
    if (!actor) return deny(mcpError(-32001, "Agent Control credential required.", 401), "Rejected an inactive Agent Control credential.");
    const limit = await limitMcpRequest(ctx, actor);
    if (!limit.ok) {
      await deny(mcpError(-32029, "Too many requests.", 429), "Rate limited an Agent Control request.");
      return { ...mcpError(-32029, "Too many requests.", 429), retryAfter: Math.max(1, Math.ceil(limit.retryAfter / 1000)) };
    }
    if (rejected || method === undefined) {
      const error = rejected === "content_type" ? mcpError(-32600, "Content-Type must be application/json.", 415)
        : rejected === "too_large" ? mcpError(-32600, "Request body exceeds 64 KiB.", 413)
        : rejected === "parse" ? mcpError(-32700, "Parse error.", 400)
        : rejected === "protocol" ? mcpError(-32600, "Unsupported MCP protocol version.", 400)
        : mcpError(-32600, "Invalid Request.", 400);
      return deny(error, "Rejected an invalid Agent Control request.");
    }
    if (notification) return { status: 202 };
    if (!["initialize", "ping", "tools/list", "tools/call"].includes(method))
      return deny(mcpError(-32601, "Method not found."), "Rejected an unknown Agent Control method.");
    const params: unknown = paramsJson === undefined ? {} : JSON.parse(paramsJson);
    if (!isObject(params)) return deny(invalidParams(), "Rejected invalid Agent Control parameters.");
    if (method === "initialize") {
      if (typeof params.protocolVersion !== "string" || !isObject(params.capabilities) || !isObject(params.clientInfo) ||
          typeof params.clientInfo.name !== "string" || typeof params.clientInfo.version !== "string")
        return deny(invalidParams(), "Rejected invalid Agent Control initialization parameters.");
      return success({ protocolVersion: supportedVersions.includes(params.protocolVersion) ? params.protocolVersion : protocolVersion,
        capabilities: { tools: { listChanged: false } }, serverInfo: { name: "melo-school-mcp", version: "1.0.0" } });
    }
    if (method === "ping") return success({});
    const billingEnabled = await isSchoolModuleEnabledForSchool(ctx, actor.schoolId, "billing");
    const available = availableMcpTools(credential.scopes, actor.effectiveCapabilities, billingEnabled);
    if (method === "tools/list") return success({ tools: toolDefinitions(available) });
    if (Object.keys(params).some((key) => !["name", "arguments", "_meta"].includes(key)) ||
        typeof params.name !== "string" || (params.arguments !== undefined && !isObject(params.arguments)) ||
        (params._meta !== undefined && !isObject(params._meta)))
      return deny(invalidParams(), "Rejected invalid Agent Control tool parameters.");
    const tool = available.find((name) => name === params.name);
    if (!tool) return deny(mcpError(-32602, "Tool unavailable."), "Denied access to an Agent Control tool.");
    let execution;
    try {
      const args = isObject(params.arguments) ? params.arguments : {};
      execution = isChangeTool(tool) ? await executeChangeTool(ctx, credential._id, tool, args, now)
        : await ctx.runQuery(internal.functions.agentMcpTools.executeMcpRead, {
          schoolId: actor.schoolId, branchId: credential.branchId, executionMode: credential.executionMode,
          scopes: credential.scopes, effectiveCapabilities: actor.effectiveCapabilities, tool, argsJson: JSON.stringify(args), now,
        });
    } catch {
      await auditMcp(ctx, credential, `agent_mcp.tool.${tool}`, "failed", "An Agent Control tool could not complete.");
      return mcpError(-32603, "Internal error.", 500);
    }
    if (!execution.ok) {
      if ("code" in execution && execution.code) {
        await auditMcp(ctx, credential, `agent_mcp.tool.${tool}`, "denied", "Blocked an Agent Control change set submission.");
        return success({ content: [{ type: "text", text: execution.message }], structuredContent: { code: execution.code }, isError: true });
      }
      return deny(mcpError(-32602, execution.message), "Rejected Agent Control tool arguments or targets.");
    }
    if (credential.lastUsedAt === undefined || credential.lastUsedAt + 60_000 <= now)
      await ctx.db.patch(credential._id, { lastUsedAt: now });
    await auditMcp(ctx, credential, `agent_mcp.tool.${tool}`, "success", tool === "submit_change_set"
      ? "Submitted or retrieved an existing Agent Control change set." : "Ran a read-only Agent Control tool.");
    const result: unknown = JSON.parse(execution.dataJson);
    return success({ content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false });
  },
});

async function reportMcpFailure() {
  const safeMessage = "Agent Control HTTP request failed";
  await reportConvexError(new Error(safeMessage), {
    surface: "agent_mcp", functionName: "handleAgentMcpHttp", statusCode: 500, safeMessage, handled: true,
  });
}

export const handleAgentMcpHttp = httpAction(async (ctx, request) => {
  if (!agentMcpEnabled()) return reply(404, null, -32600, "Not found.");
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== new URL(request.url).origin) return reply(403, null, -32600, "Origin not allowed.");
  if (request.method !== "POST") return reply(405, null, -32600, "Only POST is supported.", { Allow: "POST" });
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  const authenticate = { "WWW-Authenticate": "Bearer" };
  if (!token || !mcpTokenFormat.test(token)) return reply(401, null, -32001, "Agent Control credential required.", authenticate);
  const protocol = request.headers.get("MCP-Protocol-Version");
  const contentType = request.headers.get("Content-Type") ?? "";
  const body = /^application\/json(?:\s*;|$)/i.test(contentType) ? await readJson(request) : { status: 415 as const };
  const rejected = body.status === 415 ? "content_type" : body.status === 413 ? "too_large" : body.status === 400 ? "parse"
    : protocol !== null && !supportedVersions.includes(protocol) ? "protocol" : undefined;
  const envelope = body.status === 200 && isObject(body.value) ? body.value : null;
  const requestId = envelope?.id;
  const validId = requestId === null || typeof requestId === "string" || (typeof requestId === "number" && Number.isFinite(requestId));
  const id = validId ? requestId : null;
  const notification = envelope !== null && !Object.hasOwn(envelope, "id");
  const method = envelope?.jsonrpc === "2.0" && typeof envelope.method === "string" && (notification || validId)
    ? envelope.method : undefined;
  try {
    const response = await ctx.runMutation(internal.functions.agentMcpHttp.dispatchMcp, {
      secretDigest: await mcpSecretDigest(token), method, notification, rejected, paramsJson: JSON.stringify(envelope?.params),
    });
    if ("code" in response) {
      if (response.status === 500) await reportMcpFailure();
      const extra = response.status === 401 ? authenticate : response.retryAfter !== undefined ? { "Retry-After": String(response.retryAfter) } : undefined;
      return reply(response.status, id, response.code, response.message, extra);
    }
    if (response.status === 202) return new Response(null, { status: 202, headers });
    return new Response(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":${response.resultJson}}`, {
      headers: { ...headers, "Content-Type": "application/json" },
    });
  } catch {
    await reportMcpFailure();
    return reply(500, id, -32603, "Internal error.");
  }
});
