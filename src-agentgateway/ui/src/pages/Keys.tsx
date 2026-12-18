import { useRef, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { getApiKeyPolicy, upsertVirtualKey } from "../config";
import { ConfigDiffSaveActions } from "../components/ConfigDiffDrawer";
import { EnumSelector } from "../components/EnumSelector";
import { hasKeyValue, keyValue, maskKey } from "../credentialDisplay";
import { useStickyQueryParam } from "../drawerRouteState";
import {
  useDeleteConfigResource,
  useLlmConfigData,
  useUpdateConfig,
  useUpsertConfigResource,
  useUpsertPolicyResource,
} from "../hooks";
import { isDatabaseConfigResource } from "../config";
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
} from "../components/Primitives";
import {
  authorizationLocationFrom,
  authorizationLocationToValue,
  CredentialLocationSetting,
} from "../policies/AuthorizationLocation";
import { AdvancedSettingRow } from "../policies/PolicyLayout";
import { KeyValueEditor } from "../policies/PolicyFormControls";
import { randomUuid } from "../randomUuid";
import { useSchemaHelp, type SchemaHelp } from "../schemaHelp";
import type { GatewayConfig, LlmApiKeyPolicy, VirtualApiKey } from "../types";

const fileOwnedPolicyMessage =
  "该 API Key 策略由文件托管，混合模式下无法在此修改。";

