import { Server, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ensureMcp,
  fileOwnedMcpSettingFields,
  isDatabaseConfigResource,
  makeEmptyMcpTarget,
  upsertMcpTarget,
} from "../config";
import { EnumSelector } from "../components/EnumSelector";
import {
  GatewayBindingEditor,
  type GatewayBindingValue,
} from "../components/GatewayBindingEditor";
import { ConfigDiffSaveActions } from "../components/ConfigDiffDrawer";
import { MiniMonacoEditor } from "../components/MiniMonacoEditor";
import { useStickyQueryParam } from "../drawerRouteState";
import {
  useMcpConfigData,
  useUpsertConfigResource,
} from "../hooks";
import type { McpSettingsResource } from "../api/configResourcesApi";
import {
  Drawer,
  EmptyState,
  Field,
  FieldGroup,
  Panel,
  SegmentedControl,
  StatusBanner,
} from "../components/Primitives";
import { parseYamlText, toYamlMappingText } from "../policies/policyUtils";
import { PolicySection } from "../policies/PolicyLayout";
import { useSchemaHelp, type SchemaHelp } from "../schemaHelp";
import type {
  GatewayConfig,
  McpConfig,
  McpFailureMode,
  McpPrefixMode,
  McpStatefulMode,
  McpTarget,
  McpTargetKind,
} from "../types";

const targetKinds: McpTargetKind[] = ["mcp", "sse", "stdio"];

type McpSettingsPatch = Partial<Omit<McpConfig, "gateways" | "port">> & {
  gateways?: McpConfig["gateways"] | null;
  port?: number | null;
};

