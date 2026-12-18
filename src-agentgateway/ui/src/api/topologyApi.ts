import { requestJson } from "./base";

export interface TopologyAgent {
  agentType: string;
  name: string;
  status: string;
}

export interface TopologyGateway {
  name: string;
  type: string;
}

export interface TopologyTool {
  name: string;
  status: string;
  gatewayId?: string;
}

export interface TopologyData {
  agents: TopologyAgent[];
  gateways: TopologyGateway[];
  tools: TopologyTool[];
  "remote-tools"?: TopologyTool[];
  "remote-agents"?: TopologyAgent[];
}

export async function fetchTopologyData(): Promise<TopologyData> {
  return requestJson<TopologyData>("/agent-api/topology/data");
}

export async function fetchGatewayDetail(name: string): Promise<any> {
  return requestJson(`/agent-api/topology/gateway?name=${encodeURIComponent(name)}`);
}

export async function fetchToolDetail(name: string): Promise<any> {
  return requestJson(`/agent-api/topology/tool?name=${encodeURIComponent(name)}`);
}
