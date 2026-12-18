import { requestJson } from "./base";

// ── Types ──

export type AuthTabType = "a2a" | "mcp" | "anp";

export interface AuthRow {
  id: string;
  agentName: string;
  serviceAddress: string;
  tools: string[];
  agents: string[];
  agentType?: AuthTabType;
  credential?: string;
  batchGroupId?: string;
}

export interface AuthSubmitPayload {
  type: AuthTabType;
  id: string;
  agentName: string | string[];
  tools: string[];
  agents: string[];
}

const AGENT_TYPE_MAP: Record<AuthTabType, string> = {
  a2a: "a2a_agent",
  mcp: "mcp_agent",
  anp: "anp_agent",
};

function appendContentType(headers: Record<string, string>) {
  headers["Content-Type"] = "application/json";
  return headers;
}

// ── Fetch authorization list ──

export async function fetchAuthList(type: AuthTabType): Promise<AuthRow[]> {
  const queryType = AGENT_TYPE_MAP[type];
  const data = await requestJson<any>(`/agent-api/auth/agents?type=${queryType}`);
  const rows: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return rows
    .map((item: Record<string, unknown>, index: number) => mapAuthRow(item, index))
    .filter((item): item is AuthRow => item !== null);
}

// ── Search tools ──

export async function fetchToolOptions(keyword?: string): Promise<string[]> {
  const params = new URLSearchParams();
  if (keyword?.trim()) params.set("keyword", keyword.trim());
  const qs = params.toString();
  const url = `/agent-api/auth/mcp-tools${qs ? `?${qs}` : ""}`;
  const data = await requestJson<any>(url);
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return rows
    .map((item: any) => {
      if (typeof item === "string") return item;
      return String(item.tool_name ?? item.toolName ?? item.name ?? item.tool ?? item.id ?? "");
    })
    .filter(Boolean);
}

// ── Search agents ──

export async function fetchAgentOptions(keyword?: string, clientType?: AuthTabType): Promise<string[]> {
  const params = new URLSearchParams();
  if (keyword?.trim()) params.set("keyword", keyword.trim());
  if (clientType) params.set("client_type", AGENT_TYPE_MAP[clientType]);
  const qs = params.toString();
  const url = `/agent-api/auth/agents/search${qs ? `?${qs}` : ""}`;
  const data = await requestJson<any>(url);
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return rows
    .map((item: any) => {
      if (typeof item === "string") return item;
      return String(item.agentName ?? item.name ?? item.agent ?? "");
    })
    .filter(Boolean);
}

// ── Fetch client authorizations ──

export async function fetchClientAuth(clientId: string): Promise<{ tools: string[]; agents: string[] }> {
  try {
    const data = await requestJson<any>(`/agent-api/auth/agents/${encodeURIComponent(clientId)}/authorizations`);
    if (data?.code !== 0) return { tools: [], agents: [] };
    const rows = Array.isArray(data?.data) ? data.data : [];
    const tools: string[] = [];
    const agents: string[] = [];
    for (const item of rows) {
      const name = String(item.backend_name ?? item.backendName ?? "");
      const btype = String(item.backend_type ?? item.backendType ?? "");
      if (!name) continue;
      if (btype === "tool" || btype === "mcp_tool") tools.push(name);
      else if (btype === "agent" || btype === "a2a_agent" || btype === "mcp_agent" || btype === "anp_agent") agents.push(name);
    }
    return { tools: [...new Set(tools)], agents: [...new Set(agents)] };
  } catch {
    return { tools: [], agents: [] };
  }
}

// ── Submit authorization ──

export async function submitAuth(payload: AuthSubmitPayload): Promise<void> {
  const clientType = AGENT_TYPE_MAP[payload.type];
  const requests: Promise<void>[] = [];
  const agentName = Array.isArray(payload.agentName) ? payload.agentName : [payload.agentName];

  if (payload.tools.length === 0 && payload.agents.length === 0) {
    await requestJson<void>("/agent-api/auth/authorizations", {
      method: "DELETE",
      headers: appendContentType({}),
      body: JSON.stringify({ client_ids: agentName, client_type: clientType }),
    });
    return;
  }

  if (payload.tools.length > 0) {
    requests.push(
      requestJson<void>("/agent-api/auth/authorize", {
        method: "POST",
        headers: appendContentType({}),
        body: JSON.stringify({ client_id: agentName, client_type: clientType, backend_type: "tool", targets: payload.tools }),
      }),
    );
  } else {
    requests.push(
      requestJson<void>("/agent-api/auth/authorizations", {
        method: "DELETE",
        headers: appendContentType({}),
        body: JSON.stringify({ client_ids: agentName, client_type: clientType, backend_type: "tool" }),
      }),
    );
  }

  if (payload.agents.length > 0) {
    requests.push(
      requestJson<void>("/agent-api/auth/authorize", {
        method: "POST",
        headers: appendContentType({}),
        body: JSON.stringify({ client_id: agentName, client_type: clientType, backend_type: "agent", targets: payload.agents }),
      }),
    );
  } else {
    requests.push(
      requestJson<void>("/agent-api/auth/authorizations", {
        method: "DELETE",
        headers: appendContentType({}),
        body: JSON.stringify({ client_ids: agentName, client_type: clientType, backend_type: "agent" }),
      }),
    );
  }

  await Promise.all(requests);
}

export async function submitAuthChange(payload: AuthSubmitPayload): Promise<void> {
  // Same logic as submitAuth — the old version has the same implementation
  return submitAuth(payload);
}

// ── Append authorizations to rows ──

export async function appendAuths(rows: AuthRow[]): Promise<AuthRow[]> {
  return Promise.all(
    rows.map(async (row) => {
      const auth = await fetchClientAuth(row.agentName);
      return { ...row, tools: auth.tools, agents: auth.agents };
    }),
  );
}

// ── Helper ──

function normalizeType(value: unknown): AuthTabType | null {
  const type = String(value ?? "").toLowerCase();
  if (type === "a2a" || type === "a2a_agent") return "a2a";
  if (type === "mcp" || type === "mcp_agent") return "mcp";
  if (type === "anp" || type === "anp_agent") return "anp";
  return null;
}

function mapAuthRow(item: any, index: number): AuthRow | null {
  const agentType = normalizeType(item?.type ?? item?.agentType ?? item?.client_type);
  if (!agentType) return null;
  return {
    id: String(item?.id ?? `${agentType}-${item?.name ?? index}`),
    agentName: String(item?.name ?? item?.agentName ?? ""),
    serviceAddress: String(item?.url ?? item?.serviceAddress ?? ""),
    tools: Array.isArray(item?.tools) ? item.tools.map(String) : [],
    agents: Array.isArray(item?.agents) ? item.agents.map(String) : [],
    agentType,
    credential: item?.credential ? String(item.credential) : undefined,
    batchGroupId: item?.batchGroupId ? String(item.batchGroupId) : undefined,
  };
}
