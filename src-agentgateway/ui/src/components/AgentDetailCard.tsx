import React, { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Activity, Server, Box, Network, X } from "lucide-react";
import { useTranslations } from "@/lib/i18n";

export interface AgentDetailData {
  label: string;
  status: "online" | "offline";
  url?: string;
  description?: string;
  skills?: string[];
  agentType?: "A2A" | "MCP" | "ANP";
  outboundAgents?: string[];
  outboundTools?: string[];
  inboundAgents?: string[];
}

interface AgentDetailCardProps {
  data: AgentDetailData;
  onClose?: () => void;
  anchorPosition?: { x: number; y: number };
  inline?: boolean;
}

export const AgentDetailCard: React.FC<AgentDetailCardProps> = ({
  data,
  onClose,
  anchorPosition,
  inline,
}) => {
  const t = useTranslations("topology");
  const cardRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState({ left: 20, top: 20 });
  const [isDragging, setIsDragging] = React.useState(false);
  const dragOffset = useRef({ x: 0, y: 0 });
  const posRef = useRef(position);
  posRef.current = position;

  // 拖拽
  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).tagName === "BUTTON") return;
    setIsDragging(true);
    dragOffset.current = { x: e.clientX - posRef.current.left, y: e.clientY - posRef.current.top };
  };

  useEffect(() => {
    if (!isDragging) return;
    const handleMove = (e: MouseEvent) => {
      const cardWidth = cardRef.current?.offsetWidth || 520;
      const cardHeight = cardRef.current?.offsetHeight || 400;
      const l = Math.max(0, Math.min(e.clientX - dragOffset.current.x, window.innerWidth - cardWidth));
      const t = Math.max(0, Math.min(e.clientY - dragOffset.current.y, window.innerHeight - cardHeight));
      setPosition({ left: l, top: t });
    };
    const handleUp = () => setIsDragging(false);
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [isDragging]);

  // 安全访问 data 属性
  const isOnline = data?.status === "online";
  const isA2A = data?.agentType === "A2A";
  const isMCP = data?.agentType === "MCP";
  const isANP = data?.agentType === "ANP";

  const getTypeInfo = () => {
    switch (data?.agentType) {
      case "A2A":
        return {
          icon: <Activity className="h-4 w-4 text-green-400" />,
          label: t("agentTypes.a2a"),
          color: "border-green-500/30 bg-green-500/10 text-green-400",
        };
      case "MCP":
        return {
          icon: <Server className="h-4 w-4 text-blue-400" />,
          label: t("agentTypes.mcp"),
          color: "border-blue-500/30 bg-blue-500/10 text-blue-400",
        };
      case "ANP":
        return {
          icon: <Network className="h-4 w-4 text-orange-400" />,
          label: t("agentTypes.anp"),
          color: "border-orange-500/30 bg-orange-500/10 text-orange-400",
        };
      default:
        return {
          icon: <Activity className="h-4 w-4 text-slate-400" />,
          label: t("agentTypes.agent"),
          color: "border-slate-500/30 bg-slate-500/10 text-slate-400",
        };
    }
  };

  const typeInfo = getTypeInfo();

  // 计算卡片位置 - 支持向上弹出
  useEffect(() => {
    if (anchorPosition) {
      const cardWidth = 520;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      let left = Math.max(0, Math.min(anchorPosition.x, viewportWidth - cardWidth));
      let top = Math.max(0, anchorPosition.y);

      const cardHeight = cardRef.current?.offsetHeight || 400;
      if (top + cardHeight > viewportHeight) {
        top = viewportHeight - cardHeight;
      }
      if (top < 0) top = 0;

      setPosition({ left, top });
    }
  }, [anchorPosition]);

  if (!data) return null;
  if (!inline && !anchorPosition) return null;

  const labelStyle = {
    textAlign: "right" as const,
    color: "#00C5FF",
    fontFamily: "PingFang SC",
    fontWeight: 400,
    fontSize: "12px",
    lineHeight: "100%",
    letterSpacing: "0%",
    paddingRight: "12px",
  };

  const contentStyle = {
    color: "#E2E8F0",
    fontFamily: "PingFang SC",
    fontWeight: 400,
    fontSize: "12px",
    lineHeight: "100%",
    letterSpacing: "0%",
  };

  const tableBorderStyle = {
    borderCollapse: "collapse" as const,
    width: "100%",
    border: "1px solid #23517F99",
  };

  const tdBorderStyle = {
    borderBottom: "1px solid #23517F99",
    borderRight: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
  };

  const lastTdBorderStyle = {
    borderBottom: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
    borderRight: "none",
  };

  const firstColBorderStyle = {
    borderBottom: "1px solid #23517F99",
    borderRight: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
  };

  const lastRowFirstColStyle = {
    borderBottom: "1px solid #23517F99",
    borderRight: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
  };

  // 渲染能力列表 - 用顿号分隔
  const renderSkills = () => {
    if (!data.skills || data.skills.length === 0) {
      return <span>—</span>;
    }
    return <span style={{ color: "#00C5FF", fontFamily: "PingFang SC", fontWeight: 400, fontSize: "12px", lineHeight: "100%", letterSpacing: "0%" }}>{data.skills.join("、")}</span>;
  };

  return (
    <div
      ref={cardRef}
      className="fixed z-50 rounded-xl overflow-hidden"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        width: "520px",
        maxWidth: "calc(100vw - 40px)",
        maxHeight: "calc(100vh - 40px)",
        background: "#0A163580",
        border: "1px solid #23517F99",
        backdropFilter: "blur(12px)",
      }}
    >
      <button
        onClick={onClose}
        className="absolute top-3 right-3 z-10 text-slate-400 hover:text-slate-200 transition-colors"
      >
        <X className="h-5 w-5" />
      </button>

      <div className="p-4 pb-2 pr-8 cursor-grab active:cursor-grabbing" onMouseDown={handleMouseDown}>
        <div className="flex items-center gap-3 flex-wrap">
          <div className={`p-1.5 rounded-lg ${typeInfo.color} border`}>{typeInfo.icon}</div>
          <div>
            <h3
              className="font-semibold text-slate-100 text-lg"
              style={{ fontFamily: "PingFang SC" }}
            >
              {data.label || "—"}
            </h3>
            <div className="flex items-center gap-2 mt-0.5">
              <Badge
                variant={isOnline ? "default" : "secondary"}
                className="text-[10px] px-1.5 py-0"
              >
                {isOnline ? "● " + t("status.online") : "● " + t("status.offline")}
              </Badge>
              <Badge
                variant="outline"
                className="text-[10px] px-1.5 py-0 border-slate-600 text-slate-300"
              >
                {typeInfo.label}
              </Badge>
            </div>
          </div>
        </div>
      </div>

      <div className="px-4 pb-4">
        <table style={tableBorderStyle}>
          <tbody>
            {isA2A ? (
              // A2A: 服务地址 + 概述 + 能力列表
              <>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...firstColBorderStyle }}
                  >
                    {t("detail.serviceAddress")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...tdBorderStyle }}>
                    <span className="break-all">{data.url || "—"}</span>
                  </td>
                </tr>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...firstColBorderStyle }}
                  >
                    {t("detail.overview")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...tdBorderStyle }}>
                    {data.description || "—"}
                  </td>
                </tr>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...lastRowFirstColStyle }}
                  >
                    {t("detail.skills")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...lastTdBorderStyle }}>
                    {renderSkills()}
                  </td>
                </tr>
              </>
            ) : isMCP ? (
              // MCP: 服务地址 + 概述
              <>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...firstColBorderStyle }}
                  >
                    {t("detail.serviceAddress")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...tdBorderStyle }}>
                    <span className="break-all">{data.url || "—"}</span>
                  </td>
                </tr>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...lastRowFirstColStyle }}
                  >
                    {t("detail.overview")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...lastTdBorderStyle }}>
                    {data.description || "—"}
                  </td>
                </tr>
              </>
            ) : isANP ? (
              // ANP: 服务地址 + 概述 + 能力列表
              <>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...firstColBorderStyle }}
                  >
                    {t("detail.serviceAddress")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...tdBorderStyle }}>
                    <span className="break-all">{data.url || "—"}</span>
                  </td>
                </tr>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...firstColBorderStyle }}
                  >
                    {t("detail.overview")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...tdBorderStyle }}>
                    {data.description || "—"}
                  </td>
                </tr>
                <tr>
                  <td
                    className="py-2.5 w-28 align-top"
                    style={{ ...labelStyle, ...lastRowFirstColStyle }}
                  >
                    {t("detail.skills")}
                  </td>
                  <td className="py-2.5 pl-3" style={{ ...contentStyle, ...lastTdBorderStyle }}>
                    {renderSkills()}
                  </td>
                </tr>
              </>
            ) : (
              // 未知类型: 仅服务地址
              <tr>
                <td
                  className="py-2.5 w-28 align-top"
                  style={{ ...labelStyle, ...firstColBorderStyle }}
                >
                  {t("detail.serviceAddress")}
                </td>
                <td className="py-2.5 pl-3" style={{ ...contentStyle, ...lastTdBorderStyle }}>
                  <span className="break-all">{data.url || "—"}</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>

      </div>
    </div>
  );
};

