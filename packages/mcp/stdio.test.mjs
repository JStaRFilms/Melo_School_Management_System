import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { test } from "node:test";
import { bridge, readConfig } from "./stdio.mjs";

const token = `melo_mcp_${"a".repeat(64)}`;
const url = "https://example.test/api/v2/mcp";
const config = readConfig({ MELO_MCP_URL: url, MELO_MCP_TOKEN: token });

/** @param {string[]} lines @param {typeof fetch} request */
async function run(lines, request) {
  let stdout = "";
  let stderr = "";
  await bridge(config, {
    input: Readable.from(lines.map((line) => `${line}\n`)), request,
    output: new Writable({ write(chunk, _, done) { stdout += String(chunk); done(); } }),
    errors: new Writable({ write(chunk, _, done) { stderr += String(chunk); done(); } }),
  });
  return { messages: stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)), stderr };
}

/** @param {string} method @param {number} [id] */
const rpc = (method, id) => JSON.stringify({ jsonrpc: "2.0", method, id });

test("forwards requests and negotiates the HTTP version; notifications write nothing", async () => {
  const lines = [rpc("initialize", 1), rpc("notifications/initialized"), rpc("ping", 2)];
  let call = 0;
  const output = await run(lines, async (resource, options) => {
    const index = call++;
    assert.equal(String(resource), url);
    assert.equal(options?.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.body, lines[index]);
    const headers = new Headers(options.headers);
    assert.equal(headers.get("authorization"), `Bearer ${token}`);
    assert.equal(headers.get("content-type"), "application/json");
    assert.equal(headers.get("mcp-protocol-version"), index ? "2025-03-26" : null);
    if (index === 1) return new Response(null, { status: 202 });
    return Response.json({ jsonrpc: "2.0", id: index === 0 ? 1 : 2, result: index === 0 ? { protocolVersion: "2025-03-26" } : {} });
  });
  assert.equal(call, 3);
  assert.deepEqual(output.messages.map(({ id }) => id), [1, 2]);
  assert.equal(output.stderr, "");
});

test("maps HTTP and network errors without logging secrets or writing notification errors to stdout", async () => {
  let call = 0;
  const output = await run([rpc("ping", 1), rpc("ping", 2), rpc("ping")], async () => {
    if (call++ === 0) return new Response("Not authenticated", { status: 401 });
    if (call === 2) return Response.json({ jsonrpc: "2.0", id: 2, error: { code: -32029, message: "Too many requests." } }, { status: 429 });
    throw new Error(token);
  });
  assert.deepEqual(output.messages.map(({ id, error }) => [id, error.code]), [[1, -32001], [2, -32029]]);
  assert.match(output.stderr, /Could not reach/);
  assert.ok(!output.stderr.includes(token));
});

test("requires both settings and rejects malformed credentials and insecure endpoints", () => {
  assert.throws(() => readConfig({ MELO_MCP_URL: url }), /Set MELO_MCP_URL and MELO_MCP_TOKEN/);
  assert.throws(() => readConfig({ MELO_MCP_URL: url, MELO_MCP_TOKEN: "wrong" }), /not an Agent Control credential/);
  assert.throws(() => readConfig({ MELO_MCP_URL: "http://example.test", MELO_MCP_TOKEN: token }), /HTTPS/);
});
