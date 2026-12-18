import {
  Braces,
  ListChecks,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  EnumSelector,
  type EnumSelectorOption,
} from "../components/EnumSelector";
import { CloudRegionCombobox } from "../components/CloudRegionCombobox";
import {
  ConfirmDialog,
  Drawer,
  Field,
  FieldGroup,
  PageHeader,
  Panel,
  StatusBanner,
  YamlBlock,
} from "../components/Primitives";
import { ConfigDiffSaveActions } from "../components/ConfigDiffDrawer";
import { setLlmGuardrails } from "../config";
import { useStickyQueryParam } from "../drawerRouteState";
import {
  useDeleteConfigResource,
  useLlmConfigData,
  useUpsertPolicyResource,
} from "../hooks";
import { cleanEmpty } from "../policies/policyUtils";
import { useSchemaHelp, type SchemaHelp } from "../schemaHelp";
import type { GatewayConfig, LlmGuardrail } from "../types";
import type {
  AnalyzeTextConfig,
  AzureContentSafety,
  BedrockGuardrails,
  DetectJailbreakConfig,
  GoogleModelArmor,
  Moderation,
  RegexRules,
  RequestRejection,
  RequestRejection1,
  Webhook,
} from "../gateway-config";
import azureIcon from "../assets/providers/azure.svg";
import bedrockIcon from "../assets/providers/bedrock.svg";
import googleCloudIcon from "../assets/providers/googlecloud.svg";
import openAiIcon from "../assets/providers/openai.svg";

type BuiltinRule = "ssn" | "creditCard" | "phoneNumber" | "email" | "caSin";
type GuardPhase = "request" | "response";
type GuardObject = NonNullable<LlmGuardrail["request"]>[number];
type GuardKind =
  | "builtin"
  | "regex"
  | "webhook"
  | "openAIModeration"
  | "bedrockGuardrails"
  | "googleModelArmor"
  | "azureContentSafety";
type GuardDraftBase = {
  kind: GuardKind;
  rejectionStatus: string;
  rejectionBody: string;
  policies?: unknown;
};
type UnsupportedGuardDraft = {
  kind: "unsupported";
  raw: GuardObject;
};
type BuiltinGuardDraft = GuardDraftBase & {
  kind: "builtin";
  action: "mask" | "reject";
  builtins: BuiltinRule[];
};
type RegexGuardDraft = GuardDraftBase & {
  kind: "regex";
  action: "mask" | "reject";
  patterns: string[];
};
type WebhookGuardDraft = GuardDraftBase & {
  kind: "webhook";
  target: string;
  failureMode: "failClosed" | "failOpen";
};
type OpenAIModerationGuardDraft = GuardDraftBase & {
  kind: "openAIModeration";
  model: string;
};
type BedrockGuardDraft = GuardDraftBase & {
  kind: "bedrockGuardrails";
  guardrailIdentifier: string;
  guardrailVersion: string;
  region: string;
};
type GoogleModelArmorGuardDraft = GuardDraftBase & {
  kind: "googleModelArmor";
  templateId: string;
  projectId: string;
  location: string;
};
type AzureContentSafetyGuardDraft = GuardDraftBase & {
  kind: "azureContentSafety";
  endpoint: string;
  severityThreshold: string;
  analyzeApiVersion: string;
  blocklistNames: string;
  haltOnBlocklistHit: boolean;
  detectJailbreak: boolean;
  jailbreakApiVersion: string;
};
type GuardDraft =
  | UnsupportedGuardDraft
  | BuiltinGuardDraft
  | RegexGuardDraft
  | WebhookGuardDraft
  | OpenAIModerationGuardDraft
  | BedrockGuardDraft
  | GoogleModelArmorGuardDraft
  | AzureContentSafetyGuardDraft;
type SupportedGuardDraft = Exclude<GuardDraft, UnsupportedGuardDraft>;
type RegexRulesShape = {
  action?: "mask" | "reject";
  rules?: Array<{ builtin?: BuiltinRule; pattern?: string }>;
};
type GuardrailDraft = {
  request: GuardDraft[];
  response: GuardDraft[];
};

const builtinOptions: Array<{ value: BuiltinRule; label: string }> = [
  { value: "email", label: "邮箱" },
  { value: "phoneNumber", label: "电话" },
  { value: "creditCard", label: "信用卡" },
  { value: "ssn", label: "SSN" },
  { value: "caSin", label: "CA SIN" },
];

const requestGuardKinds: Array<EnumSelectorOption<GuardKind>> = [
  {
    value: "builtin",
    label: "内置检测器",
    description: "使用内置规则检测常见敏感数据类型。",
    icon: <ListChecks size={16} />,
  },
  {
    value: "regex",
    label: "自定义正则",
    description: "匹配自定义正则表达式，并可选择脱敏。",
    icon: <Braces size={16} />,
  },
  {
    value: "webhook",
    label: "Webhook",
    description: "将内容发送到外部防护服务。",
    icon: <ShieldCheck size={16} />,
  },
  {
    value: "openAIModeration",
    label: "OpenAI 审核",
    description: "使用 OpenAI 审核检查入站提示词。",
    icon: <GuardrailProviderIcon src={openAiIcon} alt="" />,
  },
  {
    value: "bedrockGuardrails",
    label: "Bedrock Guardrails",
    description: "使用 AWS Bedrock Guardrails。",
    icon: <GuardrailProviderIcon src={bedrockIcon} alt="" />,
  },
  {
    value: "googleModelArmor",
    label: "Google Model Armor",
    description: "使用 Google Model Armor 进行安全检查。",
    icon: <GuardrailProviderIcon src={googleCloudIcon} alt="" />,
  },
  {
    value: "azureContentSafety",
    label: "Azure Content Safety",
    description: "使用 Azure AI Content Safety。",
    icon: <GuardrailProviderIcon src={azureIcon} alt="" />,
  },
];

const responseGuardKinds: Array<EnumSelectorOption<GuardKind>> =
  requestGuardKinds.filter((kind) => kind.value !== "openAIModeration");

function GuardrailProviderIcon(props: { src: string; alt: string }) {
  return (
    <img className="guardrail-provider-icon" src={props.src} alt={props.alt} />
  );
}