// 工具详情卡片 - 只展示名称、在线状态、服务地址
interface ToolDetailData {
  label: string;
  status?: "online" | "offline";
  address?: string;
}

export const ToolDetailCard: React.FC<{
  data: ToolDetailData;
  onClose?: () => void;
  anchorPosition?: { x: number; y: number };
  inline?: boolean;
}> = ({ data, onClose, anchorPosition, inline }) => {
  const t = useTranslations("topology");
  const cardRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState({ left: 20, top: 20 });
  const isOnline = data?.status === "online";

  const labelStyle = {
    textAlign: "right" as const,
    color: "#00C5FF",
    fontFamily: "PingFang SC",
    fontWeight: 400,
    fontSize: "12px",
    lineHeight: "100%",
    letterSpacing: "0%",
    paddingRight: "12px",
  };

  const contentStyle = {
    color: "#E2E8F0",
    fontFamily: "PingFang SC",
    fontWeight: 400,
    fontSize: "12px",
    lineHeight: "100%",
    letterSpacing: "0%",
  };

  const tableBorderStyle = {
    borderCollapse: "collapse" as const,
    width: "100%",
    border: "1px solid #23517F99",
  };

  const firstColBorderStyle = {
    borderBottom: "1px solid #23517F99",
    borderRight: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
  };

  const lastTdBorderStyle = {
    borderBottom: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
    borderRight: "none",
  };

  useEffect(() => {
    if (anchorPosition) {
      let left = anchorPosition.x;
      let top = anchorPosition.y;
      const cardWidth = 520;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      if (left + cardWidth > viewportWidth - 20) {
        left = viewportWidth - cardWidth - 20;
      }
      if (left < 20) left = 20;

      const cardHeight = cardRef.current?.offsetHeight || 180;
      if (top + cardHeight > viewportHeight - 20) {
        top = viewportHeight - cardHeight - 20;
      }
      if (top < 20) top = 20;

      setPosition({ left, top });
    }
  }, [anchorPosition]);

  if (!data) return null;
  if (!inline && !anchorPosition) return null;

  return (
    <div
      ref={cardRef}
      className="fixed z-50 rounded-xl overflow-hidden"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        width: "520px",
        maxWidth: "calc(100vw - 40px)",
        maxHeight: "calc(100vh - 40px)",
        background: "#0A163580",
        border: "1px solid #23517F99",
        backdropFilter: "blur(12px)",
      }}
    >
      <button
        onClick={onClose}
        className="absolute top-3 right-3 z-10 text-slate-400 hover:text-slate-200 transition-colors"
      >
        <X className="h-5 w-5" />
      </button>

      <div className="p-4 pb-2 pr-8">
        <div className="flex items-center gap-3">
          <div className="p-1.5 rounded-lg bg-blue-500/10 border border-blue-500/30">
            <Box className="h-4 w-4 text-blue-400" />
          </div>
          <div>
            <h3
              className="font-semibold text-slate-100 text-lg"
              style={{ fontFamily: "PingFang SC" }}
            >
              {data.label || "—"}
            </h3>
            {data.status && (
              <Badge
                variant={isOnline ? "default" : "secondary"}
                className="text-[10px] px-1.5 py-0 mt-0.5"
              >
                {isOnline ? "● " + t("status.online") : "● " + t("status.offline")}
              </Badge>
            )}
          </div>
        </div>
      </div>

      <div className="px-4 pb-4">
        <table style={tableBorderStyle}>
          <tbody>
            <tr>
              <td
                className="py-2.5 w-28 align-top"
                style={{ ...labelStyle, ...firstColBorderStyle }}
              >
                {t("detail.serviceAddress")}
              </td>
              <td className="py-2.5 pl-3" style={{ ...contentStyle, ...lastTdBorderStyle }}>
                <span className="break-all">{data.address || "—"}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

