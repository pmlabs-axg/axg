import { apiBase } from "./base";

export interface McpToolServer {
  id: number;
  name: string;
  endpoint: string;
  gwApikeyToken: string | null;
  tool_list: string | null;
  status: "online" | "offline";
  probeLatencyMs: number | "-";
}

export interface McpToolAuthKey {
  gwToken?: string;
  gwClientId?: string;
  gwClientSecret?: string;
}

export interface McpToolInput {
  toolName: string;
  endpoint: string;
  authKey?: McpToolAuthKey;
}

interface McpToolResponse {
  code: number;
  message?: string;
  tool_list?: string;
  data?: McpToolServer[];
}

async function mcpToolRequest<T extends McpToolResponse>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  let body: McpToolResponse = { code: response.ok ? 0 : -1 };
  try {
    const parsed = await response.json();
    if (parsed && typeof parsed === "object") body = parsed;
  } catch {
    /* Keep the status fallback below. */
  }
  if (!response.ok || body.code !== 0) {
    throw new Error(body.message || response.statusText || "请求失败");
  }
  return body as T;
}

export async function fetchMcpTools(): Promise<McpToolServer[]> {
  const response = await mcpToolRequest<McpToolResponse & { data: McpToolServer[] }>(
    "/agent-api/register/mcp-tool-internal",
  );
  return response.data ?? [];
}

export async function createMcpTool(input: McpToolInput): Promise<void> {
  const body: McpToolInput = {
    toolName: input.toolName,
    endpoint: input.endpoint,
  };
  if (input.authKey && Object.keys(input.authKey).length > 0) {
    body.authKey = input.authKey;
  }
  await mcpToolRequest("/agent-api/register/mcp-tool", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function deleteMcpTool(server: McpToolServer): Promise<void> {
  await mcpToolRequest("/agent-api/register/mcp-tool", {
    method: "DELETE",
    body: JSON.stringify({
      toolName: server.name,
      endpoint: server.endpoint,
    }),
  });
}
