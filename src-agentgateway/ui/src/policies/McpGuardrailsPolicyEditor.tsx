import { useState } from "react";
import { Plus, Server, Trash2 } from "lucide-react";
import type { SchemaHelp } from "../schemaHelp";
import { EnumSelector } from "../components/EnumSelector";
import {
  EmptyState,
  Field,
  FieldGroup,
  StatusBanner,
} from "../components/Primitives";
import { KeyValueEditor } from "./PolicyFormControls";
import { ResultingYaml } from "./ResultingYaml";
import { cleanEmpty } from "./policyUtils";
import type { McpGuardrailsDraft } from "./types";
import type { Processor } from "../gateway-config";

type Phase = "off" | "request" | "response" | "full";
type FailureMode = "failOpen" | "failClosed";

type ProcessorDraft = {
  host: string;
  failureMode: FailureMode;
  methods: Record<string, Phase>;
  metadata: Record<string, string>;
};

const phaseOptions = [
  {
    value: "off",
    label: "关闭",
    description: "不对匹配方法运行此处理器。",
  },
  {
    value: "request",
    label: "请求",
    description: "在转发 MCP 请求前运行。",
  },
  {
    value: "response",
    label: "响应",
    description: "在 MCP 响应可用后运行。",
  },
  {
    value: "full",
    label: "完整",
    description: "同时使用请求与响应上下文运行。",
  },
];

const failureOptions = [
  {
    value: "failClosed",
    label: "失败关闭",
    description: "处理器不可用时拒绝请求。",
  },
  {
    value: "failOpen",
    label: "失败开放",
    description: "处理器不可用时放行流量。",
  },
];

