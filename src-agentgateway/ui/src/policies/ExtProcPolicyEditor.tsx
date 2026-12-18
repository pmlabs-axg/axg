import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import {
  EnumSelector,
  type EnumSelectorOption,
} from "../components/EnumSelector";
import { UnsupportedYamlFallback } from "../components/EditorContracts";
import { MiniMonacoEditor } from "../components/MiniMonacoEditor";
import { FieldGroup } from "../components/Primitives";
import {
  hasUnsupportedTarget,
  KeyValueEditor,
  TargetEditor,
  targetFrom,
  unsupportedTargetLabel,
} from "./PolicyFormControls";
import { PolicySection } from "./PolicyLayout";
import { ResultingYaml } from "./ResultingYaml";
import { cleanEmpty, parseYamlText, toYamlMappingText } from "./policyUtils";
import type { SchemaHelp } from "../schemaHelp";
import type { ExtProcDraft } from "./types";
import type { ExtProc, ProcessingOptions } from "../gateway-config";

type BodyMode = "none" | "buffered" | "bufferedPartial" | "fullDuplexStreamed";
type SendMode = "send" | "skip";

const bodyModes: Array<EnumSelectorOption<BodyMode>> = [
  {
    value: "fullDuplexStreamed",
    label: "全双工流式",
    description: "将完整请求/响应体流式发送给外部处理器。",
  },
  {
    value: "buffered",
    label: "缓冲",
    description: "先缓冲完整请求体再发送给处理器。",
  },
  {
    value: "bufferedPartial",
    label: "部分缓冲",
    description: "发送有界缓冲请求体，并允许截断。",
  },
  {
    value: "none",
    label: "无",
    description: "不向处理器发送请求体。",
  },
];

const sendModes: Array<EnumSelectorOption<SendMode>> = [
  {
    value: "send",
    label: "发送",
    description: "将此阶段发送给外部处理器。",
  },
  {
    value: "skip",
    label: "跳过",
    description: "不将此阶段发送给外部处理器。",
  },
];

