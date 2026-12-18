import { requestJson } from "./base";

export type FirstPageValue = number | "-";

export interface FirstPageAgent {
  name: string;
  agentType: "A2A" | "MCP" | "ANP";
  location: "local" | "remote";
  status: "online" | "offline";
  probeLatencyMs: FirstPageValue;
  successRate: FirstPageValue;
  tokens: FirstPageValue;
}

export interface FirstPageCounts {
  total: number;
  local: number;
  remote: number;
  online: number;
  offline: number;
  byProtocol: {
    A2A: number;
    MCP: number;
    ANP: number;
  };
  llmModels: number;
  rules: number;
}

export interface FirstPageData {
  agents: FirstPageAgent[];
  counts: FirstPageCounts;
}

export function fetchFirstPageData(signal?: AbortSignal) {
  return requestJson<FirstPageData>("/agent-api/firstpage/data", { signal });
}

export interface ToolSummaryItem {
  name: string;
  address: string;
  status: string;
}

export interface ToolSummary {
  tools: ToolSummaryItem[];
  total: number;
}

export function fetchToolSummary(signal?: AbortSignal) {
  return requestJson<ToolSummary>("/agent-api/topology/tool-summary", { signal });
}

export interface LatencyTrendPoint {
  t: string;
  p95: number | null;
  count: number;
}

export interface LatencyTrendSeries {
  name: string;
  points: LatencyTrendPoint[];
}

export interface LatencyTrendData {
  view: string;
  granularity: string;
  from: string;
  to: string;
  buckets: string[];
  series: LatencyTrendSeries[];
}

interface LatencyTrendEnvelope {
  code?: number;
  message?: string;
  data?: LatencyTrendData;
}

export function fetchLatencyTrend(
  params: {
    startTime?: string;
    endTime?: string;
    days?: number;
    hours?: number;
    granularity?: "auto" | "minute" | "hour" | "day" | "week" | "month";
    view?: "traces" | "observations";
    name?: string;
  },
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  if (params.startTime && params.endTime) {
    query.set("startTime", params.startTime);
    query.set("endTime", params.endTime);
  } else if (params.hours != null) {
    query.set("hours", String(params.hours));
  } else if (params.days != null) {
    query.set("days", String(params.days));
  }
  query.set("granularity", params.granularity ?? "auto");
  query.set("view", params.view ?? "traces");
  if (params.name) query.set("name", params.name);
  return requestJson<LatencyTrendEnvelope>(
    `/agent-api/topology/latency-trend?${query}`,
    { signal },
  ).then((payload) => payload.data ?? (payload as unknown as LatencyTrendData));
}
