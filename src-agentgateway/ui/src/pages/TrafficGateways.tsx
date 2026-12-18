import { Eye, GitBranch, Network, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Drawer,
  Dropdown,
  EmptyState,
  Field,
  Panel,
  StatusBanner,
  Tooltip,
  YamlBlock,
} from "../components/Primitives";
import {
  ConfigDiffDrawer,
  ConfigDiffSaveActions,
  configDiffText,
} from "../components/ConfigDiffDrawer";
import { isDatabaseConfigResource } from "../config";
import { RESERVED_PORT_LABEL, isReservedPort } from "../reservedPorts";
import { useStickyQueryParam } from "../drawerRouteState";
import {
  useDeleteConfigResource,
  useMcpConfigData,
  useTrafficConfigData,
  useUpdateConfig,
  useUpsertConfigResource,
} from "../hooks";
import { useSchemaHelp, type SchemaHelp } from "../schemaHelp";
import type {
  GatewayConfig,
  TrafficBind,
  TrafficGateway,
  TrafficGatewayListener,
  TrafficListener,
  TrafficRoute,
  TrafficTcpRoute,
} from "../types";
import type { LocalTLSServerConfig } from "../gateway-config";
import type {
  LocalAttachedRoute,
  LocalAttachedTCPRoute,
} from "../gateway-config";
import { TrafficPolicySection } from "./traffic/TrafficPolicySection";

type GatewayRow = {
  name: string;
  gateway: TrafficGateway;
};

type GatewayEditorState = {
  previousName?: string;
  name: string;
  gateway: TrafficGateway;
};

type GatewayListenerEditorState = {
  gatewayName: string;
  listenerIndex?: number;
  listener: TrafficGatewayListener;
  readOnly?: boolean;
};

const reservedViewMessage = `端口 ${RESERVED_PORT_LABEL} 由系统保留，此处仅供查看，不能编辑或保存。`;
const fileViewMessage = "该配置由文件托管，此处仅供查看，不能编辑或保存。";

type GatewayProtocol = "HTTP" | "HTTPS" | "TCP" | "TLS";

const gatewayProtocolOptions = [
  { value: "HTTP", label: "HTTP" },
  { value: "HTTPS", label: "HTTPS" },
  { value: "TCP", label: "TCP" },
  { value: "TLS", label: "TLS" },
];


