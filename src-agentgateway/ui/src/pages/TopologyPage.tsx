// @ts-nocheck - verbatim copy from old project, logic unchanged
import React, { useCallback, useState, useMemo, useEffect, useRef } from "react";
import {
  ReactFlow,
  useNodesState,
  useEdgesState,
  useReactFlow,
  Background,
  ReactFlowProvider,
  Handle,
  Position,
  BaseEdge,
  getSmoothStepPath,
  MiniMap,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Loader2, ChevronDown, ChevronRight } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import { publicAssetPath } from "@/basePath";

// ========== 常量 ==========
const truncateLabel = (label: string, maxLen = 10) =>
  label.length <= maxLen ? label : label.slice(0, maxLen) + "…";

const HIGHLIGHT_COLOR = "#00C5FF";
const EDGE_WIDTH = { normal: 6, normalWithAnimation: 6, highlighted: 6, dashed: 6, gateway: 6 };
const LAYOUT_CONFIG = {
  agent: { xSpacing: 280 },
  gateway: { xSpacing: 1600 },
  tool: { xSpacing: 260 },
};
const CLOUD_TO_BOX_GAP = 300;
const GROUP_BOX_HEIGHT = 2000;
const GROUP_BOX_PAD_X = 480;
const STATUS_DOT_SIZE = 36;
const STATUS_ONLINE = "#3DFF74";
const STATUS_OFFLINE = "#FF2D2D";
const CONVERGE_OFFSET = 150;
const DISPLAY_COUNT = 10; // 每组最多展示的智能体/工具数
const DISPLAY_EDGE = 5; // 首尾各展示数
// 判断节点是否属于某网关分组，折叠计数与折叠详情共用，避免两处口径不一致
const belongsToGateway = (n: any, gwId: string, isInternal: boolean) => {
  if (n.data?.isFoldMarker) return false;
  if (isInternal) return !n.data?.isExternalAgent;
  return n.data?.isExternalAgent || n.data?.gatewayId === gwId;
};

const TOOL_ICON_MAP: Record<string, string> = {};
const getToolIconPath = (_toolLabel: string): string =>
  publicAssetPath("icons/topology/tool/tool.svg");

const getAgentStats = (agentsData: any[]) => ({
  a2a: agentsData.filter((a) => a.agentType === "A2A").length,
  mcp: agentsData.filter((a) => a.agentType === "MCP").length,
  anp: agentsData.filter((a) => a.agentType === "ANP").length,
});

const getGatewayFromAgentName = (name: string): string =>
  name.includes(".") ? name.split(".")[0] : "";

const InfoRow = ({ label, value }: { label: string; value?: any }) => (
  <div
    className="topology-info-row"
    style={{
      display: "grid",
      gridTemplateColumns: "72px 1fr",
      gap: "10px",
      padding: "10px 0",
      borderBottom: "1px solid rgba(35, 81, 127, 0.35)",
    }}
  >
    <div
      style={{
        color: "rgba(0, 197, 255, 0.75)",
        fontFamily: "PingFang SC",
        fontSize: "12px",
        lineHeight: "1.5",
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </div>
    <div
      style={{
        color: "#E2E8F0",
        fontFamily: "PingFang SC",
        fontSize: "12px",
        lineHeight: "1.55",
        wordBreak: "break-word",
        overflowWrap: "anywhere",
        minWidth: 0,
      }}
    >
      {value || "—"}
    </div>
  </div>
);

// ========== FlowEdge 组件（静态连线） ==========
const FlowEdge = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style = {},
  animated,
  label,
  data,
}: any) => {
  const [edgePath, setEdgePath] = useState("");

  const pathOptions = data?.pathOptions || {};
  const isGatewayToCloud = data?.pathType === "gateway-to-cloud";
  const isCloudToGateway = data?.pathType === "cloud-to-gateway";
  const gapX = data?.gapX || 0;
  const cloudData = data?.cloudData || null;

  useEffect(() => {
    if (isGatewayToCloud && cloudData && gapX) {
      const convergeY = cloudData.bottom + CONVERGE_OFFSET;
      const entryX = cloudData.centerX;
      const entryY = cloudData.bottom;
      const midX = gapX || Math.max(sourceX + 50, entryX);
      setEdgePath(
        `M ${sourceX} ${sourceY} L ${midX} ${sourceY} L ${midX} ${convergeY} L ${entryX} ${convergeY} L ${entryX} ${entryY}`
      );
    } else if (isCloudToGateway && cloudData && gapX) {
      const convergeY = cloudData.bottom + CONVERGE_OFFSET;
      const startX = cloudData.centerX;
      const startY = cloudData.bottom;
      const midX = gapX || Math.max(targetX + 50, startX);
      setEdgePath(
        `M ${startX} ${startY} L ${startX} ${convergeY} L ${midX} ${convergeY} L ${midX} ${targetY} L ${targetX} ${targetY}`
      );
    } else {
      const [path] = getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition: sourcePosition || Position.Bottom,
        targetX,
        targetY,
        targetPosition: targetPosition || Position.Top,
        borderRadius: pathOptions.borderRadius ?? 20,
        offset: pathOptions.offset ?? 0,
      });
      setEdgePath(path);
    }
  }, [
    sourceX,
    sourceY,
    targetX,
    targetY,
    isGatewayToCloud,
    isCloudToGateway,
    gapX,
    cloudData,
    sourcePosition,
    targetPosition,
    pathOptions.borderRadius,
    pathOptions.offset,
  ]);

  const strokeColor = style?.stroke || "#00C5FF";
  const strokeWidth = style?.strokeWidth || 3;
  const opacity = style?.opacity || 1;
  const strokeDasharray = style?.strokeDasharray;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{ stroke: strokeColor, strokeWidth, opacity, strokeDasharray }}
        animated={animated ? true : undefined}
      />
      {label && (
        <text
          x={(sourceX + targetX) / 2}
          y={(sourceY + targetY) / 2 - 12}
          fill="#94A3B8"
          fontSize="14"
          textAnchor="middle"
          className="react-flow__edge-label"
        >
          {label}
        </text>
      )}
    </>
  );
};