export function KeysPage() {
  const {
    config,
    rawConfig,
    hybrid,
    resources,
    policies,
    apiKeys: keys,
    isLoading,
    error,
  } = useLlmConfigData();
  const upsertResource = useUpsertConfigResource();
  const upsertPolicy = useUpsertPolicyResource();
  const updateConfig = useUpdateConfig();
  const deleteResource = useDeleteConfigResource();
  const help = useSchemaHelp();
  const policy = (policies.apiKey ?? null) as LlmApiKeyPolicy | null;
  const filePolicyOwned = Boolean(
    rawConfig.data?.llm?.policies &&
    Object.prototype.hasOwnProperty.call(rawConfig.data.llm.policies, "apiKey"),
  );
  const policyReadOnly = hybrid && filePolicyOwned;
  const [editing, setEditing] = useState<{
    previousKey?: string;
    key: VirtualApiKey;
  } | null>(null);
  const [deleteKey, setDeleteKey] = useState<VirtualApiKey | null>(null);
  const [disablePolicyOpen, setDisablePolicyOpen] = useState(false);
  const [keyDrawer, setKeyDrawer] = useStickyQueryParam("key");
  const linkedKey = linkedVirtualKey(keyDrawer, keys);
  const activeEditing =
    editing ??
    (keyDrawer === "new" && policy
      ? { key: newVirtualKey() }
      : linkedKey
        ? { previousKey: keyValue(linkedKey), key: structuredClone(linkedKey) }
        : null);
  const advancedOpen = keyDrawer === "settings";
  const saving =
    upsertResource.isPending ||
    upsertPolicy.isPending ||
    updateConfig.isPending ||
    deleteResource.isPending;
  const saveError =
    upsertResource.error?.message ??
    upsertPolicy.error?.message ??
    updateConfig.error?.message ??
    deleteResource.error?.message ??
    null;
  const unavailable = isLoading || Boolean(error);

  function databaseKeyId(key: VirtualApiKey) {
    const id = keyId(key);
    return hybrid && id && isDatabaseConfigResource(resources, "llm.apiKey", id)
      ? id
      : undefined;
  }

  function saveKey(key: VirtualApiKey, previousKey?: string) {
    const previous = previousKey
      ? keys.find((item) => keyValue(item) === previousKey)
      : undefined;
    const previousIndex = previous ? keys.indexOf(previous) : -1;
    const previousId = previous
      ? keyId(previous) || `@index:${previousIndex}`
      : undefined;
    const value = structuredClone(key);
    if (value.metadata && typeof value.metadata === "object") {
      delete value.metadata.id;
    }
    upsertResource.mutate(
      { kind: "llm.apiKey", value, previousId },
      { onSuccess: closeKeyDrawer },
    );
  }

  function removeKey(key: VirtualApiKey) {
    const index = keys.indexOf(key);
    const id = keyId(key) || (index >= 0 ? `@index:${index}` : "");
    if (!id) return;
    deleteResource.mutate(
      { kind: "llm.apiKey", id },
      {
        onSuccess: () => setDeleteKey(null),
      },
    );
  }

  function openNewKey() {
    setEditing(null);
    setKeyDrawer("new");
  }

  function openEditKey(key: VirtualApiKey, index: number) {
    setEditing(null);
    setKeyDrawer(virtualKeyUrlRef(key, index));
  }

  function closeKeyDrawer() {
    setEditing(null);
    setKeyDrawer(null, "replace");
  }

  function disablePolicy() {
    if (policyReadOnly) return;
    const onSuccess = () => {
      setDisablePolicyOpen(false);
      closeKeyDrawer();
    };
    deleteResource.mutate({ kind: "llm.policy", id: "apiKey" }, { onSuccess });
  }

  return (
    <div className="gw-page keys-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <div className="keys-header mb-2 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title tracking-tight">虚拟密钥</h1>
            <p className="text-muted-foreground mt-1 text-primary-cyan-50">
              为调用方配置入站凭证与元数据
            </p>
          </div>
          <div className="button-row keys-actions">
            {policy ? (
              <>
                <button
                  className="button"
                  type="button"
                  disabled={unavailable || saving}
                  onClick={() => setKeyDrawer("settings")}
                >
                  <SlidersHorizontal size={16} />
                  设置
                </button>
                <button
                  className="button primary"
                  type="button"
                  disabled={unavailable || saving}
                  onClick={openNewKey}
                >
                  <Plus size={16} />
                  新建密钥
                </button>
              </>
            ) : (
              <button
                className="button primary"
                type="button"
                disabled={unavailable || saving}
                onClick={() => setKeyDrawer("settings")}
              >
                <KeyRound size={16} />
                启用 API Key 认证
              </button>
            )}
          </div>
        </div>

        {saveError ? (
          <StatusBanner state="bad" title="保存失败">
            {saveError}
          </StatusBanner>
        ) : null}
        {policy?.mode && policy.mode !== "strict" ? (
          <StatusBanner
            state="warn"
            title={`策略模式为 ${modeLabel(policy.mode)}`}
          >
            若要求必须携带密钥，请使用严格模式。
          </StatusBanner>
        ) : null}

        <Panel className="keys-panel">
          {isLoading ? (
            <StatusBanner state="loading" title="正在加载密钥" />
          ) : error ? (
            <StatusBanner state="bad" title="配置接口不可用">
              {error.message}
            </StatusBanner>
          ) : !policy ? (
            <EmptyState
              title="API Key 认证未启用"
              description="请先启用 API Key 认证，再创建虚拟密钥。"
              action={
                <button
                  className="button primary"
                  type="button"
                  disabled={saving}
                  onClick={() => setKeyDrawer("settings")}
                >
                  <KeyRound size={16} />
                  启用 API Key 认证
                </button>
              }
            />
          ) : keys.length === 0 ? (
            <EmptyState
              title="暂无虚拟密钥"
              description="创建密钥后，调用方可在不暴露服务商凭证的情况下完成认证。"
              action={
                <div className="button-row">
                  <Tooltip
                    content={
                      policyReadOnly
                        ? fileOwnedPolicyMessage
                        : "禁用 API Key 策略"
                    }
                  >
                    <button
                      className="button danger"
                      type="button"
                      disabled={saving || policyReadOnly}
                      onClick={() => setDisablePolicyOpen(true)}
                    >
                      <X size={16} />
                      禁用 API Key 策略
                    </button>
                  </Tooltip>
                  <button
                    className="button primary"
                    type="button"
                    disabled={saving}
                    onClick={openNewKey}
                  >
                    <Plus size={16} />
                    新建密钥
                  </button>
                </div>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="keys-table">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>密钥</th>
                    <th>元数据</th>
                    <th className="key-action-head">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((item, index) => (
                    <tr key={keyValue(item)}>
                      <td className="strong key-name-cell">
                        {keyName(item) || "Unnamed key"}
                      </td>
                      <td className="key-cell">
                        <VirtualKeyValue value={keyValue(item)} />
                      </td>
                      <td>
                        <MetadataSummary value={item.metadata} />
                      </td>
                      <td className="key-action-cell">
                        <div className="key-actions">
                          <Tooltip className="models-action-tip" content="编辑密钥">
                            <button
                              className="table-action"
                              type="button"
                              aria-label="编辑密钥"
                              onClick={() => openEditKey(item, index)}
                            >
                              <Pencil size={14} />
                            </button>
                          </Tooltip>
                          <Tooltip
                            className="models-action-tip"
                            content={
                              hybrid && !databaseKeyId(item)
                                ? "文件托管的密钥无法在此删除"
                                : "删除密钥"
                            }
                          >
                            <button
                              className="table-action danger"
                              type="button"
                              aria-label="删除密钥"
                              disabled={
                                saving || (hybrid && !databaseKeyId(item))
                              }
                              onClick={() => setDeleteKey(item)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </Tooltip>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {activeEditing ? (
          <KeyEditor
            key={activeEditing.previousKey ?? "new"}
            initial={activeEditing.key}
            config={config.data}
            previousKey={activeEditing.previousKey}
            help={help}
            existingKeys={keys}
            databaseBacked={
              hybrid &&
              (!activeEditing.previousKey ||
                Boolean(databaseKeyId(activeEditing.key)))
            }
            saving={saving}
            saveError={saveError}
            onCancel={closeKeyDrawer}
            onSave={saveKey}
          />
        ) : null}
        {deleteKey ? (
          <ConfirmDialog
            title="删除虚拟密钥？"
            destructive
            confirmLabel="删除密钥"
            cancelLabel="取消"
            confirmDisabled={saving}
            onCancel={() => setDeleteKey(null)}
            onConfirm={() => {
              removeKey(deleteKey);
            }}
          >
            <p>
              确定删除 <strong>{virtualKeyDeleteLabel(deleteKey)}</strong>
              ？此操作不可撤销。
            </p>
          </ConfirmDialog>
        ) : null}
        {disablePolicyOpen ? (
          <ConfirmDialog
            title="禁用 API Key 策略？"
            destructive
            confirmLabel="禁用 API Key 策略"
            cancelLabel="取消"
            confirmDisabled={saving}
            onCancel={() => setDisablePolicyOpen(false)}
            onConfirm={disablePolicy}
          >
            <p>
              确定禁用虚拟密钥校验？之后请求将不再根据虚拟密钥进行验证。
            </p>
          </ConfirmDialog>
        ) : null}
        {advancedOpen ? (
          <AdvancedSettingsDrawer
            config={config.data}
            policy={policy}
            databaseBacked={hybrid && !filePolicyOwned}
            readOnly={policyReadOnly}
            keyCount={keys.length}
            help={help}
            saving={saving}
            saveError={saveError}
            onClose={closeKeyDrawer}
            onDisable={disablePolicy}
            onSave={(nextPolicy) => {
              if (policyReadOnly) return;
              // File mode: write full LocalAPIKeys (includes keys: []) so schema validates.
              // Hybrid DB mode: policy resource must omit keys (managed via llm.apiKey).
              if (hybrid && !filePolicyOwned) {
                upsertPolicy.mutate(
                  {
                    kind: "llm.policy",
                    id: "apiKey",
                    value: nextPolicy,
                  },
                  { onSuccess: closeKeyDrawer },
                );
                return;
              }
              void updateConfig
                .mutateAsync((next) => {
                  Object.assign(getApiKeyPolicy(next), nextPolicy);
                })
                .then(closeKeyDrawer)
                .catch(() => undefined);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function AdvancedSettingsDrawer(props: {
  config?: GatewayConfig | null;
  policy?: LlmApiKeyPolicy | null;
  databaseBacked?: boolean;
  readOnly?: boolean;
  keyCount: number;
  help: SchemaHelp;
  saving: boolean;
  saveError?: string | null;
  onClose: () => void;
  onDisable: () => void;
  onSave: (policy: Partial<LlmApiKeyPolicy>) => void;
}) {
  return (
    <Drawer
      title={props.policy ? "设置" : "启用 API Key 认证"}
      className="gw-page config-editor-drawer keys-editor-drawer"
      onClose={props.onClose}
    >
      <PolicyControls
        policy={props.policy}
        databaseBacked={props.databaseBacked}
        readOnly={props.readOnly}
        config={props.config}
        keyCount={props.keyCount}
        help={props.help}
        saving={props.saving}
        onDisable={props.onDisable}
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

function PolicyControls(props: {
  config?: GatewayConfig | null;
  policy?: LlmApiKeyPolicy | null;
  databaseBacked?: boolean;
  readOnly?: boolean;
  keyCount: number;
  help: SchemaHelp;
  saving: boolean;
  onDisable: () => void;
  onSave: (policy: Partial<LlmApiKeyPolicy>) => void;
}) {
  const [mode, setMode] = useState(props.policy?.mode ?? "strict");
  const [location, setLocation] = useState(() =>
    authorizationLocationFrom(props.policy?.location),
  );
  const patch: Partial<LlmApiKeyPolicy> = {
    mode,
    location: authorizationLocationToValue(location),
  };
  return (
    <div className="policy-controls api-key-policy-controls">
      <FieldGroup
        label="校验模式"
        tooltip={props.help.field<LlmApiKeyPolicy>(
          "LocalAPIKeys",
          "mode",
          "控制入站请求是否必须提供已配置的虚拟密钥。",
        )}
      >
        <EnumSelector
          ariaLabel="校验模式"
          value={mode}
          options={[
            { value: "strict", label: "严格" },
            { value: "optional", label: "可选" },
            { value: "permissive", label: "宽松" },
          ]}
          onChange={(value) =>
            setMode(value as "strict" | "optional" | "permissive")
          }
        />
      </FieldGroup>
      <CredentialLocationSetting
        help={props.help}
        value={location}
        defaultDescription={
          props.help.field<LlmApiKeyPolicy>(
            "LocalAPIKeys",
            "location",
            "默认由调用方通过 Authorization: Bearer key 发送。",
          ) ?? "默认由调用方通过 Authorization: Bearer key 发送。"
        }
        description={
          props.help.definition(
            "AuthorizationLocation",
            "自定义从请求中读取虚拟密钥的位置。",
          ) ?? "自定义从请求中读取虚拟密钥的位置。"
        }
        onChange={setLocation}
      />
      {props.policy && props.keyCount === 0 ? (
        <AdvancedSettingRow
          className="api-key-location-row"
          icon={<X size={17} />}
          title="禁用 API Key 策略"
          description="完全移除 API Key 策略。请求将不再根据虚拟密钥进行校验。"
          action={
            <Tooltip
              className="models-action-tip"
              content={
                props.readOnly
                  ? fileOwnedPolicyMessage
                  : "禁用 API Key 策略"
              }
            >
              <button
                className="button danger compact-action"
                type="button"
                disabled={props.saving || props.readOnly}
                onClick={props.onDisable}
              >
                禁用
              </button>
            </Tooltip>
          }
        />
      ) : null}
      <ConfigDiffSaveActions
        config={props.config}
        resourceDiff={
          props.databaseBacked
            ? () => ({
              original: props.policy
                ? apiKeyPolicyResourceValue(props.policy)
                : {},
              modified: patch,
            })
            : undefined
        }
        diffTitle={
          props.policy ? "API Key 策略配置差异" : "启用 API Key 认证"
        }
        saveLabel={props.policy ? "保存策略" : "启用 API Key 认证"}
        diffLabel="查看差异"
        cancelLabel="取消"
        saving={props.saving}
        saveDisabled={props.readOnly}
        hybridFileWriteMessage={fileOwnedPolicyMessage}
        onSave={() => props.onSave(patch)}
        applyDiff={(next) => {
          Object.assign(getApiKeyPolicy(next), patch);
        }}
      />
    </div>
  );
}

function apiKeyPolicyResourceValue(policy: LlmApiKeyPolicy) {
  const value: Partial<LlmApiKeyPolicy> = { ...policy };
  delete value.keys;
  return value;
}

function KeyEditor(props: {
  initial: VirtualApiKey;
  config?: GatewayConfig | null;
  previousKey?: string;
  help: SchemaHelp;
  existingKeys: VirtualApiKey[];
  databaseBacked: boolean;
  saving: boolean;
  saveError?: string | null;
  onCancel: () => void;
  onSave: (key: VirtualApiKey, previousKey?: string) => void;
}) {
  const isNew = !props.previousKey;
  const initialMetadata = metadataObject(props.initial.metadata);
  const [name, setName] = useState(String(initialMetadata.name ?? ""));
  const [keyMode, setKeyMode] = useState<"auto" | "custom">(
    isNew ? "auto" : "custom",
  );
  const [key, setKey] = useState(
    isNew || !hasKeyValue(props.initial) ? "" : props.initial.key,
  );
  const [replaceKey, setReplaceKey] = useState(false);
  const [metadataValues, setMetadataValues] = useState(() =>
    stringMetadata(withoutManagedMetadata(initialMetadata)),
  );
  const [submitted, setSubmitted] = useState(false);
  const generatedKey = useRef<string | null>(null);
  const draft = JSON.stringify({
    name,
    keyMode,
    key,
    replaceKey,
    metadataValues,
  });
  const [initialDraft] = useState(() => draft);
  const nameRequired = isNew && !name.trim();
  const duplicateName = isNew
    ? duplicateKeyName(name, props.existingKeys)
    : false;

  function virtualKey() {
    const metadataId =
      typeof initialMetadata.id === "string" && initialMetadata.id.trim()
        ? initialMetadata.id.trim()
        : randomUuid();
    const metadata = {
      ...metadataValues,
      id: metadataId,
      ...(name.trim() ? { name: name.trim() } : {}),
    };
    const nextKey = isNew
      ? keyMode === "auto"
        ? (generatedKey.current ??= `agw_sk_${randomKey(32)}`)
        : key
      : replaceKey
        ? key
        : "";
    return isNew || replaceKey
      ? { key: nextKey, metadata }
      : { ...props.initial, metadata };
  }

  function nextVirtualKey() {
    setSubmitted(true);
    return nameRequired ? null : virtualKey();
  }

  function save() {
    const virtualKey = nextVirtualKey();
    if (!virtualKey) return;
    props.onSave(virtualKey, props.previousKey);
  }

  return (
    <Drawer
      title={props.previousKey ? "编辑虚拟密钥" : "创建虚拟密钥"}
      className="gw-page config-editor-drawer keys-editor-drawer"
      onClose={props.onCancel}
      dirty={draft !== initialDraft}
      saving={props.saving}
      footer={(requestClose) => (
        <ConfigDiffSaveActions
          config={props.config}
          resourceDiff={
            props.databaseBacked
              ? {
                original: props.previousKey
                  ? keyResourceForDisplay(props.initial)
                  : {},
                modified: keyResourceForDisplay(virtualKey()),
              }
              : undefined
          }
          diffTitle={
            props.databaseBacked
              ? "虚拟密钥资源差异"
              : "虚拟密钥配置差异"
          }
          saveLabel="保存密钥"
          diffLabel="查看差异"
          cancelLabel="取消"
          saving={props.saving}
          saveDisabled={keyMode === "custom" && !key.trim()}
          onCancel={requestClose}
          onSave={save}
          beforeDiff={() => Boolean(nextVirtualKey())}
          applyDiff={(next) => {
            const virtualKey = nextVirtualKey();
            if (virtualKey) {
              upsertVirtualKey(next, virtualKey, props.previousKey);
            }
          }}
        />
      )}
    >
      <Field label="名称">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Platform team"
        />
      </Field>
      {submitted && nameRequired ? (
        <StatusBanner state="bad" title="名称为必填项">
          创建虚拟密钥前请先填写名称。
        </StatusBanner>
      ) : null}
      {duplicateName ? (
        <StatusBanner state="warn" title="名称已存在">
          已有虚拟密钥使用该名称。仍会创建密钥，并生成唯一的 metadata
          id。
        </StatusBanner>
      ) : null}
      {isNew ? (
        <FieldGroup
          label="密钥值"
          tooltip={props.help.field<VirtualApiKey>("LocalAPIKey", "key")}
        >
          <Dropdown
            ariaLabel="密钥值"
            value={keyMode}
            options={[
              { value: "auto", label: "agw_sk_*****（自动生成）" },
              { value: "custom", label: "使用自定义密钥" },
            ]}
            onChange={(value) => setKeyMode(value as "auto" | "custom")}
          />
        </FieldGroup>
      ) : (
        <FieldGroup
          label="密钥值"
          tooltip={props.help.field<VirtualApiKey>("LocalAPIKey", "key")}
        >
          <div className="key-editor-value-row">
            <VirtualKeyValue value={keyValue(props.initial)} />
            <button
              className="button"
              type="button"
              onClick={() => setReplaceKey((current) => !current)}
            >
              {replaceKey ? "保留现有" : "替换密钥"}
            </button>
          </div>
        </FieldGroup>
      )}
      {(isNew && keyMode === "custom") || (!isNew && replaceKey) ? (
        <Field
          label="密钥值"
          tooltip={props.help.field<VirtualApiKey>("LocalAPIKey", "key")}
        >
          <input
            value={key}
            type="text"
            className="masked-secret-input"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            data-1p-ignore="true"
            data-lpignore="true"
            data-form-type="other"
            name="agw-virtual-api-key"
            spellCheck={false}
            onChange={(event) => setKey(event.target.value)}
            placeholder="agw_sk_..."
          />
        </Field>
      ) : null}
      <KeyValueEditor
        label="元数据"
        tooltip={props.help.field<VirtualApiKey>("LocalAPIKey", "metadata")}
        values={metadataValues}
        quickKeys={["user", "group"]}
        keyPlaceholder="owner"
        valuePlaceholder="platform"
        onChange={setMetadataValues}
      />
      {props.saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {props.saveError}
        </StatusBanner>
      ) : null}
    </Drawer>
  );
}

function newVirtualKey(): VirtualApiKey {
  return {
    key: "",
    metadata: { id: randomUuid(), name: "" },
  };
}

function randomKey(length: number) {
  const alphabet =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function modeLabel(mode: string) {
  const labels: Record<string, string> = {
    strict: "严格",
    optional: "可选",
    permissive: "宽松",
  };
  return labels[mode] ?? mode;
}

function keyName(key: VirtualApiKey) {
  const metadata = metadataObject(key.metadata);
  return typeof metadata.name === "string" ? metadata.name : "";
}

function virtualKeyDeleteLabel(key: VirtualApiKey) {
  const name = keyName(key).trim();
  return name || maskKey(keyValue(key));
}

function duplicateKeyName(name: string, keys: VirtualApiKey[]) {
  const normalized = normalizeKeyName(name);
  if (!normalized) return false;
  return keys.some((key) => normalizeKeyName(keyName(key)) === normalized);
}

function normalizeKeyName(name: string) {
  return name.trim().toLowerCase();
}

function keyId(key: VirtualApiKey) {
  const metadata = metadataObject(key.metadata);
  return typeof metadata.id === "string" && metadata.id.trim()
    ? metadata.id.trim()
    : "";
}

function keyResourceForDisplay(key: VirtualApiKey) {
  const value = structuredClone(key);
  if (value.metadata && typeof value.metadata === "object") {
    delete value.metadata.id;
  }
  return value;
}

function virtualKeyUrlRef(key: VirtualApiKey, index: number) {
  const id = keyId(key);
  if (id) return `id:${id}`;
  const name = keyName(key).trim();
  return name ? `name:${name}` : `index:${index}`;
}

function linkedVirtualKey(value: string | null, keys: VirtualApiKey[]) {
  if (!value || value === "new" || value === "settings") return null;
  if (value.startsWith("id:")) {
    const id = value.slice("id:".length);
    return keys.find((key) => keyId(key) === id) ?? null;
  }
  if (value.startsWith("name:")) {
    const name = value.slice("name:".length);
    return keys.find((key) => keyName(key) === name) ?? null;
  }
  if (value.startsWith("index:")) {
    const index = Number(value.slice("index:".length));
    return Number.isInteger(index) ? (keys[index] ?? null) : null;
  }
  return null;
}

async function copyVirtualKey(key: string): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(key);
      return true;
    } catch {
      // fall through to execCommand fallback
    }
  }
  // Fallback for non-secure contexts (HTTP, non-localhost)
  try {
    const el = document.createElement("textarea");
    el.value = key;
    el.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.appendChild(el);
    el.select();
    const success = document.execCommand("copy");
    document.body.removeChild(el);
    return success;
  } catch {
    return false;
  }
}

function VirtualKeyValue(props: { value: string }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className="virtual-key-value">
      <code>{shown ? props.value : maskKey(props.value)}</code>
      <div className="virtual-key-value-actions">
        <Tooltip content={shown ? "隐藏完整密钥" : "显示完整密钥"}>
          <button
            className="table-action"
            type="button"
            aria-label={shown ? "隐藏完整密钥" : "显示完整密钥"}
            onClick={() => setShown((current) => !current)}
          >
            {shown ? <EyeOff size={14} /> : <Eye size={14} />}
            {shown ? "隐藏" : "显示"}
          </button>
        </Tooltip>
        <Tooltip content={copied ? "已复制" : "复制密钥"}>
          <button
            className={copied ? "table-action copied" : "table-action"}
            type="button"
            aria-label="复制密钥"
            onClick={() => {
              void copyVirtualKey(props.value).then((success) => {
                if (success) {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1400);
                }
              });
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            复制
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

function MetadataSummary(props: { value: unknown }) {
  const metadata = withoutManagedMetadata(metadataObject(props.value));
  const entries = Object.entries(metadata);
  if (!entries.length) return <span className="muted">none</span>;
  return (
    <div className="metadata-summary">
      {entries.slice(0, 3).map(([key, value]) => (
        <span className="badge" key={key}>
          {key}: {String(value)}
        </span>
      ))}
      {entries.length > 3 ? (
        <span className="muted">+{entries.length - 3}</span>
      ) : null}
    </div>
  );
}

function metadataObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function withoutManagedMetadata(value: Record<string, unknown>) {
  const next = { ...value };
  delete next.name;
  delete next.id;
  return next;
}

function stringMetadata(value: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" ? item : String(item),
    ]),
  );
}
