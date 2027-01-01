import { useId, useState } from "react";
import { WorkspaceDialog, WorkspacePanel, WorkspaceTabStrip, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { Notice, Time } from "./shared";

export type IssuedToken = { token: string; expiresAt: number };
const clients = [
  { value: "takomi", label: "Takomi Code" },
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "Codex" },
  { value: "stdio", label: "Stdio fallback" },
] as const;

function agentEndpoint() {
  const site = process.env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim();
  const cloud = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
  if (!site && !cloud) return null;
  try {
    const url = new URL(site || cloud || "");
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    if (!site) {
      if (!url.hostname.endsWith(".convex.cloud")) return null;
      url.hostname = url.hostname.replace(/\.convex\.cloud$/, ".convex.site");
    }
    return new URL("/api/v2/mcp", url).href;
  } catch { return null; }
}

export function TokenSetup({ issued, onClose }: { issued: IssuedToken; onClose: () => void }) {
  const [client, setClient] = useState<(typeof clients)[number]["value"]>("takomi");
  const [copyStatus, setCopyStatus] = useState("");
  const id = useId();
  const endpoint = agentEndpoint();
  const example = endpoint ?? "https://<deployment>.convex.site/api/v2/mcp";
  const recipes = {
    takomi: {
      instructions: "In MCP Servers, add a Streamable HTTP server named melo. Use the client’s secret settings for the Authorization header. If your version can’t set the header, use Stdio fallback.",
      config: `Transport: Streamable HTTP\nURL: ${example}\nAuthorization: Bearer <token from your secret store>`,
    },
    claude: {
      instructions: "Set MELO_MCP_URL and MELO_MCP_TOKEN in Claude Code’s launch environment. Add this to your project’s .mcp.json. Keep the token itself out of the file.",
      config: '{\n  "mcpServers": {\n    "melo": {\n      "type": "http",\n      "url": "${MELO_MCP_URL}",\n      "headers": { "Authorization": "Bearer ${MELO_MCP_TOKEN}" }\n    }\n  }\n}',
    },
    codex: {
      instructions: "Set MELO_MCP_TOKEN in Codex’s launch environment. Add this entry to your Codex configuration.",
      config: `[mcp_servers.melo]\nurl = ${JSON.stringify(example)}\nbearer_token_env_var = "MELO_MCP_TOKEN"`,
    },
    stdio: {
      instructions: "Use the local melo-mcp bridge with Node 20 or later. Give the client both environment variables and pass them through to the bridge. Use the absolute path to the script in your checkout.",
      config: `Command: node\nArgument: /absolute/path/to/packages/mcp/stdio.mjs\nMELO_MCP_URL=${example}\nMELO_MCP_TOKEN=<token from your secret store>`,
    },
  };

  async function copy(value: string, label: "Token" | "Endpoint") {
    try { await navigator.clipboard.writeText(value); setCopyStatus(`${label} copied.`); }
    catch { setCopyStatus("Couldn’t copy automatically. You can select and copy the text instead."); }
  }

  return <WorkspaceDialog placement="right" wide scrollBody title="Set up your agent" onClose={onClose}>
    <div className="space-y-4">
      <Notice warning>
        <h3 className="font-extrabold">Shown once — store it safely</h3>
        <p>Copy this token into your secret store before closing. Don’t put it in chat or shared settings.</p>
        <input aria-label="Agent token" className={`${workspaceInputClass} font-mono`} value={issued.token} readOnly autoComplete="off" spellCheck={false} />
        <button type="button" className={workspaceControlClass} onClick={() => void copy(issued.token, "Token")}>Copy token</button>
      </Notice>
      <p className="text-xs text-ui-fg-muted">Expires <Time value={issued.expiresAt} /></p>
      <WorkspacePanel title="Streamable HTTP endpoint" compact>
        <div className="space-y-2 px-4 pb-4">
          {endpoint ? <>
            <code className="block break-all rounded-lg border border-ui-border bg-ui-surface-subtle p-2 text-xs">{endpoint}</code>
            <button type="button" className={workspaceControlClass} onClick={() => void copy(endpoint, "Endpoint")}>Copy endpoint</button>
          </> : <p className="text-sm text-ui-fg-muted">The connection address isn’t configured here. Ask your platform administrator for your school’s Agent Control endpoint.</p>}
        </div>
      </WorkspacePanel>
      {copyStatus && <p role="status" className="text-sm">{copyStatus}</p>}
      <section aria-label="Quick setup" className="space-y-2">
        <h3 className="font-extrabold">Quick setup</h3>
        <WorkspaceTabStrip id={id} label="Client setup" tabs={clients} active={client} onSelect={setClient} fill />
        {clients.map(({ value, label }) => <div key={value} id={`${id}-${value}-panel`} aria-labelledby={`${id}-${value}`} role="tabpanel" tabIndex={0} hidden={client !== value}>
          <h4 className="text-sm font-bold">{label}</h4>
          <p className="my-2 text-sm">{recipes[value].instructions}</p>
          <pre className="whitespace-pre-wrap break-words rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-xs">{recipes[value].config}</pre>
        </div>)}
      </section>
      <div className="flex justify-end border-t border-ui-border pt-3">
        <button type="button" className={workspacePrimaryClass} onClick={onClose}>Done</button>
      </div>
    </div>
  </WorkspaceDialog>;
}
