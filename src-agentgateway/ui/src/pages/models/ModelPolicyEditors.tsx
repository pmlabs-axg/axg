import { MiniMonacoEditor } from "../../components/MiniMonacoEditor";
import { Field, FieldGroup } from "../../components/Primitives";
import { ListEditor } from "../../policies/ListEditor";
import { KeyValueEditor } from "../../policies/PolicyFormControls";
import type { SchemaHelp } from "../../schemaHelp";
import type { LlmModel } from "../../types";
import type {
  HeaderModifier,
  LocalEviction,
  LocalHealthPolicy,
  PromptCachingConfig,
} from "../../gateway-config";

export function HealthPolicyEditor(props: {
  health: LlmModel["health"] | null | undefined;
  help: SchemaHelp;
  onChange: (value: LlmModel["health"] | null) => void;
}) {
  const health = props.health ?? {};
  const eviction = health.eviction ?? {};

  function patchHealth(value: Partial<NonNullable<LlmModel["health"]>>) {
    props.onChange({ ...health, ...value });
  }

  function patchEviction(
    value: Partial<NonNullable<NonNullable<LlmModel["health"]>["eviction"]>>,
  ) {
    patchHealth({ eviction: { ...eviction, ...value } });
  }

  return (
    <div className="policy-editor-stack compact">
      <FieldGroup
        label="Unhealthy expression"
        tooltip={props.help.field<LocalHealthPolicy>(
          "LocalHealthPolicy",
          "unhealthyExpression",
        )}
        hint="Leave empty to use default 5xx and connection failure handling."
      >
        <MiniMonacoEditor
          language="cel"
          value={health.unhealthyExpression ?? ""}
          onChange={(value) =>
            patchHealth({ unhealthyExpression: value || null })
          }
          placeholder="response.status >= 500"
        />
      </FieldGroup>
      <div className="form-grid">
        <Field
          label="Eviction duration"
          tooltip={props.help.field<LocalEviction>("LocalEviction", "duration")}
        >
          <input
            value={eviction.duration ?? ""}
            onChange={(event) =>
              patchEviction({ duration: event.target.value || null })
            }
            placeholder="30s"
          />
        </Field>
        <Field
          label="Consecutive failures"
          tooltip={props.help.field<LocalEviction>(
            "LocalEviction",
            "consecutiveFailures",
          )}
        >
          <input
            type="number"
            min="1"
            value={eviction.consecutiveFailures ?? ""}
            onChange={(event) =>
              patchEviction({
                consecutiveFailures: optionalNumber(event.target.value),
              })
            }
            placeholder="3"
          />
        </Field>
        <Field
          label="Health threshold"
          tooltip={props.help.field<LocalEviction>(
            "LocalEviction",
            "healthThreshold",
          )}
        >
          <input
            type="number"
            value={eviction.healthThreshold ?? ""}
            onChange={(event) =>
              patchEviction({
                healthThreshold: optionalNumber(event.target.value),
              })
            }
            placeholder="0.5"
          />
        </Field>
        <Field
          label="Restore health"
          tooltip={props.help.field<LocalEviction>(
            "LocalEviction",
            "restoreHealth",
          )}
        >
          <input
            type="number"
            value={eviction.restoreHealth ?? ""}
            onChange={(event) =>
              patchEviction({
                restoreHealth: optionalNumber(event.target.value),
              })
            }
            placeholder="1"
          />
        </Field>
      </div>
    </div>
  );
}

export function YamlMappingEditor(props: {
  label: string;
  tooltip?: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <FieldGroup label={props.label} tooltip={props.tooltip}>
      <MiniMonacoEditor
        language="yaml"
        value={props.value}
        onChange={props.onChange}
        placeholder={props.placeholder}
      />
    </FieldGroup>
  );
}

export function HeaderModifierEditor(props: {
  value:
  | LlmModel["requestHeaders"]
  | LlmModel["responseHeaders"]
  | null
  | undefined;
  help: SchemaHelp;
  onChange: (value: LlmModel["requestHeaders"] | null) => void;
}) {
  const value = props.value ?? {};
  return (
    <div className="policy-editor-stack compact">
      <KeyValueEditor
        label="Add headers"
        tooltip={props.help.field<HeaderModifier>("HeaderModifier", "add")}
        values={value.add ?? {}}
        keyPlaceholder="x-header"
        valuePlaceholder="value"
        onChange={(add) => props.onChange({ ...value, add })}
      />
      <KeyValueEditor
        label="Set headers"
        tooltip={props.help.field<HeaderModifier>("HeaderModifier", "set")}
        values={value.set ?? {}}
        keyPlaceholder="x-header"
        valuePlaceholder="value"
        onChange={(set) => props.onChange({ ...value, set })}
      />
      <ListEditor
        label="Remove headers"
        tooltip={props.help.field<HeaderModifier>("HeaderModifier", "remove")}
        values={value.remove ?? []}
        placeholder="x-header"
        onChange={(remove) => props.onChange({ ...value, remove })}
      />
    </div>
  );
}