export function TrafficGatewaysPage() {
  const traffic = useTrafficConfigData();
  const mcpData = useMcpConfigData();
  const config = {
    ...traffic.config,
    data:
      traffic.data && mcpData.data?.mcp
        ? { ...traffic.data, mcp: mcpData.data.mcp }
        : traffic.data,
    isLoading: traffic.isLoading || mcpData.isLoading,
    isError: Boolean(traffic.error ?? mcpData.error),
    error: traffic.error ?? mcpData.error,
  };
  const update = useUpdateConfig();
  const upsertResource = useUpsertConfigResource();
  const deleteResource = useDeleteConfigResource();
  const help = useSchemaHelp();
  const [drawer, setDrawer] = useStickyQueryParam("gateway");
  const [migrationOpen, setMigrationOpen] = useState(false);
  const gateways = useMemo<GatewayRow[]>(
    () =>
      Object.entries(config.data?.gateways ?? {}).map(([name, gateway]) => ({
        name,
        gateway,
      })),
    [config.data],
  );
  const hasLegacyBinds = Boolean(config.data?.binds?.length);
  const showLegacyBindsWarning = hasLegacyBinds && gateways.length === 0;
  const migration = useMemo(() => bindMigration(config.data), [config.data]);
  const viewGatewayName = drawer?.startsWith("view:")
    ? drawer.slice("view:".length)
    : null;
  const activeGateway =
    drawer === "new"
      ? { name: "public", gateway: { port: 8080 } }
      : viewGatewayName
        ? gatewayEditorFromName(viewGatewayName, config.data?.gateways)
        : drawer && !drawer.startsWith("listener:")
          ? gatewayEditorFromName(drawer, config.data?.gateways)
          : null;
  const activeListener = gatewayListenerEditorFromValue(
    drawer,
    config.data?.gateways,
  );

  function closeDrawer() {
    setDrawer(null, "replace");
  }

  function saveGateway(draft: GatewayEditorState) {
    upsertResource.mutate(
      {
        kind: "traffic.gateway",
        value: { name: draft.name, ...cleanGateway(draft.gateway) },
        previousId: draft.previousName,
      },
      { onSuccess: closeDrawer },
    );
  }

  function deleteGateway(name: string) {
    deleteResource.mutate({ kind: "traffic.gateway", id: name });
  }

  function databaseGateway(name: string) {
    return isDatabaseConfigResource(traffic.resources, "traffic.gateway", name);
  }

  function saveGatewayListeners(
    gatewayName: string,
    updateListeners: (gateway: TrafficGateway) => void,
  ) {
    const gateway = structuredClone(config.data?.gateways?.[gatewayName]);
    if (!gateway) return;
    updateListeners(gateway);
    upsertResource.mutate(
      {
        kind: "traffic.gateway",
        value: { name: gatewayName, ...cleanGateway(gateway) },
        previousId: gatewayName,
      },
      { onSuccess: closeDrawer },
    );
  }

  const saving =
    update.isPending || upsertResource.isPending || deleteResource.isPending;
  const saveError =
    update.error?.message ??
    upsertResource.error?.message ??
    deleteResource.error?.message ??
    null;
  const saved =
    update.isSuccess || upsertResource.isSuccess || deleteResource.isSuccess;

  return (
    <div className="gw-page traffic-gateways-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <div className="gateways-header mb-2 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title tracking-tight">网关</h1>
            <p className="text-muted-foreground mt-1 text-primary-cyan-50">
              配置命名网关监听器，供大模型、MCP、UI 与路由挂载
            </p>
          </div>
          <button
            className="button primary"
            type="button"
            onClick={() => setDrawer("new")}
          >
            <Plus size={16} />
            添加网关
          </button>
        </div>

        {saveError ? (
          <StatusBanner state="bad" title="保存失败">
            {saveError}
          </StatusBanner>
        ) : null}
        {saved ? <StatusBanner state="ok" title="配置已保存" /> : null}
        {showLegacyBindsWarning ? (
          <StatusBanner
            state="warn"
            title="检测到旧版 binds 配置"
            action={
              migration ? (
                <button
                  className="button"
                  type="button"
                  onClick={() => setMigrationOpen(true)}
                >
                  <GitBranch size={16} />
                  查看迁移
                </button>
              ) : null
            }
          >
            当前配置仍使用旧版 <code>binds</code>，且没有{" "}
            <code>gateways</code>。建议将监听器所有权迁移到{" "}
            <code>gateways</code>。
          </StatusBanner>
        ) : null}

        <Panel className="gateways-panel">
          {config.isLoading ? (
            <StatusBanner state="loading" title="正在加载网关" />
          ) : config.isError ? (
            <StatusBanner state="bad" title="配置接口不可用">
              {config.error?.message}
            </StatusBanner>
          ) : gateways.length === 0 ? (
            <EmptyState
              title="尚未配置网关"
              description="请先添加命名网关，再挂载大模型、MCP、UI 或路由。"
              action={
                <button
                  className="button primary"
                  type="button"
                  onClick={() => setDrawer("new")}
                >
                  <Network size={16} />
                  添加网关
                </button>
              }
            />
          ) : (
            <div className="traffic-bind-list">
              {gateways.map(({ name, gateway }) => {
                const reserved = isReservedPort(gateway.port);
                const locked =
                  reserved || (traffic.hybrid && !databaseGateway(name));
                return (
                  <section className="traffic-bind" key={name}>
                    <div className="traffic-bind-header">
                      <div>
                        <h3>{name}</h3>
                        <p>
                          端口 {gatewayPortLabel(gateway)}
                          {gateway.listeners?.length
                            ? `，${gateway.listeners.length} 个命名监听器`
                            : ""}
                          ，{gatewayPolicyCount(gateway)} 项策略
                        </p>
                      </div>
                      <div className="button-row">
                        <span className="badge gateway-protocol-tag">
                          {gatewayProtocolLabel(gateway)}
                        </span>
                        <span
                          className={
                            gatewayHasTls(gateway)
                              ? "badge ok gateway-tls-tag"
                              : "badge gateway-tls-tag"
                          }
                        >
                          {gatewayHasTls(gateway) ? "TLS" : "Plain"}
                        </span>
                        {gateway.listeners?.length ? (
                          <Tooltip
                            className="models-action-tip"
                            content={
                              reserved
                                ? `端口 ${RESERVED_PORT_LABEL} 由系统保留，不可添加监听器`
                                : "添加监听器"
                            }
                          >
                            <button
                              className="icon-button"
                              type="button"
                              aria-label="添加监听器"
                              disabled={locked}
                              onClick={() => setDrawer(`listener:new:${name}`)}
                            >
                              <Plus size={16} />
                            </button>
                          </Tooltip>
                        ) : null}
                        <Tooltip
                          className="models-action-tip"
                          content={
                            reserved
                              ? "查看网关详情，系统保留端口不能编辑或保存"
                              : traffic.hybrid && !databaseGateway(name)
                                ? "查看网关详情，文件托管的网关不能在此编辑或保存"
                                : "编辑网关"
                          }
                        >
                          <button
                            className="icon-button"
                            type="button"
                            aria-label={locked ? "查看网关" : "编辑网关"}
                            onClick={() =>
                              setDrawer(locked ? `view:${name}` : name)
                            }
                          >
                            {locked ? <Eye size={16} /> : <Pencil size={16} />}
                          </button>
                        </Tooltip>
                        <Tooltip
                          className="models-action-tip"
                          content={
                            reserved
                              ? `端口 ${RESERVED_PORT_LABEL} 由系统保留，不可删除`
                              : traffic.hybrid && !databaseGateway(name)
                                ? "文件托管的网关无法在此删除"
                                : "删除网关"
                          }
                        >
                          <button
                            className="icon-button danger"
                            type="button"
                            aria-label="删除网关"
                            disabled={locked}
                            onClick={() => deleteGateway(name)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                    {gateway.listeners?.length ? (
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>名称</th>
                              <th>主机名</th>
                              <th>协议</th>
                              <th>TLS</th>
                              <th>策略</th>
                              <th>操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {gateway.listeners.map((listener, listenerIndex) => (
                              <tr key={`${listener.name}-${listenerIndex}`}>
                                <td className="strong">
                                  {gatewayListenerName(listener, listenerIndex)}
                                </td>
                                <td>{listener.hostname || "*"}</td>
                                <td>{gatewayProtocolLabel(listener)}</td>
                                <td className="gateway-tls-cell">
                                  <span
                                    className={
                                      listener.tls
                                        ? "badge ok gateway-tls-tag"
                                        : "badge gateway-tls-tag"
                                    }
                                  >
                                    {listener.tls ? "TLS" : "Plain"}
                                  </span>
                                </td>
                                <td>{gatewayListenerPolicyCount(listener)}</td>
                                <td className="row-actions">
                                  <Tooltip
                                    className="models-action-tip"
                                    content={
                                      reserved
                                        ? "查看监听器详情，系统保留端口不能编辑或保存"
                                        : traffic.hybrid &&
                                          !databaseGateway(name)
                                          ? "查看监听器详情，文件托管的监听器不能在此编辑或保存"
                                          : "编辑监听器"
                                    }
                                  >
                                    <button
                                      className="icon-button"
                                      type="button"
                                      aria-label={
                                        locked ? "查看监听器" : "编辑监听器"
                                      }
                                      onClick={() =>
                                        setDrawer(
                                          locked
                                            ? `listener:view:${name}:${listenerIndex}`
                                            : `listener:edit:${name}:${listenerIndex}`,
                                        )
                                      }
                                    >
                                      {locked ? (
                                        <Eye size={16} />
                                      ) : (
                                        <Pencil size={16} />
                                      )}
                                    </button>
                                  </Tooltip>
                                  <Tooltip
                                    className="models-action-tip"
                                    content={
                                      reserved
                                        ? `端口 ${RESERVED_PORT_LABEL} 由系统保留，不可删除`
                                        : traffic.hybrid &&
                                          !databaseGateway(name)
                                          ? "文件托管的监听器无法在此删除"
                                          : "删除监听器"
                                    }
                                  >
                                    <button
                                      className="icon-button danger"
                                      type="button"
                                      aria-label="删除监听器"
                                      disabled={locked}
                                      onClick={() =>
                                        saveGatewayListeners(name, (gateway) => {
                                          if (!gateway.listeners) return;
                                          gateway.listeners =
                                            gateway.listeners.filter(
                                              (_, index) =>
                                                index !== listenerIndex,
                                            );
                                          if (gateway.listeners.length === 0)
                                            delete gateway.listeners;
                                        })
                                      }
                                    >
                                      <Trash2 size={16} />
                                    </button>
                                  </Tooltip>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </Panel>

        {activeGateway ? (
          <GatewayEditor
            key={`${activeGateway.previousName ?? "new"}:${drawer ?? ""}`}
            initial={activeGateway}
            config={config.data}
            help={help}
            saving={saving}
            readOnly={Boolean(viewGatewayName)}
            readOnlyMessage={
              isReservedPort(activeGateway.gateway.port)
                ? reservedViewMessage
                : fileViewMessage
            }
            databaseBacked={
              traffic.hybrid &&
              (!activeGateway.previousName ||
                isDatabaseConfigResource(
                  traffic.resources,
                  "traffic.gateway",
                  activeGateway.previousName,
                ))
            }
            onCancel={closeDrawer}
            onSave={saveGateway}
          />
        ) : null}

        {activeListener ? (
          <GatewayListenerEditor
            key={drawer ?? "listener-local"}
            editing={activeListener}
            config={config.data}
            help={help}
            saving={saving}
            readOnly={Boolean(activeListener.readOnly)}
            readOnlyMessage={
              isReservedPort(
                config.data?.gateways?.[activeListener.gatewayName]?.port,
              )
                ? reservedViewMessage
                : fileViewMessage
            }
            databaseBacked={
              traffic.hybrid &&
              isDatabaseConfigResource(
                traffic.resources,
                "traffic.gateway",
                activeListener.gatewayName,
              )
            }
            onCancel={closeDrawer}
            onSave={(gatewayName, listener, listenerIndex) =>
              saveGatewayListeners(gatewayName, (gateway) => {
                gateway.listeners ??= [];
                if (typeof listenerIndex === "number") {
                  gateway.listeners[listenerIndex] = listener;
                } else {
                  gateway.listeners.push(listener);
                }
              })
            }
          />
        ) : null}

        {migrationOpen && config.data && migration ? (
          <ConfigDiffDrawer
            title="将 binds 迁移到 gateways"
            {...configDiffText(config.data, migration.config)}
            saving={update.isPending}
            onClose={() => setMigrationOpen(false)}
            onSave={() =>
              update.mutate(
                (next) => {
                  applyBindMigration(next);
                },
                {
                  onSuccess: () => setMigrationOpen(false),
                },
              )
            }
          />
        ) : null}
      </div>
    </div>
  );
}

function GatewayEditor(props: {
  initial: GatewayEditorState;
  config?: GatewayConfig;
  help: SchemaHelp;
  saving: boolean;
  readOnly?: boolean;
  readOnlyMessage?: string;
  databaseBacked?: boolean;
  onCancel: () => void;
  onSave: (draft: GatewayEditorState) => void;
}) {
  const [name, setName] = useState(props.initial.name);
  const [defaultGateway, setDefaultGateway] = useState(
    props.initial.name === "default",
  );
  const [gateway, setGateway] = useState<TrafficGateway>(
    structuredClone(props.initial.gateway),
  );
  const [multipleListeners, setMultipleListeners] = useState(
    Boolean(gateway.listeners?.length),
  );
  const [cert, setCert] = useState(gateway.tls?.cert ?? "");
  const [key, setKey] = useState(gateway.tls?.key ?? "");
  const policyCount = gatewayPolicyCount(gateway);
  const protocol = effectiveGatewayProtocol(gateway);
  const hasTls = protocol === "HTTPS" || protocol === "TLS";
  const canEnableMultipleListeners = !hasTls && policyCount === 0;
  const anotherDefaultGateway = Boolean(
    props.config?.gateways?.default && props.initial.previousName !== "default",
  );
  const defaultTraffic = defaultGatewayTraffic(props.config);
  const invalidDefaultName = !defaultGateway && name.trim() === "default";
  const reservedPort = isReservedPort(gateway.port);
  const duplicateName = Boolean(
    name.trim() &&
    name.trim() !== props.initial.previousName &&
    props.config?.gateways?.[name.trim()],
  );
  const preview: TrafficGateway = cleanGateway({
    ...(multipleListeners ? withoutGatewayPolicies(gateway) : gateway),
    listeners: multipleListeners
      ? gateway.listeners?.length
        ? gateway.listeners
        : [{ name: "listener1" }]
      : [],
    tls:
      !multipleListeners &&
        (protocol === "HTTPS" || protocol === "TLS") &&
        (cert.trim() || key.trim())
        ? { ...(gateway.tls ?? {}), cert: cert.trim(), key: key.trim() }
        : null,
  });

  const readOnly = Boolean(props.readOnly);

  return (
    <Drawer
      title={
        readOnly
          ? "查看网关"
          : props.initial.previousName
            ? "编辑网关"
            : "添加网关"
      }
      className={`gw-page config-editor-drawer gateway-editor-drawer${readOnly ? " gateway-view-only" : ""}`}
      dirty={readOnly ? false : undefined}
      onClose={props.onCancel}
      footer={
        readOnly ? (
          <div className="button-row">
            <button className="button" type="button" onClick={props.onCancel}>
              关闭
            </button>
          </div>
        ) : (
          <ConfigDiffSaveActions
            config={props.config}
            resourceDiff={
              props.databaseBacked
                ? {
                  original: {
                    name: props.initial.name,
                    ...props.initial.gateway,
                  },
                  modified: { name: name.trim(), ...preview },
                }
                : undefined
            }
            diffTitle="网关配置差异"
            saveLabel="保存网关"
            cancelLabel="取消"
            saving={props.saving}
            saveDisabled={
              !name.trim() || invalidDefaultName || duplicateName || reservedPort
            }
            onCancel={props.onCancel}
            onSave={() =>
              props.onSave({
                previousName: props.initial.previousName,
                name: name.trim(),
                gateway: preview,
              })
            }
            applyDiff={(next) => {
              next.gateways ??= {};
              if (
                props.initial.previousName &&
                props.initial.previousName !== name.trim()
              ) {
                delete next.gateways[props.initial.previousName];
              }
              next.gateways[name.trim()] = cleanGateway(preview);
            }}
          />
        )
      }
    >
      {readOnly ? (
        <StatusBanner state="warn" title="仅可查看">
          {props.readOnlyMessage}
        </StatusBanner>
      ) : null}
      <div className="form-grid gateway-identity-grid">
        <Field
          label="名称"
          tooltip="功能与路由通过此名称引用网关。"
        >
          <input
            value={name}
            readOnly={readOnly}
            disabled={!readOnly && defaultGateway}
            onChange={(event) => setName(event.target.value)}
            placeholder="public"
          />
        </Field>
        <Field
          label="端口"
          tooltip={props.help.field<TrafficGateway>("LocalGateway", "port")}
        >
          <input
            value={gateway.port?.toString() ?? ""}
            readOnly={readOnly}
            onChange={(event) =>
              setGateway({
                ...gateway,
                port: parsePort(event.target.value),
              })
            }
            placeholder="443"
          />
        </Field>
      </div>

      {reservedPort && !readOnly ? (
        <StatusBanner state="bad" title="端口为系统保留">
          端口 <code>{RESERVED_PORT_LABEL}</code>{" "}
          由智能体注册自动占用，请改用这些范围之外的端口。
        </StatusBanner>
      ) : null}

      <div className="gateway-default-option">
        <label className="config-option-row">
          <input
            type="checkbox"
            checked={defaultGateway}
            disabled={readOnly || anotherDefaultGateway}
            onChange={(event) => {
              const checked = event.target.checked;
              setDefaultGateway(checked);
              setName(
                checked
                  ? "default"
                  : availableGatewayName(
                    props.config?.gateways,
                    props.initial.previousName,
                  ),
              );
            }}
          />
          <span>
            <strong>默认网关</strong>
            <small>
              {anotherDefaultGateway
                ? "已有其他网关被设为默认网关。"
                : "对未显式选择网关的已启用流量使用此网关。"}
            </small>
          </span>
        </label>

        {invalidDefaultName ? (
          <StatusBanner state="bad" title="default 名称为保留名">
            请勾选「默认网关」以使用名称 <code>default</code>。
          </StatusBanner>
        ) : duplicateName ? (
          <StatusBanner state="bad" title="网关名称已存在">
            请选择唯一的网关名称。
          </StatusBanner>
        ) : null}

        {defaultGateway && props.initial.previousName !== "default" ? (
          <StatusBanner state="warn" title="默认网关">
            这将使该网关成为默认网关，会影响{" "}
            {defaultTraffic.length ? defaultTraffic.join(", ") : "尚未启用的"}{" "}
            流量。
          </StatusBanner>
        ) : null}
      </div>

      {!multipleListeners ? (
        <div className="form-grid">
          <Field
            label="协议"
            tooltip={props.help.field<TrafficGateway>(
              "LocalGateway",
              "protocol",
            )}
          >
            <Dropdown
              ariaLabel="协议"
              value={protocol}
              disabled={readOnly}
              options={gatewayProtocolOptions}
              onChange={(value) => {
                const nextProtocol = value as GatewayProtocol;
                setGateway({
                  ...gateway,
                  protocol: nextProtocol,
                  tls:
                    nextProtocol === "HTTPS" || nextProtocol === "TLS"
                      ? gateway.tls
                      : null,
                });
                if (nextProtocol === "HTTP" || nextProtocol === "TCP") {
                  setCert("");
                  setKey("");
                }
              }}
            />
          </Field>
        </div>
      ) : null}

      <div className="form-grid">
        <label className="config-option-row">
          <input
            type="checkbox"
            checked={multipleListeners}
            disabled={
              readOnly || (!multipleListeners && !canEnableMultipleListeners)
            }
            onChange={(event) => {
              const enabled = event.target.checked;
              setMultipleListeners(enabled);
              if (enabled) {
                setGateway((current) => ({
                  ...withoutGatewayPolicies(current),
                  protocol: null,
                  tls: null,
                  listeners: current.listeners?.length
                    ? current.listeners
                    : [{ name: "listener1" }],
                }));
                setCert("");
                setKey("");
              } else {
                setGateway((current) => ({ ...current, listeners: [] }));
              }
            }}
          />
          <span>
            <strong>多个监听器</strong>
            <small>
              {!multipleListeners && !canEnableMultipleListeners
                ? "已配置网关 TLS 或策略时不可用。"
                : "使用命名监听器按主机名配置 TLS 与策略。"}
            </small>
          </span>
        </label>
      </div>

      {!multipleListeners ? (
        protocol === "HTTPS" || protocol === "TLS" ? (
          <GatewayTLSFields
            cert={cert}
            keyValue={key}
            help={props.help}
            readOnly={readOnly}
            onCertChange={setCert}
            onKeyChange={setKey}
          />
        ) : null
      ) : null}

      {!multipleListeners ? (
        <TrafficPolicySection
          title="网关策略"
          schemaRoot="LocalGatewayPolicy"
          policies={gatewayPolicies(gateway)}
          readOnly={readOnly}
          onChange={(policies) =>
            setGateway({ ...withoutGatewayPolicies(gateway), ...policies })
          }
        />
      ) : null}

      <details open>
        <summary>生成的 YAML</summary>
        <YamlBlock value={{ [name.trim() || "gateway"]: preview }} />
      </details>
    </Drawer>
  );
}

function defaultGatewayTraffic(config: GatewayConfig | undefined) {
  const traffic: string[] = [];
  if (config?.llm) traffic.push("LLM");
  if (config && Object.prototype.hasOwnProperty.call(config, "ui")) {
    traffic.push("UI");
  }
  if (config?.mcp) traffic.push("MCP");
  return traffic;
}

function availableGatewayName(
  gateways: Record<string, TrafficGateway> | undefined,
  currentName: string | undefined,
) {
  const names = new Set(Object.keys(gateways ?? {}));
  if (currentName) names.delete(currentName);
  if (!names.has("public")) return "public";
  let suffix = 2;
  while (names.has(`public-${suffix}`)) suffix += 1;
  return `public-${suffix}`;
}

function GatewayTLSFields(props: {
  cert: string;
  keyValue: string;
  help: SchemaHelp;
  readOnly?: boolean;
  onCertChange: (value: string) => void;
  onKeyChange: (value: string) => void;
}) {
  return (
    <details>
      <summary>TLS</summary>
      <div className="form-grid">
        <Field
          label="证书"
          tooltip={props.help.field<LocalTLSServerConfig>(
            "LocalTLSServerConfig",
            "cert",
          )}
        >
          <input
            value={props.cert}
            readOnly={props.readOnly}
            onChange={(event) => props.onCertChange(event.target.value)}
            placeholder="/etc/certs/tls.crt"
          />
        </Field>
        <Field
          label="私钥"
          tooltip={props.help.field<LocalTLSServerConfig>(
            "LocalTLSServerConfig",
            "key",
          )}
        >
          <input
            value={props.keyValue}
            readOnly={props.readOnly}
            onChange={(event) => props.onKeyChange(event.target.value)}
            placeholder="/etc/certs/tls.key"
          />
        </Field>
      </div>
    </details>
  );
}

function GatewayListenerEditor(props: {
  editing: GatewayListenerEditorState;
  config?: GatewayConfig;
  help: SchemaHelp;
  saving: boolean;
  readOnly?: boolean;
  readOnlyMessage?: string;
  databaseBacked?: boolean;
  onCancel: () => void;
  onSave: (
    gatewayName: string,
    listener: TrafficGatewayListener,
    listenerIndex?: number,
  ) => void;
}) {
  const [listener, setListener] = useState<TrafficGatewayListener>(
    structuredClone(props.editing.listener),
  );
  const [cert, setCert] = useState(listener.tls?.cert ?? "");
  const [key, setKey] = useState(listener.tls?.key ?? "");
  const protocol = effectiveGatewayProtocol(listener);
  const preview = cleanGatewayListener({
    ...listener,
    tls:
      (protocol === "HTTPS" || protocol === "TLS") &&
        (cert.trim() || key.trim())
        ? { ...(listener.tls ?? {}), cert: cert.trim(), key: key.trim() }
        : null,
  });
  const originalGateway = props.config?.gateways?.[props.editing.gatewayName];
  const modifiedGateway = originalGateway
    ? structuredClone(originalGateway)
    : undefined;
  if (modifiedGateway) {
    modifiedGateway.listeners ??= [];
    if (typeof props.editing.listenerIndex === "number") {
      modifiedGateway.listeners[props.editing.listenerIndex] = preview;
    } else {
      modifiedGateway.listeners.push(preview);
    }
  }

  const readOnly = Boolean(props.readOnly);

  return (
    <Drawer
      title={
        readOnly
          ? "查看监听器"
          : typeof props.editing.listenerIndex === "number"
            ? "编辑监听器"
            : "添加监听器"
      }
      className={`gw-page config-editor-drawer gateway-editor-drawer${readOnly ? " gateway-view-only" : ""}`}
      dirty={readOnly ? false : undefined}
      onClose={props.onCancel}
      footer={
        readOnly ? (
          <div className="button-row">
            <button className="button" type="button" onClick={props.onCancel}>
              关闭
            </button>
          </div>
        ) : (
          <ConfigDiffSaveActions
            config={props.config}
            resourceDiff={
              props.databaseBacked && originalGateway && modifiedGateway
                ? {
                  original: {
                    name: props.editing.gatewayName,
                    ...originalGateway,
                  },
                  modified: {
                    name: props.editing.gatewayName,
                    ...modifiedGateway,
                  },
                }
                : undefined
            }
            diffTitle="网关监听器配置差异"
            saveLabel="保存监听器"
            cancelLabel="取消"
            saving={props.saving}
            onCancel={props.onCancel}
            onSave={() =>
              props.onSave(
                props.editing.gatewayName,
                preview,
                props.editing.listenerIndex,
              )
            }
            applyDiff={(next) => {
              const gateway = next.gateways?.[props.editing.gatewayName];
              if (!gateway) return;
              gateway.listeners ??= [];
              if (typeof props.editing.listenerIndex === "number") {
                gateway.listeners[props.editing.listenerIndex] = preview;
              } else {
                gateway.listeners.push(preview);
              }
            }}
          />
        )
      }
    >
      {readOnly ? (
        <StatusBanner state="warn" title="仅可查看">
          {props.readOnlyMessage}
        </StatusBanner>
      ) : null}
      <div className="form-grid">
        <Field
          label="名称"
          tooltip={props.help.field<TrafficGatewayListener>(
            "LocalGatewayListener",
            "name",
          )}
        >
          <input
            value={listener.name ?? ""}
            readOnly={readOnly}
            onChange={(event) =>
              setListener({ ...listener, name: event.target.value || null })
            }
            placeholder="listener1"
          />
        </Field>
        <Field
          label="协议"
          tooltip={props.help.field<TrafficGatewayListener>(
            "LocalGatewayListener",
            "protocol",
          )}
        >
          <Dropdown
            ariaLabel="协议"
            value={protocol}
            disabled={readOnly}
            options={gatewayProtocolOptions}
            onChange={(value) => {
              const nextProtocol = value as GatewayProtocol;
              setListener({
                ...listener,
                protocol: nextProtocol,
                tls:
                  nextProtocol === "HTTPS" || nextProtocol === "TLS"
                    ? listener.tls
                    : null,
              });
              if (nextProtocol === "HTTP" || nextProtocol === "TCP") {
                setCert("");
                setKey("");
              }
            }}
          />
        </Field>
        <Field
          label="主机名"
          tooltip={props.help.field<TrafficGatewayListener>(
            "LocalGatewayListener",
            "hostname",
            "可为精确主机名或通配符。留空表示匹配所有主机名。",
          )}
        >
          <input
            value={listener.hostname ?? ""}
            readOnly={readOnly}
            onChange={(event) =>
              setListener({ ...listener, hostname: event.target.value || null })
            }
            placeholder="*"
          />
        </Field>
      </div>
      {protocol === "HTTPS" || protocol === "TLS" ? (
        <GatewayTLSFields
          cert={cert}
          keyValue={key}
          help={props.help}
          readOnly={readOnly}
          onCertChange={setCert}
          onKeyChange={setKey}
        />
      ) : null}
      <TrafficPolicySection
        title="监听器策略"
        schemaRoot="LocalGatewayPolicy"
        policies={gatewayListenerPolicies(listener)}
        readOnly={readOnly}
        onChange={(policies) =>
          setListener({
            ...withoutGatewayListenerPolicies(listener),
            ...policies,
          })
        }
      />
      <details open>
        <summary>生成的 YAML</summary>
        <YamlBlock value={preview} />
      </details>
    </Drawer>
  );
}

function gatewayEditorFromName(
  name: string,
  gateways: Record<string, TrafficGateway> | undefined,
): GatewayEditorState | null {
  const gateway = gateways?.[name];
  return gateway
    ? { previousName: name, name, gateway: structuredClone(gateway) }
    : null;
}

function gatewayListenerEditorFromValue(
  value: string | null,
  gateways: Record<string, TrafficGateway> | undefined,
): GatewayListenerEditorState | null {
  if (!value?.startsWith("listener:")) return null;
  const parts = value.split(":");
  const [, action, gatewayName, index] = parts;
  const gateway = gateways?.[gatewayName];
  if (!gateway) return null;
  if (action === "new" && parts.length === 3) {
    return {
      gatewayName,
      listener: {
        name: `listener${(gateway.listeners?.length ?? 0) + 1}`,
      },
    };
  }
  if ((action !== "edit" && action !== "view") || parts.length !== 4) return null;
  const listenerIndex = Number(index);
  if (!Number.isInteger(listenerIndex)) return null;
  const listener = gateway.listeners?.[listenerIndex];
  return listener
    ? {
      gatewayName,
      listenerIndex,
      listener: structuredClone(listener),
      readOnly: action === "view",
    }
    : null;
}

function parsePort(value: string) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function cleanGateway(gateway: TrafficGateway): TrafficGateway {
  const next = { ...gateway };
  if (next.listeners?.length) {
    next.listeners = next.listeners.map(cleanGatewayListener);
  } else {
    delete next.listeners;
  }
  if (!next.port) delete next.port;
  if (!next.tls) delete next.tls;
  cleanProtocol(next);
  return Object.fromEntries(
    Object.entries(next).filter(
      ([, value]) => value !== null && value !== undefined,
    ),
  ) as TrafficGateway;
}

function cleanGatewayListener(
  listener: TrafficGatewayListener,
): TrafficGatewayListener {
  const { port: _port, ...next } = listener as TrafficGatewayListener & {
    port?: number | null;
  };
  cleanProtocol(next);
  return Object.fromEntries(
    Object.entries(next).filter(
      ([, value]) => value !== null && value !== undefined,
    ),
  ) as TrafficGatewayListener;
}

function cleanProtocol(
  value: (TrafficGateway | TrafficGatewayListener) & {
    protocol?: GatewayProtocol | null;
  },
) {
  if (value.protocol === "HTTP" && !value.tls) delete value.protocol;
  if (value.protocol === "HTTPS" && value.tls) delete value.protocol;
}

function effectiveGatewayProtocol(
  value: (TrafficGateway | TrafficGatewayListener) & {
    protocol?: GatewayProtocol | null;
  },
): GatewayProtocol {
  return value.protocol ?? (value.tls ? "HTTPS" : "HTTP");
}

function bindMigration(config: GatewayConfig | null | undefined) {
  if (!config?.binds?.length) return null;
  const next = structuredClone(config);
  const convertedListeners = applyBindMigration(next);
  return convertedListeners > 0 ? { config: next, convertedListeners } : null;
}

function applyBindMigration(config: GatewayConfig) {
  if (!config.binds?.length) return 0;
  config.gateways ??= {};
  const remainingBinds: TrafficBind[] = [];
  let convertedListeners = 0;
  const migratableBinds = config.binds.filter((bind) => {
    if (!bindIsMigratable(bind)) return false;
    const convertible = bind.listeners.filter(listenerIsMigratable);
    return (
      convertible.length > 0 &&
      convertible.length === bind.listeners.length &&
      hasOneRouteKind(convertible) &&
      !hasMixedTls(convertible)
    );
  });
  const useDefaultGateway =
    migratableBinds.length === 1 && !config.gateways.default;

  for (const bind of config.binds) {
    if (!bindIsMigratable(bind)) {
      remainingBinds.push(bind);
      continue;
    }
    const convertible = bind.listeners.filter(listenerIsMigratable);
    if (
      !convertible.length ||
      convertible.length !== bind.listeners.length ||
      !hasOneRouteKind(convertible) ||
      hasMixedTls(convertible)
    ) {
      remainingBinds.push(bind);
      continue;
    }

    const gatewayName = useDefaultGateway
      ? "default"
      : uniqueGatewayName(config.gateways, `port-${bind.port}`);
    const listenerlessGateway = convertible.length === 1 && useDefaultGateway;
    const gateway: TrafficGateway = listenerlessGateway
      ? migratedSingleListenerGateway(convertible[0], bind.port)
      : {
        port: bind.port,
        listeners: convertible.map((listener, listenerIndex) =>
          migratedGatewayListener(listener, listenerIndex),
        ),
      };
    config.gateways[gatewayName] = cleanGateway(gateway);

    const migratedRoutes = convertible.flatMap((listener, listenerIndex) =>
      (listener.routes ?? []).map((route) =>
        migratedRoute(
          route,
          convertedRouteGatewayRef(
            gatewayName,
            listener,
            listenerIndex,
            listenerlessGateway,
            useDefaultGateway,
          ),
        ),
      ),
    );
    if (migratedRoutes.length) {
      config.routes = [...(config.routes ?? []), ...migratedRoutes];
    }
    const migratedTcpRoutes = convertible.flatMap((listener, listenerIndex) =>
      (listener.tcpRoutes ?? []).map((route) =>
        migratedTcpRoute(
          route,
          convertedRouteGatewayRef(
            gatewayName,
            listener,
            listenerIndex,
            listenerlessGateway,
            useDefaultGateway,
          ),
        ),
      ),
    );
    if (migratedTcpRoutes.length) {
      config.tcpRoutes = [...(config.tcpRoutes ?? []), ...migratedTcpRoutes];
    }

    convertedListeners += convertible.length;
  }

  if (remainingBinds.length) config.binds = remainingBinds;
  else delete config.binds;
  if (config.routes?.length === 0) delete config.routes;
  if (config.tcpRoutes?.length === 0) delete config.tcpRoutes;
  return convertedListeners;
}

function bindIsMigratable(bind: TrafficBind) {
  return (
    Boolean(bind.port) &&
    (!bind.mode || bind.mode === "standard") &&
    (!bind.tunnelProtocol || bind.tunnelProtocol === "direct") &&
    Array.isArray(bind.listeners)
  );
}

function listenerIsMigratable(listener: TrafficListener) {
  const protocol = listener.protocol ?? "HTTP";
  if (protocol === "HTTP" || protocol === "HTTPS") {
    return (
      (protocol === "HTTP" || Boolean(listener.tls)) &&
      Array.isArray(listener.routes)
    );
  }
  return (
    (protocol === "TCP" || protocol === "TLS") &&
    Array.isArray(listener.tcpRoutes)
  );
}

function hasOneRouteKind(listeners: TrafficListener[]) {
  const first = legacyListenerRouteKind(listeners[0]);
  return listeners.every(
    (listener) => legacyListenerRouteKind(listener) === first,
  );
}

function hasMixedTls(listeners: TrafficListener[]) {
  const first = legacyListenerUsesTls(listeners[0]);
  return listeners.some(
    (listener) => legacyListenerUsesTls(listener) !== first,
  );
}

function legacyListenerRouteKind(listener: TrafficListener) {
  return listener.protocol === "TCP" || listener.protocol === "TLS"
    ? "tcp"
    : "http";
}

function legacyListenerUsesTls(listener: TrafficListener | undefined) {
  return listener?.protocol === "HTTPS" || listener?.protocol === "TLS";
}

function migratedGatewayListener(
  listener: TrafficListener,
  listenerIndex: number,
): TrafficGatewayListener {
  const {
    routes: _routes,
    tcpRoutes: _tcpRoutes,
    protocol,
    ...rest
  } = listener;
  const policies =
    rest.policies && typeof rest.policies === "object" ? rest.policies : {};
  const {
    policies: _policies,
    namespace: _namespace,
    tls,
    ...listenerFields
  } = rest;
  return cleanGatewayListener({
    ...listenerFields,
    protocol: gatewayProtocolFromLegacyListener(protocol),
    tls: protocol === "HTTPS" || protocol === "TLS" ? tls : null,
    ...policies,
    name: migratedListenerName(listener, listenerIndex),
  } as TrafficGatewayListener);
}

function migratedSingleListenerGateway(
  listener: TrafficListener,
  port: number | null | undefined,
): TrafficGateway {
  const {
    routes: _routes,
    tcpRoutes: _tcpRoutes,
    protocol,
    name: _name,
    namespace: _namespace,
    hostname: _hostname,
    ...rest
  } = listener;
  const policies =
    rest.policies && typeof rest.policies === "object" ? rest.policies : {};
  const { policies: _policies, tls, ...gatewayFields } = rest;
  return cleanGateway({
    ...gatewayFields,
    port,
    protocol: gatewayProtocolFromLegacyListener(protocol),
    tls: protocol === "HTTPS" || protocol === "TLS" ? tls : null,
    ...policies,
  } as TrafficGateway);
}

function migratedRoute(
  route: TrafficRoute,
  gatewayRef: string | undefined,
): LocalAttachedRoute {
  const migrated = {
    ...structuredClone(route),
  } as LocalAttachedRoute;
  if (gatewayRef) migrated.gateways = gatewayRef;
  return migrated;
}

function migratedTcpRoute(
  route: TrafficTcpRoute,
  gatewayRef: string | undefined,
): LocalAttachedTCPRoute {
  const migrated = {
    ...structuredClone(route),
  } as LocalAttachedTCPRoute;
  if (gatewayRef) migrated.gateways = gatewayRef;
  return migrated;
}

function gatewayProtocolFromLegacyListener(
  protocol: TrafficListener["protocol"] | undefined,
) {
  return protocol === "TCP" || protocol === "TLS" ? protocol : null;
}

function migratedListenerName(
  listener: TrafficListener,
  listenerIndex: number,
) {
  return listener.name?.trim() || `listener${listenerIndex}`;
}

function convertedRouteGatewayRef(
  gatewayName: string,
  listener: TrafficListener,
  listenerIndex: number,
  listenerlessGateway: boolean,
  implicitDefaultGateway: boolean,
) {
  if (implicitDefaultGateway) return undefined;
  if (listenerlessGateway) return gatewayName;
  return `${gatewayName}/${migratedListenerName(listener, listenerIndex)}`;
}

function uniqueGatewayName(
  gateways: NonNullable<GatewayConfig["gateways"]>,
  base: string,
) {
  if (!gateways[base]) return base;
  for (let index = 2; ; index += 1) {
    const candidate = `${base}-${index}`;
    if (!gateways[candidate]) return candidate;
  }
}

function gatewayPortLabel(gateway: TrafficGateway) {
  return gateway.port?.toString() ?? "Unset";
}

function gatewayHasTls(gateway: TrafficGateway) {
  if (gateway.listeners?.length) {
    return gateway.listeners.some((listener) => {
      const protocol = effectiveGatewayProtocol(listener);
      return protocol === "HTTPS" || protocol === "TLS";
    });
  }
  const protocol = effectiveGatewayProtocol(gateway);
  return protocol === "HTTPS" || protocol === "TLS";
}

function gatewayProtocolLabel(
  gateway: TrafficGateway | TrafficGatewayListener,
) {
  return effectiveGatewayProtocol(gateway);
}

function gatewayPolicyCount(gateway: TrafficGateway) {
  return Object.keys(gatewayPolicies(gateway)).length;
}

function gatewayListenerName(listener: TrafficGatewayListener, index: number) {
  return listener.name || `listener${index + 1}`;
}

function gatewayListenerPolicyCount(listener: TrafficGatewayListener) {
  return Object.keys(gatewayListenerPolicies(listener)).length;
}

function gatewayPolicies(gateway: TrafficGateway) {
  const {
    listeners: _listeners,
    port: _port,
    tls: _tls,
    ...policies
  } = gateway;
  return policies as Record<string, unknown>;
}

function withoutGatewayPolicies(gateway: TrafficGateway): TrafficGateway {
  return {
    listeners: gateway.listeners,
    port: gateway.port,
    tls: gateway.tls,
  };
}

function gatewayListenerPolicies(listener: TrafficGatewayListener) {
  const { name: _name, hostname: _hostname, tls: _tls, ...policies } = listener;
  return policies as Record<string, unknown>;
}

function withoutGatewayListenerPolicies(
  listener: TrafficGatewayListener,
): TrafficGatewayListener {
  return {
    name: listener.name,
    hostname: listener.hostname,
    tls: listener.tls,
  };
}