// 网关详情卡片 - 只展示对外业务地址（纯IP，无端口）
interface GatewayDetailData {
  label: string;
  address?: string;
  port?: number;
}

export const GatewayDetailCard: React.FC<{
  data: GatewayDetailData;
  onClose?: () => void;
  anchorPosition?: { x: number; y: number };
  inline?: boolean;
}> = ({ data, onClose, anchorPosition, inline }) => {
  const t = useTranslations("topology");
  const cardRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState({ left: 20, top: 20 });

  const labelStyle = {
    textAlign: "right" as const,
    color: "#00C5FF",
    fontFamily: "PingFang SC",
    fontWeight: 400,
    fontSize: "12px",
    lineHeight: "100%",
    letterSpacing: "0%",
    paddingRight: "12px",
  };

  const contentStyle = {
    color: "#E2E8F0",
    fontFamily: "PingFang SC",
    fontWeight: 400,
    fontSize: "12px",
    lineHeight: "100%",
    letterSpacing: "0%",
  };

  const tableBorderStyle = {
    borderCollapse: "collapse" as const,
    width: "100%",
    border: "1px solid #23517F99",
  };

  const firstColBorderStyle = {
    borderBottom: "1px solid #23517F99",
    borderRight: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
  };

  const lastTdBorderStyle = {
    borderBottom: "1px solid #23517F99",
    borderLeft: "1px solid #23517F99",
    borderTop: "1px solid #23517F99",
    borderRight: "none",
  };

  useEffect(() => {
    if (anchorPosition) {
      let left = anchorPosition.x;
      let top = anchorPosition.y;
      const cardWidth = 520;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      if (left + cardWidth > viewportWidth - 20) {
        left = viewportWidth - cardWidth - 20;
      }
      if (left < 20) left = 20;

      const cardHeight = cardRef.current?.offsetHeight || 150;
      if (top + cardHeight > viewportHeight - 20) {
        top = viewportHeight - cardHeight - 20;
      }
      if (top < 20) top = 20;

      setPosition({ left, top });
    }
  }, [anchorPosition]);

  if (!data) return null;
  if (!inline && !anchorPosition) return null;

  // 提取纯 IP 地址（IPv6 完整保留，IPv4 去掉端口）
  const getPureAddress = (address?: string) => {
    if (!address) return "—";

    // IPv6 地址（包含 [ 和 ]）完整显示，不截断
    if (address.includes("[") && address.includes("]")) {
      return address;
    }

    // IPv4 地址：去掉端口号
    const parts = address.split(":");
    return parts.length > 1 ? parts[0] : address;
  };

  return (
    <div
      ref={cardRef}
      className="fixed z-50 rounded-xl overflow-hidden"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        width: "520px",
        maxWidth: "calc(100vw - 40px)",
        maxHeight: "calc(100vh - 40px)",
        background: "#0A163580",
        border: "1px solid #23517F99",
        backdropFilter: "blur(12px)",
      }}
    >
      <button
        onClick={onClose}
        className="absolute top-3 right-3 z-10 text-slate-400 hover:text-slate-200 transition-colors"
      >
        <X className="h-5 w-5" />
      </button>

      <div className="p-4 pb-2 pr-8">
        <div className="flex items-center gap-3">
          <div className="p-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30">
            <Server className="h-4 w-4 text-cyan-400" />
          </div>
          <h3
            className="font-semibold text-slate-100 text-lg"
            style={{ fontFamily: "PingFang SC" }}
          >
            {data.label || "—"}
          </h3>
        </div>
      </div>

      <div className="px-4 pb-4">
        <table style={tableBorderStyle}>
          <tbody>
            <tr>
              <td
                className="py-2.5 w-28 align-top"
                style={{ ...labelStyle, ...firstColBorderStyle }}
              >
                {t("detail.externalAddress")}
              </td>
              <td className="py-2.5 pl-3" style={{ ...contentStyle, ...lastTdBorderStyle }}>
                {getPureAddress(data.address)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AgentDetailCard;