export function GuardrailsPage() {
  const { config, rawConfig, hybrid, policies, isLoading, error } =
    useLlmConfigData();
  const upsertPolicy = useUpsertPolicyResource();
  const deleteResource = useDeleteConfigResource();
  const help = useSchemaHelp();
  const guardrails = (policies.guardrails ?? null) as LlmGuardrail | null;
  const fileOwned = Boolean(
    rawConfig.data?.llm?.policies &&
    Object.prototype.hasOwnProperty.call(
      rawConfig.data.llm.policies,
      "guardrails",
    ),
  );
  const saving = upsertPolicy.isPending || deleteResource.isPending;
  const saveError =
    upsertPolicy.error?.message ?? deleteResource.error?.message ?? null;
  const [removeAllOpen, setRemoveAllOpen] = useState(false);

  function save(nextGuardrails: LlmGuardrail) {
    upsertPolicy.mutate({
      kind: "llm.policy",
      id: "guardrails",
      value: nextGuardrails,
    });
  }

  function remove() {
    deleteResource.mutate(
      { kind: "llm.policy", id: "guardrails" },
      {
        onSuccess: () => setRemoveAllOpen(false),
      },
    );
  }

  return (
    <div className="gw-page guardrails-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <PageHeader
          title="LLM 安全防护"
          description="对所有大模型应用请求与响应安全防护规则。"
          actions={
            guardrails ? (
              <button
                className="button danger"
                type="button"
                disabled={saving || (hybrid && fileOwned)}
                onClick={() => setRemoveAllOpen(true)}
              >
                <Trash2 size={16} />
                删除
              </button>
            ) : null
          }
        />

        {saveError ? (
          <StatusBanner state="bad" title="保存失败">
            {saveError}
          </StatusBanner>
        ) : null}

        <Panel>
          {isLoading ? (
            <StatusBanner state="loading" title="正在加载安全防护" />
          ) : error ? (
            <StatusBanner state="bad" title="配置 API 不可用">
              {error.message}
            </StatusBanner>
          ) : (
            <GuardrailsEditor
              key={JSON.stringify(guardrails ?? emptyGuardrails())}
              initial={guardrails ?? emptyGuardrails()}
              config={config.data}
              help={help}
              databaseBacked={hybrid && !fileOwned}
              saving={saving}
              saveError={saveError}
              onSave={save}
            />
          )}
        </Panel>
        {removeAllOpen ? (
          <ConfirmDialog
            title="删除全部 LLM 安全防护？"
            destructive
            confirmLabel="删除防护"
            confirmDisabled={saving}
            onCancel={() => setRemoveAllOpen(false)}
            onConfirm={remove}
          >
            <p>
              确定删除全部请求与响应防护规则？之后大模型流量将不再受这些规则检查。
            </p>
          </ConfirmDialog>
        ) : null}
      </div>
    </div>
  );
}

function GuardrailsEditor(props: {
  initial: LlmGuardrail;
  config?: GatewayConfig | null;
  databaseBacked?: boolean;
  help: SchemaHelp;
  saving: boolean;
  saveError?: string | null;
  onSave: (guardrails: LlmGuardrail) => void;
}) {
  const initialDraft = useMemo(
    () => draftFromGuardrails(props.initial),
    [props.initial],
  );
  const [draft, setDraft] = useState<GuardrailDraft>(() => initialDraft);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);

  function validateAndBuild(nextDraft: GuardrailDraft) {
    setDraft(nextDraft);
    const validationError = validateDraft(nextDraft);
    if (validationError) {
      setError(validationError);
      return null;
    }
    setError(null);
    return buildGuardrails(nextDraft);
  }

  function applyDraft(nextDraft: GuardrailDraft) {
    setDraft(nextDraft);
    const validationError = validateDraft(nextDraft);
    setError(validationError);
  }

  function save() {
    const guardrails = validateAndBuild(draft);
    if (!guardrails) return;
    props.onSave(guardrails);
  }

  return (
    <div className="guardrails-editor">
      {error ? (
        <StatusBanner state="bad" title="防护配置无效">
          {error}
        </StatusBanner>
      ) : null}
      {props.saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {props.saveError}
        </StatusBanner>
      ) : null}
      <GuardrailSection
        phase="request"
        help={props.help}
        guards={draft.request}
        onChange={(request) => applyDraft({ ...draft, request })}
      />
      <GuardrailSection
        phase="response"
        help={props.help}
        guards={draft.response}
        onChange={(response) => applyDraft({ ...draft, response })}
      />
      {dirty ? (
        <ConfigDiffSaveActions
          config={props.config}
          resourceDiff={
            props.databaseBacked
              ? () => ({
                original: props.initial,
                modified: buildGuardrails(draft),
              })
              : undefined
          }
          diffTitle="安全防护配置差异"
          saveLabel="保存防护"
          saving={props.saving}
          onSave={save}
          beforeDiff={() => Boolean(validateAndBuild(draft))}
          applyDiff={(next) => {
            const guardrails = buildGuardrails(draft);
            setLlmGuardrails(next, guardrails);
          }}
        />
      ) : null}
    </div>
  );
}

function emptyGuardrails(): LlmGuardrail {
  return {
    request: [],
    response: [],
  } as LlmGuardrail;
}