// ========== CustomNode ==========
const CustomNode = ({ data, selected, id, onToggleCollapse }: any) => {
  if (!data) return null;
  const isOnline = data.status === "online";
  const isExternalGateway = data.isExternal === true;
  const isCloudNode = id && id.startsWith("cloud-node");
  const isInternalGateway = data.isInternal === true;
  const isExternalAgent = data.isExternalAgent === true;
  const isGroupBox = data.type === "group-box";
  const isFoldMarker = data.isFoldMarker === true;
  const isCollapsed = data.collapsed === true;

  const getIconSrc = () => {
    if (isCloudNode) return publicAssetPath("icons/topology/cloud.svg");
    if (isExternalGateway || isInternalGateway || data.type === "gateway")
      return publicAssetPath("icons/topology/gateway.svg");
    if (data.type === "tool") return getToolIconPath(data.label);
    if (data.agentType === "A2A") return publicAssetPath("icons/topology/a2a.svg");
    if (data.agentType === "MCP") return publicAssetPath("icons/topology/mcp.svg");
    if (data.agentType === "ANP") return publicAssetPath("icons/topology/anp.svg");
    return publicAssetPath("icons/topology/gateway.svg");
  };

  const renderHandles = () => {
    if (isCloudNode)
      return (
        <>
          <Handle
            type="target"
            position={Position.Left}
            id="left"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ left: -4, top: "50%", transform: "translateY(-50%)" }}
          />
          <Handle
            type="source"
            position={Position.Right}
            id="right"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ right: -4, top: "50%", transform: "translateY(-50%)" }}
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="bottom"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ bottom: -4, left: "50%", transform: "translateX(-50%)" }}
          />
          <Handle
            type="target"
            position={Position.Bottom}
            id="bottom-target"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ bottom: -4, left: "50%", transform: "translateX(-50%)" }}
          />
        </>
      );
    if (data.type === "agent")
      return (
        <>
          <Handle
            type="source"
            position={Position.Bottom}
            id="bottom"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ bottom: -4, left: "50%", transform: "translateX(-50%)" }}
          />
          <Handle
            type="target"
            position={Position.Top}
            id="top"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ top: -4, left: "50%", transform: "translateX(-50%)" }}
          />
          <Handle
            type="target"
            position={Position.Bottom}
            id="bottom-target"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ bottom: -4, left: "50%", transform: "translateX(-50%)" }}
          />
        </>
      );
    if (isInternalGateway)
      return (
        <>
          <Handle
            type="target"
            position={Position.Top}
            id="top"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ top: -4, left: "50%", transform: "translateX(-50%)" }}
          />
          <Handle
            type="source"
            position={Position.Right}
            id="right"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ right: -4, top: "50%", transform: "translateY(-50%)" }}
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="bottom"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ bottom: -4, left: "50%", transform: "translateX(-50%)" }}
          />
        </>
      );
    if (isExternalGateway)
      return (
        <>
          <Handle
            type="target"
            position={Position.Left}
            id="left"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ left: -4, top: "50%", transform: "translateY(-50%)" }}
          />
          <Handle
            type="target"
            position={Position.Right}
            id="right-target"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ right: -4, top: "50%", transform: "translateY(-50%)" }}
          />
          <Handle
            type="target"
            position={Position.Top}
            id="top-target"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ top: -4, left: "50%", transform: "translateX(-50%)" }}
          />
          <Handle
            type="source"
            position={Position.Top}
            id="top"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ top: -4, left: "50%", transform: "translateX(-50%)" }}
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="bottom"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ bottom: -4, left: "50%", transform: "translateX(-50%)" }}
          />
          <Handle
            type="source"
            position={Position.Right}
            id="right"
            className="!opacity-0 !w-1 !h-1 !pointer-events-none"
            style={{ right: -4, top: "50%", transform: "translateY(-50%)" }}
          />
        </>
      );
    if (data.type === "tool")
      return (
        <Handle
          type="target"
          position={Position.Top}
          id="top"
          className="!opacity-0 !w-1 !h-1 !pointer-events-none"
          style={{ top: -4, left: "50%", transform: "translateX(-50%)" }}
        />
      );
    return null;
  };

  const displayLabel = truncateLabel(data.label, 10);
  const selectedStyle = selected ? `ring-2 ring-[${HIGHLIGHT_COLOR}]/70` : "";
  const isGateway = data.type === "gateway" || isExternalGateway || isInternalGateway;
  const iconSize = isCloudNode ? 640 : isGateway ? 420 : 220;
  const iconHeight = isCloudNode ? 520 : isGateway ? 420 : 220;
  const containerHeight = 280;
  const textStyle: React.CSSProperties = {
    color: "#F5FCFF",
    fontFamily: "PingFang SC",
    fontWeight: 400,
    fontSize: "36px",
    lineHeight: "100%",
    letterSpacing: "0%",
    textAlign: "center",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "100%",
  };
  const statusDotStyle: React.CSSProperties = {
    width: STATUS_DOT_SIZE,
    height: STATUS_DOT_SIZE,
    borderRadius: "50%",
    backgroundColor: isOnline ? STATUS_ONLINE : STATUS_OFFLINE,
    boxShadow: isOnline
      ? "0 0 8px rgba(61, 255, 116, 0.9)"
      : "0 0 8px rgba(255, 45, 45, 0.9)",
    display: "block",
    flexShrink: 0,
    lineHeight: 0,
    alignSelf: "center",
  };
  const isAgentOrTool = data.type === "agent" || data.type === "tool";
  const borderColor = isExternalAgent ? "#FF9800" : "#3371A4";

  if (isFoldMarker) {
    return (
      <div
        title={`还有 ${data.label}未展示，点击查看详情`}
        className="relative flex flex-col items-center justify-center text-center"
        style={{
          height: "280px",
          width: "256px",
          padding: "16px 12px",
          border: "5px solid #3371A4",
          animation: "breath 3s ease-in-out infinite",
          cursor: "pointer",
        }}
      >
        <div className="mb-4 flex items-center justify-center">
          <span
            style={{
              color: "rgb(0,197,255)",
              fontSize: "72px",
              fontFamily: "PingFang SC",
              fontWeight: 700,
            }}
          >
            ⋯
          </span>
        </div>
        <div className="flex items-center justify-center mt-3">
          <span
            style={{
              color: "rgb(0,197,255)",
              fontFamily: "PingFang SC",
              fontWeight: 500,
              fontSize: "36px",
              textAlign: "center",
            }}
          >
            {data.label}
          </span>
        </div>
        <Handle
          type="target"
          position={Position.Top}
          id="top"
          className="!opacity-0 !w-1 !h-1 !pointer-events-none"
          style={{ top: -4, left: "50%", transform: "translateX(-50%)" }}
        />
        <Handle
          type="source"
          position={Position.Bottom}
          id="bottom"
          className="!opacity-0 !w-1 !h-1 !pointer-events-none"
          style={{ bottom: -4, left: "50%", transform: "translateX(-50%)" }}
        />
      </div>
    );
  }

  if (isGroupBox) {
    return (
      <div
        title={data.label}
        className="topology-group-box relative"
        style={{
          width: data.width || 600,
          height: data.height || 400,
          border: "3px dashed rgba(0,197,255,0.45)",
          borderRadius: "16px",
          background:
            "linear-gradient(180deg, rgba(20,201,255,0.1) 0, rgba(20,201,255,0.03) 140px, rgba(4,24,52,0.18) 100%)",
          boxShadow: "inset 0 0 60px rgba(0,140,255,0.08)",
          padding: "8px",
          // 组框只做视觉容器：穿透点击，避免挡住智能体/网关
          pointerEvents: "none",
        }}
      >
        <button
          className="absolute top-2 left-2 z-10 bg-slate-800/80 hover:bg-slate-700 rounded p-1 text-[#00C5FF]"
          onClick={(e) => {
            e.stopPropagation();
            onToggleCollapse?.(id);
          }}
          style={{ pointerEvents: "auto" }}
        >
          {isCollapsed ? <ChevronRight size={20} /> : <ChevronDown size={20} />}
        </button>
        <span className="topology-group-title absolute top-[30px] left-10 text-[#00C5FF] text-6xl font-bold pointer-events-none">
          {data.label || "组"}
        </span>
        {isCollapsed && (
          <div className="flex items-center justify-center h-full text-[#00C5FF]/50 text-sm pointer-events-none">
            已折叠 ({data.nodeCount || 0} 个节点)
          </div>
        )}
      </div>
    );
  }

  if (isCloudNode) {
    return (
      <div
        title="互联网"
        className="relative flex flex-col items-center justify-center text-center"
        style={{
          minHeight: "500px",
          height: "500px",
          padding: "0px",
          width: `${data.cloudWidth || 700}px`,
          cursor: "default",
        }}
      >
        <div
          className="flex items-center justify-center"
          style={{
            width: "100%",
            height: "100%",
            opacity: 1,
            mixBlendMode: "normal",
            flexShrink: 0,
          }}
        >
          <img
            src={getIconSrc()}
            alt="cloud"
            className="object-contain"
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
          />
        </div>
        {renderHandles()}
      </div>
    );
  }
  if (isGateway) {
    return (
      <div
        title={`${data.label}（网关）`}
        className={`topology-gateway relative flex flex-col items-center justify-center text-center transition-all duration-200 ${selectedStyle}`}
        style={{
          minHeight: `${containerHeight}px`,
          height: `${containerHeight}px`,
          padding: "0px 0px",
          width: "500px",
          cursor: "pointer",
          pointerEvents: "auto",
          overflow: "visible",
        }}
      >
        <div
          className="flex items-center justify-center relative"
          style={{
            width: "100%",
            opacity: 1,
            mixBlendMode: "normal",
            flexShrink: 0,
          }}
        >
          <img
            src={getIconSrc()}
            alt={data.label}
            className="object-contain"
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
          />
        </div>
        <div className="mt-2" style={textStyle}>
          {displayLabel}
        </div>
        {renderHandles()}
      </div>
    );
  }
  return (
    <div
      title={data.label}
      className={`topology-node relative flex flex-col items-center text-center transition-all duration-200 ${selectedStyle}`}
      style={{
        height: `${containerHeight}px`,
        width: "256px",
        padding: "8px 16px 0 16px",
        overflow: "hidden",
        border: isAgentOrTool ? `5px solid ${borderColor}` : "none",
        animation: isAgentOrTool ? "breath 3s ease-in-out infinite" : "none",
        cursor: "pointer",
      }}
      onDoubleClick={() => {
        window.dispatchEvent(new CustomEvent("focus-node", { detail: { nodeId: id } }));
      }}
    >
      <div
        className="flex items-center justify-center relative min-h-0"
        style={{
          width: `${iconSize}px`,
          height: `${iconHeight}px`,
          opacity: 1,
          mixBlendMode: "normal",
          flex: 1,
        }}
      >
        <img
          src={getIconSrc()}
          alt={data.label}
          className="object-contain"
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
        />
      </div>
      {isAgentOrTool ? (
        <div
          className="flex items-center justify-center gap-2 min-w-0 max-w-full"
          style={{ height: STATUS_DOT_SIZE, marginBottom: 12, flexShrink: 0 }}
        >
          <span style={statusDotStyle}></span>
          <span style={{ ...textStyle, minWidth: 0, lineHeight: `${STATUS_DOT_SIZE}px` }}>
            {displayLabel}
          </span>
        </div>
      ) : (
        <div className="mt-1" style={textStyle}>
          {displayLabel}
        </div>
      )}
      {renderHandles()}
    </div>
  );
};

const nodeTypes = {
  gateway: CustomNode,
  agent: CustomNode,
  tool: CustomNode,
  cloud: CustomNode,
  "group-box": CustomNode,
};
const edgeTypes = { default: FlowEdge };
// 顶部为画布左上角工具条预留空间，避免节点少时云节点被遮挡
const fitViewPadding = (side: number) =>
  ({ top: "80px", right: side, bottom: side, left: side }) as const;

// ========== API 模拟 ==========
const API_BASE_URL = "/agent-api";
const USE_MOCK = false;

