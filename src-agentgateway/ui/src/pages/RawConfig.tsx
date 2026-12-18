import { useNavigate } from "@tanstack/react-router";
import {
  Clipboard,
  Download,
  FileText,
  Save,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { validateGatewayConfig } from "../configValidation";
import {
  ConfigDiffDrawer,
  ConfigSaveButton,
} from "../components/ConfigDiffDrawer";
import {
  ConfirmDialog,
  PageHeader,
  Panel,
  JsonBlock,
  StatusBanner,
  Tooltip,
} from "../components/Primitives";
import {
  useConfigDumpMode,
  useDeleteConfigResource,
  useRawGatewayConfig,
  useHybridFileWriteOverrideKeys,
  useConfigResources,
  useRuntimeInfo,
  useUpdateConfig,
} from "../hooks";
import { parseYamlText, toYamlText } from "../policies/policyUtils";
import { maskKey } from "../credentialDisplay";
import type { ConfigResource } from "../api/configResourcesApi";
import type { GatewayConfig } from "../types";

const LazyRawConfigEditor = lazy(() =>
  import("../components/RawConfigEditor").then((module) => ({
    default: module.RawConfigEditor,
  })),
);

export function RawConfigPage() {
  const mode = useConfigDumpMode();
  const navigate = useNavigate();

  useEffect(() => {
    if (mode.data?.mode === "dump") void navigate({ to: "/" });
  }, [mode.data?.mode, navigate]);

  if (mode.isLoading) {
    return (
      <div className="gw-page raw-config-page container mx-auto py-8 px-4">
        <div className="page-stack">
          <StatusBanner state="loading" title="正在检测配置模式" />
        </div>
      </div>
    );
  }
  if (mode.data?.mode === "dump") return null;
  return <RawConfigEditorPage />;
}

function RawConfigEditorPage() {
  const config = useRawGatewayConfig();
  const runtime = useRuntimeInfo();
  const hybrid = runtime.data?.ui.configStoreMode === "hybrid";
  const resources = useConfigResources({ enabled: hybrid });
  const [view, setView] = useState<"file" | "database">("file");
  const update = useUpdateConfig();
  const initialText = useMemo(
    () => (config.data ? toYamlText(config.data) : ""),
    [config.data],
  );
  const [text, setText] = useState(initialText);
  const [error, setError] = useState<string | null>(null);
  const [savedText, setSavedText] = useState<string | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const previousInitialText = useRef(initialText);
  const dirty = text !== initialText;
  const showSaved = Boolean(
    savedText && text === savedText && initialText === savedText,
  );

  useEffect(() => {
    if (previousInitialText.current !== initialText) {
      if (!text || text === previousInitialText.current) setText(initialText);
      previousInitialText.current = initialText;
    }
  }, [initialText, text]);

  function updateText(next: string) {
    setText(next);
    setError(null);
    setSavedText(null);
    setDiffOpen(false);
    update.reset();
  }

  async function save() {
    setError(null);
    setSavedText(null);
    try {
      const parsed = parseYamlText(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("配置必须是 YAML 对象。");
      }
      await validateGatewayConfig(parsed as GatewayConfig);
      await update.mutateAsync(() => parsed as GatewayConfig);
      setSavedText(text);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "无效的配置 YAML。",
      );
    }
  }

  return (
    <div className="gw-page raw-config-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <PageHeader
          title="YAML 配置"
          description={
            view === "file"
              ? "编辑完整的网关 YAML 配置。"
              : "查看数据库中存储的配置资源。"
          }
          actions={
            view === "file" ? (
              <div className="button-row">
                <button
                  className="button"
                  type="button"
                  disabled={!text}
                  onClick={() => void copyConfig(text)}
                >
                  <Clipboard size={16} />
                  复制
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={!text}
                  onClick={() => downloadConfig(text)}
                >
                  <Download size={16} />
                  下载
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={!dirty || update.isPending}
                  onClick={() => updateText(initialText)}
                >
                  <RotateCcw size={16} />
                  重置
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={!dirty || update.isPending}
                  onClick={() => setDiffOpen(true)}
                >
                  <FileText size={16} />
                  查看差异
                </button>
                <ConfigSaveButton
                  disabled={!dirty || update.isPending}
                  onClick={() => void save()}
                >
                  <Save size={16} />
                  保存
                </ConfigSaveButton>
              </div>
            ) : null
          }
        />

        {hybrid ? (
          <div
            className="segmented-control compact raw-config-view-tabs"
            role="tablist"
          >
            <button
              className={view === "file" ? "active" : ""}
              type="button"
              role="tab"
              aria-selected={view === "file"}
              onClick={() => setView("file")}
            >
              文件
            </button>
            <button
              className={view === "database" ? "active" : ""}
              type="button"
              role="tab"
              aria-selected={view === "database"}
              onClick={() => setView("database")}
            >
              数据库
            </button>
          </div>
        ) : null}

        {view === "file" && config.isError ? (
          <StatusBanner state="bad" title="配置接口不可用">
            {config.error.message}
          </StatusBanner>
        ) : null}
        {view === "file" && error ? (
          <StatusBanner state="bad" title="保存失败">
            {error}
          </StatusBanner>
        ) : null}
        {view === "file" && showSaved ? (
          <StatusBanner state="ok" title="配置已保存" />
        ) : null}

        {view === "file" ? (
          <Panel>
            <Suspense
              fallback={
                <div className="editor-wrap raw-config-editor loading-panel">
                  正在加载编辑器...
                </div>
              }
            >
              <LazyRawConfigEditor
                invalid={Boolean(error)}
                value={text}
                onChange={updateText}
                onSave={() => void save()}
              />
            </Suspense>
          </Panel>
        ) : (
          <DatabaseResourcesPanel
            loading={resources.isLoading}
            error={resources.error?.message}
            resources={resources.data?.resources ?? []}
          />
        )}
        {view === "file" && diffOpen ? (
          <ConfigDiffDrawer
            title="YAML 配置差异"
            original={initialText}
            modified={text}
            saving={update.isPending}
            onClose={() => setDiffOpen(false)}
            onSave={() => void save()}
          />
        ) : null}
      </div>
    </div>
  );
}