function GuardrailSection(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  guards: GuardDraft[];
  onChange: (guards: GuardDraft[]) => void;
}) {
  const [guardDrawer, setGuardDrawer] = useStickyQueryParam("guard");
  const [deletingIndex, setDeletingIndex] = useState<number | null>(null);
  const title =
    props.phase === "request" ? "请求防护" : "响应防护";
  const description =
    props.phase === "request"
      ? "在提示词到达上游模型前进行检查。"
      : "在模型输出返回给调用方前进行检查。";
  const addOpen = guardDrawer === `${props.phase}:new`;
  const editingIndex = guardDrawerIndex(
    guardDrawer,
    props.phase,
    props.guards.length,
  );

  function closeGuardDrawer() {
    setGuardDrawer(null, "replace");
  }

  function patch(index: number, next: GuardDraft) {
    props.onChange(
      props.guards.map((guard, guardIndex) =>
        guardIndex === index ? next : guard,
      ),
    );
  }

  return (
    <section className="policy-form-section guardrail-section">
      <div className="policy-form-section-header">
        <span className="policy-form-section-icon">
          <ShieldCheck size={17} />
        </span>
        <div>
          <h4>{title}</h4>
          <p>{description}</p>
        </div>
      </div>
      <div className="policy-form-section-body">
        {props.guards.length === 0 ? (
          <p className="muted-copy">暂无防护规则。</p>
        ) : null}
        {props.guards.map((guard, index) => (
          <GuardCard
            key={index}
            phase={props.phase}
            guard={guard}
            index={index}
            onEdit={() => setGuardDrawer(`${props.phase}:${index}`)}
            onRemove={() => setDeletingIndex(index)}
          />
        ))}
        <AddGuardButton onOpen={() => setGuardDrawer(`${props.phase}:new`)} />
        {addOpen ? (
          <AddGuardModal
            phase={props.phase}
            help={props.help}
            onClose={closeGuardDrawer}
            onAdd={(guard) => {
              props.onChange([...props.guards, guard]);
              closeGuardDrawer();
            }}
          />
        ) : null}
        {editingIndex != null && props.guards[editingIndex] ? (
          <EditGuardDrawer
            phase={props.phase}
            help={props.help}
            guard={props.guards[editingIndex]}
            onClose={closeGuardDrawer}
            onApply={(guard) => {
              patch(editingIndex, guard);
              closeGuardDrawer();
            }}
          />
        ) : null}
        {deletingIndex != null && props.guards[deletingIndex] ? (
          <ConfirmDialog
            title="删除防护规则？"
            destructive
            confirmLabel="删除规则"
            onCancel={() => setDeletingIndex(null)}
            onConfirm={() => {
              props.onChange(
                props.guards.filter(
                  (_, guardIndex) => guardIndex !== deletingIndex,
                ),
              );
              setDeletingIndex(null);
            }}
          >
            <p>
              确定删除「
              <strong>
                {guardKindLabel(props.guards[deletingIndex].kind)}
              </strong>
              」防护？删除后立即生效。
            </p>
          </ConfirmDialog>
        ) : null}
      </div>
    </section>
  );
}

function AddGuardButton(props: { onOpen: () => void }) {
  return (
    <button className="button" type="button" onClick={props.onOpen}>
      <Plus size={16} />
      添加防护
    </button>
  );
}

function AddGuardModal(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  onClose: () => void;
  onAdd: (guard: GuardDraft) => void;
}) {
  const options =
    props.phase === "request" ? requestGuardKinds : responseGuardKinds;
  const [kind, setKind] = useState<GuardKind | "">("");
  const [guard, setGuard] = useState<SupportedGuardDraft | null>(null);

  function selectKind(value: string) {
    const nextKind = value as GuardKind;
    setKind(nextKind);
    setGuard(emptyGuardDraft(nextKind));
  }

  return (
    <Drawer
      title={props.phase === "request" ? "添加请求防护" : "添加响应防护"}
      onClose={props.onClose}
      dirty={guard != null}
      footer={(requestClose) => (
        <div className="button-row">
          <button className="button" type="button" onClick={requestClose}>
            取消
          </button>
          <button
            className="button primary"
            type="button"
            disabled={!guard}
            onClick={() => guard && props.onAdd(guard)}
          >
            <Plus size={16} />
            添加防护
          </button>
        </div>
      )}
    >
      <FieldGroup
        label="防护类型"
        tooltip={guardTypeHelp(props.phase, props.help)}
      >
        <EnumSelector
          ariaLabel="防护类型"
          value={kind}
          options={options}
          placeholder="选择防护类型"
          allowEmpty
          onChange={selectKind}
        />
      </FieldGroup>
      {guard ? (
        <section className="guardrail-rule-card compact">
          <GuardFields
            phase={props.phase}
            help={props.help}
            guard={guard}
            onChange={setGuard}
          />
        </section>
      ) : null}
    </Drawer>
  );
}

function GuardCard(props: {
  phase: GuardPhase;
  guard: GuardDraft;
  index: number;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <section className="guardrail-summary-card">
      <div className="guardrail-rule-header">
        <span className="guardrail-rule-title">
          {guardKindIcon(props.guard.kind)}
          <strong>{guardKindLabel(props.guard.kind)}</strong>
        </span>
        <div className="button-row compact guardrail-row-actions">
          <button
            className="table-action"
            type="button"
            aria-label="编辑"
            onClick={props.onEdit}
          >
            <Pencil size={14} />
          </button>
          <button
            className="table-action danger"
            type="button"
            aria-label="删除"
            onClick={props.onRemove}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
      <p className="muted-copy">{guardSummary(props.guard)}</p>
      {props.guard.kind === "unsupported" ? (
        <details>
          <summary>原始防护 YAML</summary>
          <YamlBlock value={props.guard.raw} />
        </details>
      ) : null}
      {props.guard.kind !== "unsupported" && props.guard.policies ? (
        <details>
          <summary>已保留的后端策略</summary>
          <YamlBlock value={props.guard.policies} />
        </details>
      ) : null}
    </section>
  );
}

function EditGuardDrawer(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  guard: GuardDraft;
  onClose: () => void;
  onApply: (guard: GuardDraft) => void;
}) {
  const [draft, setDraft] = useState<GuardDraft>(props.guard);
  return (
    <Drawer
      title={props.phase === "request" ? "编辑请求防护" : "编辑响应防护"}
      onClose={props.onClose}
      dirty={JSON.stringify(draft) !== JSON.stringify(props.guard)}
      footer={(requestClose) => (
        <div className="button-row">
          <button className="button" type="button" onClick={requestClose}>
            取消
          </button>
          <button
            className="button primary"
            type="button"
            onClick={() => props.onApply(draft)}
          >
            <Save size={16} />
            应用更改
          </button>
        </div>
      )}
    >
      {draft.kind === "unsupported" ? (
        <>
          <Field label="防护类型">
            <input value="不支持的原始 YAML" disabled />
          </Field>
          <UnsupportedGuardFields guard={draft} />
        </>
      ) : (
        <>
          <FieldGroup
            label="防护类型"
            tooltip={guardTypeHelp(props.phase, props.help)}
          >
            <EnumSelector
              ariaLabel="防护类型"
              value={draft.kind}
              options={
                props.phase === "request"
                  ? requestGuardKinds
                  : responseGuardKinds
              }
              onChange={(value) => setDraft(emptyGuardDraft(value))}
            />
          </FieldGroup>
          <section className="guardrail-rule-card compact">
            <GuardFields
              phase={props.phase}
              help={props.help}
              guard={draft}
              onChange={(next) => setDraft(next)}
            />
          </section>
        </>
      )}
    </Drawer>
  );
}