export function McpServersPage() {
  const mcpData = useMcpConfigData();
  const rawConfig = mcpData.rawConfig;
  const hybrid = mcpData.hybrid;
  const upsertResource = useUpsertConfigResource();
  const help = useSchemaHelp();
  const resources = mcpData.resources;
  const effectiveConfig = mcpData.data;
  const mcp = effectiveConfig?.mcp;
  const targets = useMemo(() => mcp?.targets ?? [], [mcp]);
  const fileOwnedSettingFields = fileOwnedMcpSettingFields(
    rawConfig.data,
    hybrid,
  );
  const saving = upsertResource.isPending;
  const saveError = upsertResource.error?.message ?? null;
  const [serverDrawer, setServerDrawer] = useStickyQueryParam("server");
  const linkedTarget =
    serverDrawer && serverDrawer !== "new" && serverDrawer !== "settings"
      ? targets.find((target) => target.name === serverDrawer)
      : null;
  const activeEditing =
    serverDrawer === "new"
      ? { target: makeEmptyMcpTarget() }
      : linkedTarget
        ? {
          previousName: linkedTarget.name,
          target: structuredClone(linkedTarget),
        }
        : null;
  const settingsOpen = serverDrawer === "settings";

  function closeServerDrawer() {
    setServerDrawer(null, "replace");
  }

  return (
    <div className="gw-page mcp-servers-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <div className="mcp-servers-header mb-2 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title tracking-tight">服务器</h1>
            <p className="text-muted-foreground mt-1 text-primary-cyan-50">
              配置由网关提供的 MCP 目标服务
            </p>
          </div>
          <div className="button-row mcp-servers-actions">
            <button
              className="button"
              type="button"
              onClick={() => setServerDrawer("settings")}
            >
              <SlidersHorizontal size={16} />
              设置
            </button>
          </div>
        </div>

        {saveError && !settingsOpen ? (
          <StatusBanner state="bad" title="保存失败">
            {saveError}
          </StatusBanner>
        ) : null}
        {upsertResource.isSuccess ? (
          <StatusBanner state="ok" title="配置已保存" />
        ) : null}

        <Panel className="mcp-servers-table">
          {mcpData.isLoading ? (
            <StatusBanner state="loading" title="正在加载 MCP 服务器" />
          ) : mcpData.error ? (
            <StatusBanner state="bad" title="配置接口不可用">
              {mcpData.error.message}
            </StatusBanner>
          ) : targets.length === 0 ? (
            <EmptyState
              title="尚未配置 MCP 服务器"
              description="当前仅展示已配置的 MCP 目标。"
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>类型</th>
                    <th>端点</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {targets.map((target) => {
                    const kind = targetKind(target);
                    const warnings = targetWarnings(target);
                    return (
                      <tr key={target.name}>
                        <td className="strong">{target.name}</td>
                        <td className="mcp-kind-cell">
                          <span className="badge">{transportLabel(kind)}</span>
                        </td>
                        <td>
                          <code>{targetEndpoint(target)}</code>
                        </td>
                        <td className="mcp-status-cell">
                          {warnings.length ? (
                            <span className="badge warn">
                              {warnings.length} 条告警
                            </span>
                          ) : (
                            <span className="badge ok">就绪</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {activeEditing ? (
          <McpServerEditor
            key={activeEditing.previousName ?? "new"}
            initial={activeEditing.target}
            config={effectiveConfig}
            previousName={activeEditing.previousName}
            databaseBacked={
              hybrid &&
              (!activeEditing.previousName ||
                isDatabaseConfigResource(
                  resources,
                  "mcp.target",
                  activeEditing.previousName,
                ))
            }
            help={help}
            saving={saving}
            saveError={saveError}
            onCancel={closeServerDrawer}
            onSave={(target, previousName) => {
              upsertResource.mutate(
                { kind: "mcp.target", value: target, previousId: previousName },
                {
                  onSuccess: closeServerDrawer,
                },
              );
            }}
          />
        ) : null}
        {settingsOpen ? (
          <McpSettingsDrawer
            config={effectiveConfig}
            mcp={mcp}
            databaseBacked={hybrid}
            readOnlyFields={fileOwnedSettingFields}
            help={help}
            saving={saving}
            saveError={saveError}
            onClose={closeServerDrawer}
            onSave={(settings) => {
              const value = Object.fromEntries(
                Object.entries(settings).filter(([, field]) => field != null),
              ) as McpSettingsResource;
              upsertResource.mutate(
                { kind: "mcp.settings", value },
                {
                  onSuccess: closeServerDrawer,
                },
              );
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export function McpSettingsDrawer(props: {
  config?: GatewayConfig | null;
  mcp?: McpConfig | null;
  databaseBacked?: boolean;
  readOnlyFields?: ReadonlySet<string>;
  help: SchemaHelp;
  saving: boolean;
  saveError?: string | null;
  onClose: () => void;
  onSave: (settings: McpSettingsPatch) => void;
}) {
  return (
    <Drawer
      title="设置"
      className="gw-page config-editor-drawer mcp-editor-drawer"
      onClose={props.onClose}
    >
      <McpSettings
        config={props.config}
        mcp={props.mcp}
        databaseBacked={props.databaseBacked}
        readOnlyFields={props.readOnlyFields}
        help={props.help}
        saving={props.saving}
        onSave={props.onSave}
      />
      {props.saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {props.saveError}
        </StatusBanner>
      ) : null}
    </Drawer>
  );
}

function McpSettings(props: {
  config?: GatewayConfig | null;
  mcp?: McpConfig | null;
  databaseBacked?: boolean;
  readOnlyFields?: ReadonlySet<string>;
  help: SchemaHelp;
  saving: boolean;
  onSave: (settings: McpSettingsPatch) => void;
}) {
  const [binding, setBinding] = useState<GatewayBindingValue>({
    gateways: props.mcp?.gateways ?? null,
    port: props.mcp?.port ?? null,
  });
  const [statefulMode, setStatefulMode] = useState<McpStatefulMode>(
    props.mcp?.statefulMode ?? "stateless",
  );
  const [prefixMode, setPrefixMode] = useState<McpPrefixMode | "none">(
    props.mcp?.prefixMode ?? "none",
  );
  const [failureMode, setFailureMode] = useState<McpFailureMode>(
    props.mcp?.failureMode ?? "failClosed",
  );
  const patch: McpSettingsPatch = {
    gateways: binding.gateways ?? [],
    port:
      binding.gateways != null && binding.gateways.length > 0
        ? null
        : binding.port,
    statefulMode,
    prefixMode: prefixMode === "none" ? null : prefixMode,
    failureMode,
  };
  const originalResourceValue = Object.fromEntries(
    Object.entries({
      gateways: props.mcp?.gateways,
      port: props.mcp?.port,
      statefulMode: props.mcp?.statefulMode,
      prefixMode: props.mcp?.prefixMode,
      failureMode: props.mcp?.failureMode,
    }).filter(
      ([field, value]) => value != null && !props.readOnlyFields?.has(field),
    ),
  );
  const resourceValue = Object.fromEntries(
    Object.entries(patch).filter(
      ([field, value]) => value != null && !props.readOnlyFields?.has(field),
    ),
  );
  const writablePatch = Object.fromEntries(
    Object.entries(patch).filter(
      ([field]) => !props.readOnlyFields?.has(field),
    ),
  ) as McpSettingsPatch;
  const bindingReadOnly = Boolean(
    props.readOnlyFields?.has("gateways") || props.readOnlyFields?.has("port"),
  );

  return (
    <form
      className="policy-editor-stack"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSave(writablePatch);
      }}
    >
      {props.readOnlyFields?.size ? (
        <StatusBanner state="warn" title="部分设置为文件托管">
          禁用字段由文件配置管理，其余 MCP 设置仍可保存到数据库。
        </StatusBanner>
      ) : null}
      <PolicySection
        icon={<Server size={17} />}
        title="网关绑定"
        description="选择 MCP 流量的暴露方式。"
      >
        <div className="form-grid">
          <GatewayBindingEditor
            config={props.config}
            value={binding}
            defaultPort={3000}
            portLabel="端口"
            gatewayLabel="网关"
            portPlaceholder="3000"
            portTooltip={props.help.field<McpConfig>(
              "LocalSimpleMcpConfig",
              "port",
              "MCP 流量使用的网关端口。",
            )}
            disabled={bindingReadOnly}
            onChange={setBinding}
          />
        </div>
      </PolicySection>
      <PolicySection
        icon={<SlidersHorizontal size={17} />}
        title="MCP 行为"
        description="配置会话、工具前缀与失败处理策略。"
      >
        <div className="form-grid">
          <FieldGroup
            label="会话模式"
            tooltip={props.help.field<McpConfig>(
              "LocalSimpleMcpConfig",
              "statefulMode",
              "控制网关是否保留 MCP 会话状态。",
            )}
          >
            <EnumSelector
              ariaLabel="会话模式"
              value={statefulMode}
              options={[
                {
                  value: "stateless",
                  label: "无状态",
                  description: "不在请求之间保留 MCP 会话状态。",
                },
                {
                  value: "stateful",
                  label: "有状态",
                  description: "保留 MCP 会话，便于目标维护会话上下文。",
                },
              ]}
              schema={props.help.node([
                "$defs",
                "LocalSimpleMcpConfig",
                "properties",
                "statefulMode",
              ])}
              disabled={props.readOnlyFields?.has("statefulMode")}
              onChange={setStatefulMode}
            />
          </FieldGroup>
          <FieldGroup
            label="前缀模式"
            tooltip={props.help.field<McpConfig>(
              "LocalSimpleMcpConfig",
              "prefixMode",
              "控制暴露工具时是否添加目标名前缀。",
            )}
          >
            <EnumSelector
              ariaLabel="前缀模式"
              value={prefixMode}
              options={[
                {
                  value: "none",
                  label: "无",
                  description: "暴露工具名时不添加目标名前缀。",
                },
                {
                  value: "always",
                  label: "始终",
                  description: "始终使用目标名作为工具名前缀。",
                },
                {
                  value: "conditional",
                  label: "按需",
                  description: "仅在可能发生工具名冲突时添加前缀。",
                },
                {
                  value: "never",
                  label: "从不",
                  description:
                    "从不添加前缀；按工具名路由，要求各目标工具名唯一。",
                },
              ]}
              schema={props.help.node([
                "$defs",
                "LocalSimpleMcpConfig",
                "properties",
                "prefixMode",
              ])}
              disabled={props.readOnlyFields?.has("prefixMode")}
              onChange={setPrefixMode}
            />
          </FieldGroup>
          <FieldGroup
            label="失败模式"
            tooltip={props.help.field<McpConfig>(
              "LocalSimpleMcpConfig",
              "failureMode",
            )}
          >
            <EnumSelector
              ariaLabel="失败模式"
              value={failureMode}
              options={[
                { value: "failClosed", label: "失败关闭" },
                { value: "failOpen", label: "失败放开" },
              ]}
              schema={props.help.node(["$defs", "McpBackendFailureMode"])}
              disabled={props.readOnlyFields?.has("failureMode")}
              onChange={setFailureMode}
            />
          </FieldGroup>
        </div>
      </PolicySection>
      <ConfigDiffSaveActions
        config={props.config}
        diffTitle="MCP 设置配置差异"
        saveLabel="保存设置"
        diffLabel="查看差异"
        cancelLabel="取消"
        saving={props.saving}
        saveDisabled={Object.keys(writablePatch).length === 0}
        onSave={() => props.onSave(writablePatch)}
        resourceDiff={
          props.databaseBacked
            ? {
              original: originalResourceValue,
              modified: resourceValue,
            }
            : undefined
        }
        applyDiff={(next) => {
          Object.assign(ensureMcp(next), patch);
        }}
      />
    </form>
  );
}

function McpServerEditor(props: {
  initial: McpTarget;
  config?: GatewayConfig | null;
  previousName?: string;
  databaseBacked?: boolean;
  help: SchemaHelp;
  saving: boolean;
  saveError?: string | null;
  onCancel: () => void;
  onSave: (target: McpTarget, previousName?: string) => void;
}) {
  const [name, setName] = useState(props.initial.name);
  const [kind, setKind] = useState<McpTargetKind>(() => {
    const kind = targetKind(props.initial);
    return kind === "openapi" ? "mcp" : kind;
  });
  const network = networkTarget(props.initial);
  const stdio = "stdio" in props.initial ? props.initial.stdio : undefined;
  const [url, setUrl] = useState(() => networkUrl(network, kind));
  const [cmd, setCmd] = useState(stdio?.cmd ?? "");
  const [args, setArgs] = useState((stdio?.args ?? []).join(" "));
  const [envText, setEnvText] = useState(toYamlMappingText(stdio?.env));
  const [clearEnv, setClearEnv] = useState(Boolean(stdio?.clear_env));
  const [error, setError] = useState<string | null>(null);
  const draft = JSON.stringify({
    name,
    kind,
    url,
    cmd,
    args,
    envText,
    clearEnv,
  });
  const [initialDraft] = useState(() => draft);

  function targetPreview() {
    const base = {
      ...props.initial,
      name: name.trim(),
      policies: props.initial.policies,
    } as McpTarget;
    delete (base as Record<string, unknown>).mcp;
    delete (base as Record<string, unknown>).sse;
    delete (base as Record<string, unknown>).stdio;
    delete (base as Record<string, unknown>).openapi;
    if (kind === "stdio") {
      const env = envText.trim() ? parseEnvYaml(envText) : {};
      return {
        ...base,
        stdio: {
          cmd: cmd.trim(),
          args: splitArgs(args),
          env,
          clear_env: clearEnv,
        },
      };
    }
    const target = {
      host: url.trim() || null,
    };
    return kind === "sse" ? { ...base, sse: target } : { ...base, mcp: target };
  }

  function validTargetPreview() {
    try {
      setError(null);
      return targetPreview();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "服务器配置无效",
      );
      return null;
    }
  }

  function save() {
    const target = validTargetPreview();
    if (!target) return;
    props.onSave(target, props.previousName);
  }

  return (
    <Drawer
      title={props.previousName ? "编辑 MCP 服务器" : "添加 MCP 服务器"}
      className="gw-page config-editor-drawer mcp-editor-drawer"
      onClose={props.onCancel}
      dirty={draft !== initialDraft}
      saving={props.saving}
      footer={(requestClose) => (
        <ConfigDiffSaveActions
          config={props.config}
          diffTitle="MCP 服务器配置差异"
          saveLabel="保存服务器"
          cancelLabel="取消"
          saving={props.saving}
          saveDisabled={!name.trim() || (kind === "stdio" && !cmd.trim())}
          onCancel={requestClose}
          onSave={save}
          beforeDiff={() => Boolean(validTargetPreview())}
          resourceDiff={
            props.databaseBacked
              ? () => ({
                original: props.previousName ? props.initial : {},
                modified: targetPreview(),
              })
              : undefined
          }
          applyDiff={(next) => {
            const target = targetPreview();
            upsertMcpTarget(next, target, props.previousName);
          }}
        />
      )}
    >
      <div className="form-grid">
        <Field
          label="服务器名称"
          tooltip={props.help.field<McpTarget>(
            "LocalMcpTarget",
            "name",
            "用于标识此 MCP 目标的名称。",
          )}
        >
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="输入服务器名称"
          />
        </Field>
      </div>
      <FieldGroup
        label="传输方式"
        tooltip="网关连接此 MCP 目标所使用的方式。"
      >
        <SegmentedControl
          ariaLabel="传输方式"
          value={kind}
          className="mcp-transport-control"
          options={targetKinds.map((value) => ({
            value,
            label: transportLabel(value),
          }))}
          onChange={(value) => {
            setKind(value);
            if (!url.trim())
              setUrl(
                value === "sse"
                  ? "http://localhost:3001/sse"
                  : "http://localhost:3001/mcp",
              );
          }}
        />
      </FieldGroup>

      {kind === "stdio" ? (
        <>
          <Field
            label="命令"
            tooltip={props.help.field<McpTarget>(
              "LocalMcpTarget1",
              "stdio.cmd",
              "用于启动命令行 MCP 服务器的命令。",
            )}
          >
            <input
              value={cmd}
              onChange={(event) => setCmd(event.target.value)}
              placeholder="npx"
            />
          </Field>
          <Field
            label="参数"
            tooltip={props.help.field<McpTarget>(
              "LocalMcpTarget1",
              "stdio.args",
              "传递给 MCP 服务器进程的命令参数。",
            )}
          >
            <input
              value={args}
              onChange={(event) => setArgs(event.target.value)}
              placeholder="-y @modelcontextprotocol/server-filesystem /tmp"
            />
          </Field>
          <FieldGroup
            label="环境变量 YAML"
            tooltip={props.help.field<McpTarget>(
              "LocalMcpTarget1",
              "stdio.env",
              "为 MCP 服务器进程设置的环境变量。",
            )}
          >
            <MiniMonacoEditor
              language="yaml"
              value={envText}
              onChange={setEnvText}
            />
          </FieldGroup>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={clearEnv}
              onChange={(event) => setClearEnv(event.target.checked)}
            />
            清空环境变量
          </label>
        </>
      ) : (
        <Field
          label="服务地址"
          tooltip={
            kind === "sse"
              ? props.help.field<McpTarget>(
                "LocalMcpTarget1",
                "sse.host",
                "MCP 服务器端点地址。",
              )
              : props.help.field<McpTarget>(
                "LocalMcpTarget1",
                "mcp.host",
                "MCP 服务器端点地址。",
              )
          }
        >
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder={
              kind === "sse"
                ? "http://localhost:3001/sse"
                : "http://localhost:3001/mcp"
            }
          />
        </Field>
      )}
      {error ? (
        <StatusBanner state="bad" title="服务器无效">
          {error}
        </StatusBanner>
      ) : null}
      {props.saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {props.saveError}
        </StatusBanner>
      ) : null}
    </Drawer>
  );
}

function targetKind(target: McpTarget): McpTargetKind {
  if ("sse" in target) return "sse";
  if ("stdio" in target) return "stdio";
  if ("openapi" in target) return "openapi";
  return "mcp";
}

function networkTarget(target: McpTarget) {
  if ("sse" in target) return target.sse;
  if ("mcp" in target) return target.mcp;
  if ("openapi" in target) return target.openapi;
  return undefined;
}

function targetEndpoint(target: McpTarget) {
  if ("stdio" in target) return stdioCommandLine(target.stdio);
  const network = networkTarget(target);
  if (!network) return "无";
  const host = network.host ?? "localhost";
  const port = network.port ? `:${network.port}` : "";
  const path = network.path ?? "";
  return `${host}${port}${path}`;
}

function stdioCommandLine(stdio: { cmd: string; args?: string[] }) {
  const parts = [stdio.cmd, ...(stdio.args ?? [])].filter((part) =>
    part.trim(),
  );
  return parts.map(shellDisplayArg).join(" ");
}

function shellDisplayArg(value: string) {
  return /\s/.test(value) ? JSON.stringify(value) : value;
}

function targetWarnings(target: McpTarget) {
  const warnings: string[] = [];
  if (!target.name.trim()) warnings.push("请填写服务器名称");
  if ("stdio" in target && !target.stdio.cmd.trim())
    warnings.push("请填写命令");
  if (!("stdio" in target)) {
    const network = networkTarget(target);
    if (!network?.host) warnings.push("请填写服务地址");
  }
  return warnings;
}

function splitArgs(value: string) {
  return value.trim() ? value.trim().split(/\s+/) : [];
}

function parseEnvYaml(value: string) {
  const parsed = parseYamlText(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("环境变量必须是 YAML 映射。");
  }
  return Object.fromEntries(
    Object.entries(parsed).map(([key, item]) => [key, String(item)]),
  );
}

function transportLabel(kind: McpTargetKind) {
  if (kind === "mcp") return "流式 HTTP";
  if (kind === "sse") return "传统 SSE";
  if (kind === "stdio") return "命令行";
  return "OpenAPI";
}

function networkUrl(
  network: ReturnType<typeof networkTarget>,
  kind: McpTargetKind,
) {
  if (!network)
    return kind === "sse"
      ? "http://localhost:3001/sse"
      : "http://localhost:3001/mcp";
  if (
    network.host?.startsWith("http://") ||
    network.host?.startsWith("https://")
  )
    return network.host;
  const host = network.host ?? "localhost";
  const port = network.port ? `:${network.port}` : "";
  const path = network.path ?? (kind === "sse" ? "/sse" : "/mcp");
  return `http://${host}${port}${path}`;
}