const fetchTopologyData = async () => {
  if (USE_MOCK) {
    return {
      agents: (() => {
        const list: { agentType: string; name: string; status: string }[] = [];
        for (let i = 0; i < 4; i++)
          list.push({
            agentType: "A2A",
            name: `dc-inter.a2a.hello.instance-${i + 1}`,
            status: i % 2 === 0 ? "online" : "offline",
          });
        for (let i = 0; i < 4; i++)
          list.push({
            agentType: "MCP",
            name: `dc-inter.mcp.calc.instance-${i + 1}`,
            status: i % 2 === 0 ? "online" : "offline",
          });
        for (let i = 0; i < 4; i++)
          list.push({
            agentType: "ANP",
            name: `dc-inter-agent-${i + 1}`,
            status: i % 2 === 0 ? "online" : "offline",
          });
        return list;
      })(),
      gateways: [
        { name: "dc-inter", type: "internal" },
        { name: "beijin-dc", type: "external" },
        { name: "tianjin-dc", type: "external" },
      ],
      tools: (() => {
        const list: { name: string; status: string }[] = [];
        ["geocoding", "weather", "search", "translate", "summary"].forEach((n, i) =>
          list.push({ name: n, status: i % 2 === 0 ? "online" : "offline" }),
        );
        return list;
      })(),
      "remote-tools": [
        { name: "beijin-db", status: "online", gatewayId: "beijin-dc" },
        { name: "beijin-api", status: "offline", gatewayId: "beijin-dc" },
        { name: "beijin-search", status: "online", gatewayId: "beijin-dc" },
        { name: "beijin-trans", status: "offline", gatewayId: "beijin-dc" },
        { name: "beijin-summary", status: "online", gatewayId: "beijin-dc" },
        { name: "beijin-classify", status: "offline", gatewayId: "beijin-dc" },
        { name: "beijin-embed", status: "online", gatewayId: "beijin-dc" },
        { name: "beijin-notify", status: "offline", gatewayId: "beijin-dc" },
        { name: "beijin-schedule", status: "online", gatewayId: "beijin-dc" },
        { name: "beijin-monitor", status: "offline", gatewayId: "beijin-dc" },
        { name: "beijin-report", status: "online", gatewayId: "beijin-dc" },
        { name: "beijin-audit", status: "offline", gatewayId: "beijin-dc" },
        { name: "tianjin-db", status: "online", gatewayId: "tianjin-dc" },
        { name: "tianjin-api", status: "offline", gatewayId: "tianjin-dc" },
        { name: "tianjin-search", status: "online", gatewayId: "tianjin-dc" },
        { name: "tianjin-trans", status: "offline", gatewayId: "tianjin-dc" },
        { name: "tianjin-summary", status: "online", gatewayId: "tianjin-dc" },
      ],
      "remote-agents": (() => {
        const list: { agentType: string; name: string; status: string }[] = [];
        for (let i = 0; i < 17; i++)
          list.push({
            agentType: "MCP",
            name: `beijin-dc.mcp.agent.instance-${i + 1}`,
            status: i % 2 === 0 ? "online" : "offline",
          });
        for (let i = 0; i < 6; i++)
          list.push({
            agentType: "MCP",
            name: `tianjin-dc.mcp.agent.instance-${i + 1}`,
            status: i % 2 === 0 ? "online" : "offline",
          });
        return list;
      })(),
    };
  }
  const response = await fetch(`${API_BASE_URL}/topology/data`);
  if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
  return await response.json();
};

const fetchAgentDetail = async (name: string, agentType: string) => {
  try {
    const r = await fetch(
      `${API_BASE_URL}/topology/agent?name=${encodeURIComponent(name)}&agentType=${encodeURIComponent(agentType)}`
    );
    if (!r.ok) throw new Error("");
    return await r.json();
  } catch {
    return { url: "unknown", description: `${agentType} - ${name}`, skills: [], status: "online" };
  }
};
const fetchGatewayDetail = async (name: string) => {
  try {
    const r = await fetch(`${API_BASE_URL}/topology/gateway?name=${encodeURIComponent(name)}`);
    if (!r.ok) throw new Error("");
    return await r.json();
  } catch {
    return { address: "unknown", port: 0, agentStats: { total: 0, a2a: 0, mcp: 0, anp: 0 } };
  }
};
const fetchToolDetail = async (name: string) => {
  try {
    const r = await fetch(`${API_BASE_URL}/topology/tool?name=${encodeURIComponent(name)}`);
    if (!r.ok) throw new Error("");
    return await r.json();
  } catch {
    return { address: "unknown", description: "No description", status: "online" };
  }
};

// ========== 数据转换 ==========
const transformAgents = (agents: any[]) =>
  agents.map((a, i) => ({
    id: `agent-${i + 1}`,
    label: a.name,
    agentType: a.agentType || "A2A",
    status: a.status || "online",
  }));
const transformRemoteAgents = (remoteAgents: any[]) =>
  remoteAgents.map((a, i) => {
    const gw = getGatewayFromAgentName(a.name);
    return {
      id: `remote-agent-${gw}-${i}`,
      label: a.name,
      agentType: a.agentType || "MCP",
      status: a.status || "online",
      gatewayId: gw,
      isExternalAgent: true,
    };
  });
const transformGateways = (gateways: any[]) => {
  if (!gateways?.length) return [];
  const result: any[] = [];
  const ig = gateways.find((g: any) => g.type === "internal");
  if (ig) result.push({ id: ig.name, label: ig.name, type: "internal" });
  gateways
    .filter((g: any) => g.type === "external")
    .forEach((g: any) => result.push({ id: g.name, label: g.name, type: "external" }));
  return result;
};
const transformTools = (tools: any[], remoteTools?: any[]) => {
  const result = tools.map((t, i) => ({
    id: `tool-${i + 1}`,
    label: t.name,
    status: t.status || "online",
    category: "cloud-infra",
  }));
  if (remoteTools) {
    remoteTools.forEach((t, i) => {
      result.push({
        id: `remote-tool-${i + 1}`,
        label: t.name,
        status: t.status || "online",
        category: "cloud-infra",
        gatewayId: t.gatewayId,
      });
    });
  }
  return result;
};

// ========== 动态间距 ==========
const getDynamicSpacing = (count: number, base: number = 280) => {
  if (count <= 8) return base;
  if (count <= 15) return Math.max(200, base - (count - 8) * 6);
  return Math.max(140, 200 - (count - 15) * 3);
};

// ========== 云边界与缝隙 ==========
interface CloudBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}
const getCloudBounds = (nodes: any[]): CloudBounds => {
  const cloudNode = nodes.find((n) => n.id === "cloud-node");
  if (!cloudNode)
    return {
      left: 0,
      right: 700,
      top: 0,
      bottom: 500,
      centerX: 350,
      centerY: 250,
      width: 700,
      height: 500,
    };
  const x = cloudNode.position.x,
    y = cloudNode.position.y,
    width = cloudNode.data?.cloudWidth || 700,
    height = 500;
  return {
    left: x,
    right: x + width,
    top: y,
    bottom: y + height,
    centerX: x + width / 2,
    centerY: y + height / 2,
    width,
    height,
  };
};

const calculateGatewayGapPositions = (allGateways: any[], nodes: any[]): Map<string, number> => {
  const gapPositions = new Map<string, number>();
  allGateways.forEach((gateway, i) => {
    const gwNode = nodes.find((n) => n.id === (gateway.id || gateway.name));
    const boxNode = nodes.find((n) => n.id === `group-box-${gateway.id || gateway.name}`);
    const nextBoxNode =
      i < allGateways.length - 1
        ? nodes.find(
          (n) => n.id === `group-box-${allGateways[i + 1].id || allGateways[i + 1].name}`
        )
        : null;
    const boxRight = boxNode ? boxNode.position.x + (boxNode.data?.width || 500) : 0;
    const gwX = gwNode?.position?.x || 0;
    let gapX: number;
    if (i === allGateways.length - 1) gapX = Math.max(boxRight, gwX + 500) + 40;
    else {
      const nextBoxLeft = nextBoxNode?.position?.x || boxRight + 50;
      gapX = (boxRight + nextBoxLeft) / 2;
    }
    gapPositions.set(gateway.id || gateway.name, gapX);
  });
  return gapPositions;
};