function DatabaseResourcesPanel(props: {
  loading: boolean;
  error?: string;
  resources: ConfigResource[];
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ConfigResource | null>(null);
  const deleteResource = useDeleteConfigResource();
  const dangerousActionsVisible = useHybridFileWriteOverrideKeys();

  useEffect(() => {
    if (!dangerousActionsVisible && deleting) setDeleting(null);
  }, [dangerousActionsVisible, deleting]);

  return (
    <>
      <Panel>
        {deleteResource.isError ? (
          <StatusBanner state="bad" title="删除失败">
            {deleteResource.error.message}
          </StatusBanner>
        ) : null}
        {props.loading ? (
          <StatusBanner state="loading" title="正在加载数据库资源" />
        ) : props.error ? (
          <StatusBanner state="bad" title="配置数据库不可用">
            {props.error}
          </StatusBanner>
        ) : props.resources.length === 0 ? (
          <StatusBanner state="info" title="暂无数据库资源" />
        ) : (
          <div className="table-wrap">
            <table className="data-table raw-config-resource-table">
              <thead>
                <tr>
                  <th>种类</th>
                  <th>ID</th>
                  <th>修订</th>
                  <th>更新时间</th>
                  <th>值</th>
                </tr>
              </thead>
              <tbody>
                {props.resources.map((resource) => {
                  const key = `${resource.kind}:${resource.id}`;
                  const open = expanded === key;
                  return (
                    <Fragment key={key}>
                      <tr>
                        <td>
                          <code>{resource.kind}</code>
                        </td>
                        <td>
                          <code>{resource.id}</code>
                        </td>
                        <td>{resource.revision ?? "—"}</td>
                        <td>
                          {resource.updatedAt
                            ? new Date(resource.updatedAt).toLocaleString()
                            : "—"}
                        </td>
                        <td>
                          <div className="button-row compact">
                            <button
                              className="button compact"
                              type="button"
                              aria-expanded={open}
                              onClick={() => setExpanded(open ? null : key)}
                            >
                              {open ? "隐藏 JSON" : "查看 JSON"}
                            </button>
                            {dangerousActionsVisible ? (
                              <Tooltip className="models-action-tip" content="删除数据库资源">
                                <button
                                  className="icon-button danger"
                                  type="button"
                                  aria-label="删除数据库资源"
                                  onClick={() => setDeleting(resource)}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </Tooltip>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                      {open ? (
                        <tr className="raw-config-resource-detail">
                          <td colSpan={5}>
                            <JsonBlock
                              value={redactedResourceValue(resource)}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {deleting ? (
        <ConfirmDialog
          title="删除数据库资源？"
          destructive
          confirmLabel="删除资源"
          confirmDisabled={deleteResource.isPending || !dangerousActionsVisible}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            if (!dangerousActionsVisible) return;
            const key = `${deleting.kind}:${deleting.id}`;
            deleteResource.mutate(
              { kind: deleting.kind, id: deleting.id },
              {
                onSuccess: () => {
                  if (expanded === key) setExpanded(null);
                  setDeleting(null);
                },
              },
            );
          }}
        >
          <p>
            确定删除 <strong>{deleting.kind}</strong>/
            <strong>{deleting.id}</strong>？此操作不可撤销。
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function redactedResourceValue(resource: ConfigResource) {
  if (resource.kind !== "llm.apiKey") return resource.value;
  const value = structuredClone(resource.value) as Record<string, unknown>;
  if (typeof value.key === "string") value.key = maskKey(value.key);
  if (typeof value.keyHash === "string") value.keyHash = maskKey(value.keyHash);
  return value;
}

async function copyConfig(value: string) {
  await navigator.clipboard.writeText(value);
}

function downloadConfig(value: string) {
  const blob = new Blob([value.endsWith("\n") ? value : `${value}\n`], {
    type: "application/yaml;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "agentgateway-config.yaml";
  anchor.click();
  URL.revokeObjectURL(url);
}
