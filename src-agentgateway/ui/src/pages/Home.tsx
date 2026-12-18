import { Link } from "@tanstack/react-router";
import { Bot, Network, Server, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  enableTrafficConfig,
  ensureLlm,
  ensureLlmFrontendDefaults,
  fileOwnedMcpSettingFields,
  startupLlmConfig,
  startupMcpConfig,
} from "../config";
import { refreshBaseCostsAndConfigure } from "../costs";
import {
  useConfigDumpMode,
  useLlmConfigData,
  useMcpConfigData,
  useTrafficConfigData,
  useUpdateConfig,
  useUpsertConfigResource,
} from "../hooks";
import { StatusBanner } from "../components/Primitives";
import { trafficStats } from "../traffic";
import {
  ReadonlyModeBanner,
  TrafficDumpOverview,
} from "./traffic/TrafficConfigDumpPanel";
import { LlmSettingsDrawer } from "./models/LlmSettingsDrawer";
import { useSchemaHelp } from "../schemaHelp";
import { McpSettingsDrawer } from "./McpServers";
import type { GatewayConfig } from "../types";
import type { McpSettingsResource } from "../api/configResourcesApi";
import { OverviewDashboard } from "./overview/OverviewDashboard";

/** 新概览上线后隐藏旧首页；改回 true 可恢复原概览。 */
const SHOW_LEGACY_OVERVIEW = false;

const uiAuthPolicyKeys = [
  "oidc",
  "jwtAuth",
  "extAuthz",
  "basicAuth",
  "apiKey",
  "authorization",
];

export function HomePage() {
  if (!SHOW_LEGACY_OVERVIEW) return <OverviewDashboard />;
  return <LegacyHomePage />;
}