// ========== 布局计算 ==========
const calculateNodePositions = (
  agentsData: any[],
  gatewaysData: any[],
  toolsData: any[],
  remoteAgents: any[]
) => {
  const nodes: any[] = [];
  const groupMap: Record<string, any[]> = { A2A: [], MCP: [], ANP: [] };
  agentsData.forEach((a) => {
    if (groupMap[a.agentType]) groupMap[a.agentType].push(a);
  });
  const internalGateway = gatewaysData.find((g) => g.type === "internal");
  const externalGateways = gatewaysData.filter((g) => g.type === "external");
  const gwGroups: Array<{ gateway: any; agents: any[]; isInternal: boolean }> = [];
  if (internalGateway)
    gwGroups.push({ gateway: internalGateway, agents: agentsData, isInternal: true });
  const remoteAgentsByGateway: Record<string, any[]> = {};
  remoteAgents.forEach((a) => {
    const gw = a.gatewayId;
    if (!remoteAgentsByGateway[gw]) remoteAgentsByGateway[gw] = [];
    remoteAgentsByGateway[gw].push(a);
  });
  externalGateways.forEach((g) => {
    gwGroups.push({ gateway: g, agents: remoteAgentsByGateway[g.id] || [], isInternal: false });
  });

  const maxVisibleAgents = Math.max(
    ...gwGroups.map((g) => Math.min(g.agents.length, DISPLAY_COUNT + 1)),
    1
  );
  const dynamicAgentSpacing = getDynamicSpacing(maxVisibleAgents, LAYOUT_CONFIG.agent.xSpacing);
  const dynamicToolSpacing = getDynamicSpacing(maxVisibleAgents, LAYOUT_CONFIG.tool.xSpacing);

  const boxWidths: number[] = [];
  gwGroups.forEach((group) => {
    const effectiveAgentCount = Math.min(group.agents.length, DISPLAY_COUNT + 1); // +1 for fold marker
    const agentSpan = Math.max(effectiveAgentCount - 1, 0) * dynamicAgentSpacing + 256;
    const toolSpan = group.isInternal
      ? (toolsData.filter((t) => !t.gatewayId).length - 1) * dynamicToolSpacing + 256
      : (toolsData.filter((t) => t.gatewayId === group.gateway.id).length - 1) *
      dynamicToolSpacing +
      256;
    boxWidths.push(Math.max(agentSpan, toolSpan, 800) + GROUP_BOX_PAD_X);
  });
  // 所有组统一宽度
  const unifiedBoxWidth = Math.max(...boxWidths);
  const boxWidthsUniform = boxWidths.map(() => unifiedBoxWidth);
  const totalWidth = unifiedBoxWidth * gwGroups.length + (gwGroups.length - 1) * 50;
  const groupStartX = 60;
  const cloudW = Math.max(totalWidth, 700);
  nodes.push({
    id: "cloud-node",
    type: "cloud",
    position: { x: groupStartX, y: 220 },
    draggable: false,
    selectable: false,
    data: { label: "", type: "cloud", cloudWidth: cloudW },
  });
  const cloudBottomY = 220 + 500;
  const boxTopY = cloudBottomY + CLOUD_TO_BOX_GAP;
  let cumX = groupStartX;
  gwGroups.forEach((group, gi) => {
    const boxWidth = boxWidthsUniform[gi];
    const gwX = cumX + boxWidth / 2;
    cumX += boxWidth + 50;
    const gwY = boxTopY + 850;
    // 组框先 push（在下方），网关后 push（在上方可点击）
    const groupId = `group-box-${group.gateway.id}`;
    const groupTools = group.isInternal
      ? toolsData.filter((t) => !t.gatewayId)
      : toolsData.filter((t) => t.gatewayId === group.gateway.id);
    const nodeCount = group.agents.length + groupTools.length;
    nodes.push({
      id: groupId,
      type: "group-box",
      position: { x: gwX - boxWidth / 2, y: boxTopY },
      zIndex: 0,
      selectable: false,
      draggable: false,
      style: { pointerEvents: "none" },
      data: {
        type: "group-box",
        width: boxWidth,
        height: GROUP_BOX_HEIGHT,
        label: group.gateway.label,
        nodeCount,
      },
    });
    // 网关在组框之后 push，保证点击不被遮挡
    nodes.push({
      id: group.gateway.id,
      type: "gateway",
      position: { x: gwX - 250, y: gwY },
      zIndex: 2,
      data: {
        label: group.gateway.label,
        type: "gateway",
        isInternal: group.isInternal,
        isExternal: !group.isInternal,
      },
    });
    // 智能体布局：前5+折叠标记+后5紧凑排列，中间隐藏的微偏移避免重叠
    const agentY = boxTopY + 110;
    if (group.agents.length > 0) {
      const displaySlots =
        Math.min(group.agents.length, DISPLAY_COUNT) +
        (group.agents.length > DISPLAY_COUNT ? 1 : 0);
      const effectiveCount = Math.min(group.agents.length, DISPLAY_COUNT + 1);
      const agentStartX = gwX - ((effectiveCount - 1) * dynamicAgentSpacing + 256) / 2;
      const half = DISPLAY_COUNT / 2;
      const hasFold = group.agents.length > DISPLAY_COUNT;
      group.agents.forEach((a, ai) => {
        let x: number;
        if (!hasFold) {
          x = agentStartX + ai * dynamicAgentSpacing;
        } else if (ai < half) {
          x = agentStartX + ai * dynamicAgentSpacing; // 前5个
        } else if (ai >= group.agents.length - half) {
          x = agentStartX + (half + 1 + (ai - (group.agents.length - half))) * dynamicAgentSpacing; // 后5个
        } else {
          // 隐藏的智能体：与折叠标记同一位置（hidden=true 不会渲染）
          x = agentStartX + half * dynamicAgentSpacing;
        }
        nodes.push({
          id: a.id,
          type: "agent",
          position: { x, y: agentY },
          zIndex: 2,
          data: {
            label: a.label,
            type: "agent",
            agentType: a.agentType || "A2A",
            status: a.status || "online",
            isExternalAgent: !group.isInternal,
          },
        });
      });
      // 折叠标记
      if (hasFold) {
        nodes.push({
          id: `fold-marker-${group.gateway.id}`,
          type: "agent",
          position: { x: agentStartX + half * dynamicAgentSpacing, y: agentY },
          zIndex: 2,
          data: {
            label: `${group.agents.length - DISPLAY_COUNT}个`,
            type: "agent",
            agentType: "ANP",
            isFoldMarker: true,
          },
        });
      }
    }
    // 工具布局：同样的逻辑
    const toolY = boxTopY + 1310;
    if (groupTools.length > 0) {
      const half = DISPLAY_COUNT / 2;
      const effectiveToolCount = Math.min(groupTools.length, DISPLAY_COUNT + 1);
      const toolStartX = gwX - ((effectiveToolCount - 1) * dynamicToolSpacing + 256) / 2;
      const hasToolFold = groupTools.length > DISPLAY_COUNT;
      groupTools.forEach((t, ti) => {
        let x: number;
        if (!hasToolFold) {
          x = toolStartX + ti * dynamicToolSpacing;
        } else if (ti < half) {
          x = toolStartX + ti * dynamicToolSpacing;
        } else if (ti >= groupTools.length - half) {
          x = toolStartX + (half + 1 + (ti - (groupTools.length - half))) * dynamicToolSpacing;
        } else {
          // 隐藏的工具：与折叠标记同一位置（hidden=true 不会渲染）
          x = toolStartX + half * dynamicToolSpacing;
        }
        nodes.push({
          id: t.id,
          type: "tool",
          position: { x, y: toolY },
          zIndex: 2,
          data: {
            label: t.label || t.name,
            type: "tool",
            status: t.status || "online",
            ...(group.isInternal ? {} : { isExternalAgent: true, gatewayId: group.gateway.id }),
          },
        });
      });
      if (hasToolFold) {
        nodes.push({
          id: `fold-tool-${group.gateway.id}`,
          type: "tool",
          position: { x: toolStartX + half * dynamicToolSpacing, y: toolY },
          zIndex: 2,
          data: {
            label: `${groupTools.length - DISPLAY_COUNT}个`,
            type: "tool",
            isFoldMarker: true,
          },
        });
      }
    }
  });
  return nodes;
};

let edgeVersion = 0;

// ========== 构建静态拓扑 ==========
const buildStaticTopology = (
  agents: any[],
  tools: any[],
  _relations: any,
  internalGateway: any,
  nodes: any[],
  gateways: any[],
  remoteAgents: any[]
) => {
  edgeVersion++;
  const edges: any[] = [];
  if (!internalGateway) return edges;
  const externalGateways = gateways.filter((g) => g.type === "external");
  const cloudNode = nodes.find((n) => n.id === "cloud-node");

  const addEdge = (
    source: string,
    target: string,
    sourceHandle: string,
    targetHandle: string,
    extraData: any = {},
    style: any = {}
  ) => {
    edges.push({
      id: `${source}-${target}`,
      source,
      target,
      sourceHandle,
      targetHandle,
      type: "default",
      animated: true,
      data: {
        version: edgeVersion,
        pathId: "static",
        hasArrow: false,
        sourceId: source,
        targetId: target,
        ...extraData,
        animations: [],
      },
      style: {
        stroke: "#00C5FF",
        strokeWidth: EDGE_WIDTH.normal,
        opacity: 1,
        strokeDasharray: "10, 10",
        ...style,
      },
    });
  };

  agents.forEach((a) => addEdge(a.id, internalGateway.id, "bottom", "top", {}, { opacity: 1 }));
  // 折叠标记也连到网关
  const foldMarkers = nodes.filter(
    (n) =>
      (n.id?.startsWith("fold-marker-") || n.id?.startsWith("fold-tool-")) &&
      !n.id?.startsWith("fold-tool-")
  );
  // 折叠标记连到各自网关
  foldMarkers.forEach((fm) => {
    if (fm.id?.startsWith("fold-marker-")) {
      const gwId = fm.id.replace("fold-marker-", "");
      const gw = gateways.find((g) => (g.id || g.name) === gwId);
      const isExt = gw && gw.type === "external";
      addEdge(fm.id, gwId, "bottom", isExt ? "top-target" : "top", {}, { opacity: 1 });
    }
  });
  tools
    .filter((t) => !t.gatewayId)
    .forEach((t) => addEdge(internalGateway.id, t.id, "bottom", "top", {}, { opacity: 1 }));
  // 工具折叠标记连线（按网关）
  const toolFoldMarkers = nodes.filter((n) => n.id?.startsWith("fold-tool-"));
  toolFoldMarkers.forEach((fm) => {
    const gwId = fm.id.replace("fold-tool-", "");
    addEdge(gwId, fm.id, "bottom", "top", {}, { opacity: 1 });
  });

  if (cloudNode) {
    const allGateways = [internalGateway, ...externalGateways];
    const gapPositions = calculateGatewayGapPositions(allGateways, nodes);
    const cloudBounds = getCloudBounds(nodes);
    allGateways.forEach((gateway) => {
      const gapX = gapPositions.get(gateway.id || gateway.name) || 0;
      addEdge(
        gateway.id || gateway.name,
        cloudNode.id,
        "right",
        "bottom-target",
        {
          pathType: "gateway-to-cloud",
          gapX,
          cloudData: cloudBounds,
          pathOptions: { borderRadius: 20 },
        },
        { strokeWidth: EDGE_WIDTH.gateway, opacity: 1 }
      );
    });
    externalGateways.forEach((gateway) => {
      const gapX = gapPositions.get(gateway.id || gateway.name) || 0;
      addEdge(
        cloudNode.id,
        gateway.id || gateway.name,
        "bottom",
        "right-target",
        {
          pathType: "cloud-to-gateway",
          gapX,
          cloudData: cloudBounds,
          pathOptions: { borderRadius: 20 },
        },
        { strokeWidth: EDGE_WIDTH.gateway, opacity: 1 }
      );
    });
    externalGateways.forEach((g) => {
      remoteAgents
        .filter((a) => a.gatewayId === g.id)
        .forEach((a) => addEdge(g.id, a.id, "top", "bottom-target", {}, { opacity: 1 }));
      tools
        .filter((t) => t.gatewayId === g.id)
        .forEach((t, ti) => {
          addEdge(g.id, t.id, "bottom", "top", {}, { opacity: 1 });
        });
    });
  }
  return edges;
};