function UnsupportedGuardFields(props: { guard: UnsupportedGuardDraft }) {
  return (
    <div className="policy-editor-stack">
      <StatusBanner state="warn" title="暂不支持的防护结构">
        该防护规则的结构尚不被可视化编辑器支持，将以原始 YAML 形式保留。
      </StatusBanner>
      <YamlBlock value={props.guard.raw} />
    </div>
  );
}

function GuardFields(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  guard: SupportedGuardDraft;
  onChange: (guard: SupportedGuardDraft) => void;
  patch?: (next: Partial<SupportedGuardDraft>) => void;
}) {
  const patch =
    props.patch ??
    ((next: Partial<SupportedGuardDraft>) =>
      props.onChange({ ...props.guard, ...next } as SupportedGuardDraft));
  return (
    <>
      {props.guard.kind === "builtin" ? (
        <BuiltinGuardFields
          phase={props.phase}
          help={props.help}
          guard={props.guard}
          onChange={props.onChange}
        />
      ) : null}
      {props.guard.kind === "regex" ? (
        <RegexGuardFields
          phase={props.phase}
          help={props.help}
          guard={props.guard}
          onChange={props.onChange}
        />
      ) : null}
      {props.guard.kind === "webhook" ? (
        <WebhookGuardFields
          help={props.help}
          guard={props.guard}
          onChange={patch}
        />
      ) : null}
      {props.guard.kind === "openAIModeration" ? (
        <OpenAIModerationFields
          help={props.help}
          guard={props.guard}
          onChange={patch}
        />
      ) : null}
      {props.guard.kind === "bedrockGuardrails" ? (
        <BedrockGuardFields
          help={props.help}
          guard={props.guard}
          onChange={patch}
        />
      ) : null}
      {props.guard.kind === "googleModelArmor" ? (
        <GoogleModelArmorFields
          help={props.help}
          guard={props.guard}
          onChange={patch}
        />
      ) : null}
      {props.guard.kind === "azureContentSafety" ? (
        <AzureContentSafetyFields
          phase={props.phase}
          help={props.help}
          guard={props.guard}
          onChange={patch}
        />
      ) : null}
      {props.guard.kind !== "builtin" && props.guard.kind !== "regex" ? (
        <RejectionFields
          phase={props.phase}
          help={props.help}
          guard={props.guard}
          onChange={patch}
        />
      ) : null}
    </>
  );
}

