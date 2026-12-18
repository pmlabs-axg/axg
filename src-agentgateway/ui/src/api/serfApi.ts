import { requestJson } from "./base";

// ── Types ──

export interface PeerNode {
  name: string;
  addr: string;
  status: "online" | "offline";
}

export interface GatewayConfigData {
  agentgateway_host: string;
}

export interface TracingConfigData {
  host?: string;
  ip?: string;
  port?: number;
}

export interface SerfConfigData {
  node_name?: string;
  local_ipv6?: string;
  enabled?: boolean;
}

// ── Gateway config ──

export async function fetchGatewayConfig(): Promise<GatewayConfigData> {
  return requestJson<GatewayConfigData>("/agent-api/register/gateway");
}

export async function saveGatewayConfig(data: GatewayConfigData): Promise<void> {
  await requestJson<void>("/agent-api/register/gateway", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ── Tracing config ──

export async function fetchTracingConfig(): Promise<TracingConfigData> {
  return requestJson<TracingConfigData>("/agent-api/register/tracing");
}

export async function saveTracingConfig(ip: string, port: number): Promise<void> {
  await requestJson<void>("/agent-api/register/tracing", {
    method: "POST",
    body: JSON.stringify({ ip, port }),
  });
}

// ── Serf config ──

export async function fetchSerfConfig(): Promise<SerfConfigData> {
  return requestJson<SerfConfigData>("/agent-api/serf/config");
}

export async function saveSerfConfig(data: SerfConfigData): Promise<void> {
  await requestJson<void>("/agent-api/serf/config", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ── Serf peers ──

export async function fetchSerfPeers(): Promise<PeerNode[]> {
  const data = await requestJson<any>("/agent-api/serf/peers");
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.peers)) return data.peers;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

// ── Serf actions ──

export async function startSerf(): Promise<void> {
  await requestJson<void>("/agent-api/serf/start", { method: "POST" });
}

export async function stopSerf(nodeName: string): Promise<void> {
  await requestJson<void>("/agent-api/serf/leave", {
    method: "POST",
    body: JSON.stringify({ node_name: nodeName }),
  });
}

export async function joinPeer(peerIpv6: string): Promise<void> {
  await requestJson<void>("/agent-api/serf/join", {
    method: "POST",
    body: JSON.stringify({ peer_ipv6: peerIpv6 }),
  });
}

export async function deletePeer(peerAddress: string): Promise<void> {
  await requestJson<void>(`/agent-api/serf/peer/${encodeURIComponent(peerAddress)}`, {
    method: "DELETE",
  });
}
