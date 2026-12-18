import { apiBase, requestJson } from "./base";

export type AgentType = "mcp" | "a2a" | "anp";

export interface AgentRecord {
  id: string;
  name: string;
  url: string;
  port?: number;
  apikey_token?: string;
  gw_apikey_token?: string;
  client_id?: string;
  client_secret?: string;
  source?: "local" | "remote";
}

export interface AgentFormData {
  agentName: string;
  agentUrl: string;
  authKey?: {
    gwToken?: string;
    gwClientId?: string;
    gwClientSecret?: string;
  };
}

export interface GatewayConfigData {
  gw_domain?: string;
}

// ── Agent CRUD ──

export async function fetchAgents(type: AgentType): Promise<AgentRecord[]> {
  return requestJson<AgentRecord[]>(`/agent-api/register/${type}-internal`);
}

export async function createAgent(
  type: AgentType,
  data: AgentFormData,
): Promise<void> {
  await requestJson<void>(`/agent-api/register/${type}`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function updateAgent(
  type: AgentType,
  data: AgentFormData,
): Promise<void> {
  await requestJson<void>(`/agent-api/register/${type}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export async function deleteAgent(
  type: AgentType,
  agentName: string,
  agentUrl: string,
  apikeyToken?: string,
): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apikeyToken) {
    headers["Authorization"] = apikeyToken;
  }
  await requestJson<void>(`/agent-api/register/${type}`, {
    method: "DELETE",
    headers,
    body: JSON.stringify({ agentName, agentUrl, apikey_token: apikeyToken }),
  });
}

// ── Gateway Config ──

export async function fetchGatewayConfig(): Promise<GatewayConfigData> {
  return gatewayConfigRequest();
}

export async function saveGatewayConfig(
  data: GatewayConfigData,
): Promise<void> {
  await gatewayConfigRequest({
    method: "POST",
    body: JSON.stringify(data),
  });
}

async function gatewayConfigRequest(
  init?: RequestInit,
): Promise<GatewayConfigData> {
  const response = await fetch(`${apiBase}/agent-api/register/config`, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  if (!init && response.status === 404) return {};
  if (!response.ok) {
    let message = response.statusText || `请求失败 (${response.status})`;
    try {
      const body = await response.json();
      message = body.message || body.error || message;
    } catch {
      /* Use the HTTP status fallback. */
    }
    throw new Error(String(message));
  }
  if (init) return {};
  return response.json();
}