function BuiltinGuardFields(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  guard: BuiltinGuardDraft;
  onChange: (guard: SupportedGuardDraft) => void;
}) {
  function patch(next: Partial<BuiltinGuardDraft>) {
    props.onChange({ ...props.guard, ...next });
  }
  return (
    <>
      <FieldGroup
        label="动作"
        tooltip={props.help.field<RegexRules>("RegexRules", "action")}
      >
        <EnumSelector
          ariaLabel="动作"
          value={props.guard.action}
          options={[
            {
              value: "reject",
              label: "拒绝请求",
              description: "检测到匹配时拒绝请求。",
            },
            {
              value: "mask",
              label: "脱敏匹配内容",
              description: "替换匹配内容后继续处理。",
            },
          ]}
          schema={props.help.node([
            "$defs",
            "RegexRules",
            "properties",
            "action",
          ])}
          onChange={(value) => patch({ action: value })}
        />
      </FieldGroup>
      <FieldGroup
        className="guardrail-builtins"
        label="内置检测器"
        tooltip={props.help.field<RegexRules>("RegexRules", "rules")}
      >
        <div className="method-grid">
          {builtinOptions.map((option) => {
            const selected = props.guard.builtins.includes(option.value);
            return (
              <button
                className={selected ? "choice-pill active" : "choice-pill"}
                type="button"
                key={option.value}
                onClick={() =>
                  patch({
                    builtins: selected
                      ? props.guard.builtins.filter(
                        (item) => item !== option.value,
                      )
                      : [...props.guard.builtins, option.value],
                  })
                }
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </FieldGroup>
      {props.guard.action === "reject" ? (
        <RejectionFields
          phase={props.phase}
          help={props.help}
          guard={props.guard}
          onChange={(next) => patch(next as Partial<BuiltinGuardDraft>)}
        />
      ) : null}
    </>
  );
}

function RegexGuardFields(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  guard: RegexGuardDraft;
  onChange: (guard: SupportedGuardDraft) => void;
}) {
  function patch(next: Partial<RegexGuardDraft>) {
    props.onChange({ ...props.guard, ...next });
  }
  return (
    <>
      <FieldGroup
        label="动作"
        tooltip={props.help.field<RegexRules>("RegexRules", "action")}
      >
        <EnumSelector
          ariaLabel="动作"
          value={props.guard.action}
          options={[
            {
              value: "reject",
              label: "拒绝请求",
              description: "正则匹配时拒绝请求。",
            },
            {
              value: "mask",
              label: "脱敏匹配内容",
              description: "替换匹配内容后继续处理。",
            },
          ]}
          schema={props.help.node([
            "$defs",
            "RegexRules",
            "properties",
            "action",
          ])}
          onChange={(value) => patch({ action: value })}
        />
      </FieldGroup>
      <PatternList
        help={props.help}
        patterns={props.guard.patterns}
        onChange={(patterns) => patch({ patterns })}
      />
      {props.guard.action === "reject" ? (
        <RejectionFields
          phase={props.phase}
          help={props.help}
          guard={props.guard}
          onChange={(next) => patch(next as Partial<RegexGuardDraft>)}
        />
      ) : null}
    </>
  );
}

function WebhookGuardFields(props: {
  help: SchemaHelp;
  guard: WebhookGuardDraft;
  onChange: (next: Partial<SupportedGuardDraft>) => void;
}) {
  return (
    <>
      <Field
        label="Webhook 目标"
        tooltip={props.help.field<Webhook>("Webhook", "target")}
        hint="用于防护检查的后端主机地址。"
      >
        <input
          value={props.guard.target}
          onChange={(event) =>
            props.onChange({
              target: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
          placeholder="http://guardrail.internal:8080"
        />
      </Field>
      <FieldGroup
        label="失败模式"
        tooltip={props.help.field<Webhook>("Webhook", "failureMode")}
      >
        <EnumSelector
          ariaLabel="失败模式"
          value={props.guard.failureMode}
          options={[
            {
              value: "failClosed",
              label: "失败关闭",
              description: "Webhook 不可用或出错时拒绝请求。",
            },
            {
              value: "failOpen",
              label: "失败开放",
              description: "Webhook 不可用或出错时继续放行。",
            },
          ]}
          schema={props.help.node([
            "$defs",
            "Webhook",
            "properties",
            "failureMode",
          ])}
          onChange={(value) =>
            props.onChange({
              failureMode: value,
            } as Partial<SupportedGuardDraft>)
          }
        />
      </FieldGroup>
    </>
  );
}

function OpenAIModerationFields(props: {
  help: SchemaHelp;
  guard: OpenAIModerationGuardDraft;
  onChange: (next: Partial<SupportedGuardDraft>) => void;
}) {
  return (
    <Field
      label="审核模型"
      tooltip={props.help.field<Moderation>("Moderation", "model")}
      hint="可选。默认使用 omni-moderation-latest。"
    >
      <input
        value={props.guard.model}
        onChange={(event) =>
          props.onChange({
            model: event.target.value,
          } as Partial<SupportedGuardDraft>)
        }
        placeholder="omni-moderation-latest"
      />
    </Field>
  );
}

function BedrockGuardFields(props: {
  help: SchemaHelp;
  guard: BedrockGuardDraft;
  onChange: (next: Partial<SupportedGuardDraft>) => void;
}) {
  return (
    <div className="form-grid">
      <Field
        label="防护标识符"
        tooltip={props.help.field<BedrockGuardrails>(
          "BedrockGuardrails",
          "guardrailIdentifier",
        )}
      >
        <input
          value={props.guard.guardrailIdentifier}
          onChange={(event) =>
            props.onChange({
              guardrailIdentifier: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
        />
      </Field>
      <Field
        label="防护版本"
        tooltip={props.help.field<BedrockGuardrails>(
          "BedrockGuardrails",
          "guardrailVersion",
        )}
      >
        <input
          value={props.guard.guardrailVersion}
          onChange={(event) =>
            props.onChange({
              guardrailVersion: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
        />
      </Field>
      <Field
        label="AWS 区域"
        tooltip={props.help.field<BedrockGuardrails>(
          "BedrockGuardrails",
          "region",
        )}
      >
        <CloudRegionCombobox
          cloud="aws"
          ariaLabel="AWS 区域"
          value={props.guard.region}
          onChange={(value) =>
            props.onChange({
              region: value,
            } as Partial<SupportedGuardDraft>)
          }
          placeholder="us-west-2"
        />
      </Field>
    </div>
  );
}

function GoogleModelArmorFields(props: {
  help: SchemaHelp;
  guard: GoogleModelArmorGuardDraft;
  onChange: (next: Partial<SupportedGuardDraft>) => void;
}) {
  return (
    <div className="form-grid">
      <Field
        label="模板 ID"
        tooltip={props.help.field<GoogleModelArmor>(
          "GoogleModelArmor",
          "templateId",
        )}
      >
        <input
          value={props.guard.templateId}
          onChange={(event) =>
            props.onChange({
              templateId: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
        />
      </Field>
      <Field
        label="项目 ID"
        tooltip={props.help.field<GoogleModelArmor>(
          "GoogleModelArmor",
          "projectId",
        )}
      >
        <input
          value={props.guard.projectId}
          onChange={(event) =>
            props.onChange({
              projectId: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
        />
      </Field>
      <Field
        label="区域"
        tooltip={props.help.field<GoogleModelArmor>(
          "GoogleModelArmor",
          "location",
        )}
        hint="可选。默认 us-central1。"
      >
        <CloudRegionCombobox
          cloud="google"
          ariaLabel="区域"
          value={props.guard.location}
          onChange={(value) =>
            props.onChange({
              location: value,
            } as Partial<SupportedGuardDraft>)
          }
          placeholder="us-central1"
        />
      </Field>
    </div>
  );
}

function AzureContentSafetyFields(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  guard: AzureContentSafetyGuardDraft;
  onChange: (next: Partial<SupportedGuardDraft>) => void;
}) {
  return (
    <>
      <Field
        label="端点"
        tooltip={props.help.field<AzureContentSafety>(
          "AzureContentSafety",
          "endpoint",
        )}
      >
        <input
          value={props.guard.endpoint}
          onChange={(event) =>
            props.onChange({
              endpoint: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
          placeholder="resource.cognitiveservices.azure.com"
        />
      </Field>
      <div className="form-grid">
        <Field
          label="严重级别阈值"
          tooltip={props.help.field<AnalyzeTextConfig>(
            "AnalyzeTextConfig",
            "severityThreshold",
          )}
          hint="可选。0-6，默认 2。"
        >
          <input
            value={props.guard.severityThreshold}
            onChange={(event) =>
              props.onChange({
                severityThreshold: event.target.value,
              } as Partial<SupportedGuardDraft>)
            }
            placeholder="2"
          />
        </Field>
        <Field
          label="分析 API 版本"
          tooltip={props.help.field<AnalyzeTextConfig>(
            "AnalyzeTextConfig",
            "apiVersion",
          )}
        >
          <input
            value={props.guard.analyzeApiVersion}
            onChange={(event) =>
              props.onChange({
                analyzeApiVersion: event.target.value,
              } as Partial<SupportedGuardDraft>)
            }
            placeholder="2024-09-01"
          />
        </Field>
        <Field
          label="黑名单"
          tooltip={props.help.field<AnalyzeTextConfig>(
            "AnalyzeTextConfig",
            "blocklistNames",
          )}
          hint="多个名称用逗号分隔。"
        >
          <input
            value={props.guard.blocklistNames}
            onChange={(event) =>
              props.onChange({
                blocklistNames: event.target.value,
              } as Partial<SupportedGuardDraft>)
            }
          />
        </Field>
      </div>
      <label className="native-toggle">
        <input
          type="checkbox"
          checked={props.guard.haltOnBlocklistHit}
          onChange={(event) =>
            props.onChange({
              haltOnBlocklistHit: event.target.checked,
            } as Partial<SupportedGuardDraft>)
          }
        />
        <span>命中黑名单时中止</span>
      </label>
      {props.phase === "request" ? (
        <>
          <label className="native-toggle">
            <input
              type="checkbox"
              checked={props.guard.detectJailbreak}
              onChange={(event) =>
                props.onChange({
                  detectJailbreak: event.target.checked,
                } as Partial<SupportedGuardDraft>)
              }
            />
            <span>检测越狱尝试</span>
          </label>
          {props.guard.detectJailbreak ? (
            <Field
              label="越狱检测 API 版本"
              tooltip={props.help.field<DetectJailbreakConfig>(
                "DetectJailbreakConfig",
                "apiVersion",
              )}
            >
              <input
                value={props.guard.jailbreakApiVersion}
                onChange={(event) =>
                  props.onChange({
                    jailbreakApiVersion: event.target.value,
                  } as Partial<SupportedGuardDraft>)
                }
                placeholder="2024-02-15-preview"
              />
            </Field>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function RejectionFields(props: {
  phase: GuardPhase;
  help: SchemaHelp;
  guard: GuardDraftBase;
  onChange: (next: Partial<SupportedGuardDraft>) => void;
}) {
  return (
    <div className="form-grid">
      <Field
        label="拒绝状态码"
        tooltip={
          props.phase === "request"
            ? props.help.field<RequestRejection>("RequestRejection", "status")
            : props.help.field<RequestRejection1>("RequestRejection1", "status")
        }
      >
        <input
          value={props.guard.rejectionStatus}
          onChange={(event) =>
            props.onChange({
              rejectionStatus: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
          placeholder="403"
        />
      </Field>
      <Field
        label="拒绝响应体"
        tooltip={
          props.phase === "request"
            ? props.help.field<RequestRejection>(
              "RequestRejection",
              "body",
              "内容被拒绝时返回的响应体。",
            )
            : props.help.field<RequestRejection1>(
              "RequestRejection1",
              "body",
              "内容被拒绝时返回的响应体。",
            )
        }
      >
        <textarea
          rows={4}
          value={props.guard.rejectionBody}
          onChange={(event) =>
            props.onChange({
              rejectionBody: event.target.value,
            } as Partial<SupportedGuardDraft>)
          }
          placeholder="请求因不当内容被拒绝"
        />
      </Field>
    </div>
  );
}

function PatternList(props: {
  help: SchemaHelp;
  patterns: string[];
  onChange: (patterns: string[]) => void;
}) {
  return (
    <FieldGroup
      className="guardrail-pattern-list"
      label="自定义正则表达式"
      tooltip={props.help.field<RegexRules>("RegexRules", "rules")}
    >
      {props.patterns.map((pattern, index) => (
        <div className="guardrail-pattern-row" key={index}>
          <input
            className="mono-input"
            value={pattern}
            onChange={(event) =>
              props.onChange(
                props.patterns.map((item, itemIndex) =>
                  itemIndex === index ? event.target.value : item,
                ),
              )
            }
            placeholder="(?i)secret-[a-z0-9]+"
          />
          <button
            className="icon-button danger guardrail-pattern-remove"
            type="button"
            aria-label="删除正则"
            onClick={() =>
              props.onChange(
                props.patterns.filter((_, itemIndex) => itemIndex !== index),
              )
            }
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <button
        className="button"
        type="button"
        onClick={() => props.onChange([...props.patterns, ""])}
      >
        <Plus size={16} />
        添加正则
      </button>
    </FieldGroup>
  );
}

function draftFromGuardrails(guardrails: LlmGuardrail): GuardrailDraft {
  return {
    request: (guardrails.request ?? []).flatMap(draftsFromGuard),
    response: ((guardrails.response ?? []) as GuardObject[]).flatMap(
      draftsFromGuard,
    ),
  };
}

function draftsFromGuard(guard: GuardObject): GuardDraft[] {
  const base = rejectionDraft(guard);
  if ("regex" in guard && guard.regex && typeof guard.regex === "object") {
    const regex = guard.regex as RegexRulesShape;
    const rules = Array.isArray(regex.rules) ? regex.rules : [];
    const action = regex.action ?? "reject";
    const builtins = rules.flatMap((rule) =>
      "builtin" in rule ? [rule.builtin as BuiltinRule] : [],
    );
    const patterns = rules.flatMap((rule) =>
      "pattern" in rule ? [String(rule.pattern)] : [],
    );
    return [
      builtins.length
        ? ({
          ...base,
          kind: "builtin",
          action,
          builtins,
        } satisfies BuiltinGuardDraft)
        : null,
      patterns.length
        ? ({
          ...base,
          kind: "regex",
          action,
          patterns,
        } satisfies RegexGuardDraft)
        : null,
    ].filter(Boolean) as GuardDraft[];
  }
  if (
    "webhook" in guard &&
    guard.webhook &&
    typeof guard.webhook === "object"
  ) {
    const webhook = guard.webhook as Record<string, unknown>;
    return [
      {
        ...base,
        kind: "webhook",
        target: targetToHost(webhook.target),
        failureMode:
          webhook.failureMode === "failOpen" ? "failOpen" : "failClosed",
      },
    ];
  }
  if (
    "openAIModeration" in guard &&
    guard.openAIModeration &&
    typeof guard.openAIModeration === "object"
  ) {
    const moderation = guard.openAIModeration as Record<string, unknown>;
    return [
      {
        ...base,
        kind: "openAIModeration",
        model: String(moderation.model ?? ""),
        policies: moderation.policies,
      },
    ];
  }
  if (
    "bedrockGuardrails" in guard &&
    guard.bedrockGuardrails &&
    typeof guard.bedrockGuardrails === "object"
  ) {
    const bedrock = guard.bedrockGuardrails as Record<string, unknown>;
    return [
      {
        ...base,
        kind: "bedrockGuardrails",
        guardrailIdentifier: String(bedrock.guardrailIdentifier ?? ""),
        guardrailVersion: String(bedrock.guardrailVersion ?? ""),
        region: String(bedrock.region ?? ""),
        policies: bedrock.policies,
      },
    ];
  }
  if (
    "googleModelArmor" in guard &&
    guard.googleModelArmor &&
    typeof guard.googleModelArmor === "object"
  ) {
    const google = guard.googleModelArmor as Record<string, unknown>;
    return [
      {
        ...base,
        kind: "googleModelArmor",
        templateId: String(google.templateId ?? ""),
        projectId: String(google.projectId ?? ""),
        location: String(google.location ?? ""),
        policies: google.policies,
      },
    ];
  }
  if (
    "azureContentSafety" in guard &&
    guard.azureContentSafety &&
    typeof guard.azureContentSafety === "object"
  ) {
    const azure = guard.azureContentSafety as Record<string, unknown>;
    const analyze = valueRecord(azure.analyzeText);
    const jailbreak = valueRecord(azure.detectJailbreak);
    return [
      {
        ...base,
        kind: "azureContentSafety",
        endpoint: String(azure.endpoint ?? ""),
        severityThreshold:
          analyze.severityThreshold == null
            ? ""
            : String(analyze.severityThreshold),
        analyzeApiVersion: String(analyze.apiVersion ?? ""),
        blocklistNames: Array.isArray(analyze.blocklistNames)
          ? analyze.blocklistNames.join(", ")
          : "",
        haltOnBlocklistHit: Boolean(analyze.haltOnBlocklistHit),
        detectJailbreak: Boolean(azure.detectJailbreak),
        jailbreakApiVersion: String(jailbreak.apiVersion ?? ""),
        policies: azure.policies,
      },
    ];
  }
  return [{ kind: "unsupported", raw: guard }];
}

function rejectionDraft(
  guard: GuardObject,
): Pick<GuardDraftBase, "rejectionStatus" | "rejectionBody"> {
  return {
    rejectionStatus: guard.rejection?.status
      ? String(guard.rejection.status)
      : "",
    rejectionBody:
      typeof guard.rejection?.body === "string" ? guard.rejection.body : "",
  };
}

function buildGuardrails(draft: GuardrailDraft): LlmGuardrail {
  const request = draft.request.map(buildGuard);
  const response = draft.response.map(buildGuard);
  return cleanEmpty({
    request: request.length ? request : undefined,
    response: response.length ? response : undefined,
  }) as LlmGuardrail;
}

function buildGuard(guard: GuardDraft): GuardObject {
  switch (guard.kind) {
    case "unsupported":
      return guard.raw;
    case "builtin":
      return buildBuiltinGuard(guard);
    case "regex":
      return buildRegexGuard(guard);
    case "webhook":
      return withRejection(guard, {
        webhook: cleanEmpty({
          target: { host: guard.target.trim() },
          failureMode:
            guard.failureMode === "failClosed" ? undefined : guard.failureMode,
        }),
      });
    case "openAIModeration":
      return withRejection(guard, {
        openAIModeration: cleanEmpty({
          model: guard.model.trim() || undefined,
          policies: guard.policies,
        }),
      });
    case "bedrockGuardrails":
      return withRejection(guard, {
        bedrockGuardrails: cleanEmpty({
          guardrailIdentifier: guard.guardrailIdentifier.trim(),
          guardrailVersion: guard.guardrailVersion.trim(),
          region: guard.region.trim(),
          policies: guard.policies,
        }),
      });
    case "googleModelArmor":
      return withRejection(guard, {
        googleModelArmor: cleanEmpty({
          templateId: guard.templateId.trim(),
          projectId: guard.projectId.trim(),
          location: guard.location.trim() || undefined,
          policies: guard.policies,
        }),
      });
    case "azureContentSafety":
      return withRejection(guard, {
        azureContentSafety: cleanEmpty({
          endpoint: guard.endpoint.trim(),
          policies: guard.policies,
          analyzeText: cleanEmpty({
            severityThreshold: guard.severityThreshold.trim()
              ? Number(guard.severityThreshold)
              : undefined,
            apiVersion: guard.analyzeApiVersion.trim() || undefined,
            blocklistNames: commaList(guard.blocklistNames),
            haltOnBlocklistHit: guard.haltOnBlocklistHit || undefined,
          }),
          detectJailbreak: guard.detectJailbreak
            ? cleanEmpty({
              apiVersion: guard.jailbreakApiVersion.trim() || undefined,
            })
            : undefined,
        }),
      });
  }
}

function buildBuiltinGuard(guard: BuiltinGuardDraft): GuardObject {
  const rules = [...guard.builtins.map((builtin) => ({ builtin }))];
  return withRejection(guard, {
    regex: {
      action: guard.action,
      rules,
    },
  });
}

function buildRegexGuard(guard: RegexGuardDraft): GuardObject {
  return withRejection(guard, {
    regex: {
      action: guard.action,
      rules: guard.patterns
        .filter((pattern) => pattern.trim())
        .map((pattern) => ({ pattern: pattern.trim() })),
    },
  });
}

function withRejection(
  guard: GuardDraftBase,
  value: Record<string, unknown>,
): GuardObject {
  return cleanEmpty({
    ...value,
    rejection:
      guard.rejectionStatus.trim() || guard.rejectionBody.trim()
        ? {
          status: guard.rejectionStatus.trim()
            ? Number(guard.rejectionStatus)
            : undefined,
          body: guard.rejectionBody.trim() || undefined,
        }
        : undefined,
  }) as GuardObject;
}

function emptyGuardDraft(kind: GuardKind = "builtin"): SupportedGuardDraft {
  const base = { kind, rejectionStatus: "", rejectionBody: "" };
  switch (kind) {
    case "builtin":
      return { ...base, kind, action: "reject", builtins: ["email"] };
    case "regex":
      return { ...base, kind, action: "reject", patterns: [""] };
    case "webhook":
      return { ...base, kind, target: "", failureMode: "failClosed" };
    case "openAIModeration":
      return { ...base, kind, model: "" };
    case "bedrockGuardrails":
      return {
        ...base,
        kind,
        guardrailIdentifier: "",
        guardrailVersion: "",
        region: "",
      };
    case "googleModelArmor":
      return { ...base, kind, templateId: "", projectId: "", location: "" };
    case "azureContentSafety":
      return {
        ...base,
        kind,
        endpoint: "",
        severityThreshold: "",
        analyzeApiVersion: "",
        blocklistNames: "",
        haltOnBlocklistHit: false,
        detectJailbreak: false,
        jailbreakApiVersion: "",
      };
  }
}

function validateDraft(draft: GuardrailDraft) {
  const guards = [...draft.request, ...draft.response];
  for (const guard of guards) {
    if (guard.kind === "unsupported") continue;
    if (guard.kind === "builtin" && guard.builtins.length === 0) {
      return "每个内置检测器防护至少需要选择一个检测项。";
    }
    if (
      guard.kind === "regex" &&
      guard.patterns.every((pattern) => !pattern.trim())
    ) {
      return "每个自定义正则防护至少需要一条正则表达式。";
    }
    if (guard.kind === "webhook" && !guard.target.trim())
      return "Webhook 防护需要填写目标地址。";
    if (
      guard.kind === "bedrockGuardrails" &&
      (!guard.guardrailIdentifier.trim() ||
        !guard.guardrailVersion.trim() ||
        !guard.region.trim())
    )
      return "Bedrock Guardrails 需要填写标识符、版本和区域。";
    if (
      guard.kind === "googleModelArmor" &&
      (!guard.templateId.trim() || !guard.projectId.trim())
    )
      return "Google Model Armor 需要填写模板 ID 和项目 ID。";
    if (guard.kind === "azureContentSafety" && !guard.endpoint.trim())
      return "Azure Content Safety 需要填写端点。";
    if (
      guard.kind === "azureContentSafety" &&
      guard.severityThreshold.trim() &&
      (!Number.isInteger(Number(guard.severityThreshold)) ||
        Number(guard.severityThreshold) < 0 ||
        Number(guard.severityThreshold) > 6)
    ) {
      return "Azure 严重级别阈值必须是 0 到 6 的整数。";
    }
    if (
      guard.rejectionStatus.trim() &&
      (!Number.isInteger(Number(guard.rejectionStatus)) ||
        Number(guard.rejectionStatus) < 100 ||
        Number(guard.rejectionStatus) > 599)
    ) {
      return "拒绝状态码必须是有效的 HTTP 状态码。";
    }
  }
  return null;
}

function valueRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function targetToHost(value: unknown) {
  const target = valueRecord(value);
  if (typeof target.host === "string") return target.host;
  if (typeof target.backend === "string") return target.backend;
  return "";
}

function commaList(value: string) {
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length ? items : undefined;
}

function guardKindLabel(kind: GuardDraft["kind"]) {
  if (kind === "unsupported") return "不支持的防护";
  return requestGuardKinds.find((item) => item.value === kind)?.label ?? kind;
}

function guardKindIcon(kind: GuardDraft["kind"]) {
  if (kind === "unsupported") return <Braces size={16} />;
  return (
    requestGuardKinds.find((item) => item.value === kind)?.icon ?? (
      <ShieldCheck size={16} />
    )
  );
}

function guardTypeHelp(phase: GuardPhase, help: SchemaHelp) {
  return help.definition(
    phase === "request" ? "RequestGuard" : "ResponseGuard",
    "选择要应用的防护集成或规则类型。",
  );
}

function guardDrawerIndex(
  value: string | null,
  phase: GuardPhase,
  guardCount: number,
) {
  if (!value) return null;
  const [valuePhase, rawIndex] = value.split(":");
  if (valuePhase !== phase || rawIndex === "new") return null;
  const index = Number(rawIndex);
  return Number.isInteger(index) && index >= 0 && index < guardCount
    ? index
    : null;
}

function guardSummary(guard: GuardDraft) {
  if (guard.kind === "unsupported")
    return "已保留原始防护 YAML。不支持的编辑请使用原始配置。";
  const rejection = guard.rejectionStatus.trim()
    ? ` 拒绝状态码 ${guard.rejectionStatus.trim()}。`
    : "";
  const actionLabel = guard.kind === "builtin" || guard.kind === "regex"
    ? (guard.action === "mask" ? "脱敏" : "拒绝")
    : "";
  switch (guard.kind) {
    case "builtin":
      return `${actionLabel} ${guard.builtins.length} 个内置检测器。${rejection}`;
    case "regex":
      return `${actionLabel} ${guard.patterns.filter((pattern) => pattern.trim()).length} 个正则表达式。${rejection}`;
    case "webhook":
      return guard.target.trim()
        ? `${guard.target.trim()} · ${guard.failureMode === "failOpen" ? "失败开放" : "失败关闭"}。${rejection}`
        : `未设置 Webhook 目标。${rejection}`;
    case "openAIModeration":
      return guard.model.trim()
        ? `模型 ${guard.model.trim()}。${rejection}`
        : `使用默认审核模型。${rejection}`;
    case "bedrockGuardrails":
      return (
        [guard.guardrailIdentifier, guard.guardrailVersion, guard.region]
          .filter(Boolean)
          .join(" · ") || "未设置 Bedrock 防护详情。"
      );
    case "googleModelArmor":
      return (
        [guard.templateId, guard.projectId, guard.location]
          .filter(Boolean)
          .join(" · ") || "未设置 Model Armor 详情。"
      );
    case "azureContentSafety":
      return guard.endpoint.trim()
        ? `${guard.endpoint.trim()}${guard.detectJailbreak ? " · 越狱检测" : ""}。${rejection}`
        : `未设置 Azure 端点。${rejection}`;
  }
}