export function ExtProcPolicyEditor(props: {
  formId?: string;
  extProc: ExtProcDraft | null | undefined;
  help: SchemaHelp;
  saving: boolean;
  onSave: (value: ExtProcDraft) => void;
}) {
  const unsupportedTarget = hasUnsupportedTarget(props.extProc);
  const [target, setTarget] = useState(() => targetFrom(props.extProc));
  const [failureMode, setFailureMode] = useState<"failClosed" | "failOpen">(
    props.extProc?.failureMode ?? "failClosed",
  );
  const options = props.extProc?.processingOptions ?? {};
  const [requestBodyMode, setRequestBodyMode] = useState<BodyMode>(
    options.requestBodyMode ?? "fullDuplexStreamed",
  );
  const [responseBodyMode, setResponseBodyMode] = useState<BodyMode>(
    options.responseBodyMode ?? "fullDuplexStreamed",
  );
  const [requestHeaderMode, setRequestHeaderMode] = useState<SendMode>(
    options.requestHeaderMode ?? "send",
  );
  const [responseHeaderMode, setResponseHeaderMode] = useState<SendMode>(
    options.responseHeaderMode ?? "send",
  );
  const [requestTrailerMode, setRequestTrailerMode] = useState<SendMode>(
    options.requestTrailerMode ?? "send",
  );
  const [responseTrailerMode, setResponseTrailerMode] = useState<SendMode>(
    options.responseTrailerMode ?? "send",
  );
  const [allowModeOverride, setAllowModeOverride] = useState(
    Boolean(options.allowModeOverride),
  );
  const [requestAttributes, setRequestAttributes] = useState(
    props.extProc?.requestAttributes ?? {},
  );
  const [responseAttributes, setResponseAttributes] = useState(
    props.extProc?.responseAttributes ?? {},
  );
  const [metadataText, setMetadataText] = useState(
    toYamlMappingText(props.extProc?.metadataContext),
  );
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const preview = buildExtProc();

  if (unsupportedTarget) {
    return (
      <UnsupportedYamlFallback
        title="不支持的目标类型"
        value={props.extProc ?? {}}
        schema={props.help.node(["$defs", "ExtProc"])}
        help={props.help}
      >
        此策略使用了 {unsupportedTargetLabel(props.extProc)}{" "}
        目标。可视化编辑器目前仅支持主机目标。
      </UnsupportedYamlFallback>
    );
  }

  function buildExtProc() {
    let metadataContext: unknown;
    try {
      metadataContext = metadataText.trim()
        ? parseYamlText(metadataText)
        : undefined;
    } catch {
      metadataContext = undefined;
    }
    return cleanEmpty({
      ...target,
      failureMode,
      processingOptions: {
        requestBodyMode,
        responseBodyMode,
        requestHeaderMode,
        responseHeaderMode,
        requestTrailerMode,
        responseTrailerMode,
        allowModeOverride: allowModeOverride ? true : undefined,
      },
      requestAttributes,
      responseAttributes,
      metadataContext,
    }) as ExtProcDraft;
  }

  function save() {
    try {
      if (metadataText.trim()) parseYamlText(metadataText);
      setMetadataError(null);
      props.onSave(buildExtProc());
    } catch (err) {
      setMetadataError(
        err instanceof Error ? err.message : "元数据 YAML 无效",
      );
    }
  }

  return (
    <form
      id={props.formId}
      className="policy-editor-stack"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <TargetEditor
        value={target}
        tooltip={props.help.field<ExtProc>("ExtProc", "host")}
        onChange={setTarget}
      />
      <PolicySection
        icon={<SlidersHorizontal size={17} />}
        title="处理行为"
        description="选择失败行为，以及发送哪些请求/响应阶段。"
      >
        <FieldGroup
          label="失败模式"
          tooltip={props.help.field<ExtProc>("ExtProc", "failureMode")}
        >
          <EnumSelector
            ariaLabel="失败模式"
            value={failureMode}
            options={[
              { value: "failClosed", label: "失败关闭" },
              { value: "failOpen", label: "失败开放" },
            ]}
            schema={props.help.node(["$defs", "FailureMode5"])}
            onChange={setFailureMode}
          />
        </FieldGroup>
        <div className="form-grid">
          <ModeSelect
            label="请求体"
            tooltip={props.help.field<ProcessingOptions>(
              "ProcessingOptions",
              "requestBodyMode",
            )}
            value={requestBodyMode}
            options={bodyModes}
            onChange={setRequestBodyMode}
          />
          <ModeSelect
            label="响应体"
            tooltip={props.help.field<ProcessingOptions>(
              "ProcessingOptions",
              "responseBodyMode",
            )}
            value={responseBodyMode}
            options={bodyModes}
            onChange={setResponseBodyMode}
          />
          <ModeSelect
            label="请求头"
            tooltip={props.help.field<ProcessingOptions>(
              "ProcessingOptions",
              "requestHeaderMode",
            )}
            value={requestHeaderMode}
            options={sendModes}
            onChange={setRequestHeaderMode}
          />
          <ModeSelect
            label="响应头"
            tooltip={props.help.field<ProcessingOptions>(
              "ProcessingOptions",
              "responseHeaderMode",
            )}
            value={responseHeaderMode}
            options={sendModes}
            onChange={setResponseHeaderMode}
          />
          <ModeSelect
            label="请求 trailer"
            tooltip={props.help.field<ProcessingOptions>(
              "ProcessingOptions",
              "requestTrailerMode",
            )}
            value={requestTrailerMode}
            options={sendModes}
            onChange={setRequestTrailerMode}
          />
          <ModeSelect
            label="响应 trailer"
            tooltip={props.help.field<ProcessingOptions>(
              "ProcessingOptions",
              "responseTrailerMode",
            )}
            value={responseTrailerMode}
            options={sendModes}
            onChange={setResponseTrailerMode}
          />
        </div>
        <label className="config-option-row">
          <input
            type="checkbox"
            checked={allowModeOverride}
            onChange={(event) => setAllowModeOverride(event.target.checked)}
          />
          <span>
            <strong>允许模式覆盖</strong>
            <small>
              {props.help.field<ProcessingOptions>(
                "ProcessingOptions",
                "allowModeOverride",
              )}
            </small>
          </span>
        </label>
      </PolicySection>
      <PolicySection
        icon={<SlidersHorizontal size={17} />}
        title="属性"
        description="作为属性发送给处理器的 CEL 表达式。"
      >
        <KeyValueEditor
          label="请求属性"
          tooltip={props.help.field<ExtProc>("ExtProc", "requestAttributes")}
          values={requestAttributes}
          keyPlaceholder="key"
          valuePlaceholder="CEL expression"
          valueKind="cel"
          onChange={setRequestAttributes}
        />
        <KeyValueEditor
          label="响应属性"
          tooltip={props.help.field<ExtProc>("ExtProc", "responseAttributes")}
          values={responseAttributes}
          keyPlaceholder="key"
          valuePlaceholder="CEL expression"
          valueKind="cel"
          onChange={setResponseAttributes}
        />
        <FieldGroup
          label="元数据上下文 YAML"
          tooltip={props.help.field<ExtProc>("ExtProc", "metadataContext")}
          className={metadataError ? "invalid" : undefined}
          hint={metadataError ?? undefined}
        >
          <MiniMonacoEditor
            language="yaml"
            value={metadataText}
            onChange={setMetadataText}
            placeholder={"namespace:\n  key: CEL expression"}
          />
        </FieldGroup>
      </PolicySection>
      <ResultingYaml value={preview} />
    </form>
  );
}

function ModeSelect<T extends string>(props: {
  label: string;
  tooltip?: string;
  value: T;
  options: Array<EnumSelectorOption<T>>;
  onChange: (value: T) => void;
}) {
  return (
    <FieldGroup label={props.label} tooltip={props.tooltip}>
      <EnumSelector
        ariaLabel={props.label}
        value={props.value}
        options={props.options}
        onChange={props.onChange}
      />
    </FieldGroup>
  );
}
