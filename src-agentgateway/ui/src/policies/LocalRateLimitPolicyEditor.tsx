import { useState } from "react";
import type { SchemaHelp } from "../schemaHelp";
import { EnumSelector } from "../components/EnumSelector";
import { UnsupportedYamlFallback } from "../components/EditorContracts";
import { Field, FieldGroup } from "../components/Primitives";
import type { LocalRateLimitConfig, LocalRateLimitDraft } from "./types";
import type { RateLimitSpec } from "../gateway-config";
import { ResultingYaml } from "./ResultingYaml";

export function LocalRateLimitPolicyEditor(props: {
  formId?: string;
  localRateLimit: LocalRateLimitConfig | null | undefined;
  help: SchemaHelp;
  saving: boolean;
  onSave: (rateLimit: LocalRateLimitDraft) => void;
}) {
  const first = Array.isArray(props.localRateLimit)
    ? props.localRateLimit[0]
    : undefined;
  const [type, setType] = useState(first?.type ?? "requests");
  const [maxTokens, setMaxTokens] = useState(String(first?.maxTokens ?? 100));
  const [tokensPerFill, setTokensPerFill] = useState(
    String(first?.tokensPerFill ?? 100),
  );
  const [fillInterval, setFillInterval] = useState(
    first?.fillInterval ?? "60s",
  );
  const preview = [
    {
      type,
      fillInterval,
      maxTokens: Number(maxTokens),
      tokensPerFill: Number(tokensPerFill),
    },
  ] as LocalRateLimitDraft;

  if (props.localRateLimit && !Array.isArray(props.localRateLimit)) {
    return (
      <UnsupportedYamlFallback
        title="不支持的限流形态"
        value={props.localRateLimit}
        schema={props.help.node(["$defs", "LocalRateLimit"])}
        help={props.help}
      >
        此策略使用了条件限流条目。可视化编辑器目前仅支持简单限流。
      </UnsupportedYamlFallback>
    );
  }

  return (
    <form
      id={props.formId}
      className="policy-editor-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (!fillInterval.trim()) return;
        props.onSave(preview);
      }}
    >
      <div className="form-grid">
        <FieldGroup
          label="限流类型"
          tooltip={props.help.field<RateLimitSpec>("RateLimitSpec", "type")}
        >
          <EnumSelector
            ariaLabel="限流类型"
            value={type}
            options={[
              {
                value: "requests",
                label: "请求数",
                description: "按请求次数限流。",
              },
              {
                value: "tokens",
                label: "令牌数",
                description: "按令牌数量限流。",
              },
            ]}
            schema={props.help.node([
              "$defs",
              "RateLimitSpec",
              "properties",
              "type",
            ])}
            onChange={setType}
          />
        </FieldGroup>
        <Field
          label="填充间隔"
          tooltip={props.help.field<RateLimitSpec>(
            "RateLimitSpec",
            "fillInterval",
          )}
        >
          <input
            value={fillInterval}
            onChange={(event) => setFillInterval(event.target.value)}
            placeholder="60s"
          />
        </Field>
        <Field
          label="最大令牌数"
          tooltip={props.help.field<RateLimitSpec>(
            "RateLimitSpec",
            "maxTokens",
          )}
        >
          <input
            type="number"
            value={maxTokens}
            onChange={(event) => setMaxTokens(event.target.value)}
          />
        </Field>
        <Field
          label="每次填充令牌数"
          tooltip={props.help.field<RateLimitSpec>(
            "RateLimitSpec",
            "tokensPerFill",
          )}
        >
          <input
            type="number"
            value={tokensPerFill}
            onChange={(event) => setTokensPerFill(event.target.value)}
          />
        </Field>
      </div>
      <ResultingYaml value={preview} />
    </form>
  );
}
