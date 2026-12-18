import { Link, useNavigate } from "@tanstack/react-router";
import { Bot, Network, Server } from "lucide-react";
import { useEffect, useState } from "react";
import {
  enableTrafficConfig,
  ensureLlmFrontendDefaults,
  startupLlmConfig,
  startupMcpConfig,
  usesUiGateways,
} from "../config";
import { refreshBaseCostsAndConfigure } from "../costs";
import {
  useEffectiveGatewayConfig,
  useMcpConfigData,
  useTrafficConfigData,
  useUpdateConfig,
} from "../hooks";
import {
  Field,
  PageHeader,
  Panel,
  StatusBanner,
} from "../components/Primitives";
import type { GatewayConfig } from "../types";

type SurfaceKind = "llm" | "mcp" | "traffic";

const surfaceConfig: Record<
  SurfaceKind,
  {
    title: string;
    enabledTitle: string;
    description: string;
    icon: typeof Bot;
    enabled: (config: GatewayConfig | undefined) => boolean;
    destination: string;
    destinationLabel: string;
  }
> = {
  llm: {
    title: "启用大模型",
    enabledTitle: "大模型已启用",
    description:
      "创建大模型配置分区，以便配置模型、服务商、密钥、护栏、日志与对话测试等能力。",
    icon: Bot,
    enabled: (config) => Boolean(config?.llm),
    destination: "/llm/models",
    destinationLabel: "前往模型",
  },
  mcp: {
    title: "启用 MCP",
    enabledTitle: "MCP 已启用",
    description:
      "创建 MCP 配置分区，以便配置服务器与 MCP 工具测试等能力。",
    icon: Server,
    enabled: (config) => Boolean(config?.mcp),
    destination: "/mcp/servers",
    destinationLabel: "前往服务器",
  },
  traffic: {
    title: "启用流量",
    enabledTitle: "流量已启用",
    description:
      "创建流量配置分区，以便配置 HTTP 网关、路由、后端与策略。",
    icon: Network,
    enabled: (config) =>
      Boolean(
        config &&
        ("gateways" in config || "routes" in config || "binds" in config),
      ),
    destination: "/traffic/gateways",
    destinationLabel: "前往网关",
  },
};

export function LlmGetStartedPage() {
  return <GetStartedPage surface="llm" />;
}

export function McpGetStartedPage() {
  return <GetStartedPage surface="mcp" />;
}

export function TrafficGetStartedPage() {
  return <GetStartedPage surface="traffic" />;
}

function GetStartedPage(props: { surface: SurfaceKind }) {
  const config = useEffectiveGatewayConfig();
  const mcpData = useMcpConfigData();
  const trafficData = useTrafficConfigData();
  const update = useUpdateConfig();
  const navigate = useNavigate();
  const surface = surfaceConfig[props.surface];
  const Icon = surface.icon;
  const effectiveConfig =
    props.surface === "mcp"
      ? mcpData.data
      : props.surface === "traffic"
        ? trafficData.data
        : config.data;
  const loading =
    config.isLoading ||
    (props.surface === "mcp" && mcpData.isLoading) ||
    (props.surface === "traffic" && trafficData.isLoading);
  const configError =
    config.error ??
    (props.surface === "mcp"
      ? mcpData.error
      : props.surface === "traffic"
        ? trafficData.error
        : null);
  const enabled = surface.enabled(effectiveConfig);
  const useGateways = usesUiGateways(trafficData.data ?? config.data);
  const [port, setPort] = useState(() =>
    String(defaultSurfacePort(props.surface)),
  );

  useEffect(() => {
    if (!loading && !configError && enabled) {
      void navigate({ to: surface.destination, replace: true });
    }
  }, [configError, enabled, loading, navigate, surface.destination]);

  async function enable() {
    if (enabled) {
      void navigate({ to: surface.destination });
      return;
    }
    try {
      await update.mutateAsync((next) => {
        if (props.surface === "llm") {
          next.llm = next.llm ?? startupLlmConfig(next, parsePort(port, 4000));
          ensureLlmFrontendDefaults(next);
        } else if (props.surface === "mcp") {
          next.mcp =
            next.mcp ??
            startupMcpConfig(
              next,
              parsePort(port, defaultSurfacePort(props.surface)),
            );
        } else {
          enableTrafficConfig(
            next,
            parsePort(port, defaultSurfacePort(props.surface)),
          );
        }
      });
      void navigate({ to: surface.destination });
      if (props.surface === "llm") {
        void refreshBaseCostsAndConfigure(update).catch(() => undefined);
      }
    } catch {
      // useUpdateConfig exposes the save error through update.isError.
    }
  }

  if (!loading && !configError && enabled) {
    return (
      <div className="gw-page get-started-page container mx-auto py-8 px-4">
        <div className="page-stack">
          <StatusBanner
            state="loading"
            title={`正在打开${surface.destinationLabel.replace(/^前往/, "")}`}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="gw-page get-started-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <PageHeader title={surface.title} description={surface.description} />

        {loading ? (
          <StatusBanner state="loading" title="正在加载网关配置" />
        ) : null}
        {configError ? (
          <StatusBanner state="bad" title="配置接口不可用">
            {configError.message}
          </StatusBanner>
        ) : null}
        {update.isError ? (
          <StatusBanner state="bad" title="保存失败">
            {update.error.message}
          </StatusBanner>
        ) : null}

        <Panel className="surface-enable-panel">
          <div className="surface-enable-heading">
            <span className="policy-form-section-icon">
              <Icon size={18} />
            </span>
            <div>
              <h3>{enabled ? surface.enabledTitle : surface.title}</h3>
              <p>
                {enabled
                  ? "顶层配置分区已存在。"
                  : surface.description}
              </p>
            </div>
          </div>

          {!enabled &&
            !useGateways &&
            (props.surface === "llm" || props.surface === "mcp") ? (
            <details className="schema-details">
              <summary>高级选项</summary>
              <Field label="端口">
                <input
                  value={port}
                  inputMode="numeric"
                  onChange={(event) => setPort(event.target.value)}
                  placeholder={String(defaultSurfacePort(props.surface))}
                />
              </Field>
            </details>
          ) : null}

          <div className="button-row">
            {enabled ? (
              <Link className="button primary" to={surface.destination}>
                {surface.destinationLabel}
              </Link>
            ) : (
              <button
                className="button primary"
                type="button"
                disabled={loading || update.isPending}
                onClick={() => void enable()}
              >
                启用
              </button>
            )}
            <Link className="button" to="/">
              返回首页
            </Link>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function parsePort(value: string, fallback: number) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function defaultSurfacePort(surface: SurfaceKind) {
  if (surface === "llm") return 4000;
  if (surface === "traffic") return 8080;
  return 3000;
}