export function McpGuardrailsPolicyEditor(props: {
  formId?: string;
  guardrails: McpGuardrailsDraft | null | undefined;
  help: SchemaHelp;
  saving: boolean;
  onSave: (guardrails: McpGuardrailsDraft) => void;
}) {
  const [processors, setProcessors] = useState<ProcessorDraft[]>(() =>
    initialProcessors(props.guardrails),
  );
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const preview = buildGuardrails(processors);

  function addProcessor() {
    setProcessors((current) => [...current, newProcessor()]);
    setError(null);
  }

  function updateProcessor(index: number, patch: Partial<ProcessorDraft>) {
    setProcessors((current) =>
      current.map((processor, processorIndex) =>
        processorIndex === index ? { ...processor, ...patch } : processor,
      ),
    );
    setErrors((current) => {
      if (!current[index]) return current;
      const next = { ...current };
      delete next[index];
      return next;
    });
    setError(null);
  }

  function removeProcessor(index: number) {
    setProcessors((current) =>
      current.filter((_, processorIndex) => processorIndex !== index),
    );
    setErrors({});
    setError(null);
  }

  function save() {
    const nextErrors: Record<number, string> = {};
    if (!processors.length)
      nextErrors[0] = "至少需要一个处理器。";
    processors.forEach((processor, index) => {
      if (!processor.host.trim())
        nextErrors[index] = "处理器主机为必填。";
      if (!Object.keys(processor.methods).length)
        nextErrors[index] = "至少添加一个 MCP 方法匹配。";
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setError("请先修正标红的处理器再保存。");
      return;
    }
    setError(null);
    props.onSave(buildGuardrails(processors));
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
      <div className="authz-rule-toolbar">
        <div>
          <strong>
            {processors.length} 个处理器
          </strong>
          <small>
            处理器按顺序运行；首次拒绝会停止请求。
          </small>
        </div>
        <button className="button" type="button" onClick={addProcessor}>
          <Plus size={16} />
          添加处理器
        </button>
      </div>

      {processors.length === 0 ? (
        <EmptyState
          title="暂无 MCP 护栏处理器"
          description="添加远程策略处理器以检查 MCP 请求与响应。"
          action={
            <button
              className="button primary"
              type="button"
              onClick={addProcessor}
            >
              <Plus size={16} />
              添加处理器
            </button>
          }
        />
      ) : (
        <div className="mcp-processor-list">
          {processors.map((processor, index) => (
            <section
              className={
                errors[index]
                  ? "mcp-processor-card invalid"
                  : "mcp-processor-card"
              }
              key={index}
            >
              <div className="mcp-processor-header">
                <span className="policy-form-section-icon compact">
                  <Server size={16} />
                </span>
                <div className="mcp-processor-title">
                  <strong>处理器 {index + 1}</strong>
                  <code>{processor.host || "未配置主机"}</code>
                </div>
                <span
                  className={
                    processor.failureMode === "failOpen"
                      ? "badge warn"
                      : "badge"
                  }
                >
                  {processor.failureMode === "failOpen"
                    ? "失败开放"
                    : "失败关闭"}
                </span>
                <button
                  className="table-action danger"
                  type="button"
                  onClick={() => removeProcessor(index)}
                >
                  <Trash2 size={14} />
                  删除
                </button>
              </div>

              <div className="mcp-processor-controls">
                <Field
                  label="主机"
                  tooltip={props.help.field<Processor>("Processor", "host")}
                >
                  <input
                    value={processor.host}
                    onChange={(event) =>
                      updateProcessor(index, { host: event.target.value })
                    }
                    placeholder="guardrails.example.com:9000"
                  />
                </Field>
                <FieldGroup
                  label="失败模式"
                  tooltip={props.help.field<Processor>(
                    "Processor",
                    "failureMode",
                  )}
                >
                  <EnumSelector
                    ariaLabel={`处理器 ${index + 1} 失败模式`}
                    value={processor.failureMode}
                    options={failureOptions}
                    onChange={(value) =>
                      updateProcessor(index, {
                        failureMode: value as FailureMode,
                      })
                    }
                  />
                </FieldGroup>
              </div>

              <MethodPhaseEditor
                methods={processor.methods}
                help={props.help}
                onChange={(methods) => updateProcessor(index, { methods })}
              />

              <KeyValueEditor
                label="元数据"
                tooltip={props.help.field<Processor>("Processor", "metadata")}
                values={processor.metadata}
                keyPlaceholder="metadata key"
                valuePlaceholder="CEL expression"
                valueKind="cel"
                onChange={(metadata) => updateProcessor(index, { metadata })}
              />

              {errors[index] ? (
                <small className="field-error">{errors[index]}</small>
              ) : null}
            </section>
          ))}
        </div>
      )}

      <ResultingYaml value={preview} />
      {error ? (
        <StatusBanner state="bad" title="MCP 护栏策略无效">
          {error}
        </StatusBanner>
      ) : null}
    </form>
  );
}

function MethodPhaseEditor(props: {
  methods: Record<string, Phase>;
  help: SchemaHelp;
  onChange: (methods: Record<string, Phase>) => void;
}) {
  const [method, setMethod] = useState("");
  const [phase, setPhase] = useState<Phase>("request");
  const entries = Object.entries(props.methods);

  function add() {
    const key = method.trim();
    if (!key) return;
    props.onChange({ ...props.methods, [key]: phase });
    setMethod("");
  }

  return (
    <FieldGroup
      label="方法阶段"
      tooltip={props.help.field<Processor>("Processor", "methods")}
    >
      <div className="mcp-method-editor">
        {entries.length ? (
          <div className="mcp-method-list">
            {entries.map(([key, value]) => (
              <div className="mcp-method-row" key={key}>
                <code>{key}</code>
                <span className={`badge mcp-phase ${value}`}>
                  {phaseLabel(value)}
                </span>
                <button
                  className="table-action danger"
                  type="button"
                  onClick={() => {
                    const next = { ...props.methods };
                    delete next[key];
                    props.onChange(next);
                  }}
                >
                  移除
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-inline">暂未配置 MCP 方法。</div>
        )}
        <div className="mcp-method-add-row">
          <input
            value={method}
            onChange={(event) => setMethod(event.target.value)}
            placeholder="tools/call, prompts/*, or *"
          />
          <EnumSelector
            ariaLabel="阶段"
            value={phase}
            options={phaseOptions}
            onChange={(value) => setPhase(value as Phase)}
          />
          <button className="button" type="button" onClick={add}>
            添加
          </button>
        </div>
      </div>
    </FieldGroup>
  );
}

function initialProcessors(
  guardrails: McpGuardrailsDraft | null | undefined,
): ProcessorDraft[] {
  const processors = Array.isArray(guardrails?.processors)
    ? guardrails.processors
    : [];
  return processors.map((processor: unknown) => {
    const record = isRecord(processor) ? processor : {};
    return {
      host: typeof record.host === "string" ? record.host : "",
      failureMode:
        record.failureMode === "failOpen" ? "failOpen" : "failClosed",
      methods: phaseMap(record.methods),
      metadata: stringMap(record.metadata),
      requestHeaders: "",
    };
  });
}

function newProcessor(): ProcessorDraft {
  return {
    host: "",
    failureMode: "failClosed",
    methods: { "tools/call": "request" },
    metadata: {},
  };
}

function buildGuardrails(processors: ProcessorDraft[]): McpGuardrailsDraft {
  return {
    processors: processors.map((processor) =>
      cleanEmpty({
        kind: "remote",
        host: processor.host.trim(),
        failureMode: processor.failureMode,
        methods: processor.methods,
        metadata: Object.keys(processor.metadata).length
          ? processor.metadata
          : undefined,
      }),
    ),
  } as McpGuardrailsDraft;
}

function phaseMap(value: unknown): Record<string, Phase> {
  if (!isRecord(value)) return {};
  const next: Record<string, Phase> = {};
  Object.entries(value).forEach(([key, phase]) => {
    if (
      phase === "off" ||
      phase === "request" ||
      phase === "response" ||
      phase === "full"
    )
      next[key] = phase;
  });
  return next;
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const next: Record<string, string> = {};
  Object.entries(value).forEach(([key, item]) => {
    if (typeof item === "string") next[key] = item;
  });
  return next;
}

function phaseLabel(value: Phase) {
  return phaseOptions.find((option) => option.value === value)?.label ?? value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
