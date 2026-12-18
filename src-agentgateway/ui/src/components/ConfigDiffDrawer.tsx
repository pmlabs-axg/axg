import "../monacoWorkers";
import { DiffEditor } from "@monaco-editor/react";
import { FileText, Save } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { configureConfigYamlMonaco } from "../configMonaco";
import { cloneConfig } from "../config";
import {
  allowNextHybridFileWrite,
  useHybridFileWriteOverrideKeys,
  useRuntimeInfo,
} from "../hooks";
import { toYamlText } from "../policies/policyUtils";
import type { GatewayConfig } from "../types";
import { Drawer, Tooltip } from "./Primitives";

const hybridFileWriteMessage =
  "混合模式下文件配置为只读。请复制此差异并直接更新配置文件。";
const hybridFileWriteOverrideMessage =
  "覆盖已启用。点击可将此更改写入配置文件。";
const configDiffDarkTheme = "agentgateway-config-diff-dark";

function configureConfigDiffMonaco(
  monaco: typeof import("monaco-editor"),
) {
  configureConfigYamlMonaco(monaco);
  monaco.editor.defineTheme(configDiffDarkTheme, {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#061A35",
      "editorGutter.background": "#061A35",
      "editorLineNumber.foreground": "#557B99",
      "editorLineNumber.activeForeground": "#9EDFFF",
      "editor.lineHighlightBackground": "#14C9FF0A",
      "editor.lineHighlightBorder": "#14C9FF2E",
      "editorIndentGuide.background1": "#173E60",
      "editorIndentGuide.activeBackground1": "#2C739A",
      "editorOverviewRuler.border": "#285B7A",
      "diffEditor.border": "#285B7A",
      "diffEditor.diagonalFill": "#123654",
      "diffEditor.unchangedRegionBackground": "#092440",
      "diffEditor.unchangedRegionForeground": "#9EDFFF",
      "diffEditor.unchangedRegionShadow": "#02081466",
      "scrollbarSlider.background": "#14C9FF55",
      "scrollbarSlider.hoverBackground": "#14C9FF88",
      "scrollbarSlider.activeBackground": "#14C9FFAA",
    },
  });
}

export function ConfigSaveButton(props: {
  children: ReactNode;
  disabled?: boolean;
  allowHybridWrite?: boolean;
  hybridFileWriteMessage?: string;
  onClick: () => void;
}) {
  const runtime = useRuntimeInfo();
  const overrideKeysActive = useHybridFileWriteOverrideKeys();
  const fileWriteDisabled =
    runtime.data?.ui.configStoreMode === "hybrid" && !props.allowHybridWrite;
  const button = (
    <button
      className={`button primary${fileWriteDisabled ? " hybrid-write-disabled" : ""}${fileWriteDisabled && overrideKeysActive ? " hybrid-write-override" : ""}`}
      type="button"
      disabled={props.disabled}
      aria-disabled={fileWriteDisabled}
      onClick={(event) => {
        if (fileWriteDisabled) {
          if (!event.ctrlKey || !event.shiftKey) return;
          allowNextHybridFileWrite();
        }
        props.onClick();
      }}
    >
      {props.children}
    </button>
  );
  if (!fileWriteDisabled) return button;
  return (
    <Tooltip
      content={
        overrideKeysActive
          ? hybridFileWriteOverrideMessage
          : (props.hybridFileWriteMessage ?? hybridFileWriteMessage)
      }
    >
      {button}
    </Tooltip>
  );
}

const configTopLevelOrder = [
  "config",
  "binds",
  "frontendPolicies",
  "policies",
  "workloads",
  "services",
  "backends",
  "routeGroups",
  "gateways",
  "routes",
  "llm",
  "mcp",
  "ui",
];

export function ConfigDiffDrawer(props: {
  title: string;
  original: string;
  modified: string;
  saving?: boolean;
  allowHybridWrite?: boolean;
  onClose: () => void;
  onSave?: () => void;
}) {
  const modelId = useId();
  const modelPath = `inmemory://config-diff/${encodeURIComponent(props.title)}/${encodeURIComponent(modelId)}`;
  const saveButton = props.onSave ? (
    <ConfigSaveButton
      disabled={props.saving}
      allowHybridWrite={props.allowHybridWrite}
      onClick={props.onSave}
    >
      <Save size={16} />
      保存
    </ConfigSaveButton>
  ) : null;
  return (
    <Drawer
      className="gw-page"
      title={props.title}
      variant="nested"
      onClose={props.onClose}
      footer={
        <div className="button-row">
          <button className="button" type="button" onClick={props.onClose}>
            关闭
          </button>
          {saveButton}
        </div>
      }
    >
      <div className="editor-wrap config-diff-editor">
        <DiffEditor
          beforeMount={configureConfigDiffMonaco}
          language="yaml"
          original={props.original}
          modified={props.modified}
          originalModelPath={`${modelPath}/original.yaml`}
          modifiedModelPath={`${modelPath}/modified.yaml`}
          keepCurrentOriginalModel
          keepCurrentModifiedModel
          theme={
            document.documentElement.dataset.theme === "dark"
              ? configDiffDarkTheme
              : "light"
          }
          options={{
            automaticLayout: true,
            copyWithSyntaxHighlighting: false,
            fontSize: 13,
            minimap: { enabled: false },
            originalEditable: false,
            readOnly: true,
            renderSideBySide: true,
            hideUnchangedRegions: {
              enabled: true,
            },
            overviewRulerLanes: 0,
            scrollbar: {
              vertical: "hidden",
              verticalScrollbarSize: 0,
              alwaysConsumeMouseWheel: false,
            },
            scrollBeyondLastLine: false,
            wordWrap: "off",
          }}
        />
      </div>
    </Drawer>
  );
}