export function PromptCachingEditor(props: {
  value: LlmModel["promptCaching"] | null | undefined;
  help: SchemaHelp;
  onChange: (value: LlmModel["promptCaching"] | null) => void;
}) {
  const value = props.value ?? {};

  function patch(next: Partial<NonNullable<LlmModel["promptCaching"]>>) {
    props.onChange({ ...value, ...next });
  }

  return (
    <div className="policy-editor-stack compact">
      <div className="form-grid">
        <label className="config-option-row">
          <input
            type="checkbox"
            checked={Boolean(value.cacheSystem)}
            onChange={(event) =>
              patch({ cacheSystem: event.target.checked || undefined })
            }
          />
          <span>
            <strong>System prompt</strong>
            <small>
              {props.help.field<PromptCachingConfig>(
                "PromptCachingConfig",
                "cacheSystem",
              )}
            </small>
          </span>
        </label>
        <label className="config-option-row">
          <input
            type="checkbox"
            checked={Boolean(value.cacheMessages)}
            onChange={(event) =>
              patch({ cacheMessages: event.target.checked || undefined })
            }
          />
          <span>
            <strong>Messages</strong>
            <small>
              {props.help.field<PromptCachingConfig>(
                "PromptCachingConfig",
                "cacheMessages",
              )}
            </small>
          </span>
        </label>
        <label className="config-option-row">
          <input
            type="checkbox"
            checked={Boolean(value.cacheTools)}
            onChange={(event) =>
              patch({ cacheTools: event.target.checked || undefined })
            }
          />
          <span>
            <strong>Tools</strong>
            <small>
              {props.help.field<PromptCachingConfig>(
                "PromptCachingConfig",
                "cacheTools",
              )}
            </small>
          </span>
        </label>
      </div>
      <div className="form-grid">
        <Field
          label="Minimum tokens"
          tooltip={props.help.field<PromptCachingConfig>(
            "PromptCachingConfig",
            "minTokens",
          )}
        >
          <input
            type="number"
            value={value.minTokens ?? ""}
            onChange={(event) =>
              patch({ minTokens: optionalNumber(event.target.value) })
            }
            placeholder="1024"
          />
        </Field>
        <Field
          label="Message offset"
          tooltip={props.help.field<PromptCachingConfig>(
            "PromptCachingConfig",
            "cacheMessageOffset",
          )}
        >
          <input
            type="number"
            value={value.cacheMessageOffset ?? ""}
            onChange={(event) =>
              patch({
                cacheMessageOffset:
                  optionalNumber(event.target.value) ?? undefined,
              })
            }
            placeholder="0"
          />
        </Field>
      </div>
    </div>
  );
}

export function healthSummary(health: LlmModel["health"] | null | undefined) {
  if (!health) return "未配置健康检查策略";
  const parts = [
    health.unhealthyExpression ? "自定义表达式" : null,
    health.eviction?.duration ? `驱逐 ${health.eviction.duration}` : null,
    health.eviction?.consecutiveFailures
      ? `${health.eviction.consecutiveFailures} 次失败`
      : null,
  ].filter(Boolean);
  return parts.join("，") || "已配置默认不健康检测";
}

export function headerModifierSummary(
  value:
    | LlmModel["requestHeaders"]
    | LlmModel["responseHeaders"]
    | null
    | undefined,
  label: "request" | "response",
) {
  const count =
    Object.keys(value?.add ?? {}).length +
    Object.keys(value?.set ?? {}).length +
    (value?.remove?.length ?? 0);
  const side = label === "request" ? "请求" : "响应";
  if (count === 0) return `未配置${side}头变更`;
  return `已配置 ${count} 项${side}头变更`;
}

export function promptCachingSummary(
  value: LlmModel["promptCaching"] | null | undefined,
) {
  if (!value) return "未配置提示词缓存";
  const scopes = [
    value.cacheSystem ? "system" : null,
    value.cacheMessages ? "messages" : null,
    value.cacheTools ? "tools" : null,
  ].filter(Boolean);
  return scopes.length
    ? `缓存 ${scopes.join("、")}`
    : "已配置提示词缓存";
}

function optionalNumber(value: string) {
  return value === "" ? null : Number(value);
}
