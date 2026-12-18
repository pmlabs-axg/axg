import { Link } from "@tanstack/react-router";
import { Bot, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  invalidProviderApiKey,
  isDatabaseConfigResource,
  makeEmptyLlmProvider,
  providerDisplayName,
  providerLabel,
  upsertLlmProvider,
} from "../config";
import { ConfigDiffSaveActions } from "../components/ConfigDiffDrawer";
import {
  ConfirmDialog,
  Drawer,
  EmptyState,
  Field,
  Panel,
  StatusBanner,
  Tooltip,
  YamlBlock,
} from "../components/Primitives";
import { useStickyQueryParam } from "../drawerRouteState";
import { ProviderIcon } from "../components/ProviderIcon";
import {
  useDeleteConfigResource,
  useLlmConfigData,
  useUpsertConfigResource,
} from "../hooks";
import { cleanEmpty } from "../policies/policyUtils";
import { useSchemaHelp, type SchemaHelp } from "../schemaHelp";
import type {
  GatewayConfig,
  LlmModel,
  LlmProvider,
  ProviderName,
} from "../types";
import { ProviderConfigEditor } from "./models/ProviderConfigEditor";

export function ProvidersPage() {
  const { config, hybrid, resources, models, providers, isLoading, error } =
    useLlmConfigData();
  const upsertResource = useUpsertConfigResource();
  const deleteResource = useDeleteConfigResource();
  const help = useSchemaHelp();
  const [editing, setEditing] = useState<{
    previousName?: string;
    provider: LlmProvider;
  } | null>(null);
  const [deletingProvider, setDeletingProvider] = useState<string | null>(null);
  const [providerDrawer, setProviderDrawer] = useStickyQueryParam("provider");
  const linkedProvider =
    providerDrawer && providerDrawer !== "new"
      ? providers.find((provider) => provider.name === providerDrawer)
      : null;
  const activeEditing =
    editing ??
    (providerDrawer === "new"
      ? { provider: makeEmptyLlmProvider() }
      : linkedProvider
        ? {
          previousName: linkedProvider.name,
          provider: structuredClone(linkedProvider),
        }
        : null);
  const editingDatabaseProvider = Boolean(
    hybrid &&
    activeEditing &&
    (!activeEditing.previousName ||
      isDatabaseConfigResource(
        resources,
        "llm.provider",
        activeEditing.previousName,
      )),
  );

  function openNewProvider() {
    resetSaves();
    setEditing(null);
    setProviderDrawer("new");
  }

  function openEditProvider(provider: LlmProvider) {
    resetSaves();
    setEditing(null);
    setProviderDrawer(provider.name);
  }

  function closeProviderEditor() {
    resetSaves();
    setEditing(null);
    setProviderDrawer(null, "replace");
  }

  const saving = upsertResource.isPending || deleteResource.isPending;
  const saveError =
    upsertResource.error?.message ?? deleteResource.error?.message ?? null;
  const saved = upsertResource.isSuccess || deleteResource.isSuccess;

  function resetSaves() {
    upsertResource.reset();
    deleteResource.reset();
  }

  function saveProvider(provider: LlmProvider, previousName?: string) {
    upsertResource.mutate(
      { kind: "llm.provider", value: provider, previousId: previousName },
      { onSuccess: closeProviderEditor },
    );
  }

  function deleteProvider(name: string) {
    deleteResource.mutate(
      { kind: "llm.provider", id: name },
      {
        onSuccess: () => setDeletingProvider(null),
      },
    );
  }

  return (
    <div className="gw-page providers-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <div className="providers-header mb-2 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title tracking-tight">服务商</h1>
            <p className="text-muted-foreground mt-1 text-primary-cyan-50">
              定义可复用的服务商凭证与连接配置，供模型引用
            </p>
          </div>
          <div className="button-row providers-actions">
            <button
              className="button primary"
              type="button"
              onClick={openNewProvider}
            >
              <Plus size={16} />
              添加服务商
            </button>
          </div>
        </div>

        {saveError ? (
          <StatusBanner state="bad" title="保存失败">
            {saveError}
          </StatusBanner>
        ) : null}
        {saved ? <StatusBanner state="ok" title="配置已保存" /> : null}

        <Panel className="providers-table">
          {isLoading ? (
            <StatusBanner state="loading" title="正在加载服务商" />
          ) : error ? (
            <StatusBanner state="bad" title="配置接口不可用">
              {error.message}
            </StatusBanner>
          ) : providers.length === 0 ? (
            <EmptyState
              title="暂无共享服务商"
              description="当多个模型需要共用同一套凭证或上游连接配置时，请添加服务商。"
              action={
                <button
                  className="button primary"
                  type="button"
                  onClick={openNewProvider}
                >
                  <Plus size={16} />
                  添加服务商
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>名称</th>
                    {hybrid ? <th>来源</th> : null}
                    <th>服务商</th>
                    <th>出站模型</th>
                    <th>使用情况</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {providers.map((provider) => {
                    const usage = providerUsage(provider.name, models);
                    const databaseBacked = isDatabaseConfigResource(
                      resources,
                      "llm.provider",
                      provider.name,
                    );
                    return (
                      <tr key={provider.name}>
                        <td className="strong">{provider.name}</td>
                        {hybrid ? (
                          <td>
                            <span className="badge">
                              {databaseBacked ? "Database" : "File"}
                            </span>
                          </td>
                        ) : null}
                        <td className="providers-kind-cell">
                          <ProviderBadge
                            provider={
                              providerLabel(provider.provider) as ProviderName
                            }
                          />
                        </td>
                        <td>{provider.params?.model || "Incoming model"}</td>
                        <td className="providers-usage-cell">
                          {usage.length ? (
                            <span className="badge ok">
                              {usage.length}{" "}
                              {usage.length === 1 ? "model" : "models"}
                            </span>
                          ) : (
                            <span className="badge">unused</span>
                          )}
                        </td>
                        <td className="row-actions">
                          <Tooltip className="models-action-tip" content="使用此服务商添加模型">
                            <Link
                              className="icon-button"
                              aria-label="使用此服务商添加模型"
                              to="/llm/models"
                              search={{ provider: provider.name }}
                            >
                              <Bot size={16} />
                            </Link>
                          </Tooltip>
                          <Tooltip className="models-action-tip" content="编辑服务商">
                            <button
                              className="icon-button"
                              aria-label="编辑服务商"
                              type="button"
                              onClick={() => openEditProvider(provider)}
                            >
                              <Pencil size={16} />
                            </button>
                          </Tooltip>
                          <Tooltip
                            className="models-action-tip"
                            content={
                              usage.length
                                ? "该服务商仍被模型引用"
                                : hybrid && !databaseBacked
                                  ? "文件托管的服务商无法在此删除"
                                  : "删除服务商"
                            }
                          >
                            <button
                              className="icon-button danger"
                              aria-label="删除服务商"
                              type="button"
                              disabled={
                                usage.length > 0 ||
                                saving ||
                                (hybrid && !databaseBacked)
                              }
                              onClick={() => setDeletingProvider(provider.name)}
                            >
                              <Trash2 size={16} />
                            </button>
                          </Tooltip>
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
          <ProviderEditor
            key={activeEditing.previousName ?? "new"}
            initial={activeEditing.provider}
            config={config.data}
            databaseBacked={editingDatabaseProvider}
            previousName={activeEditing.previousName}
            help={help}
            saving={saving}
            onCancel={closeProviderEditor}
            onSave={saveProvider}
          />
        ) : null}
        {deletingProvider ? (
          <ConfirmDialog
            title="删除服务商？"
            destructive
            confirmLabel="删除服务商"
            cancelLabel="取消"
            confirmDisabled={saving}
            onCancel={() => setDeletingProvider(null)}
            onConfirm={() => deleteProvider(deletingProvider)}
          >
            <p>
              确定删除 <strong>{deletingProvider}</strong>？此操作不可撤销。
            </p>
          </ConfirmDialog>
        ) : null}
      </div>
    </div>
  );
}

function ProviderEditor(props: {
  initial: LlmProvider;
  config?: GatewayConfig;
  databaseBacked: boolean;
  previousName?: string;
  help: SchemaHelp;
  saving: boolean;
  onCancel: () => void;
  onSave: (provider: LlmProvider, previousName?: string) => void;
}) {
  const [provider, setProvider] = useState<LlmProvider>(props.initial);
  const [initialDraft] = useState(() => JSON.stringify(props.initial));
  const [saveAttempted, setSaveAttempted] = useState(false);
  const preview = cleanEmpty(provider) as LlmProvider | undefined;
  const invalidApiKey = invalidProviderApiKey(provider.params?.apiKey);
  const providerApiKeyError =
    saveAttempted && invalidApiKey ? "请输入值，或选择未设置。" : null;

  function save() {
    setSaveAttempted(true);
    if (invalidApiKey) return;
    props.onSave(preview ?? provider, props.previousName);
  }

  function validateBeforeDiff() {
    setSaveAttempted(true);
    if (!provider.name.trim()) return false;
    if (invalidApiKey) return false;
    return true;
  }

  return (
    <Drawer
      title={props.previousName ? "编辑服务商" : "添加服务商"}
      className="gw-page config-editor-drawer"
      onClose={props.onCancel}
      dirty={JSON.stringify(provider) !== initialDraft}
      saving={props.saving}
      footer={(requestClose) => (
        <ConfigDiffSaveActions
          config={props.config}
          resourceDiff={
            props.databaseBacked
              ? {
                original: props.previousName ? props.initial : {},
                modified: preview ?? {},
              }
              : undefined
          }
          diffTitle={
            props.databaseBacked
              ? "服务商资源差异"
              : "服务商配置差异"
          }
          saveLabel="保存服务商"
          diffLabel="查看差异"
          cancelLabel="取消"
          saving={props.saving}
          saveDisabled={!provider.name.trim()}
          onCancel={requestClose}
          onSave={save}
          beforeDiff={validateBeforeDiff}
          applyDiff={(next) =>
            upsertLlmProvider(next, preview ?? provider, props.previousName)
          }
        />
      )}
    >
      <div className="form-grid">
        <Field
          label="服务商名称"
          tooltip={props.help.field<LlmProvider>(
            "LocalLLMProvider",
            "name",
            "模型通过 provider 字段引用此名称。",
          )}
        >
          <input
            value={provider.name}
            onChange={(event) =>
              setProvider({ ...provider, name: event.target.value })
            }
            placeholder="openai-prod"
          />
        </Field>
      </div>

      <ProviderConfigEditor
        provider={provider.provider}
        params={provider.params}
        auth={provider.defaults?.auth}
        help={props.help}
        apiKeyError={providerApiKeyError}
        onProviderChange={(nextProvider, params) =>
          setProvider((current) => ({
            ...current,
            provider: nextProvider,
            params,
          }))
        }
        onParamsChange={(params) =>
          setProvider((current) => ({ ...current, params }))
        }
        onAuthChange={(auth) =>
          setProvider((current) => ({
            ...current,
            defaults: auth
              ? { ...(current.defaults ?? {}), auth }
              : removeProviderAuth(current.defaults),
          }))
        }
      />

      <details>
        <summary>生成的服务商配置</summary>
        <YamlBlock value={preview ?? {}} />
      </details>
    </Drawer>
  );
}

function removeProviderAuth(defaults: LlmProvider["defaults"]) {
  if (!defaults) return null;
  const next = { ...defaults, auth: null };
  return Object.values(next).some(
    (value) => value !== null && value !== undefined,
  )
    ? next
    : null;
}

function ProviderBadge(props: { provider: ProviderName }) {
  return (
    <span className="badge provider-badge">
      <ProviderIcon provider={props.provider} />
      {providerDisplayName(props.provider)}
    </span>
  );
}

function providerUsage(providerName: string, models: LlmModel[]) {
  return models.filter(
    (model) =>
      typeof model.provider === "object" &&
      "reference" in model.provider &&
      model.provider.reference === providerName,
  );
}