export function ConfigDiffSaveActions(props: {
  config?: GatewayConfig | null;
  resourceDiff?:
  | { original: unknown; modified: unknown }
  | (() => { original: unknown; modified: unknown });
  diffTitle: string;
  saveLabel: string;
  diffLabel?: string;
  cancelLabel?: string;
  saving?: boolean;
  saveDisabled?: boolean;
  hybridFileWriteMessage?: string;
  diffDisabled?: boolean;
  onCancel?: () => void;
  onSave: () => void;
  beforeDiff?: () => boolean;
  applyDiff: (config: GatewayConfig) => void;
}) {
  const [diff, setDiff] = useState<{
    original: string;
    modified: string;
  } | null>(null);

  function viewDiff() {
    if (
      (!props.config && !props.resourceDiff) ||
      props.diffDisabled ||
      props.saveDisabled
    )
      return;
    if (props.beforeDiff && !props.beforeDiff()) return;
    if (props.resourceDiff) {
      const resourceDiff =
        typeof props.resourceDiff === "function"
          ? props.resourceDiff()
          : props.resourceDiff;
      setDiff({
        original: toYamlText(resourceDiff.original),
        modified: toYamlText(resourceDiff.modified),
      });
      return;
    }
    if (!props.config) return;
    const modified = cloneConfig(props.config);
    props.applyDiff(modified);
    setDiff(configDiffText(props.config, modified));
  }

  const diffLabel = props.diffLabel ?? "查看差异";
  const cancelLabel = props.cancelLabel ?? "取消";

  const diffButton = (
    <button
      className="button"
      type="button"
      disabled={
        props.saving ||
        (!props.config && !props.resourceDiff) ||
        props.diffDisabled ||
        props.saveDisabled
      }
      onClick={viewDiff}
    >
      <FileText size={16} />
      {diffLabel}
    </button>
  );

  return (
    <>
      <div className="button-row">
        {props.onCancel ? (
          <button className="button" type="button" onClick={props.onCancel}>
            {cancelLabel}
          </button>
        ) : null}
        {props.diffDisabled ? (
          <Tooltip content="无差异">{diffButton}</Tooltip>
        ) : (
          diffButton
        )}
        <ConfigSaveButton
          disabled={props.saving || props.saveDisabled}
          allowHybridWrite={Boolean(props.resourceDiff)}
          hybridFileWriteMessage={props.hybridFileWriteMessage}
          onClick={props.onSave}
        >
          <Save size={16} />
          {props.saveLabel}
        </ConfigSaveButton>
      </div>
      {diff ? (
        <ConfigDiffDrawer
          title={props.diffTitle}
          original={diff.original}
          modified={diff.modified}
          saving={props.saving}
          allowHybridWrite={Boolean(props.resourceDiff)}
          onClose={() => setDiff(null)}
          onSave={() => {
            setDiff(null);
            props.onSave();
          }}
        />
      ) : null}
    </>
  );
}

export function configDiffText(
  original: GatewayConfig,
  modified: GatewayConfig,
) {
  return {
    original: toYamlText(original),
    modified: toYamlText(orderConfigForDiff(original, modified)),
  };
}

function orderConfigForDiff(original: GatewayConfig, modified: GatewayConfig) {
  const remaining = new Set(Object.keys(modified));
  const ordered: Record<string, unknown> = {};

  function add(key: string) {
    if (!remaining.has(key)) return;
    ordered[key] = (modified as Record<string, unknown>)[key];
    remaining.delete(key);
  }

  for (const key of Object.keys(original)) {
    add(key);
    if (key === "binds") {
      add("gateways");
      add("routes");
    }
  }
  for (const key of configTopLevelOrder) add(key);
  for (const key of Object.keys(modified)) add(key);

  return ordered as GatewayConfig;
}