// ========== 主组件 ==========// ========== 主组件 ==========
function TopologyContent() {
  const t = useTranslations("topology");
  const tCommon = useTranslations("common");
  const [selectedNode, setSelectedNode] = useState<any>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [agentsData, setAgentsData] = useState<any[]>([]);
  const [remoteAgentsData, setRemoteAgentsData] = useState<any[]>([]);
  const [gatewaysData, setGatewaysData] = useState<any[]>([]);
  const [toolsData, setToolsData] = useState<any[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [agentStats, setAgentStats] = useState({ a2a: 0, mcp: 0, anp: 0 });
  const [selectedAgent, setSelectedAgent] = useState<string>("all");
  const [visibleAgentIds, setVisibleAgentIds] = useState<Set<string>>(new Set());
  const [visibleToolIds, setVisibleToolIds] = useState<Set<string>>(new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const staticEdgesRef = useRef<any[]>([]);

  const allAgentsForSelect = useMemo(
    () => [...agentsData, ...remoteAgentsData],
    [agentsData, remoteAgentsData]
  );

  const rf = useReactFlow();

  const toggleCollapse = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(groupId)) newSet.delete(groupId);
      else newSet.add(groupId);
      return newSet;
    });
  }, []);

  const applyCollapseState = useCallback(
    (allNodes: any[], allEdges: any[]) => {
      const groupMap = new Map<string, Set<string>>();
      allNodes.forEach((n) => {
        if (n.type === "group-box") {
          const id = n.id;
          const children: string[] = [];
          allNodes.forEach((child) => {
            if (
              child.id !== id &&
              child.position.x >= n.position.x &&
              child.position.x <= n.position.x + (n.data?.width || 600) &&
              child.position.y >= n.position.y &&
              child.position.y <= n.position.y + (n.data?.height || 400)
            ) {
              children.push(child.id);
            }
          });
          groupMap.set(id, new Set(children));
        }
      });

      const newNodes = allNodes.map((n) => {
        if (n.type === "group-box") {
          return { ...n, data: { ...n.data, collapsed: collapsedGroups.has(n.id) } };
        }
        let hidden = false;
        for (const [groupId, children] of groupMap) {
          if (collapsedGroups.has(groupId) && children.has(n.id)) {
            hidden = true;
            break;
          }
        }
        return { ...n, hidden };
      });

      const hiddenNodeIds = new Set(newNodes.filter((n) => n.hidden).map((n) => n.id));
      const newEdges = allEdges.map((e) => ({
        ...e,
        hidden: hiddenNodeIds.has(e.source) || hiddenNodeIds.has(e.target),
      }));

      return { nodes: newNodes, edges: newEdges };
    },
    [collapsedGroups]
  );

  // ========== 智能体窗口化 ==========  // ========== 智能体窗口化 ==========
  const applyAgentWindowing = useCallback(
    (allNodes: any[], visibleAgentIds?: Set<string>, visibleToolIds?: Set<string>) => {
      const hasAgentSet = visibleAgentIds && visibleAgentIds.size > 0;
      const hasToolSet = visibleToolIds && visibleToolIds.size > 0;
      if (!hasAgentSet && !hasToolSet) return allNodes;
      return allNodes.map((n) => {
        if (n.type === "agent" && !n.data?.isFoldMarker && hasAgentSet) {
          return { ...n, hidden: !visibleAgentIds!.has(n.id) };
        }
        if (n.type === "tool" && !n.data?.isFoldMarker && hasToolSet) {
          return { ...n, hidden: !visibleToolIds!.has(n.id) };
        }
        return n;
      });
    },
    []
  );

  // 计算默认可见集合（首尾各 DISPLAY_EDGE 个）
  const getDefaultVisibleSet = useCallback((dataArr: any[]) => {
    if (dataArr.length <= DISPLAY_COUNT) return new Set(dataArr.map((d) => d.id));
    const ids = dataArr.map((d) => d.id);
    return new Set([...ids.slice(0, DISPLAY_EDGE), ...ids.slice(-DISPLAY_EDGE)]);
  }, []);

  // 按网关分组计算默认可见集合
  const getDefaultVisibleSetByGateway = useCallback(
    (agData: any[], rmAgData: any[], tData: any[]) => {
      const agentSet = new Set<string>();
      const toolSet = new Set<string>();
      if (agData.length <= DISPLAY_COUNT) {
        agData.forEach((a) => agentSet.add(a.id));
      } else {
        agData.slice(0, DISPLAY_EDGE).forEach((a) => agentSet.add(a.id));
        agData.slice(-DISPLAY_EDGE).forEach((a) => agentSet.add(a.id));
      }
      const extAgentsByGw = new Map<string, any[]>();
      rmAgData.forEach((a) => {
        const g = a.gatewayId || "ext";
        if (!extAgentsByGw.has(g)) extAgentsByGw.set(g, []);
        extAgentsByGw.get(g)!.push(a);
      });
      extAgentsByGw.forEach((agents) => {
        if (agents.length <= DISPLAY_COUNT) agents.forEach((a) => agentSet.add(a.id));
        else {
          agents.slice(0, DISPLAY_EDGE).forEach((a) => agentSet.add(a.id));
          agents.slice(-DISPLAY_EDGE).forEach((a) => agentSet.add(a.id));
        }
      });
      const internalTools = tData.filter((t) => !t.gatewayId);
      if (internalTools.length <= DISPLAY_COUNT) internalTools.forEach((t) => toolSet.add(t.id));
      else {
        internalTools.slice(0, DISPLAY_EDGE).forEach((t) => toolSet.add(t.id));
        internalTools.slice(-DISPLAY_EDGE).forEach((t) => toolSet.add(t.id));
      }
      const extToolsByGw = new Map<string, any[]>();
      tData
        .filter((t) => t.gatewayId)
        .forEach((t) => {
          const g = t.gatewayId || "ext";
          if (!extToolsByGw.has(g)) extToolsByGw.set(g, []);
          extToolsByGw.get(g)!.push(t);
        });
      extToolsByGw.forEach((tools) => {
        if (tools.length <= DISPLAY_COUNT) tools.forEach((t) => toolSet.add(t.id));
        else {
          tools.slice(0, DISPLAY_EDGE).forEach((t) => toolSet.add(t.id));
          tools.slice(-DISPLAY_EDGE).forEach((t) => toolSet.add(t.id));
        }
      });
      return { agents: agentSet, tools: toolSet };
    },
    []
  );

  const repositionAndCount = useCallback(
    (nodes: any[]) => {
      const gateways = nodes.filter((n) => n.type === "gateway");
      const half = DISPLAY_COUNT / 2;

      // 为每个网关独立排布其关联的智能体和工具
      gateways.forEach((gw) => {
        const gwX = gw.position.x + 250; // 网关视觉中心
        const isInternal = gw.data?.isInternal === true;

        const belongsToGw = (n: any) => {
          if (n.data?.isFoldMarker) return false;
          const nGwId =
            n.data?.gatewayId ||
            (n.data?.isExternalAgent ? n.data?.label?.split(".")[0] : "") ||
            "";
          if (isInternal) return !nGwId;
          return nGwId === gw.id;
        };

        const repositionRow = (nodeType: string, y: number, spacing: number) => {
          const myNodes = nodes.filter((n) => n.type === nodeType && belongsToGw(n));
          if (myNodes.length === 0) return;
          const visibleInRow = myNodes.filter((n) => !n.hidden);
          const hiddenInRow = myNodes.filter((n) => n.hidden);
          if (visibleInRow.length === 0) return;
          const totalCount = myNodes.length;
          const hasFold = totalCount > DISPLAY_COUNT;
          const slots = Math.min(totalCount, DISPLAY_COUNT) + (hasFold ? 1 : 0);
          const startX = gwX - ((slots - 1) * spacing + 256) / 2;
          let slotIdx = 0;
          visibleInRow.forEach((n) => {
            let sx = startX + slotIdx * spacing;
            if (hasFold && slotIdx >= half) sx += spacing;
            n.position.x = sx;
            n.position.y = y;
            slotIdx++;
          });
          const foldX = startX + half * spacing;
          hiddenInRow.forEach((n) => {
            n.position.x = foldX;
            n.position.y = y;
          });
        };

        const myAgents = nodes.filter((n) => n.type === "agent" && belongsToGw(n));
        const myTools = nodes.filter((n) => n.type === "tool" && belongsToGw(n));
        if (myAgents.length > 0) {
          const sp = getDynamicSpacing(Math.min(myAgents.length, DISPLAY_COUNT + 1), 280);
          repositionRow("agent", myAgents[0].position.y, sp);
        }
        if (myTools.length > 0) {
          const sp = getDynamicSpacing(Math.min(myTools.length, DISPLAY_COUNT + 1), 280);
          repositionRow("tool", myTools[0].position.y, sp);
        }
      });

      // 更新折叠标记计数（按网关分组）
      const foldMarkerCounts = new Map<string, { agent: number; tool: number }>();
      gateways.forEach((gw) => {
        const isInternal = gw.data?.isInternal === true;
        const belongsToGw = (n: any) => belongsToGateway(n, gw.id, isInternal);
        foldMarkerCounts.set(gw.id, {
          agent: nodes.filter(
            (n) => n.type === "agent" && n.hidden && !n.data?.isFoldMarker && belongsToGw(n)
          ).length,
          tool: nodes.filter(
            (n) => n.type === "tool" && n.hidden && !n.data?.isFoldMarker && belongsToGw(n)
          ).length,
        });
      });

      return nodes.map((n) => {
        if (n.data?.isFoldMarker) {
          const gwId = n.id?.replace("fold-marker-", "").replace("fold-tool-", "");
          const isTool = n.id?.startsWith("fold-tool-");
          const counts = foldMarkerCounts.get(gwId);
          const count = counts ? (isTool ? counts.tool : counts.agent) : 0;
          return { ...n, data: { ...n.data, label: `${count}个` } };
        }
        return n;
      });
    },
    [visibleAgentIds, visibleToolIds, agentsData, toolsData]
  );

  const buildAndSetStatic = useCallback(
    (
      agents: any[],
      tools: any[],
      relations: any,
      ig: any,
      nodes: any[],
      gateways: any[],
      remoteAgents: any[]
    ) => {
      const newEdges = buildStaticTopology(
        agents,
        tools,
        relations,
        ig,
        nodes,
        gateways,
        remoteAgents
      );
      staticEdgesRef.current = newEdges;
      const { nodes: updatedNodes, edges: updatedEdges } = applyCollapseState(nodes, newEdges);
      const windowedNodes = applyAgentWindowing(updatedNodes, visibleAgentIds, visibleToolIds);
      const finalNodes = repositionAndCount(windowedNodes);
      setNodes(finalNodes);
      setEdges(updatedEdges);
    },
    [
      applyCollapseState,
      applyAgentWindowing,
      visibleAgentIds,
      visibleToolIds,
      repositionAndCount,
      setNodes,
      setEdges,
    ]
  );

  const restoreStaticTopology = useCallback(
    (keepAgent?: boolean) => {
      const ig = gatewaysData.find((g: any) => g.type === "internal");
      const staticEdges = buildStaticTopology(
        agentsData,
        toolsData,
        {},
        ig,
        nodes,
        gatewaysData,
        remoteAgentsData
      );
      staticEdgesRef.current = staticEdges;
      const { nodes: updatedNodes, edges: updatedEdges } = applyCollapseState(nodes, staticEdges);
      const windowedNodes = applyAgentWindowing(updatedNodes, visibleAgentIds, visibleToolIds);
      const finalNodes = repositionAndCount(windowedNodes);
      setNodes(finalNodes);
      setEdges(updatedEdges);
      if (!keepAgent) {
        setSelectedAgent("all");
        const dv = getDefaultVisibleSetByGateway(agentsData, remoteAgentsData, toolsData);
        setVisibleAgentIds(dv.agents);
        setVisibleToolIds(dv.tools);
      }
      setTimeout(() => rf.fitView({ padding: fitViewPadding(0.1), duration: 300 }), 100);
    },
    [
      agentsData,
      toolsData,
      gatewaysData,
      remoteAgentsData,
      nodes,
      applyCollapseState,
      applyAgentWindowing,
      visibleAgentIds,
      visibleToolIds,
      getDefaultVisibleSet,
      setNodes,
      setEdges,
      rf,
    ]
  );

  const handleAgentFilter = useCallback(
    (agentName: string) => {
      setSelectedAgent(agentName);
      if (agentName === "all") {
        restoreStaticTopology(false);
        return;
      }
      const labelToId: Record<string, string> = {};
      agentsData.forEach((a) => (labelToId[a.label] = a.id));
      remoteAgentsData.forEach((a) => (labelToId[a.label] = a.id));
      toolsData.forEach((t) => (labelToId[t.label] = t.id));
      const selectedId = labelToId[agentName] || agentName;
      const dv = getDefaultVisibleSetByGateway(agentsData, remoteAgentsData, toolsData);
      dv.agents.add(selectedId);
      setVisibleAgentIds(dv.agents);
      setVisibleToolIds(dv.tools);
      setTimeout(() => {
        const node = rf.getNodes().find((n) => n.id === selectedId);
        if (node) {
          rf.setCenter(node.position.x + 128, node.position.y + 140, { duration: 600, zoom: 0.8 });
        }
      }, 80);
    },
    [
      agentsData,
      remoteAgentsData,
      toolsData,
      getDefaultVisibleSetByGateway,
      restoreStaticTopology,
      rf,
    ]
  );

  const focusNode = useCallback(
    (nodeId: string) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (node) {
        rf.setCenter(node.position.x + 128, node.position.y + 140, { duration: 600, zoom: 0.8 });
      }
    },
    [nodes, rf]
  );

  useEffect(() => {
    const handler = (e: CustomEvent) => focusNode(e.detail.nodeId);
    window.addEventListener("focus-node", handler as EventListener);
    return () => window.removeEventListener("focus-node", handler as EventListener);
  }, [focusNode]);

  // 重排可见节点位置 + 更新折叠计数
  // visibleAgentIds/visibleToolIds 变化时重新应用窗口化 + 重排 + 边可见性
  useEffect(() => {
    if (!agentsData.length) return;
    setNodes((prev) => {
      const windowed = applyAgentWindowing(prev, visibleAgentIds, visibleToolIds);
      const finalNodes = repositionAndCount(windowed);
      const hiddenIds = new Set(
        finalNodes.filter((n) => n.hidden && !n.data?.isFoldMarker).map((n) => n.id)
      );
      // 延迟更新边，确保节点已更新
      setTimeout(() => {
        setEdges((ePrev) =>
          ePrev.map((e) => ({ ...e, hidden: hiddenIds.has(e.source) || hiddenIds.has(e.target) }))
        );
      }, 0);
      return finalNodes;
    });
  }, [visibleAgentIds, visibleToolIds]);

  // ========== 详情面板开关时触发 ReactFlow 自适应 ==========
  useEffect(() => {
    // 等 CSS transition 完成后再触发放大
    const t1 = setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 350);
    const t2 = setTimeout(() => {
      rf.fitView({ padding: fitViewPadding(0.1), duration: 300 });
    }, 500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [detailOpen, rf]);

  // ========== MiniMap 点击定位 ==========
  // MiniMap 组件类型排除了 onClick，通过原生 DOM 事件实现点击跳转
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const el = document.querySelector(".react-flow__minimap") as HTMLElement;
      if (!el || !el.contains(e.target as Node)) return;
      const rect = el.getBoundingClientRect();
      const ratioX = (e.clientX - rect.left) / rect.width;
      const ratioY = (e.clientY - rect.top) / rect.height;
      const svg = el.querySelector("svg");
      if (!svg) return;
      const vb = svg.viewBox.baseVal;
      const targetX = vb.x + ratioX * vb.width;
      const targetY = vb.y + ratioY * vb.height;
      rf.setCenter(targetX, targetY, { zoom: rf.getViewport().zoom, duration: 400 });
    };
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [rf]);

  // ========== 加载拓扑数据 ==========
  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const td = await fetchTopologyData();
        const agents = transformAgents(td.agents || []);
        const gateways = transformGateways(td.gateways || []);
        const tools = transformTools(td.tools || [], td["remote-tools"]);
        const remoteAgents = transformRemoteAgents(td["remote-agents"] || []);
        setAgentsData(agents);
        setRemoteAgentsData(remoteAgents);
        setGatewaysData(gateways);
        setToolsData(tools);
        setAgentStats(getAgentStats([...agents, ...remoteAgents]));
        const calcNodes = calculateNodePositions(agents, gateways, tools, remoteAgents);
        const ig = gateways.find((g) => g.type === "internal");
        const staticEdges = buildStaticTopology(
          agents,
          tools,
          {},
          ig,
          calcNodes,
          gateways,
          remoteAgents
        );
        staticEdgesRef.current = staticEdges;
        const { nodes: updatedNodes, edges: updatedEdges } = applyCollapseState(
          calcNodes,
          staticEdges
        );
        // 应用智能体窗口折叠（用局部变量避免闭包空值）
        const dv = getDefaultVisibleSetByGateway(agents, remoteAgents, tools);
        setVisibleAgentIds(dv.agents);
        setVisibleToolIds(dv.tools);
        const windowedNodes = applyAgentWindowing(updatedNodes, dv.agents, dv.tools);
        const finalNodes = repositionAndCount(windowedNodes);
        setNodes(finalNodes);
        setEdges(updatedEdges);
        setLoading(false);
        setTimeout(() => {
          const allNodes = rf.getNodes();
          const visNodes = allNodes.filter((n) => !n.hidden);
          if (visNodes.length > 0) {
            let minX = Infinity,
              minY = Infinity,
              maxX = -Infinity,
              maxY = -Infinity;
            visNodes.forEach((n) => {
              const w = n.measured?.width ?? n.width ?? 256;
              const h = n.measured?.height ?? n.height ?? 280;
              minX = Math.min(minX, n.position.x);
              minY = Math.min(minY, n.position.y);
              maxX = Math.max(maxX, n.position.x + w);
              maxY = Math.max(maxY, n.position.y + h);
            });
            rf.fitBounds(
              { x: minX, y: minY - 40, width: maxX - minX, height: maxY - minY + 80 },
              { padding: 0.02, duration: 300 }
            );
          } else {
            rf.fitView({ padding: fitViewPadding(0.08), duration: 300 });
          }
        }, 200);
      } catch (e) {
        console.error(e);
        setLoading(false);
      }
    })();
  }, []);

  const onNodeClick = async (_: any, node: any) => {
    if (node.type === "cloud" || node.type === "group-box") return;
    if (node.data?.isFoldMarker) {
      const isTool = node.id?.startsWith("fold-tool-");
      const gwId = node.id?.replace("fold-marker-", "").replace("fold-tool-", "");
      const allNodes = rf.getNodes();
      const gwNode = allNodes.find((n) => n.id === gwId);
      const isInternal = gwNode?.data?.isInternal === true;
      const kind = isTool ? "tool" : "agent";
      const siblings = allNodes.filter(
        (n) => n.type === kind && belongsToGateway(n, gwId, isInternal)
      );
      const hiddenNodes = siblings.filter((n) => n.hidden);
      setSelectedNode({
        ...node,
        _anchorPosition: { x: 0, y: 0 },
        _foldInfo: {
          kind,
          gatewayLabel: gwNode?.data?.label || tCommon("unknown"),
          total: siblings.length,
          shown: siblings.length - hiddenNodes.length,
          hidden: hiddenNodes.length,
          hiddenLabels: hiddenNodes.map((n) => String(n.data?.label ?? "")),
        },
      });
      setDetailOpen(true);
      return;
    }
    let details: any = null;
    if (node.type === "agent") {
      try {
        details = await fetchAgentDetail(node.data.label, node.data.agentType);
      } catch {
        details = {
          url: tCommon("unknown"),
          description: tCommon("noDescription"),
          skills: [],
          status: node.data.status,
        };
      }
    } else if (node.type === "gateway") {
      try {
        details = await fetchGatewayDetail(node.data.label);
      } catch {
        details = {
          address: tCommon("unknown"),
          port: 0,
          agentStats: { total: 0, a2a: 0, mcp: 0, anp: 0 },
        };
      }
    } else if (node.type === "tool") {
      try {
        details = await fetchToolDetail(node.data.label);
      } catch {
        details = {
          address: tCommon("unknown"),
          description: tCommon("noDescription"),
          status: node.data.status,
        };
      }
    }
    const el = document.querySelector(`.react-flow__node[data-id="${node.id}"]`);
    let anchor = { x: (node.position?.x || 0) + 270, y: node.position?.y || 0 };
    if (el) {
      const r = el.getBoundingClientRect();
      anchor =
        node.type === "agent" && !node.data?.isExternalAgent
          ? { x: r.right + 12, y: r.top - 480 }
          : { x: r.right + 16, y: r.top - 60 };
    }
    setSelectedNode({
      ...node,
      _anchorPosition: anchor,
      details,
    });
    setDetailOpen(true);
  };

  if (loading)
    return (
      <div className="flex items-center justify-center h-[600px]">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400 mx-auto mb-4" />
          <p className="text-slate-400">{t("loading")}</p>
        </div>
      </div>
    );

  return (
    <div className="gw-page topology-page container mx-auto py-2 px-2">
      <div className="topology-header mb-6">
        <h1 className="page-title tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground mt-1 text-primary-cyan-50">{t("description")}</p>
        <div className="topology-stats mt-4 flex items-center space-x-6 text-sm text-muted-foreground">
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 bg-green-500 rounded-full"></div>
            <span>{t("stats.a2a", { count: agentStats.a2a })}</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 bg-primary rounded-full"></div>
            <span>{t("stats.mcp", { count: agentStats.mcp })}</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 bg-orange-500 rounded-full"></div>
            <span>{t("stats.anp", { count: agentStats.anp })}</span>
          </div>
        </div>
      </div>
      <div className="flex overflow-hidden" style={{ height: "calc(100vh - 300px)" }}>
        <div
          className="topology-canvas relative bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 shadow-xl overflow-hidden rounded-l-xl"
          style={{
            flex: 1,
            backgroundImage: `url('${publicAssetPath("icons/topology/background.png")}')`,
            paddingTop: "8px",
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
          }}
        >
          <div className="topology-legend absolute top-4 right-4 z-10 flex items-center gap-3 p-1.5 backdrop-blur-sm rounded-lg">
            <div className="flex items-center gap-1.5">
              <div className="w-2.5 h-2.5 rounded-full bg-green-500 shadow-lg shadow-green-500/50"></div>
              <span className="text-xs text-slate-300">{t("legend.online")}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-2.5 h-2.5 rounded-full bg-red-500"></div>
              <span className="text-xs text-slate-300">{t("legend.offline")}</span>
            </div>
          </div>
          <div
            className="topology-overlay-controls absolute top-0 left-0 z-10 flex items-center gap-1.5 p-1 m-1 rounded-lg"
          >
            <span className="text-[12px]" style={{ color: "rgb(0, 197, 255)", fontFamily: "PingFang SC" }}>
              智能体
            </span>
            <select
              className="topology-overlay-select min-w-[60px] max-w-[220px] truncate"
              value={selectedAgent}
              onChange={(e) => handleAgentFilter(e.target.value)}
            >
              <option value="all">全部</option>
              {allAgentsForSelect.map((a) => (
                <option key={a.id} value={a.label}>
                  {a.label}
                </option>
              ))}
            </select>
            <div className="w-px h-3.5 bg-slate-700/50"></div>
            <span className="text-[12px]" style={{ color: "rgb(0, 197, 255)", fontFamily: "PingFang SC" }}>
              搜索
            </span>
            <input
              className="topology-overlay-input min-w-[60px] max-w-[220px] truncate"
              placeholder="智能体名称"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const name = (e.target as HTMLInputElement).value.trim();
                  if (name) {
                    const allNodes = rf.getNodes();
                    const node = allNodes.find(
                      (n) => n.data?.label === name || n.data?.label?.includes(name)
                    );
                    if (node && !node.hidden) {
                      rf.setCenter(node.position.x + 128, node.position.y + 140, {
                        zoom: 0.6,
                        duration: 500,
                      });
                    }
                  }
                }
              }}
            />
          </div>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeClick={onNodeClick}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={{ padding: fitViewPadding(0.1) }}
            attributionPosition="bottom-left"
            minZoom={0.1}
            maxZoom={2}
            onlyRenderVisibleElements={true}
          >
            <Background color="rgba(78, 178, 253, 0.14)" gap={18} />
            {/* MiniMap 标签 */}
            <div
              className="topology-minimap-label"
              style={{
                position: "absolute",
                top: 70,
                left: 6,
                zIndex: 15,
                pointerEvents: "none",
              }}
            >
              <span
                style={{
                  color: "rgba(0,197,255,0.45)",
                  fontSize: "12px",
                  fontFamily: "PingFang SC",
                  fontWeight: 500,
                }}
              >
                小地图
              </span>
            </div>
            {/* MiniMap - 小地图 */}
            <MiniMap
              position="top-left"
              zoomable
              pannable
              nodeColor={(node) => {
                if (node.hidden) return "#4a5568";
                if (node.type === "group-box") return "#2d3748";
                switch (node.type) {
                  case "agent":
                    return "#00C5FF";
                  case "tool":
                    return "#FFD700";
                  case "gateway":
                    return "#FF6B6B";
                  default:
                    return "#718096";
                }
              }}
              nodeStrokeWidth={1}
              nodeBorderRadius={4}
              maskColor="transparent"
              className="topology-minimap [&>svg]:!bg-transparent !bg-transparent"
              style={{
                width: 150,
                height: 100,
                border: "1px solid rgba(0,197,255,0.3)",
                borderRadius: "4px",
              }}
            />
          </ReactFlow>
        </div>
        {detailOpen && selectedNode && (
          <div
            className="topology-detail-panel flex-shrink-0 flex flex-col"
            style={{
              width: "340px",
              maxWidth: "340px",
              minWidth: 0,
              height: "100%",
              overflow: "hidden",
              background:
                "linear-gradient(180deg, rgba(8, 20, 48, 0.92) 0%, rgba(10, 22, 53, 0.88) 100%)",
              borderLeft: "1px solid rgba(0, 197, 255, 0.18)",
              boxShadow: "inset 1px 0 0 rgba(0, 197, 255, 0.06)",
            }}
          >
            <div className="p-4 relative min-w-0 flex-1 flex flex-col overflow-hidden">
              <button
                onClick={() => {
                  setDetailOpen(false);
                  setSelectedNode(null);
                }}
                className="absolute top-3 right-3 w-7 h-7 flex items-center justify-center rounded transition-colors"
                style={{
                  fontSize: "14px",
                  lineHeight: "1",
                  color: "rgba(148, 163, 184, 0.9)",
                  background: "rgba(35, 81, 127, 0.25)",
                  border: "1px solid rgba(35, 81, 127, 0.45)",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = "#F8FAFC";
                  e.currentTarget.style.background = "rgba(0, 197, 255, 0.15)";
                  e.currentTarget.style.borderColor = "rgba(0, 197, 255, 0.35)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "rgba(148, 163, 184, 0.9)";
                  e.currentTarget.style.background = "rgba(35, 81, 127, 0.25)";
                  e.currentTarget.style.borderColor = "rgba(35, 81, 127, 0.45)";
                }}
              >
                ✕
              </button>
              {selectedNode ? (
                <div className="min-w-0 flex-1 flex flex-col overflow-hidden">
                  <div className="mb-4 pr-8 min-w-0 flex-shrink-0">
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        padding: "2px 8px",
                        marginBottom: "10px",
                        borderRadius: "4px",
                        background: "rgba(0, 197, 255, 0.1)",
                        border: "1px solid rgba(0, 197, 255, 0.25)",
                        color: "#00C5FF",
                        fontFamily: "PingFang SC",
                        fontSize: "11px",
                        letterSpacing: "0.02em",
                      }}
                    >
                      {selectedNode._foldInfo
                        ? selectedNode._foldInfo.kind === "tool"
                          ? "工具折叠"
                          : "智能体折叠"
                        : selectedNode.data.type === "gateway"
                          ? "网关"
                          : selectedNode.data.type === "tool"
                            ? "工具"
                            : selectedNode.data.agentType || "智能体"}
                    </div>
                    <div className="flex items-start gap-2.5 min-w-0">
                      {!selectedNode._foldInfo && (
                        <div
                          className="w-2.5 h-2.5 rounded-full flex-shrink-0 mt-1.5"
                          style={{
                            background:
                              selectedNode.data.status === "online" ? "#1BCB58" : "#E14419",
                            boxShadow:
                              selectedNode.data.status === "online"
                                ? "0 0 8px rgba(27, 203, 88, 0.55)"
                                : "0 0 8px rgba(225, 68, 25, 0.45)",
                          }}
                        ></div>
                      )}
                      <span
                        className="text-slate-100 min-w-0"
                        style={{
                          fontFamily: "PingFang SC",
                          fontSize: "16px",
                          fontWeight: 600,
                          lineHeight: "1.4",
                          wordBreak: "break-word",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {selectedNode._foldInfo
                          ? selectedNode._foldInfo.kind === "tool"
                            ? "未展示的工具"
                            : "未展示的智能体"
                          : selectedNode.data.label}
                      </span>
                    </div>
                    {selectedNode._foldInfo && (
                      <div
                        style={{
                          marginTop: "8px",
                          color: "rgba(148, 163, 184, 0.95)",
                          fontFamily: "PingFang SC",
                          fontSize: "12px",
                          lineHeight: "1.5",
                        }}
                      >
                        拓扑中最多展示 {DISPLAY_COUNT} 个，其余收纳于此
                      </div>
                    )}
                  </div>

                  {selectedNode._foldInfo && (
                    <div
                      className="mb-4 grid grid-cols-3 gap-2 flex-shrink-0"
                      style={{ fontFamily: "PingFang SC" }}
                    >
                      {[
                        { label: "总数", value: selectedNode._foldInfo.total },
                        { label: "已展示", value: selectedNode._foldInfo.shown },
                        { label: "未展示", value: selectedNode._foldInfo.hidden },
                      ].map((item) => (
                        <div
                          key={item.label}
                          style={{
                            padding: "10px 8px",
                            borderRadius: "6px",
                            background: "rgba(0, 197, 255, 0.06)",
                            border: "1px solid rgba(0, 197, 255, 0.16)",
                            textAlign: "center",
                          }}
                        >
                          <div
                            style={{
                              color: "#00C5FF",
                              fontSize: "18px",
                              fontWeight: 600,
                              lineHeight: "1.2",
                            }}
                          >
                            {item.value}
                          </div>
                          <div
                            style={{
                              marginTop: "4px",
                              color: "rgba(148, 163, 184, 0.9)",
                              fontSize: "11px",
                            }}
                          >
                            {item.label}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div
                    className="flex-shrink-0"
                    style={{
                      padding: "2px 12px",
                      borderRadius: "8px",
                      background: "rgba(15, 30, 64, 0.55)",
                      border: "1px solid rgba(35, 81, 127, 0.45)",
                    }}
                  >
                    {selectedNode._foldInfo && (
                      <InfoRow label="所属网关" value={selectedNode._foldInfo.gatewayLabel} />
                    )}
                    {!selectedNode._foldInfo && selectedNode.data.type === "agent" && (
                      <>
                        <InfoRow label="服务地址" value={selectedNode.details?.url} />
                        <InfoRow label="概述" value={selectedNode.details?.description} />
                        {selectedNode.data.agentType !== "MCP" && (
                          <InfoRow
                            label="能力列表"
                            value={selectedNode.details?.skills?.join("、")}
                          />
                        )}
                      </>
                    )}
                    {!selectedNode._foldInfo && selectedNode.data.type === "tool" && (
                      <InfoRow label="服务地址" value={selectedNode.details?.address} />
                    )}
                    {selectedNode.data.type === "gateway" && (
                      <InfoRow label="地址" value={selectedNode.details?.address} />
                    )}
                  </div>

                  {selectedNode._foldInfo?.hiddenLabels?.length > 0 && (
                    <div className="mt-4 flex-1 min-h-0 flex flex-col overflow-hidden">
                      <div
                        className="mb-2 flex items-center justify-between flex-shrink-0"
                        style={{ color: "#00C5FF", fontFamily: "PingFang SC", fontSize: "12px" }}
                      >
                        <span>未展示列表</span>
                        <span style={{ color: "rgba(148, 163, 184, 0.85)" }}>
                          {selectedNode._foldInfo.hidden} 个
                        </span>
                      </div>
                      <div className="topology-detail-scroll space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
                        {selectedNode._foldInfo.hiddenLabels.map((lbl: string, i: number) => (
                          <div
                            key={i}
                            title={lbl}
                            className="min-w-0 flex items-start gap-2"
                            style={{
                              padding: "8px 10px",
                              borderRadius: "6px",
                              background: "rgba(15, 30, 64, 0.45)",
                              border: "1px solid rgba(35, 81, 127, 0.4)",
                            }}
                          >
                            <span
                              style={{
                                flexShrink: 0,
                                color: "rgba(0, 197, 255, 0.65)",
                                fontFamily: "PingFang SC",
                                fontSize: "11px",
                                lineHeight: "1.5",
                                minWidth: "18px",
                              }}
                            >
                              {String(i + 1).padStart(2, "0")}
                            </span>
                            <span
                              style={{
                                color: "#E2E8F0",
                                fontFamily: "PingFang SC",
                                fontSize: "12px",
                                lineHeight: "1.5",
                                wordBreak: "break-word",
                                overflowWrap: "anywhere",
                              }}
                            >
                              {lbl}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-8 text-center text-slate-500 text-sm">点击拓扑节点查看详情</div>
              )}
            </div>
          </div>
        )}
      </div>
      <style jsx global>{`
        html,
        body {
          overflow: hidden;
        }
        .react-flow__attribution {
          display: none !important;
        }
        @keyframes breath {
          0%,
          100% {
            border-color: #3371a4;
            box-shadow: 0 0 20px rgba(51, 113, 164, 0.15);
          }
          50% {
            border-color: #00c5ff;
            box-shadow: 0 0 40px rgba(0, 197, 255, 0.25);
          }
        }
        .react-flow__node.selected {
          box-shadow: 0 0 0 3px ${HIGHLIGHT_COLOR} !important;
          border-radius: 16px;
        }
        .topology-info-row:last-child {
          border-bottom: none !important;
        }
        /* 右侧详情：隐藏灰色系统滚动条，保留滚轮滚动 */
        .topology-detail-panel,
        .topology-detail-scroll {
          scrollbar-width: none;
          -ms-overflow-style: none;
        }
        .topology-detail-panel::-webkit-scrollbar,
        .topology-detail-scroll::-webkit-scrollbar {
          width: 0 !important;
          height: 0 !important;
          display: none !important;
        }
        /* 骨干网云节点：不可选中、无高亮边框 */
        .react-flow__node-cloud,
        .react-flow__node-cloud.selected {
          box-shadow: none !important;
          outline: none !important;
          cursor: default !important;
        }
        /* 组框穿透点击，避免盖住内部智能体/网关 */
        .react-flow__node-group-box {
          pointer-events: none !important;
          z-index: 0 !important;
        }
        .react-flow__node-group-box button {
          pointer-events: auto !important;
        }
        .react-flow__edge-path {
          marker-end: none !important;
        }
        .react-flow__minimap {
          top: 58px !important;
          margin-left: 4px !important;
        }
        .react-flow__minimap,
        .react-flow__minimap svg,
        .react-flow__minimap svg rect:first-child {
          background: transparent !important;
          background-color: transparent !important;
        }
      `}</style>
    </div>
  );
}

export default function TopologyViewReactFlow() {
  return (
    <ReactFlowProvider>
      <TopologyContent />
    </ReactFlowProvider>
  );
}
