import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  FileText,
  GitBranch,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { checkLlmGuardModelInUse } from "../api/llmGuardApi";
import {
  invalidProviderApiKey,
  isDatabaseConfigResource,
  makeEmptyModel,
  makeEmptyVirtualModel,
  modelIdentity,
  modelWarnings,
  providerDisplayName,
  providerLabel,
  providerReferenceName,
  upsertModel,
  upsertVirtualModel,
} from "../config";
import {
  useDeleteConfigResource,
  useLlmConfigData,
  useUpsertConfigResource,
} from "../hooks";
import { MiniMonacoEditor } from "../components/MiniMonacoEditor";
import { ConfigDiffSaveActions } from "../components/ConfigDiffDrawer";
import { CatalogModelSelector } from "../components/CatalogModelSelector";
import {
  ConfirmDialog,
  Drawer,
  Dropdown,
  EmptyState,
  Field,
  FieldGroup,
  Panel,
  StatusBanner,
  Tooltip,
  YamlBlock,
} from "../components/Primitives";
import { ProviderIcon } from "../components/ProviderIcon";
import { KeyValueEditor } from "../policies/PolicyFormControls";
import { AuthorizationPolicyEditor } from "../policies/AuthorizationPolicyEditor";
import { CollapsiblePolicySection } from "../policies/PolicyLayout";
import { ResultingYaml } from "../policies/ResultingYaml";
import { cleanEmpty, parseYamlText, toYamlText } from "../policies/policyUtils";
import type { AuthorizationDraft } from "../policies/types";
import { randomUuid } from "../randomUuid";
import { useSchemaHelp, type SchemaHelp } from "../schemaHelp";
import {
  concreteModelName,
  isWildcardModelName,
  resolvedProviderLabel,
  selectedConfiguredModelName,
  wildcardModelPrefix,
  wildcardResolvedSuffix,
} from "../modelResolution";
import {
  ModelMatchesEditor,
  normalizeMatches,
} from "./models/ModelMatchesEditor";
import {
  HeaderModifierEditor,
  HealthPolicyEditor,
  PromptCachingEditor,
  YamlMappingEditor,
  healthSummary,
  headerModifierSummary,
  promptCachingSummary,
} from "./models/ModelPolicyEditors";
import { ProviderConfigEditor } from "./models/ProviderConfigEditor";
import {
  clearModelSearch,
  modelFromProviderReference,
  modelHashFromUrl,
  providerFromUrl,
  setModelHash,
  type ModelHash,
} from "./models/modelRouteState";
import {
  defaultVirtualTargetModel,
  failoverTargetGroups,
  isIncompleteWildcardTarget,
  modelTargetOptions,
  virtualModelStrategy,
  virtualModelSummary,
} from "./models/virtualModelUtils";
import type {
  LlmModel,
  LlmProvider,
  LlmVirtualModel,
  GatewayConfig,
  ProviderName,
} from "../types";
import type {
  LocalLLMConditionalRouting,
  LocalLLMConditionalTarget,
  LocalLLMFailoverRouting,
  LocalLLMParams,
  LocalLLMWeightedRouting,
} from "../gateway-config";

type VirtualRoutingStrategy = "weighted" | "failover" | "conditional";
type ConditionalVirtualTarget = NonNullable<
  LlmVirtualModel["routing"]["conditional"]
>["targets"][number];

