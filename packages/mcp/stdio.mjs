#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** @param {NodeJS.ProcessEnv} env */
export function readConfig(env) {
  const { MELO_MCP_URL, MELO_MCP_TOKEN } = env;
  if (!MELO_MCP_URL || !MELO_MCP_TOKEN) throw new Error("Set MELO_MCP_URL and MELO_MCP_TOKEN.");
  if (!/^melo_mcp_[0-9a-f]{64}$/.test(MELO_MCP_TOKEN)) throw new Error("MELO_MCP_TOKEN is not an Agent Control credential.");
  let url;
  try { url = new URL(MELO_MCP_URL); } catch { throw new Error("MELO_MCP_URL must be a valid HTTPS URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
    throw new Error("MELO_MCP_URL must be an HTTPS URL without user info, a query or a fragment.");
  return { url, token: MELO_MCP_TOKEN };
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {ReturnType<typeof readConfig>} config
 * @param {{ input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, errors?: NodeJS.WritableStream, request?: typeof fetch }} [io]
 */
export async function bridge({ url, token }, { input = process.stdin, output = process.stdout, errors = process.stderr, request = fetch } = {}) {
  /** @param {object} result */
  const write = (result) => output.write(`${JSON.stringify(result)}\n`);
  /** @param {unknown} id @param {number} code @param {string} message */
  const fail = (id, code, message) => write({ jsonrpc: "2.0", id, error: { code, message } });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let protocol;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      /** @type {unknown} */ let message;
      try { message = JSON.parse(line); } catch { fail(null, -32700, "Parse error."); continue; }
      if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
        fail(null, -32600, "Invalid Request.");
        continue;
      }
      const notification = !Object.hasOwn(message, "id");
      const id = message.id ?? null;
      if (id !== null && typeof id !== "string" && !(typeof id === "number" && Number.isFinite(id))) {
        fail(null, -32600, "Invalid Request.");
        continue;
      }
      try {
        const response = await request(url, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000), body: line,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
            ...(protocol && { "MCP-Protocol-Version": protocol }) },
        });
        if (notification) {
          if (response.status !== 202) errors.write(`Agent Control notification returned HTTP ${response.status}.\n`);
          await response.body?.cancel();
          continue;
        }
        /** @type {unknown} */
        const envelope = await response.json().catch(() => null);
        if (isObject(envelope) && envelope.jsonrpc === "2.0" && envelope.id === id &&
            (response.ok ? Object.hasOwn(envelope, "result") !== Object.hasOwn(envelope, "error") : isObject(envelope.error))) {
          if (message.method === "initialize" && isObject(envelope.result) &&
              (envelope.result.protocolVersion === "2025-03-26" || envelope.result.protocolVersion === "2024-11-05"))
            protocol = envelope.result.protocolVersion;
          write(envelope);
        } else {
          const code = response.status === 401 ? -32001 : response.status === 429 ? -32029 : -32603;
          fail(id, code, response.ok ? "Invalid Agent Control response." : `Agent Control returned HTTP ${response.status}.`);
        }
      } catch {
        errors.write("Could not reach the Agent Control endpoint.\n");
        if (!notification) fail(id, -32603, "Agent Control request failed.");
      }
    }
  } finally {
    lines.close();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let config;
  try { config = readConfig(process.env); } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Invalid Agent Control configuration."}\n`);
    process.exitCode = 1;
  }
  if (config) {
    try { await bridge(config); } catch {
      process.stderr.write("The Agent Control stdio bridge stopped unexpectedly.\n");
      process.exitCode = 1;
    }
  }
}
