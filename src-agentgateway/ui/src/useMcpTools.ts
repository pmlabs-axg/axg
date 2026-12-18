import { useQuery } from "@tanstack/react-query";
import { fetchMcpTools, type McpToolServer } from "@/api/mcpToolsApi";

export function useMcpTools(enabled = true) {
  return useQuery({
    queryKey: ["mcp-tool-servers"],
    queryFn: fetchMcpTools,
    enabled,
  });
}

export function formatMcpToolLatency(
  value: McpToolServer["probeLatencyMs"] | undefined,
) {
  return typeof value === "number" ? `${value} ms` : "—";
}