export function ModelsPage() {
  const {
    config,
    hybrid,
    resources,
    models,
    virtualModels,
    providers,
    isLoading,
    error,
  } = useLlmConfigData();
  const upsertResource = useUpsertConfigResource();
  const deleteResource = useDeleteConfigResource();
  const help = useSchemaHelp();
  const [editing, setEditing] = useState<{
    previousId?: string;
    model: LlmModel;
  } | null>(() => {
    const provider = providerFromUrl();
    return provider ? { model: modelFromProviderReference(provider) } : null;
  });
  const [editingVirtual, setEditingVirtual] = useState<{
    previousName?: string;
    model: LlmVirtualModel;
  } | null>(null);
  const [deleting, setDeleting] = useState<{
    kind: "model" | "virtual model";
    id: string;
    name: string;
  } | null>(null);
  const [checkingModelUse, setCheckingModelUse] = useState(false);
  const [modelHash, setModelHashState] = useState<ModelHash | null>(() =>
    modelHashFromUrl(),
  );
  const hashEditModel =
    modelHash?.kind === "edit"
      ? (models.find((model) => modelIdentity(model) === modelHash.modelId) ??
        models.find((model) => model.name === modelHash.modelId) ??
        null)
      : null;
  const activeEditing =
    editing ??
    (modelHash?.kind === "add" && modelHash.type === "model"
      ? { model: makeEmptyModel() }
      : null) ??
    (hashEditModel
      ? {
        previousId: modelIdentity(hashEditModel),
        model: structuredClone(hashEditModel),
      }
      : null);
  const activeVirtualEditing =
    editingVirtual ??
    (modelHash?.kind === "add" && modelHash.type === "virtual"
      ? { model: makeEmptyVirtualModel() }
      : null);
  const editingDatabaseModel = Boolean(
    hybrid &&
    activeEditing &&
    (!activeEditing.previousId ||
      isDatabaseConfigResource(
        resources,
        "llm.model",
        activeEditing.previousId,
      )),
  );
  const editingDatabaseVirtualModel = Boolean(
    hybrid &&
    activeVirtualEditing &&
    (!activeVirtualEditing.previousName ||
      isDatabaseConfigResource(
        resources,
        "llm.virtualModel",
        activeVirtualEditing.previousName,
      )),
  );
  const modelRows = useMemo(
    () => [
      ...models.map((model) => ({ kind: "model" as const, model })),
      ...virtualModels.map((model) => ({ kind: "virtual" as const, model })),
    ],
    [models, virtualModels],
  );

  useEffect(() => {
    function syncSelectedFromUrl() {
      upsertResource.reset();
      deleteResource.reset();
      setEditing(null);
      setEditingVirtual(null);
      setModelHashState(modelHashFromUrl());
    }
    window.addEventListener("hashchange", syncSelectedFromUrl);
    window.addEventListener("popstate", syncSelectedFromUrl);
    return () => {
      window.removeEventListener("hashchange", syncSelectedFromUrl);
      window.removeEventListener("popstate", syncSelectedFromUrl);
    };
  }, [deleteResource, upsertResource]);

  const saving = upsertResource.isPending || deleteResource.isPending;
  const saveError =
    upsertResource.error?.message ?? deleteResource.error?.message ?? null;
  const saved = upsertResource.isSuccess || deleteResource.isSuccess;

  function openModelEditor(model: LlmModel) {
    resetSaves();
    setEditing(null);
    setModelHashState({ kind: "edit", modelId: modelIdentity(model) });
    setModelHash({ kind: "edit", modelId: modelIdentity(model) }, "push");
  }

  function openNewModel() {
    resetSaves();
    clearModelSearch();
    setModelHashState(null);
    setEditing(null);
    setModelHashState({ kind: "add", type: "model" });
    setModelHash({ kind: "add", type: "model" }, "push");
  }

  function openNewVirtualModel() {
    resetSaves();
    clearModelSearch();
    setEditingVirtual(null);
    setModelHashState({ kind: "add", type: "virtual" });
    setModelHash({ kind: "add", type: "virtual" }, "push");
  }

  function closeModelEditor() {
    resetSaves();
    setEditing(null);
    clearModelSearch();
    if (
      modelHash?.kind === "edit" ||
      (modelHash?.kind === "add" && modelHash.type === "model")
    ) {
      setModelHashState(null);
      setModelHash(null, "replace");
    }
  }

  function closeVirtualModelEditor() {
    resetSaves();
    setEditingVirtual(null);
    if (modelHash?.kind === "add" && modelHash.type === "virtual") {
      setModelHashState(null);
      setModelHash(null, "replace");
    }
  }

  function resetSaves() {
    upsertResource.reset();
    deleteResource.reset();
  }

  function saveModel(model: LlmModel, previousId?: string) {
    if (hybrid) model.id ??= randomUuid();
    upsertResource.mutate(
      { kind: "llm.model", value: model, previousId },
      { onSuccess: closeModelEditor },
    );
  }

  function deleteModel(id: string) {
    deleteResource.mutate(
      { kind: "llm.model", id },
      {
        onSuccess: () => setDeleting(null),
      },
    );
  }

  async function confirmDelete() {
    if (!deleting) return;

    if (deleting.kind === "virtual model") {
      deleteVirtualModel(deleting.id);
      return;
    }

    setCheckingModelUse(true);
    try {
      const inUse = await checkLlmGuardModelInUse(deleting.name);
      if (inUse) {
        toast.error(
          `${deleting.name}被安全护栏使用，请先至安全护栏中解绑配置。`,
        );
        return;
      }
      deleteModel(deleting.id);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "查询模型护栏占用失败",
      );
    } finally {
      setCheckingModelUse(false);
    }
  }

  function saveVirtualModel(model: LlmVirtualModel, previousName?: string) {
    upsertResource.mutate(
      { kind: "llm.virtualModel", value: model, previousId: previousName },
      { onSuccess: closeVirtualModelEditor },
    );
  }

  function deleteVirtualModel(name: string) {
    deleteResource.mutate(
      { kind: "llm.virtualModel", id: name },
      {
        onSuccess: () => setDeleting(null),
      },
    );
  }

  return (
    <div className="gw-page models-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <div className="models-header mb-2 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title tracking-tight">模型</h1>
            <p className="text-muted-foreground mt-1 text-primary-cyan-50">
              接入服务商模型，并配置模型相关行为
            </p>
          </div>
          <div className="button-row models-actions">
            <button
              className="button"
              type="button"
              onClick={openNewVirtualModel}
            >
              <GitBranch size={16} />
              添加虚拟模型
            </button>
            <button
              className="button primary"
              type="button"
              onClick={openNewModel}
            >
              <Plus size={16} />
              添加模型
            </button>
          </div>
        </div>

        {saveError ? (
          <StatusBanner state="bad" title="保存失败">
            {saveError}
          </StatusBanner>
        ) : null}
        {saved ? <StatusBanner state="ok" title="配置已保存" /> : null}

        <Panel className="models-table">
          {isLoading ? (
            <StatusBanner state="loading" title="正在加载模型" />
          ) : error ? (
            <StatusBanner state="bad" title="配置接口不可用">
              {error.message}
            </StatusBanner>
          ) : modelRows.length === 0 ? (
            <EmptyState
              title="暂无模型"
              description="请先创建模型，以便通过网关承载大模型流量。"
              action={
                <div className="button-row">
                  <button
                    className="button primary"
                    type="button"
                    onClick={openNewModel}
                  >
                    <Plus size={16} />
                    添加模型
                  </button>
                  <button
                    className="button"
                    type="button"
                    onClick={openNewVirtualModel}
                  >
                    <GitBranch size={16} />
                    添加虚拟模型
                  </button>
                </div>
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
                    <th>策略状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {modelRows.map((row) => {
                    if (row.kind === "virtual") {
                      const model = row.model;
                      const databaseBacked = isDatabaseConfigResource(
                        resources,
                        "llm.virtualModel",
                        model.name,
                      );
                      return (
                        <tr key={`virtual:${model.name}`}>
                          <td className="strong">{model.name}</td>
                          {hybrid ? (
                            <td>
                              <span className="badge">
                                {databaseBacked ? "Database" : "File"}
                              </span>
                            </td>
                          ) : null}
                          <td className="models-provider-cell">
                            <span className="badge models-virtual-tag">
                              <GitBranch size={14} /> Virtual
                            </span>
                          </td>
                          <td>{virtualModelSummary(model)}</td>
                          <td className="models-policy-cell">
                            <span className="badge ok">
                              {virtualModelStrategy(model)}
                            </span>
                          </td>
                          <td className="row-actions">
                            <Tooltip className="models-action-tip" content="在对话测试中打开">
                              <Link
                                className="icon-button"
                                aria-label="在对话测试中打开"
                                to="/llm/playground"
                                search={{ model: model.name }}
                              >
                                <Play size={16} />
                              </Link>
                            </Tooltip>
                            <Tooltip className="models-action-tip" content="编辑模型">
                              <button
                                className="icon-button"
                                aria-label="编辑模型"
                                type="button"
                                onClick={() =>
                                  setEditingVirtual({
                                    previousName: model.name,
                                    model: structuredClone(model),
                                  })
                                }
                              >
                                <Pencil size={16} />
                              </button>
                            </Tooltip>
                            <Tooltip
                              className="models-action-tip"
                              content={
                                hybrid && !databaseBacked
                                  ? "文件托管的模型无法在此删除"
                                  : "删除模型"
                              }
                            >
                              <button
                                className="icon-button danger"
                                aria-label="删除模型"
                                type="button"
                                disabled={saving || (hybrid && !databaseBacked)}
                                onClick={() =>
                                  setDeleting({
                                    kind: "virtual model",
                                    id: model.name,
                                    name: model.name,
                                  })
                                }
                              >
                                <Trash2 size={16} />
                              </button>
                            </Tooltip>
                          </td>
                        </tr>
                      );
                    }
                    const model = row.model;
                    const warnings = modelWarnings(model);
                    const databaseBacked = isDatabaseConfigResource(
                      resources,
                      "llm.model",
                      modelIdentity(model),
                    );
                    return (
                      <tr key={`model:${modelIdentity(model)}`}>
                        <td className="strong">{model.name}</td>
                        {hybrid ? (
                          <td>
                            <span className="badge">
                              {databaseBacked ? "Database" : "File"}
                            </span>
                          </td>
                        ) : null}
                        <td className="models-provider-cell">
                          <ModelProviderBadge
                            model={model}
                            providers={providers}
                          />
                        </td>
                        <td>{model.params?.model || "Incoming model"}</td>
                        <td className="models-policy-cell">
                          <ModelPolicyState
                            model={model}
                            warnings={warnings.length}
                          />
                        </td>
                        <td className="row-actions">
                          <Tooltip className="models-action-tip" content="在对话测试中打开">
                            <Link
                              className="icon-button"
                              aria-label="在对话测试中打开"
                              to="/llm/playground"
                              search={{ model: model.name }}
                            >
                              <Play size={16} />
                            </Link>
                          </Tooltip>
                          <Tooltip className="models-action-tip" content="编辑模型">
                            <button
                              className="icon-button"
                              aria-label="编辑模型"
                              type="button"
                              onClick={() => openModelEditor(model)}
                            >
                              <Pencil size={16} />
                            </button>
                          </Tooltip>
                          <Tooltip
                            className="models-action-tip"
                            content={
                              hybrid && !databaseBacked
                                ? "文件托管的模型无法在此删除"
                                : "删除模型"
                            }
                          >
                            <button
                              className="icon-button danger"
                              aria-label="删除模型"
                              type="button"
                              disabled={saving || (hybrid && !databaseBacked)}
                              onClick={() =>
                                setDeleting({
                                  kind: "model",
                                  id: modelIdentity(model),
                                  name: model.name,
                                })
                              }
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
          <ModelEditor
            key={activeEditing.previousId ?? "new"}
            previousId={activeEditing.previousId}
            initial={activeEditing.model}
            config={config.data}
            databaseBacked={editingDatabaseModel}
            providers={providers}
            help={help}
            saving={saving}
            saveError={saveError}
            onCancel={closeModelEditor}
            onSave={saveModel}
          />
        ) : null}
        {activeVirtualEditing ? (
          <VirtualModelEditor
            key={activeVirtualEditing.previousName ?? "new"}
            previousName={activeVirtualEditing.previousName}
            initial={activeVirtualEditing.model}
            config={config.data}
            databaseBacked={editingDatabaseVirtualModel}
            baseModels={models}
            providers={providers}
            help={help}
            saving={saving}
            saveError={saveError}
            onCancel={closeVirtualModelEditor}
            onSave={saveVirtualModel}
          />
        ) : null}
        {deleting ? (
          <ConfirmDialog
            title={
              deleting.kind === "virtual model" ? "删除虚拟模型？" : "删除模型？"
            }
            destructive
            confirmLabel={
              deleting.kind === "virtual model" ? "删除虚拟模型" : "删除模型"
            }
            cancelLabel="取消"
            confirmDisabled={saving || checkingModelUse}
            onCancel={() => {
              if (checkingModelUse) return;
              setDeleting(null);
            }}
            onConfirm={() => {
              void confirmDelete();
            }}
          >
            <p>
              确定删除 <strong>{deleting.name}</strong>？此操作不可撤销。
            </p>
          </ConfirmDialog>
        ) : null}
      </div>
    </div>
  );
}

function ModelEditor(props: {
  initial: LlmModel;
  config?: GatewayConfig;
  databaseBacked: boolean;
  providers: LlmProvider[];
  previousId?: string;
  help: SchemaHelp;
  saving: boolean;
  saveError?: string | null;
  onCancel: () => void;
  onSave: (model: LlmModel, previousId?: string) => void;
}) {
  const [model, setModel] = useState<LlmModel>(() => {
    if (props.initial.name || !props.initial.provider) return props.initial;
    return {
      ...props.initial,
      name: defaultIncomingModelMatch(props.initial.provider),
    };
  });
  const [autoModelMatch, setAutoModelMatch] = useState(
    () => !props.initial.name,
  );
  const [upstreamMode, setUpstreamMode] = useState<UpstreamModelMode>(() =>
    initialUpstreamMode(props.initial),
  );
  const [explicitModel, setExplicitModel] = useState(
    props.initial.params?.model ?? "",
  );
  const [customModelExpression, setCustomModelExpression] = useState(
    () => props.initial.transformation?.model ?? "llmRequest.model",
  );
  const [transformation, setTransformation] = useState<Record<string, string>>(
    () => expressionMap(props.initial.transformation),
  );
  const [health, setHealth] = useState<LlmModel["health"]>(
    () => props.initial.health ?? null,
  );
  const [defaultsText, setDefaultsText] = useState(() =>
    optionalMappingYamlText(props.initial.defaults),
  );
  const [overridesText, setOverridesText] = useState(() =>
    optionalMappingYamlText(props.initial.overrides),
  );
  const [requestHeaders, setRequestHeaders] = useState<
    LlmModel["requestHeaders"]
  >(() => props.initial.requestHeaders ?? null);
  const [responseHeaders, setResponseHeaders] = useState<
    LlmModel["responseHeaders"]
  >(() => props.initial.responseHeaders ?? null);
  const [promptCaching, setPromptCaching] = useState<LlmModel["promptCaching"]>(
    () => props.initial.promptCaching ?? null,
  );
  const [authorization, setAuthorization] = useState<AuthorizationDraft | null>(
    () => (props.initial.authorization as AuthorizationDraft | null) ?? null,
  );
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const draft = JSON.stringify({
    model,
    autoModelMatch,
    upstreamMode,
    explicitModel,
    customModelExpression,
    transformation,
    health,
    defaultsText,
    overridesText,
    requestHeaders,
    responseHeaders,
    promptCaching,
    authorization,
  });
  const [initialDraft] = useState(() => draft);
  const warnings = modelWarnings(model);
  const invalidApiKey = invalidProviderApiKey(model.params?.apiKey);
  const providerApiKeyError =
    saveAttempted && invalidApiKey ? "请输入值，或选择未设置。" : null;
  const policyPatch = buildModelPolicyPatch({
    transformation,
    health,
    defaultsText,
    overridesText,
    requestHeaders,
    responseHeaders,
    promptCaching,
    authorization,
  });
  const preview = cleanEmpty(
    applyUpstreamMode(
      {
        ...model,
        ...policyPatch.value,
        matches: normalizeMatches(model.matches),
      },
      upstreamMode,
      explicitModel,
      customModelExpression,
    ),
  ) as LlmModel | undefined;
  const providerSelected = Boolean(model.provider);

  function save() {
    setSaveAttempted(true);
    if (!preview?.provider) return;
    if (invalidApiKey) return;
    if (policyPatch.error) {
      setPolicyError(policyPatch.error);
      return;
    }
    setPolicyError(null);
    props.onSave(preview ?? model, props.previousId);
  }

  function validateBeforeDiff() {
    setSaveAttempted(true);
    if (!preview?.provider) return false;
    if (invalidApiKey) return false;
    if (policyPatch.error) {
      setPolicyError(policyPatch.error);
      return false;
    }
    setPolicyError(null);
    return true;
  }

  return (
    <Drawer
      title={props.previousId ? "编辑模型" : "添加模型"}
      className="gw-page config-editor-drawer"
      onClose={props.onCancel}
      dirty={draft !== initialDraft}
      saving={props.saving}
      footer={(requestClose) => (
        <ConfigDiffSaveActions
          config={props.config}
          resourceDiff={
            props.databaseBacked
              ? {
                original: props.previousId
                  ? modelConfigForDisplay(props.initial)
                  : {},
                modified: modelConfigForDisplay(preview),
              }
              : undefined
          }
          diffTitle={
            props.databaseBacked ? "模型资源差异" : "模型配置差异"
          }
          saveLabel="保存模型"
          diffLabel="查看差异"
          cancelLabel="取消"
          saving={props.saving}
          saveDisabled={!model.name.trim() || !preview?.provider}
          onCancel={requestClose}
          onSave={save}
          beforeDiff={validateBeforeDiff}
          applyDiff={(next) =>
            upsertModel(next, preview ?? model, props.previousId)
          }
        />
      )}
    >
      <details className="schema-details model-help-details">
        <summary>帮助</summary>
        <div className="model-help-copy">
          <p>
            智能体网关通过匹配入站模型名称进行路由，再转发到已配置的模型。
            出站模型可沿用入站模型、经转换，或使用固定模型名。
          </p>
          <p>示例：</p>
          <ul>
            <li>
              匹配 <code>fast</code>，并发送到 <code>gpt-mini</code>。
            </li>
            <li>
              匹配 <code>*</code>，原样转发模型名。
            </li>
            <li>
              匹配 <code>openai/*</code>，去掉 <code>openai/</code>{" "}
              前缀后原样转发剩余模型名。
            </li>
          </ul>
        </div>
      </details>

      <div className="form-grid">
        <Field
          label="入站模型匹配"
          tooltip={props.help.field<LlmModel>(
            "LocalLLMModels",
            "name",
            "用于匹配入站请求的模型名称。可使用精确名（如 gpt-4.1-mini）或通配（如 openai/*）。",
          )}
        >
          <input
            value={model.name}
            onChange={(event) => {
              const name = event.target.value;
              setAutoModelMatch(
                !name.trim() ||
                name === defaultIncomingModelMatch(model.provider),
              );
              setModel({ ...model, name });
            }}
            placeholder={
              model.provider
                ? defaultIncomingModelMatch(model.provider)
                : "openai/*"
            }
          />
        </Field>
      </div>

      <ProviderConfigEditor
        provider={model.provider}
        params={model.params}
        auth={model.auth}
        providers={props.providers}
        help={props.help}
        apiKeyError={providerApiKeyError}
        onProviderChange={(provider, params) =>
          setModel((current) => {
            const currentDefault = defaultIncomingModelMatch(current.provider);
            const nextDefault = defaultIncomingModelMatch(provider);
            const shouldUseDefault =
              autoModelMatch ||
              !current.name.trim() ||
              current.name === currentDefault;
            if (shouldUseDefault) setAutoModelMatch(true);
            if (
              !props.previousId &&
              shouldUseDefault &&
              stripPrefixCandidate(nextDefault)
            )
              setUpstreamMode("strip");
            return {
              ...current,
              provider,
              params,
              name: shouldUseDefault ? nextDefault : current.name,
            };
          })
        }
        onParamsChange={(params) =>
          setModel((current) => ({ ...current, params }))
        }
        onAuthChange={(auth) => setModel((current) => ({ ...current, auth }))}
      />

      {providerSelected ? (
        <>
          <UpstreamModelFields
            mode={upstreamMode}
            explicitModel={explicitModel}
            customModelExpression={customModelExpression}
            gatewayModelName={model.name}
            provider={
              model.provider
                ? resolvedProviderLabel(model.provider, props.providers)
                : null
            }
            help={props.help}
            setMode={setUpstreamMode}
            setExplicitModel={setExplicitModel}
            setCustomModelExpression={setCustomModelExpression}
          />

          <CollapsiblePolicySection
            icon={<SlidersHorizontal size={17} />}
            title="高级"
            description="匹配条件与模型策略"
          >
            <div className="policy-editor-stack">
              <ModelMatchesEditor
                matches={model.matches ?? []}
                onChange={(matches) =>
                  setModel((current) => ({ ...current, matches }))
                }
              />

              <ModelPoliciesInline
                model={props.initial}
                help={props.help}
                transformation={transformation}
                health={health}
                defaultsText={defaultsText}
                overridesText={overridesText}
                requestHeaders={requestHeaders}
                responseHeaders={responseHeaders}
                promptCaching={promptCaching}
                authorization={authorization}
                setTransformation={setTransformation}
                setHealth={setHealth}
                setDefaultsText={setDefaultsText}
                setOverridesText={setOverridesText}
                setRequestHeaders={setRequestHeaders}
                setResponseHeaders={setResponseHeaders}
                setPromptCaching={setPromptCaching}
                setAuthorization={setAuthorization}
              />
            </div>
          </CollapsiblePolicySection>
        </>
      ) : null}

      {providerSelected && warnings.length ? (
        <div className="model-warning-block">
          <StatusBanner state="warn" title="模型警告">
            <ul>
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </StatusBanner>
        </div>
      ) : null}
      {policyError ? (
        <StatusBanner state="bad" title="模型策略无效">
          {policyError}
        </StatusBanner>
      ) : null}
      {props.saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {props.saveError}
        </StatusBanner>
      ) : null}

      {providerSelected ? (
        <details>
          <summary>生成的模型配置</summary>
          <YamlBlock value={modelConfigForDisplay(preview)} />
        </details>
      ) : null}
    </Drawer>
  );
}

type UpstreamModelMode = "incoming" | "explicit" | "strip" | "custom";

function UpstreamModelFields(props: {
  mode: UpstreamModelMode;
  explicitModel: string;
  customModelExpression: string;
  gatewayModelName: string;
  provider?: string | null;
  help: SchemaHelp;
  setMode: (mode: UpstreamModelMode) => void;
  setExplicitModel: (model: string) => void;
  setCustomModelExpression: (expression: string) => void;
}) {
  const prefix = stripPrefixCandidate(props.gatewayModelName);
  const mode = prefix || props.mode !== "strip" ? props.mode : "incoming";
  const stripLabel = prefix
    ? `去掉 ${prefix.slice(0, -1)}/`
    : "去掉前缀";
  return (
    <>
      <FieldGroup
        label="出站模型"
        tooltip={props.help.field<LocalLLMParams>("LocalLLMParams", "model")}
      >
        <div className="segmented-control upstream-model-control">
          <button
            className={mode === "incoming" ? "active" : ""}
            type="button"
            onClick={() => props.setMode("incoming")}
          >
            入站模型
          </button>
          <button
            className={mode === "explicit" ? "active" : ""}
            type="button"
            onClick={() => props.setMode("explicit")}
          >
            显式
          </button>
          {prefix ? (
            <button
              className={mode === "strip" ? "active" : ""}
              type="button"
              onClick={() => props.setMode("strip")}
            >
              {stripLabel}
            </button>
          ) : null}
          <button
            className={mode === "custom" ? "active" : ""}
            type="button"
            onClick={() => props.setMode("custom")}
          >
            自定义
          </button>
        </div>
      </FieldGroup>

      {mode === "explicit" ? (
        <Field
          label="显式出站模型"
          tooltip={props.help.field<LocalLLMParams>("LocalLLMParams", "model")}
        >
          <CatalogModelSelector
            ariaLabel="显式出站模型"
            value={props.explicitModel}
            provider={props.provider}
            onChange={props.setExplicitModel}
            placeholder="gpt-4.1-mini"
          />
        </Field>
      ) : null}
      {mode === "custom" ? (
        <FieldGroup
          label="模型 CEL 表达式"
          tooltip={props.help.field<LlmModel>(
            "LocalLLMModels",
            "transformation",
          )}
        >
          <MiniMonacoEditor
            language="cel"
            value={props.customModelExpression}
            onChange={props.setCustomModelExpression}
            placeholder='llmRequest.model.stripPrefix("anthropic/")'
          />
        </FieldGroup>
      ) : null}
    </>
  );
}

function ModelPoliciesInline(props: {
  model: LlmModel;
  help: SchemaHelp;
  transformation: Record<string, string>;
  health: LlmModel["health"];
  defaultsText: string;
  overridesText: string;
  requestHeaders: LlmModel["requestHeaders"];
  responseHeaders: LlmModel["responseHeaders"];
  promptCaching: LlmModel["promptCaching"];
  authorization: AuthorizationDraft | null;
  setTransformation: (value: Record<string, string>) => void;
  setHealth: (value: LlmModel["health"] | null) => void;
  setDefaultsText: (value: string) => void;
  setOverridesText: (value: string) => void;
  setRequestHeaders: (value: LlmModel["requestHeaders"] | null) => void;
  setResponseHeaders: (value: LlmModel["responseHeaders"] | null) => void;
  setPromptCaching: (value: LlmModel["promptCaching"] | null) => void;
  setAuthorization: (value: AuthorizationDraft | null) => void;
}) {
  const patch = buildModelPolicyPatch(props);
  const transformationEnabled =
    Object.keys(expressionMap(props.model.transformation)).length > 0;
  const defaultsEnabled = Boolean(
    props.model.defaults && Object.keys(props.model.defaults).length,
  );
  const overridesEnabled = Boolean(
    props.model.overrides && Object.keys(props.model.overrides).length,
  );
  return (
    <CollapsiblePolicySection
      icon={<SlidersHorizontal size={17} />}
      title="模型策略"
      description={modelPolicySummary({ ...props.model, ...patch.value })}
    >
      <div className="policy-editor-stack">
        <CollapsiblePolicySection
          icon={<SlidersHorizontal size={17} />}
          title="转换"
          description={
            Object.keys(props.transformation).length
              ? `已配置 ${Object.keys(props.transformation).length} 个字段`
              : "未配置字段"
          }
          defaultOpen={transformationEnabled}
        >
          <KeyValueEditor
            label="LLM 请求字段"
            tooltip={props.help.field<LlmModel>(
              "LocalLLMModels",
              "transformation",
            )}
            values={props.transformation}
            keyPlaceholder="字段名"
            valuePlaceholder="CEL 表达式"
            valueKind="cel"
            onChange={props.setTransformation}
          />
        </CollapsiblePolicySection>
        <CollapsiblePolicySection
          icon={<FileText size={17} />}
          title="默认请求值"
          description={
            props.defaultsText.trim()
              ? "已配置默认值"
              : "未配置默认值"
          }
          defaultOpen={defaultsEnabled}
        >
          <YamlMappingEditor
            label="默认值 YAML"
            tooltip={props.help.field<LlmModel>("LocalLLMModels", "defaults")}
            value={props.defaultsText}
            onChange={props.setDefaultsText}
            placeholder="temperature: 0.2"
          />
        </CollapsiblePolicySection>
        <CollapsiblePolicySection
          icon={<FileText size={17} />}
          title="覆盖请求值"
          description={
            props.overridesText.trim()
              ? "已配置覆盖值"
              : "未配置覆盖值"
          }
          defaultOpen={overridesEnabled}
        >
          <YamlMappingEditor
            label="覆盖值 YAML"
            tooltip={props.help.field<LlmModel>("LocalLLMModels", "overrides")}
            value={props.overridesText}
            onChange={props.setOverridesText}
            placeholder="stream: false"
          />
        </CollapsiblePolicySection>
        <CollapsiblePolicySection
          icon={<SlidersHorizontal size={17} />}
          title="请求头"
          description={headerModifierSummary(props.requestHeaders, "request")}
          defaultOpen={Boolean(props.model.requestHeaders)}
        >
          <HeaderModifierEditor
            value={props.requestHeaders}
            help={props.help}
            onChange={props.setRequestHeaders}
          />
        </CollapsiblePolicySection>
        <CollapsiblePolicySection
          icon={<SlidersHorizontal size={17} />}
          title="响应头"
          description={headerModifierSummary(props.responseHeaders, "response")}
          defaultOpen={Boolean(props.model.responseHeaders)}
        >
          <HeaderModifierEditor
            value={props.responseHeaders}
            help={props.help}
            onChange={props.setResponseHeaders}
          />
        </CollapsiblePolicySection>
        <CollapsiblePolicySection
          icon={<Activity size={17} />}
          title="健康检查"
          description={healthSummary(props.health)}
          defaultOpen={Boolean(props.model.health)}
        >
          <HealthPolicyEditor
            health={props.health}
            help={props.help}
            onChange={props.setHealth}
          />
        </CollapsiblePolicySection>
        <CollapsiblePolicySection
          icon={<ShieldCheck size={17} />}
          title="授权"
          description={authorizationSummary(props.authorization)}
          defaultOpen={Boolean(props.model.authorization)}
        >
          <div className="policy-editor-stack compact">
            <AuthorizationPolicyEditor
              key={JSON.stringify(props.authorization ?? null)}
              authorization={props.authorization}
              saving={false}
              onSave={props.setAuthorization}
            />
            {props.authorization ? (
              <button
                className="button"
                type="button"
                onClick={() => props.setAuthorization(null)}
              >
                清除授权
              </button>
            ) : null}
          </div>
        </CollapsiblePolicySection>
        <CollapsiblePolicySection
          icon={<SlidersHorizontal size={17} />}
          title="提示词缓存"
          description={promptCachingSummary(props.promptCaching)}
          defaultOpen={Boolean(props.model.promptCaching)}
        >
          <PromptCachingEditor
            value={props.promptCaching}
            help={props.help}
            onChange={props.setPromptCaching}
          />
        </CollapsiblePolicySection>
        <ResultingYaml value={patch.value} />
      </div>
    </CollapsiblePolicySection>
  );
}

function buildModelPolicyPatch(args: {
  transformation: Record<string, string>;
  health: LlmModel["health"];
  defaultsText: string;
  overridesText: string;
  requestHeaders: LlmModel["requestHeaders"];
  responseHeaders: LlmModel["responseHeaders"];
  promptCaching: LlmModel["promptCaching"];
  authorization: AuthorizationDraft | null;
}) {
  try {
    const defaults = parseOptionalYamlMapping(args.defaultsText);
    const overrides = parseOptionalYamlMapping(args.overridesText);
    const transformation = cleanEmpty(args.transformation) as
      | LlmModel["transformation"]
      | undefined;
    const health = cleanEmpty(args.health) as LlmModel["health"] | undefined;
    const requestHeaders = cleanEmpty(args.requestHeaders) as
      | LlmModel["requestHeaders"]
      | undefined;
    const responseHeaders = cleanEmpty(args.responseHeaders) as
      | LlmModel["responseHeaders"]
      | undefined;
    const promptCaching = cleanEmpty(args.promptCaching) as
      | LlmModel["promptCaching"]
      | undefined;
    const authorization = cleanEmpty(args.authorization) as
      | LlmModel["authorization"]
      | undefined;
    return {
      value: {
        defaults,
        overrides,
        transformation:
          transformation && Object.keys(transformation).length
            ? transformation
            : null,
        requestHeaders:
          requestHeaders && Object.keys(requestHeaders).length
            ? requestHeaders
            : null,
        responseHeaders:
          responseHeaders && Object.keys(responseHeaders).length
            ? responseHeaders
            : null,
        health: health && Object.keys(health).length ? health : null,
        promptCaching:
          promptCaching && Object.keys(promptCaching).length
            ? promptCaching
            : null,
        authorization:
          authorization && Object.keys(authorization).length
            ? authorization
            : null,
      } satisfies Partial<LlmModel>,
      error: null,
    };
  } catch (error) {
    return {
      value: {},
      error:
        error instanceof Error ? error.message : "策略配置无效",
    };
  }
}

function modelPolicySummary(model: Partial<LlmModel>) {
  const policies = [
    model.defaults && Object.keys(model.defaults).length ? "defaults" : null,
    model.overrides && Object.keys(model.overrides).length ? "overrides" : null,
    model.transformation && Object.keys(model.transformation).length
      ? "transformation"
      : null,
    model.requestHeaders ? "request headers" : null,
    model.responseHeaders ? "response headers" : null,
    model.health ? "health" : null,
    model.authorization ? "authorization" : null,
    model.promptCaching ? "prompt caching" : null,
  ].filter(Boolean);
  return policies.length
    ? `已配置 ${policies.length} 项`
    : "未配置模型策略";
}

function VirtualModelEditor(props: {
  initial: LlmVirtualModel;
  config?: GatewayConfig;
  databaseBacked: boolean;
  previousName?: string;
  baseModels: LlmModel[];
  providers: LlmProvider[];
  help: SchemaHelp;
  saving: boolean;
  saveError?: string | null;
  onCancel: () => void;
  onSave: (model: LlmVirtualModel, previousName?: string) => void;
}) {
  const [model, setModel] = useState<LlmVirtualModel>(props.initial);
  const strategy = model.routing.conditional
    ? "conditional"
    : model.routing.failover
      ? "failover"
      : "weighted";
  const weightedTargets = model.routing.weighted?.targets ?? [];
  const failoverTargets = model.routing.failover?.targets ?? [];
  const conditionalTargets = model.routing.conditional?.targets ?? [];
  const targetOptions = modelTargetOptions(props.baseModels, props.providers);
  const preview = cleanEmpty(model) as LlmVirtualModel | undefined;
  const activeTargets =
    strategy === "weighted"
      ? weightedTargets
      : strategy === "failover"
        ? failoverTargets
        : conditionalTargets;
  const hasInvalidTarget = activeTargets.some(
    (target) =>
      !target.model.trim() ||
      isIncompleteWildcardTarget(target.model, props.baseModels),
  );
  const hasInvalidConditionalFallback =
    strategy === "conditional" &&
    conditionalTargets.some(
      (target, index) =>
        !target.when?.trim() && index !== conditionalTargets.length - 1,
    );
  const failoverGroups = failoverTargetGroups(failoverTargets);
  const defaultTarget = defaultVirtualTargetModel(props.baseModels);
  const saveDisabled =
    props.saving ||
    !model.name.trim() ||
    activeTargets.length === 0 ||
    hasInvalidTarget ||
    hasInvalidConditionalFallback;
  const [initialDraft] = useState(() => JSON.stringify(model));

  function setStrategy(next: VirtualRoutingStrategy) {
    if (next === "weighted") {
      setModel((current) => ({
        ...current,
        routing: {
          weighted: {
            targets: current.routing.weighted?.targets?.length
              ? current.routing.weighted.targets
              : [{ model: defaultTarget, weight: 1 }],
          },
        },
      }));
      return;
    }
    if (next === "conditional") {
      setModel((current) => ({
        ...current,
        routing: {
          conditional: {
            targets: current.routing.conditional?.targets?.length
              ? current.routing.conditional.targets
              : [
                {
                  when: 'json(request.body).route == "default"',
                  model: defaultTarget,
                },
                { model: defaultTarget },
              ],
          },
        },
      }));
      return;
    }
    setModel((current) => ({
      ...current,
      routing: {
        failover: {
          targets: current.routing.failover?.targets?.length
            ? current.routing.failover.targets
            : [{ model: defaultTarget, priority: 0 }],
        },
      },
    }));
  }

  function updateWeighted(
    index: number,
    patch: Partial<
      NonNullable<LlmVirtualModel["routing"]["weighted"]>["targets"][number]
    >,
  ) {
    setModel((current) => {
      const targets = [...(current.routing.weighted?.targets ?? [])];
      targets[index] = { ...targets[index], ...patch };
      return { ...current, routing: { weighted: { targets } } };
    });
  }

  function updateFailoverGroups(
    groups: Array<
      Array<
        NonNullable<LlmVirtualModel["routing"]["failover"]>["targets"][number]
      >
    >,
  ) {
    setModel((current) => ({
      ...current,
      routing: {
        failover: {
          targets: groups.flatMap((group, priority) =>
            group.map((target) => ({ ...target, priority })),
          ),
        },
      },
    }));
  }

  function updateConditional(
    index: number,
    patch: Partial<ConditionalVirtualTarget>,
  ) {
    setModel((current) => {
      const targets = [...(current.routing.conditional?.targets ?? [])];
      targets[index] = cleanEmpty({
        ...targets[index],
        ...patch,
      }) as ConditionalVirtualTarget;
      return { ...current, routing: { conditional: { targets } } };
    });
  }

  return (
    <Drawer
      title={props.previousName ? "编辑虚拟模型" : "添加虚拟模型"}
      className="gw-page config-editor-drawer"
      onClose={props.onCancel}
      dirty={JSON.stringify(model) !== initialDraft}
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
              ? "虚拟模型资源差异"
              : "虚拟模型配置差异"
          }
          saveLabel="保存虚拟模型"
          diffLabel="查看差异"
          cancelLabel="取消"
          saving={props.saving}
          saveDisabled={saveDisabled}
          onCancel={requestClose}
          onSave={() => props.onSave(preview ?? model, props.previousName)}
          applyDiff={(next) =>
            upsertVirtualModel(next, preview ?? model, props.previousName)
          }
        />
      )}
    >
      <Field
        label="虚拟模型名称"
        tooltip={props.help.field<LlmVirtualModel>(
          "LocalLLMVirtualModel",
          "name",
        )}
      >
        <input
          value={model.name}
          onChange={(event) => setModel({ ...model, name: event.target.value })}
          placeholder="resilient"
        />
      </Field>

      <FieldGroup
        label="路由策略"
        tooltip={props.help.field<LlmVirtualModel>(
          "LocalLLMVirtualModel",
          "routing",
        )}
      >
        <div className="segmented-control">
          <button
            className={strategy === "weighted" ? "active" : ""}
            type="button"
            onClick={() => setStrategy("weighted")}
          >
            加权
          </button>
          <button
            className={strategy === "failover" ? "active" : ""}
            type="button"
            onClick={() => setStrategy("failover")}
          >
            故障转移
          </button>
          <button
            className={strategy === "conditional" ? "active" : ""}
            type="button"
            onClick={() => setStrategy("conditional")}
          >
            条件路由
          </button>
        </div>
      </FieldGroup>

      {strategy === "weighted" ? (
        <FieldGroup
          label="加权目标"
          tooltip={props.help.field<LocalLLMWeightedRouting>(
            "LocalLLMWeightedRouting",
            "targets",
          )}
        >
          <div className="target-list">
            {weightedTargets.map((target, index) => (
              <div className="target-row weighted" key={index}>
                <VirtualTargetSelector
                  label="模型"
                  targetModel={target.model}
                  baseModels={props.baseModels}
                  options={targetOptions}
                  providers={props.providers}
                  onChange={(value) => updateWeighted(index, { model: value })}
                />
                <label className="target-field">
                  <span className="target-label">权重</span>
                  <input
                    aria-label="权重"
                    value={target.weight ?? 1}
                    onChange={(event) =>
                      updateWeighted(index, {
                        weight: Number(event.target.value) || 1,
                      })
                    }
                    type="number"
                    min={1}
                  />
                </label>
                <button
                  className="icon-button danger"
                  type="button"
                  aria-label="移除目标"
                  onClick={() =>
                    setModel((current) => ({
                      ...current,
                      routing: {
                        weighted: {
                          targets: (
                            current.routing.weighted?.targets ?? []
                          ).filter((_, itemIndex) => itemIndex !== index),
                        },
                      },
                    }))
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
          <button
            className="button"
            type="button"
            onClick={() =>
              setModel((current) => ({
                ...current,
                routing: {
                  weighted: {
                    targets: [
                      ...(current.routing.weighted?.targets ?? []),
                      { model: defaultTarget, weight: 1 },
                    ],
                  },
                },
              }))
            }
          >
            <Plus size={16} />
            添加目标
          </button>
        </FieldGroup>
      ) : strategy === "failover" ? (
        <FieldGroup
          label="故障转移目标"
          tooltip={props.help.field<LocalLLMFailoverRouting>(
            "LocalLLMFailoverRouting",
            "targets",
          )}
        >
          <div className="failover-group-list">
            {failoverGroups.map((group, groupIndex) => (
              <section className="match-card" key={groupIndex}>
                <div className="match-card-header">
                  <strong>
                    {groupIndex === 0
                      ? "首次尝试"
                      : `回退组 ${groupIndex + 1}`}
                  </strong>
                  <Tooltip content="移除组">
                    <button
                      className="icon-button danger"
                      type="button"
                      aria-label={`移除故障转移组 ${groupIndex + 1}`}
                      onClick={() =>
                        updateFailoverGroups(
                          failoverGroups.filter(
                            (_, itemIndex) => itemIndex !== groupIndex,
                          ),
                        )
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </Tooltip>
                </div>
                <div className="match-card-body">
                  <div className="target-list">
                    {group.map((target, targetIndex) => (
                      <div className="target-row failover" key={targetIndex}>
                        <VirtualTargetSelector
                          label="模型"
                          targetModel={target.model}
                          baseModels={props.baseModels}
                          options={targetOptions}
                          providers={props.providers}
                          onChange={(value) =>
                            updateFailoverGroups(
                              failoverGroups.map((item, itemIndex) =>
                                itemIndex === groupIndex
                                  ? item.map((groupTarget, groupTargetIndex) =>
                                    groupTargetIndex === targetIndex
                                      ? { ...groupTarget, model: value }
                                      : groupTarget,
                                  )
                                  : item,
                              ),
                            )
                          }
                        />
                        <button
                          className="icon-button danger"
                          type="button"
                          aria-label="移除目标"
                          onClick={() =>
                            updateFailoverGroups(
                              failoverGroups
                                .map((item, itemIndex) =>
                                  itemIndex === groupIndex
                                    ? item.filter(
                                      (_, groupTargetIndex) =>
                                        groupTargetIndex !== targetIndex,
                                    )
                                    : item,
                                )
                                .filter((item) => item.length > 0),
                            )
                          }
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    className="button small"
                    type="button"
                    onClick={() =>
                      updateFailoverGroups(
                        failoverGroups.map((item, itemIndex) =>
                          itemIndex === groupIndex
                            ? [
                              ...item,
                              { model: defaultTarget, priority: groupIndex },
                            ]
                            : item,
                        ),
                      )
                    }
                  >
                    <Plus size={16} />
                    添加目标
                  </button>
                </div>
              </section>
            ))}
          </div>
          <button
            className="button"
            type="button"
            onClick={() =>
              updateFailoverGroups([
                ...failoverGroups,
                [{ model: defaultTarget, priority: failoverGroups.length }],
              ])
            }
          >
            <Plus size={16} />
            添加回退组
          </button>
        </FieldGroup>
      ) : (
        <FieldGroup
          label="条件目标"
          tooltip={props.help.field<LocalLLMConditionalRouting>(
            "LocalLLMConditionalRouting",
            "targets",
          )}
        >
          <div className="target-list">
            {conditionalTargets.map((target, index) => {
              const isFallback = !target.when?.trim();
              return (
                <div className="conditional-target-card" key={index}>
                  <div className="match-card-header">
                    <strong>
                      {isFallback ? "回退" : `规则 ${index + 1}`}
                    </strong>
                    <Tooltip content="移除规则">
                      <button
                        className="icon-button danger"
                        type="button"
                        aria-label="移除条件目标"
                        onClick={() =>
                          setModel((current) => ({
                            ...current,
                            routing: {
                              conditional: {
                                targets: (
                                  current.routing.conditional?.targets ?? []
                                ).filter((_, itemIndex) => itemIndex !== index),
                              },
                            },
                          }))
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </Tooltip>
                  </div>
                  <div className="conditional-target-body">
                    <FieldGroup
                      label="条件"
                      tooltip={props.help.field<LocalLLMConditionalTarget>(
                        "LocalLLMConditionalTarget",
                        "when",
                      )}
                    >
                      <MiniMonacoEditor
                        language="cel"
                        value={target.when ?? ""}
                        onChange={(value) =>
                          updateConditional(index, {
                            when: value.trim() ? value : undefined,
                          })
                        }
                        placeholder={
                          index === conditionalTargets.length - 1
                            ? "最后一条留空表示回退"
                            : 'json(request.body).route == "code"'
                        }
                      />
                    </FieldGroup>
                    <VirtualTargetSelector
                      label="目标模型"
                      targetModel={target.model}
                      baseModels={props.baseModels}
                      options={targetOptions}
                      providers={props.providers}
                      onChange={(value) =>
                        updateConditional(index, { model: value })
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {hasInvalidConditionalFallback ? (
            <StatusBanner
              state="warn"
              title="仅最后一条条件目标可省略条件。"
            />
          ) : null}
          <div className="button-row">
            <button
              className="button"
              type="button"
              onClick={() =>
                setModel((current) => ({
                  ...current,
                  routing: {
                    conditional: {
                      targets: [
                        ...(current.routing.conditional?.targets ?? []),
                        {
                          when: 'json(request.body).route == "code"',
                          model: defaultTarget,
                        },
                      ],
                    },
                  },
                }))
              }
            >
              <Plus size={16} />
              添加规则
            </button>
            <button
              className="button"
              type="button"
              onClick={() =>
                setModel((current) => ({
                  ...current,
                  routing: {
                    conditional: {
                      targets: [
                        ...(current.routing.conditional?.targets ?? []).filter(
                          (target) => target.when?.trim(),
                        ),
                        { model: defaultTarget },
                      ],
                    },
                  },
                }))
              }
            >
              <Plus size={16} />
              添加回退
            </button>
          </div>
        </FieldGroup>
      )}

      <details>
        <summary>生成的虚拟模型配置</summary>
        <YamlBlock value={preview ?? {}} />
      </details>
      {props.saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {props.saveError}
        </StatusBanner>
      ) : null}
    </Drawer>
  );
}

function VirtualTargetSelector(props: {
  label: string;
  targetModel: string;
  baseModels: LlmModel[];
  options: Array<{
    value: string;
    label: ReactNode;
    icon?: ReactNode;
    searchText?: string;
  }>;
  providers: LlmProvider[];
  onChange: (model: string) => void;
}) {
  const selectedModelName = selectedConfiguredModelName(
    props.targetModel,
    props.baseModels,
  );
  const selectedModel = props.baseModels.find(
    (model) => model.name === selectedModelName,
  );
  const wildcard = Boolean(
    selectedModel && isWildcardModelName(selectedModel.name),
  );
  const wildcardPrefix = selectedModel
    ? wildcardModelPrefix(selectedModel.name)
    : "";
  const resolvedSuffix = wildcard
    ? wildcardResolvedSuffix(
      props.targetModel,
      selectedModelName,
      wildcardPrefix,
    )
    : "";
  const provider = selectedModel
    ? resolvedProviderLabel(selectedModel.provider, props.providers)
    : null;

  return (
    <div className="target-field">
      <span className="target-label">{props.label}</span>
      <Dropdown
        ariaLabel={props.label}
        value={selectedModelName}
        searchable
        options={props.options}
        placeholder="暂无已配置模型"
        onChange={(value) => props.onChange(concreteModelName(value, ""))}
      />
      {wildcard ? (
        <div className="target-resolved-composite">
          {wildcardPrefix ? (
            <span className="target-prefix">{wildcardPrefix}</span>
          ) : null}
          <CatalogModelSelector
            ariaLabel="指定模型"
            value={resolvedSuffix}
            provider={provider}
            onChange={(value) =>
              props.onChange(concreteModelName(selectedModelName, value))
            }
            placeholder="claude-haiku-4-5"
          />
        </div>
      ) : null}
    </div>
  );
}

function ProviderBadge(props: { provider: ProviderName }) {
  return (
    <span className="badge provider-badge">
      <ProviderIcon provider={props.provider} />
      {providerDisplayName(props.provider)}
    </span>
  );
}

function ModelProviderBadge(props: {
  model: LlmModel;
  providers: LlmProvider[];
}) {
  const reference = providerReferenceName(props.model.provider);
  if (reference) {
    const shared = props.providers.find(
      (provider) => provider.name === reference,
    );
    const provider = shared ? providerLabel(shared.provider) : "custom";
    return (
      <Link
        className="badge provider-badge badge-link"
        to="/llm/providers"
        search={{ provider: reference }}
      >
        <ProviderIcon provider={provider as ProviderName} />
        {reference}
        <span className="muted">ref</span>
      </Link>
    );
  }
  return (
    <ProviderBadge
      provider={providerLabel(props.model.provider) as ProviderName}
    />
  );
}

function ModelPolicyState(props: { model: LlmModel; warnings: number }) {
  const policies = [
    props.model.defaults && Object.keys(props.model.defaults).length
      ? "defaults"
      : null,
    props.model.overrides && Object.keys(props.model.overrides).length
      ? "overrides"
      : null,
    props.model.transformation && Object.keys(props.model.transformation).length
      ? "transformation"
      : null,
    props.model.requestHeaders ? "requestHeaders" : null,
    props.model.responseHeaders ? "responseHeaders" : null,
    props.model.health ? "health" : null,
    props.model.authorization ? "authorization" : null,
    props.model.promptCaching ? "promptCaching" : null,
  ].filter(Boolean);
  if (props.warnings > 0)
    return (
      <span className="badge warn">
        {props.warnings} warning{props.warnings === 1 ? "" : "s"}
      </span>
    );
  if (props.model.auth)
    return <span className="badge">Custom auth detected</span>;
  if (policies.length > 0)
    return (
      <span className="badge ok">
        {policies.length} polic{policies.length === 1 ? "y" : "ies"}
      </span>
    );
  return <span className="badge">None</span>;
}

function parseOptionalYamlMapping(text: string) {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "{}") return null;
  const parsed = parseYamlText(trimmed);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("需要 YAML 映射。");
  }
  return parsed as Record<string, unknown>;
}

function optionalMappingYamlText(
  value: Record<string, unknown> | null | undefined,
) {
  return value && Object.keys(value).length ? toYamlText(value) : "";
}

function modelConfigForDisplay(model: LlmModel | undefined) {
  if (!model) return {};
  const { id: _id, ...config } = model;
  return config;
}

function initialUpstreamMode(model: LlmModel): UpstreamModelMode {
  if (model.params?.model) return "explicit";
  const expression = model.transformation?.model;
  if (
    expression &&
    expression === stripPrefixExpression(stripPrefixCandidate(model.name))
  )
    return "strip";
  if (expression) return "custom";
  return "incoming";
}

function stripPrefixCandidate(name: string) {
  const slash = name.indexOf("/");
  if (slash < 0) return null;
  return name.slice(0, slash + 1);
}

function stripPrefixExpression(prefix: string | null) {
  if (!prefix) return null;
  return `llmRequest.model.stripPrefix("${prefix}")`;
}

function defaultIncomingModelMatch(provider: LlmModel["provider"]) {
  const providerName =
    providerReferenceName(provider) ?? providerLabel(provider);
  return `${providerName === "openAI" ? "openai" : providerName || "model"}/*`;
}

function applyUpstreamMode(
  model: LlmModel,
  mode: UpstreamModelMode,
  explicitModel: string,
  customModelExpression: string,
): LlmModel {
  const next: LlmModel = structuredClone(model);
  const transformation = { ...(next.transformation ?? {}) };
  delete transformation.model;
  const prefixExpression = stripPrefixExpression(
    stripPrefixCandidate(next.name),
  );

  if (mode === "strip" && prefixExpression) {
    transformation.model = prefixExpression;
  } else if (mode === "custom" && customModelExpression.trim()) {
    transformation.model = customModelExpression.trim();
  }

  next.transformation = Object.keys(transformation).length
    ? transformation
    : null;

  if (providerReferenceName(next.provider)) {
    next.params =
      mode === "explicit" && explicitModel
        ? { model: explicitModel }
        : undefined;
    return next;
  }
  next.params = { ...(next.params ?? {}) };

  if (mode === "explicit") {
    next.params.model = explicitModel || null;
  } else {
    next.params.model = null;
  }

  return next;
}

function expressionMap(
  value: LlmModel["transformation"],
): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function authorizationSummary(value: AuthorizationDraft | null | undefined) {
  const rules = Array.isArray(value?.rules) ? value.rules : [];
  if (!rules.length) return "未配置授权规则";
  return `已配置 ${rules.length} 条规则`;
}