function LegacyHomePage() {
  const mode = useConfigDumpMode();
  const dumpMode = mode.data?.mode === "dump";
  const {
    config,
    rawConfig,
    runtime,
    hybrid,
    models,
    virtualModels,
    providers,
    warnings,
    isLoading: configDataLoading,
    error: configDataError,
  } = useLlmConfigData({
    enabled: Boolean(mode.data && mode.data.mode !== "dump"),
  });
  const mcpData = useMcpConfigData({
    enabled: Boolean(mode.data && mode.data.mode !== "dump"),
  });
  const trafficData = useTrafficConfigData({
    enabled: Boolean(mode.data && mode.data.mode !== "dump"),
  });
  const update = useUpdateConfig();
  const upsertResource = useUpsertConfigResource();
  const help = useSchemaHelp();
  const [locallyEnabled, setLocallyEnabled] = useState<Set<StartupSurface>>(
    () => new Set(),
  );
  const hasLlm = Boolean(
    config.data?.llm ||
    models.length ||
    virtualModels.length ||
    providers.length,
  );
  const hasMcp = Boolean(mcpData.data?.mcp);
  const hasTraffic = Boolean(
    trafficData.data &&
    (Boolean(trafficData.data.binds?.length) ||
      "gateways" in trafficData.data ||
      "routes" in trafficData.data ||
      "tcpRoutes" in trafficData.data),
  );
  const hasBinds = Boolean(config.data?.binds?.length);
  const mcpServers = mcpData.data?.mcp?.targets ?? [];
  const fileOwnedMcpSettings = fileOwnedMcpSettingFields(
    rawConfig.data,
    hybrid,
  );
  const pageDataLoading =
    configDataLoading || mcpData.isLoading || trafficData.isLoading;
  const pageDataError = configDataError ?? mcpData.error ?? trafficData.error;
  const uiGatewayNeedsAuthWarning =
    !runtime.isLoading && !runtime.isError && uiExposedWithoutAuth(config.data);
  const callableModels = models.length + virtualModels.length;
  const traffic = trafficStats(trafficData.data);
  const [startupEvaluated, setStartupEvaluated] = useState(false);
  const [startupFlow, setStartupFlow] = useState(false);
  const [costRefreshError, setCostRefreshError] = useState<string | null>(null);
  const [llmSettingsOpen, setLlmSettingsOpen] = useState(false);
  const [mcpSettingsOpen, setMcpSettingsOpen] = useState(false);
  const showStartup = Boolean(config.data && startupFlow);
  const selectedSurfaces =
    Number(hasLlm || locallyEnabled.has("llm")) +
    Number(hasMcp || locallyEnabled.has("mcp")) +
    Number(hasTraffic || locallyEnabled.has("apis"));

  useEffect(() => {
    if (!config.data || pageDataLoading || pageDataError || startupEvaluated)
      return;
    setStartupFlow(
      !hasLlm &&
      !hasMcp &&
      (!hasTraffic || isDefaultUiGatewayScaffold(config.data)),
    );
    setStartupEvaluated(true);
  }, [
    config.data,
    pageDataError,
    pageDataLoading,
    hasLlm,
    hasMcp,
    hasTraffic,
    startupEvaluated,
  ]);

  async function enableSurface(surface: StartupSurface) {
    setCostRefreshError(null);
    try {
      await update.mutateAsync((next) => {
        if (surface === "llm") {
          next.llm = startupLlmConfig(next, 4000);
          ensureLlmFrontendDefaults(next);
        } else if (surface === "mcp") {
          next.mcp = startupMcpConfig(next, 3000);
        } else {
          enableTrafficConfig(next);
        }
      });
      setLocallyEnabled((current) => new Set(current).add(surface));
      if (surface === "llm") {
        try {
          await refreshBaseCostsAndConfigure(update);
        } catch (err) {
          setCostRefreshError(
            err instanceof Error
              ? err.message
              : "刷新基础成本目录失败",
          );
        }
      }
    } catch {
      // useUpdateConfig exposes the save error through update.isError.
    }
  }

  if (mode.isLoading || (!dumpMode && pageDataLoading)) {
    return (
      <div className="gw-page home-page container mx-auto py-8 px-4">
        <div className="page-stack">
          <StatusBanner state="loading" title="正在加载网关配置" />
        </div>
      </div>
    );
  }

  if (dumpMode) {
    return (
      <div className="gw-page home-page container mx-auto py-8 px-4">
        <div className="page-stack">
          <HomePageTitle />
          <ReadonlyModeBanner />
          <TrafficDumpOverview dump={mode.data?.dump} />
        </div>
      </div>
    );
  }

  if (showStartup) {
    return (
      <div className="gw-page home-page">
        <div className="startup-shell" onClick={() => setStartupFlow(false)}>
          <section
            className="startup-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="startup-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="startup-copy">
              <h2 id="startup-title">欢迎使用智能体网关</h2>
              <p>
                智能体网关可对大模型、MCP 与传统 API 流量进行路由、安全防护与可观测。
                请选择需要启用的能力后继续。
              </p>
            </div>

            {pageDataError ? (
              <StatusBanner state="bad" title="配置接口不可用">
                {pageDataError.message}
              </StatusBanner>
            ) : null}
            {update.isError ? (
              <StatusBanner state="bad" title="保存失败">
                {update.error.message}
              </StatusBanner>
            ) : null}
            {costRefreshError ? (
              <StatusBanner state="warn" title="成本目录刷新失败">
                {costRefreshError}
              </StatusBanner>
            ) : null}

            <div className="startup-chip-grid">
              <StartupChip
                label="大模型"
                description="模型、密钥、策略与对话测试。"
                enabled={hasLlm || locallyEnabled.has("llm")}
                disabled={update.isPending}
                icon={<Bot size={24} />}
                onClick={() => void enableSurface("llm")}
              />
              <StartupChip
                label="MCP"
                description="服务端、工具与 MCP 调试流程。"
                enabled={hasMcp || locallyEnabled.has("mcp")}
                disabled={update.isPending}
                icon={<Server size={24} />}
                onClick={() => void enableSurface("mcp")}
              />
              <StartupChip
                label="流量"
                description="HTTP/TCP 监听器、路由与策略控制。"
                enabled={hasTraffic || locallyEnabled.has("apis")}
                disabled={update.isPending}
                icon={<Network size={24} />}
                onClick={() => void enableSurface("apis")}
              />
            </div>

            {selectedSurfaces > 0 ? (
              <div className="startup-actions">
                <span>已启用 {selectedSurfaces} / 3</span>
                <button
                  className="button primary"
                  type="button"
                  onClick={() => setStartupFlow(false)}
                >
                  继续
                </button>
              </div>
            ) : (
              <div className="startup-actions">
                <button
                  className="button"
                  type="button"
                  onClick={() => setStartupFlow(false)}
                >
                  跳过设置
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="gw-page home-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <HomePageTitle />

        {pageDataLoading ? (
          <StatusBanner state="loading" title="正在加载网关配置" />
        ) : pageDataError ? (
          <StatusBanner state="bad" title="配置接口不可用">
            {pageDataError.message}
          </StatusBanner>
        ) : costRefreshError ? (
          <StatusBanner state="warn" title="成本目录刷新失败">
            {costRefreshError}
          </StatusBanner>
        ) : !hasLlm && !hasMcp && !hasTraffic ? (
          <StatusBanner state="warn" title="尚未启用任何网关能力">
            请通过初始设置启用所需能力。
          </StatusBanner>
        ) : warnings.length ? (
          <StatusBanner
            state="warn"
            title={`${warnings.length} 条警告`}
          >
            <ul className="banner-warning-list">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </StatusBanner>
        ) : null}
        {uiGatewayNeedsAuthWarning ? (
          <StatusBanner
            state="warn"
            title="界面未启用身份认证"
            action={
              <Link className="button" to="/settings">
                配置界面策略
              </Link>
            }
          >
            未认证用户也可访问管理界面，建议添加认证或授权策略以保障安全。
          </StatusBanner>
        ) : null}

        <section className="surface-overview-list" aria-label="网关能力">
          <SurfaceRow
            title="大模型"
            icon={<Bot size={18} />}
            enabled={hasLlm}
            disabled={update.isPending}
            onEnable={() => void enableSurface("llm")}
            setupNeeded={callableModels === 0}
            setupText="请先添加模型，才能承载大模型流量。"
            setupTo="/llm/models"
            setupHash="add=model"
            setupLabel="配置模型"
            overview={[
              `${models.length} 个模型`,
              `${virtualModels.length} 个虚拟模型`,
              `${providers.length} 个共享提供商`,
              surfaceEndpointLabel(
                config.data?.llm?.gateways,
                config.data?.llm?.port ?? 4000,
              ),
            ]}
            actions={
              <button
                className="button"
                type="button"
                disabled={update.isPending}
                onClick={() => setLlmSettingsOpen(true)}
              >
                <Settings size={16} />
                设置
              </button>
            }
          />
          <SurfaceRow
            title="MCP"
            icon={<Server size={18} />}
            enabled={hasMcp}
            disabled={update.isPending}
            onEnable={() => void enableSurface("mcp")}
            setupNeeded={mcpServers.length === 0}
            setupText="请先添加 MCP 目标，工具才会可用。"
            setupTo="/mcp/servers"
            setupLabel="配置服务"
            overview={[
              `${mcpServers.length} 个已配置服务`,
              surfaceEndpointLabel(
                mcpData.data?.mcp?.gateways,
                mcpData.data?.mcp?.port ?? 3000,
              ),
            ]}
            actions={
              <button
                className="button"
                type="button"
                disabled={update.isPending}
                onClick={() => setMcpSettingsOpen(true)}
              >
                <Settings size={16} />
                设置
              </button>
            }
          />
          <SurfaceRow
            title="流量"
            icon={<Network size={18} />}
            enabled={hasTraffic}
            disabled={update.isPending}
            onEnable={() => void enableSurface("apis")}
            setupNeeded={
              hasBinds ? traffic.listeners === 0 : traffic.gateways === 0
            }
            setupText={
              hasBinds
                ? "请先添加监听器，才能承载 HTTP/TCP 流量。"
                : "请先添加网关，才能承载 HTTP 流量。"
            }
            setupTo={hasBinds ? "/traffic/listeners" : "/traffic/gateways"}
            setupLabel={hasBinds ? "配置监听器" : "配置网关"}
            overview={
              hasBinds
                ? [
                  `${traffic.binds} 个绑定`,
                  `${traffic.listeners} 个监听器`,
                  `${traffic.httpRoutes + traffic.tcpRoutes} 条路由`,
                ]
                : [
                  `${traffic.gateways} 个网关`,
                  `${traffic.httpRoutes} 条路由`,
                ]
            }
          />
        </section>
        {llmSettingsOpen ? (
          <LlmSettingsDrawer
            config={config.data}
            llm={config.data?.llm}
            help={help}
            saving={update.isPending}
            saveError={update.isError ? update.error.message : null}
            onClose={() => setLlmSettingsOpen(false)}
            onSave={(settings) =>
              update.mutate(
                (next) => {
                  Object.assign(ensureLlm(next), settings);
                },
                {
                  onSuccess: () => setLlmSettingsOpen(false),
                },
              )
            }
          />
        ) : null}
        {mcpSettingsOpen ? (
          <McpSettingsDrawer
            config={mcpData.data}
            mcp={mcpData.data?.mcp}
            databaseBacked={hybrid}
            readOnlyFields={fileOwnedMcpSettings}
            help={help}
            saving={update.isPending || upsertResource.isPending}
            saveError={
              update.error?.message ?? upsertResource.error?.message ?? null
            }
            onClose={() => setMcpSettingsOpen(false)}
            onSave={(settings) => {
              const value = Object.fromEntries(
                Object.entries(settings).filter(([, field]) => field != null),
              ) as McpSettingsResource;
              upsertResource.mutate(
                { kind: "mcp.settings", value },
                { onSuccess: () => setMcpSettingsOpen(false) },
              );
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function HomePageTitle() {
  return (
    <div className="mb-2">
      <h1 className="page-title tracking-tight">概览</h1>
      <p className="text-muted-foreground mt-1 text-primary-cyan-50">
        查看并管理大模型、MCP 与流量等网关能力
      </p>
    </div>
  );
}

function surfaceEndpointLabel(
  gateways: string | string[] | undefined,
  port: number,
) {
  if (gateways == null || gateways.length === 0) return `端口 ${port}`;
  return `网关 ${Array.isArray(gateways) ? gateways.join(", ") : gateways}`;
}

function uiExposedWithoutAuth(config: GatewayConfig | null | undefined) {
  if (!uiGateway(config)) return false;
  const policies = config?.ui?.policies as Record<string, unknown> | undefined;
  return !uiAuthPolicyKeys.some((key) => Boolean(policies?.[key]));
}

function uiGateway(config: GatewayConfig | null | undefined) {
  const gateways = config?.ui?.gateways;
  if (Array.isArray(gateways)) return gateways[0];
  if (gateways) return gateways;
  return config?.ui && config.gateways?.default ? "default" : undefined;
}

function isDefaultUiGatewayScaffold(config: GatewayConfig) {
  if (!config.ui || uiGateway(config) !== "default") return false;
  if (
    config.binds?.length ||
    config.routes?.length ||
    config.tcpRoutes?.length
  ) {
    return false;
  }
  const gatewayNames = Object.keys(config.gateways ?? {});
  return gatewayNames.length === 1 && gatewayNames[0] === "default";
}

type StartupSurface = "llm" | "mcp" | "apis";

function StartupChip(props: {
  description: string;
  disabled: boolean;
  enabled: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className={props.enabled ? "startup-chip enabled" : "startup-chip"}
      type="button"
      disabled={props.disabled || props.enabled}
      onClick={props.onClick}
    >
      {props.icon}
      <strong>
        {props.enabled ? `已启用${props.label}` : `启用${props.label}`}
      </strong>
      <span>{props.description}</span>
    </button>
  );
}

function SurfaceRow(props: {
  disabled: boolean;
  enabled: boolean;
  icon: ReactNode;
  actions?: ReactNode;
  links?: Array<{ label: string; to: string }>;
  onEnable: () => void;
  overview: string[];
  setupLabel: string;
  setupNeeded: boolean;
  setupText: string;
  setupHash?: string;
  setupTo: string;
  title: string;
}) {
  if (!props.enabled) {
    return (
      <div className="surface-row compact">
        <div className="surface-row-title">
          {props.icon}
          <strong>{props.title}</strong>
          <span>未启用</span>
        </div>
        <button
          className="button"
          type="button"
          disabled={props.disabled}
          onClick={props.onEnable}
        >
          启用{props.title}
        </button>
      </div>
    );
  }

  return (
    <div
      className={props.setupNeeded ? "surface-row needs-setup" : "surface-row"}
    >
      <div className="surface-row-main">
        <div className="surface-row-title">
          {props.icon}
          <strong>{props.title}</strong>
          <span>已启用</span>
        </div>
        {props.setupNeeded ? (
          <p>{props.setupText}</p>
        ) : (
          <div className="surface-metrics">
            {props.overview.map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
        )}
      </div>
      <div className="surface-row-actions">
        {!props.setupNeeded
          ? (props.actions ??
            props.links?.map((link) => (
              <Link key={link.to} className="button" to={link.to}>
                {link.label}
              </Link>
            )))
          : null}
        <Link
          className="button primary"
          to={props.setupTo}
          hash={props.setupHash}
        >
          {props.setupLabel}
        </Link>
      </div>
    </div>
  );
}
