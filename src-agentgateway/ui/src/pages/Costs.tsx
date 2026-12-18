import { Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  configuredCostSources,
  refreshBaseCostsAndConfigure,
  type CostCatalogSource,
} from "../costs";
import {
  EmptyState,
  Panel,
  StatusBanner,
  formatNumber,
} from "../components/Primitives";
import { ConfigSaveButton } from "../components/ConfigDiffDrawer";
import {
  takeHybridFileWriteOverride,
  useLlmConfigData,
  useUpdateConfig,
  useUpsertConfigResource,
} from "../hooks";
import { useEffect, useMemo, useState } from "react";

type CustomCostRow = {
  provider: string;
  model: string;
  input: string;
  output: string;
  cacheRead: string;
  cacheWrite: string;
};

type DisplayCostSource = CostCatalogSource & {
  storage: "Database" | "File";
  label: string;
};

export function CostsPage() {
  const {
    hybrid,
    rawConfig,
    resources,
    configResources,
    isLoading: configDataLoading,
    error: configDataError,
  } = useLlmConfigData();
  const updateConfig = useUpdateConfig();
  const upsertResource = useUpsertConfigResource();
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const catalogResource = useMemo(
    () => resources?.find((resource) => resource.kind === "modelCatalog"),
    [resources],
  );
  const catalog = useMemo(
    () =>
      record(catalogResource?.value) as {
        base?: unknown;
        custom?: unknown;
      },
    [catalogResource],
  );
  const databaseCatalog = catalogResource ? catalog : {};
  const sources = useMemo(
    () => [
      ...databaseCostSources(databaseCatalog),
      ...configuredCostSources(rawConfig.data).map(fileCostSource),
    ],
    [rawConfig.data, databaseCatalog],
  );
  const baseFile = useMemo(
    () =>
      configuredCostSources(rawConfig.data).find((source) => source.file)?.file,
    [rawConfig.data],
  );
  const customRows = useMemo(
    () =>
      inlineCostRows(
        hybrid
          ? databaseCatalog.custom === undefined
            ? []
            : [{ inline: databaseCatalog.custom }]
          : catalog.custom === undefined
            ? sources
            : [{ inline: catalog.custom }],
      ),
    [catalog.custom, databaseCatalog.custom, hybrid, sources],
  );
  const saving = updateConfig.isPending || upsertResource.isPending;
  const [editingCustom, setEditingCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState<CustomCostRow[]>(customRows);
  const [customError, setCustomError] = useState<string | null>(null);

  useEffect(() => {
    if (!editingCustom) setCustomDraft(customRows);
  }, [customRows, editingCustom]);

  async function refreshCosts() {
    // ConfigSaveButton records file overrides for useUpdateConfig, but this endpoint writes the catalog directly.
    if (hybrid && baseFile) takeHybridFileWriteOverride();
    setRefreshing(true);
    setError(null);
    setMessage(null);
    try {
      const refreshed = await refreshBaseCostsAndConfigure(updateConfig);
      if (hybrid) await configResources.refetch();
      setMessage(
        `基础费用目录已刷新：来自 ${formatNumber(refreshed.providers)} 个服务商的 ${formatNumber(refreshed.models)} 个模型。`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "刷新基础费用目录失败",
      );
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="gw-page costs-page container mx-auto py-8 px-4">
      <div className="page-stack">
        <div className="costs-header mb-2 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title tracking-tight">费用</h1>
            <p className="text-muted-foreground mt-1 text-primary-cyan-50">
              管理用于分析与请求费用归因的模型费用目录
            </p>
          </div>
          <div className="button-row costs-actions">
            <ConfigSaveButton
              disabled={refreshing || saving}
              allowHybridWrite={!baseFile}
              hybridFileWriteMessage={`基础费用存储在 ${baseFile}。混合模式下禁止写入文件。`}
              onClick={() => void refreshCosts()}
            >
              <RefreshCw size={16} />
              刷新基础费用
            </ConfigSaveButton>
          </div>
        </div>
        {configDataLoading ? (
          <StatusBanner state="loading" title="正在加载费用配置" />
        ) : configDataError ? (
          <StatusBanner state="bad" title="配置接口不可用">
            {configDataError.message}
          </StatusBanner>
        ) : null}
        {error ? (
          <StatusBanner state="bad" title="费用刷新失败">
            {error}
          </StatusBanner>
        ) : null}
        {message ? <StatusBanner state="ok" title={message} /> : null}
        <Panel className="costs-panel">
          <div className="section-heading-row">
            <div>
              <h3>目录来源</h3>
              <p>
                来源按顺序合并。先加载数据库来源，后加载的文件来源会覆盖前者。
              </p>
            </div>
          </div>
          {sources.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>存储</th>
                    <th>来源</th>
                    <th>类型</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((source, index) => (
                    <tr key={index}>
                      <td>
                        <span className="badge">{source.storage}</span>
                      </td>
                      <td>
                        <code>{source.label}</code>
                      </td>
                      <td>{sourceType(source)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="暂未配置费用目录"
              description="刷新基础目录，以从 models.dev 添加定价数据。"
            />
          )}
        </Panel>
        <Panel className="costs-panel">
          <div className="section-heading-row">
            <div>
              <h3>自定义费用</h3>
              <p>
                保存在本网关配置中的内联覆盖。单位为每 1M tokens 的
                USD。
              </p>
            </div>
            <div className="button-row compact">
              {editingCustom ? (
                <>
                  <button
                    className="button"
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setCustomDraft(customRows);
                      setCustomError(null);
                      setEditingCustom(false);
                    }}
                  >
                    取消
                  </button>
                  <button
                    className="button primary"
                    type="button"
                    disabled={saving}
                    onClick={() => void saveCustomCosts()}
                  >
                    保存
                  </button>
                </>
              ) : (
                <button
                  className="button"
                  type="button"
                  onClick={() => setEditingCustom(true)}
                >
                  编辑
                </button>
              )}
            </div>
          </div>
          {customError ? (
            <StatusBanner state="bad" title="自定义费用无效">
              {customError}
            </StatusBanner>
          ) : null}
          <div className="table-wrap custom-cost-table-wrap">
            <table className="data-table custom-cost-table">
              <thead>
                <tr>
                  <th>服务商</th>
                  <th>模型</th>
                  <th>输入</th>
                  <th>输出</th>
                  <th>缓存读取</th>
                  <th>缓存写入</th>
                  {editingCustom ? <th aria-label="操作" /> : null}
                </tr>
              </thead>
              <tbody>
                {(editingCustom ? customDraft : customRows).map((row, index) => (
                  <tr key={index}>
                    <td>
                      {editingCustom ? (
                        <input
                          value={row.provider}
                          onChange={(event) =>
                            patchCustomRow(index, {
                              provider: event.target.value,
                            })
                          }
                          placeholder="openai"
                        />
                      ) : (
                        row.provider
                      )}
                    </td>
                    <td>
                      {editingCustom ? (
                        <input
                          value={row.model}
                          onChange={(event) =>
                            patchCustomRow(index, { model: event.target.value })
                          }
                          placeholder="gpt-5-mini"
                        />
                      ) : (
                        row.model
                      )}
                    </td>
                    <td>
                      {editingCustom ? (
                        <input
                          className="cost-rate-input"
                          value={row.input}
                          onChange={(event) =>
                            patchCustomRow(index, { input: event.target.value })
                          }
                          placeholder="0.25"
                        />
                      ) : (
                        displayRate(row.input)
                      )}
                    </td>
                    <td>
                      {editingCustom ? (
                        <input
                          className="cost-rate-input"
                          value={row.output}
                          onChange={(event) =>
                            patchCustomRow(index, { output: event.target.value })
                          }
                          placeholder="2.00"
                        />
                      ) : (
                        displayRate(row.output)
                      )}
                    </td>
                    <td>
                      {editingCustom ? (
                        <input
                          className="cost-rate-input"
                          value={row.cacheRead}
                          onChange={(event) =>
                            patchCustomRow(index, {
                              cacheRead: event.target.value,
                            })
                          }
                          placeholder="0.025"
                        />
                      ) : (
                        displayRate(row.cacheRead)
                      )}
                    </td>
                    <td>
                      {editingCustom ? (
                        <input
                          className="cost-rate-input"
                          value={row.cacheWrite}
                          onChange={(event) =>
                            patchCustomRow(index, {
                              cacheWrite: event.target.value,
                            })
                          }
                          placeholder="0.30"
                        />
                      ) : (
                        displayRate(row.cacheWrite)
                      )}
                    </td>
                    {editingCustom ? (
                      <td>
                        <button
                          className="icon-button danger"
                          type="button"
                          aria-label="移除自定义费用"
                          onClick={() =>
                            setCustomDraft((current) =>
                              current.filter(
                                (_, itemIndex) => itemIndex !== index,
                              ),
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
                {editingCustom && customDraft.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <span className="muted-copy inline">暂无自定义费用。</span>
                    </td>
                  </tr>
                ) : null}
                {!editingCustom && customRows.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <span className="muted-copy inline">暂无自定义费用。</span>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {editingCustom ? (
            <div className="button-row custom-cost-actions">
              <button
                className="button"
                type="button"
                onClick={() =>
                  setCustomDraft((current) => [...current, emptyCustomCostRow()])
                }
              >
                <Plus size={16} />
                添加模型费用
              </button>
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  );

  function patchCustomRow(index: number, patch: Partial<CustomCostRow>) {
    setCustomDraft((current) =>
      current.map((row, itemIndex) =>
        itemIndex === index ? { ...row, ...patch } : row,
      ),
    );
  }

  async function saveCustomCosts() {
    setCustomError(null);
    const validationError = validateCustomRows(customDraft);
    if (validationError) {
      setCustomError(validationError);
      return;
    }
    try {
      await upsertResource.mutateAsync({
        kind: "modelCatalog",
        value: {
          ...(hybrid ? databaseCatalog : catalog),
          custom: inlineCatalog(customDraft),
        },
      });
      setEditingCustom(false);
    } catch (err) {
      setCustomError(
        err instanceof Error ? err.message : "保存自定义费用失败",
      );
    }
  }
}

function databaseCostSources(catalog: {
  base?: unknown;
  custom?: unknown;
}): DisplayCostSource[] {
  const sources: DisplayCostSource[] = [];
  if (catalog.base !== undefined) {
    sources.push({
      inline: catalog.base,
      storage: "Database",
      label: "Base catalog",
    });
  }
  if (catalog.custom !== undefined) {
    sources.push({
      inline: catalog.custom,
      storage: "Database",
      label: "Custom overrides",
    });
  }
  return sources;
}

function fileCostSource(source: CostCatalogSource): DisplayCostSource {
  return {
    ...source,
    storage: "File",
    label: sourceLabel(source),
  };
}

function sourceType(source: CostCatalogSource) {
  if (source.file) return "File";
  if ("inline" in source) return "Inline";
  return "Unknown";
}

function sourceLabel(source: CostCatalogSource) {
  if (source.file) return source.file;
  if ("inline" in source) return "Custom inline overlay";
  return "Unknown source";
}

function emptyCustomCostRow(): CustomCostRow {
  return {
    provider: "",
    model: "",
    input: "",
    output: "",
    cacheRead: "",
    cacheWrite: "",
  };
}

function inlineCostRows(sources: CostCatalogSource[]): CustomCostRow[] {
  const rows: CustomCostRow[] = [];
  for (const source of sources) {
    if (!("inline" in source)) continue;
    const providers = record(source.inline)?.providers;
    for (const [providerName, provider] of Object.entries(record(providers))) {
      const models = record(provider).models;
      for (const [modelName, model] of Object.entries(record(models))) {
        const rates = record(model).rates;
        rows.push({
          provider: providerName,
          model: modelName,
          input: stringValue(record(rates).input),
          output: stringValue(record(rates).output),
          cacheRead: stringValue(record(rates).cacheRead),
          cacheWrite: stringValue(record(rates).cacheWrite),
        });
      }
    }
  }
  return rows.sort(
    (a, b) =>
      a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model),
  );
}

function inlineCatalog(rows: CustomCostRow[]) {
  const providers: Record<
    string,
    { models: Record<string, { rates: Record<string, string> }> }
  > = {};
  for (const row of rows) {
    const provider = row.provider.trim();
    const model = row.model.trim();
    if (!provider || !model) continue;
    const rates = cleanRates({
      input: row.input,
      output: row.output,
      cacheRead: row.cacheRead,
      cacheWrite: row.cacheWrite,
    });
    if (!Object.keys(rates).length) continue;
    providers[provider] = providers[provider] ?? { models: {} };
    providers[provider].models[model] = { rates };
  }
  return { providers };
}

function cleanRates(rates: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(rates)
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => value),
  );
}

function validateCustomRows(rows: CustomCostRow[]) {
  for (const row of rows) {
    const hasAny = Object.values(row).some((value) => value.trim());
    if (!hasAny) continue;
    if (!row.provider.trim())
      return "每一行自定义费用都需要填写服务商。";
    if (!row.model.trim())
      return "每一行自定义费用都需要填写模型。";
    const rates = [row.input, row.output, row.cacheRead, row.cacheWrite].filter(
      (value) => value.trim(),
    );
    if (!rates.length)
      return `${row.provider}/${row.model} 至少需要填写一个费率。`;
    for (const rate of rates) {
      if (!/^\d+(\.\d{1,6})?$/.test(rate.trim()))
        return `费率 "${rate}" 无效。请使用最多 6 位小数的非负数字。`;
    }
  }
  return null;
}

function displayRate(value: string) {
  if (!value) return <span className="cost-empty-dash">—</span>;
  return value;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringValue(value: unknown) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}
