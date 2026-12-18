import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { publicAssetPath } from "../../basePath";
import {
  fetchFirstPageData,
  fetchToolSummary,
  type FirstPageData,
  type FirstPageValue,
  type ToolSummary,
} from "../../api/firstpageApi";
import { analyticsSummary } from "../../api/logsApi";
import {
  DateRangePicker,
  logTimeRangeToApi,
  type LogTimeRange,
} from "../../components/DateRangePicker";
import type { AnalyticsGroup, AnalyticsTimeBucket, TimeRange } from "../../types";
import { RefreshCw, Search } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useMcpTools, formatMcpToolLatency } from "../../useMcpTools";
import { useTranslations } from "../../lib/i18n";
import "./overview.css";

const HOURS = ["17h", "21h", "1h", "5h", "9h", "13h", "17h"];

const MODEL_ICON_KEYWORDS: Array<[string, string]> = [
  ["qwen", "icons/overview/model-qwen3.svg"],
  ["deepseek", "icons/overview/model-deepseek.svg"],
  ["kimi", "icons/overview/model-kimi.svg"],
  ["glm", "icons/overview/model-glm.svg"],
  ["ernie", "icons/overview/model-ernie.svg"],
];

function modelIcon(name: string) {
  const key = name.toLowerCase();
  const matched = MODEL_ICON_KEYWORDS.find(([keyword]) => key.includes(keyword));
  return matched?.[1] ?? "icons/overview/model-other.svg";
}

const MODEL_CALL_COLORS = [
  "#5b8cff",
  "#3ec6ff",
  "#7c5cff",
  "#ff8a3d",
  "#2ee6c7",
  "#f5c542",
];

const MODEL_CALLS = [
  { name: "DeepSeek-V4.1-Flash", percent: 93, count: "378,212", color: "#5b8cff" },
  { name: "Kimi-K2.5", percent: 83, count: "278,212", color: "#3ec6ff" },
  { name: "Qwen3.6-Flash", percent: 76, count: "178,212", color: "#7c5cff" },
  { name: "ERNIE-4.5", percent: 68, count: "128,212", color: "#ff8a3d" },
  { name: "GLM-5.2-Fast-Preview", percent: 45, count: "78,212", color: "#2ee6c7" },
  { name: "其他", percent: 32, count: "48,210", color: "#f5c542" },
];

function requestModelName(group: Record<string, unknown>) {
  const name = group.requestModel;
  return typeof name === "string" && name.trim() ? name : "unknown";
}

function toModelCallRanks(groups: AnalyticsGroup[]) {
  const merged = new Map<string, number>();
  for (const item of groups) {
    const name = requestModelName(item.group ?? {});
    merged.set(name, (merged.get(name) ?? 0) + (item.requests ?? 0));
  }
  const ranked = [...merged.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, 5);
  const restTotal = ranked.slice(5).reduce((sum, [, count]) => sum + count, 0);
  const rows = restTotal > 0 ? [...top, ["其他", restTotal] as const] : top;
  const total = ranked.reduce((sum, [, count]) => sum + count, 0);
  return rows.map(([name, requests], index) => ({
    name,
    percent: total === 0 ? 0 : Math.round((requests / total) * 100),
    count: formatCount(requests),
    color: MODEL_CALL_COLORS[index] ?? MODEL_CALL_COLORS[MODEL_CALL_COLORS.length - 1],
  }));
}

const BAR_RISE_MS = 1200;

type RisingBarProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
};

function barPath(x: number, y: number, width: number, height: number) {
  const grown = Math.abs(height);
  if (grown < 0.5 || Math.abs(width) < 0.5) return "";
  const bottom = height >= 0 ? y + height : y;
  const top = bottom - grown;
  const left = width >= 0 ? x : x + width;
  const barWidth = Math.abs(width);
  const right = left + barWidth;
  const radius = Math.min(2, barWidth / 2, grown / 2);
  if (radius <= 0) return `M${left},${top}H${right}V${bottom}H${left}Z`;
  return `M${left},${top + radius}Q${left},${top} ${left + radius},${top}H${right - radius}Q${right},${top} ${right},${top + radius}V${bottom}H${left}Z`;
}

function TokenConsumptionChart({
  data,
  series,
  replayKey,
}: {
  data: TokenChartData["points"];
  series: TokenChartData["series"];
  replayKey: string;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        key={replayKey}
        data={data}
        barGap={2}
        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
      >
        <CartesianGrid vertical={false} stroke={GRID_STROKE} />
        <XAxis dataKey="hour" tick={AXIS_TICK_STYLE} interval={0} axisLine={false} tickLine={false} />
        <YAxis tickFormatter={tokenAxisTick} tick={AXIS_TICK_STYLE} axisLine={false} tickLine={false} width={42} />
        <Tooltip content={<TokenTip />} cursor={{ fill: "rgba(0,197,255,0.06)" }} />
        {series.map((item) => (
          <Bar
            key={item.key}
            dataKey={item.key}
            name={item.name}
            fill={item.color}
            maxBarSize={10}
            isAnimationActive={false}
            shape={(props: RisingBarProps) => {
              const x = props.x ?? 0;
              const y = props.y ?? 0;
              const width = props.width ?? 0;
              const height = props.height ?? 0;
              const d = barPath(x, y, width, height);
              if (!d) return <g />;
              return (
                <path
                  className="ov-bar-rise"
                  d={d}
                  fill={props.fill ?? item.color}
                  style={{ animationDuration: `${BAR_RISE_MS}ms`, animationDelay: "100ms" }}
                />
              );
            }}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

const TOKEN_COLORS = ["#3ec6ff", "#7c5cff", "#2ee6c7"];

type TokenChartData = {
  series: Array<{ key: string; name: string; color: string }>;
  points: Array<Record<string, string | number>>;
};

const MOCK_TOKEN_CHART: TokenChartData = {
  series: [
    { key: "m0", name: "Qwen3.6-Flash", color: TOKEN_COLORS[0] },
    { key: "m1", name: "DeepSeek-V4.1-Flash", color: TOKEN_COLORS[1] },
    { key: "m2", name: "GLM-5.2-Fast-Preview", color: TOKEN_COLORS[2] },
  ],
  points: HOURS.map((hour, i) => ({
    hour,
    m0: [52, 108, 40, 86, 124, 58, 176][i] * 1000,
    m1: [74, 46, 96, 118, 54, 148, 198][i] * 1000,
    m2: [38, 62, 28, 74, 90, 44, 112][i] * 1000,
  })),
};

function padTime(value: number) {
  return String(value).padStart(2, "0");
}

function shanghaiParts(ms: number) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    month: "numeric",
    day: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

function formatTokenHour(ms: number, bucketSeconds: number) {
  if (!Number.isFinite(ms)) return "";
  const { month, day, hour, minute } = shanghaiParts(ms);
  if (bucketSeconds >= 12 * 60 * 60) {
    return `${month}/${day}`;
  }
  if (bucketSeconds >= 60 * 60) {
    return `${hour}h`;
  }
  return `${padTime(hour)}:${padTime(minute)}`;
}

function overviewTokenBucketParams(range: LogTimeRange) {
  const timeRange = logTimeRangeToApi(range);
  const from = timeRange.from ? Date.parse(timeRange.from) : Date.now();
  const to = timeRange.to ? Date.parse(timeRange.to) : from;
  const rangeMs = Math.max(to - from, 60 * 1000);
  const hours = rangeMs / (60 * 60 * 1000);
  const bucketCount = hours <= 1 ? 6 : hours <= 24 ? 6 : hours <= 8 * 24 ? 7 : 12;
  const bucketSeconds = Math.max(60, Math.round(rangeMs / 1000 / bucketCount));
  return { timeRange, bucketCount, bucketSeconds };
}

function toTokenChart(
  groups: AnalyticsGroup[],
  buckets: AnalyticsTimeBucket[],
  bucketSeconds: number,
  timeRange: TimeRange,
) {
  const topNames = [...groups]
    .map((item) => ({
      name: requestModelName(item.group ?? {}),
      tokens: item.totalTokens ?? 0,
    }))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 3)
    .map((item) => item.name);

  const series = topNames.map((name, index) => ({
    key: `m${index}`,
    name,
    color: TOKEN_COLORS[index] ?? TOKEN_COLORS[TOKEN_COLORS.length - 1],
  }));
  const keyByName = new Map(series.map((item) => [item.name, item.key]));

  const start = timeRange.from ? Date.parse(timeRange.from) : Date.now();
  const end = timeRange.to ? Date.parse(timeRange.to) : start;
  const step = Math.max((bucketSeconds || 3600) * 1000, 1);
  const count = Math.max(1, Math.ceil(Math.max(end - start, step) / step));

  const points = Array.from({ length: count }, (_, index) => {
    const row: Record<string, string | number> = {
      hour: formatTokenHour(start + index * step, bucketSeconds),
    };
    for (const item of series) row[item.key] = 0;
    return row;
  });

  for (const bucket of buckets) {
    const at = Date.parse(bucket.start);
    if (!Number.isFinite(at) || at < start || at >= end + step) continue;
    const index = Math.min(count - 1, Math.max(0, Math.floor((at - start) / step)));
    const key = keyByName.get(requestModelName(bucket.group ?? {}));
    if (!key) continue;
    points[index][key] = Number(points[index][key] ?? 0) + (bucket.totalTokens ?? 0);
  }

  return { series, points };
}

const PROTOCOL = [
  { name: "A2A", value: 15, count: 24, color: "#f5c542" },
  { name: "MCP", value: 62, count: 96, color: "#3ec6ff" },
  { name: "ANP", value: 23, count: 36, color: "#7c5cff" },
];

const HEALTH_ROWS = [
  ["fasttask", "MCP", "1.89ms", "96%", "257,411", "在线"],
  ["fundamental-network-testing-and-analysis-agent", "MCP", "1.77ms", "87%", "130,027", "在线"],
  ["robot-dog", "MCP", "2.04ms", "91%", "86,230", "在线"],
  ["translate", "A2A", "2.17ms", "-", "-", "在线"],
  ["rate_exchange", "ANP", "3.12ms", "83%", "42,108", "在线"],
  ["blocking-verification-agent", "MCP", "—", "76%", "18,640", "离线"],
];

const TOOL_ROWS = [
  ["app-automation-test-probe", "192.0.2.10:7864", "在线"],
  ["yunwang-liance-app-soft-probe", "192.0.2.10:7865", "在线"],
  ["wireless-network-optimization-manager-test-probe", "192.0.2.10:7866", "在线"],
  ["air-quality", "192.0.2.10:7867", "在线"],
  ["yunwang-liance-pc-software-probe", "192.0.2.10:7868", "在线"],
  ["dns-hijacking", "192.0.2.10:7869", "在线"],
];

const KPI = [
  {
    icon: "icons/overview/kpi-model.svg",
    label: "大模型数量",
    value: "10",
    hint: "已接入的大模型总数",
    to: "/llm/models",
  },
  {
    icon: "icons/overview/kpi-agent.svg",
    label: "注册智能体数量",
    value: "156",
    hint: "A2A 24 · MCP 96 · ANP 36",
    to: "/agents",
  },
  {
    icon: "icons/overview/kpi-agent-status.svg",
    label: "在线 / 离线",
    value: "",
    split: true,
    online: "150",
    offline: "6",
    hint: "智能体运行状态",
    to: "/agents",
  },
  {
    icon: "icons/overview/kpi-tool.svg",
    label: "工具数量",
    value: "190",
    hint: "已注册的工具总数",
    to: "/mcp/servers",
  },
  {
    icon: "icons/overview/kpi-security.svg",
    label: "安全规则数量",
    value: "126",
    hint: "已配置的安全规则数",
    to: "/security",
  },
];

function tokenAxisTick(value: number) {
  if (value === 0) return "0k";
  const k = value / 1000;
  return Number.isInteger(k) || k >= 10 ? `${Math.round(k)}k` : `${k.toFixed(1)}k`;
}

const AXIS_TICK_STYLE = { fill: "rgba(142, 180, 212, 0.7)", fontSize: 11 };
const GRID_STROKE = "rgba(46, 168, 255, 0.08)";
const USE_MOCK_DATA = false;

function formatCount(value: number) {
  return value.toLocaleString("en-US");
}

function formatMetric(value: FirstPageValue, suffix = "") {
  return typeof value === "number" ? `${formatCount(value)}${suffix}` : value;
}

function ChartTitle(props: {
  icon: string;
  title: string;
  range?: {
    value: LogTimeRange;
    onChange: (value: LogTimeRange) => void;
  };
}) {
  return (
    <header className="ov-card-head">
      <h3
        style={{
          backgroundImage: `url("${publicAssetPath("icons/overview/chart-title-bg.svg")}")`,
        }}
      >
        <img src={publicAssetPath(props.icon)} alt="" />
        {props.title}
      </h3>
      {props.range ? (
        <div className="ov-range-picker">
          <DateRangePicker
            compact
            value={props.range.value}
            onChange={props.range.onChange}
          />
        </div>
      ) : null}
    </header>
  );
}

function TokenTip(props: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string }>;
  label?: string;
}) {
  if (!props.active || !props.payload?.length) return null;
  return (
    <div className="ov-tip">
      <div>{props.label}</div>
      {props.payload
        .filter((item) => (item.value ?? 0) > 0)
        .map((item) => (
          <div key={item.name}>
            {item.name} {formatCount(item.value ?? 0)}
          </div>
        ))}
    </div>
  );
}

// Base widths are distributed proportionally so no single column absorbs all spare space.
const COLUMN_BASE: Record<string, number> = {
  智能体名称: 92,
  工具名称: 64,
  服务地址: 160,
  协议类型: 60,
  链路延迟: 60,
  成功率: 58,
  "token 消耗": 86,
  "token\u00A0消耗": 86,
  状态: 58,
};

/** Prefer a wider first-name column; leftover width is shared by the rest. */
const PRIMARY_COLUMN_SHARE: Record<string, number> = {
  智能体名称: 0.3,
};

function columnWidth(headers: string[], header: string) {
  const primaryHeader = headers.find((name) => PRIMARY_COLUMN_SHARE[name] != null);
  const primaryShare = primaryHeader ? PRIMARY_COLUMN_SHARE[primaryHeader] : undefined;
  if (primaryHeader && primaryShare != null) {
    if (header === primaryHeader) return `${(primaryShare * 100).toFixed(2)}%`;
    const others = headers.filter((name) => name !== primaryHeader);
    const base = (name: string) => COLUMN_BASE[name] ?? 80;
    const otherTotal = others.reduce((sum, name) => sum + base(name), 0) || others.length || 1;
    const rest = 1 - primaryShare;
    return `${(((base(header) / otherTotal) * rest) * 100).toFixed(2)}%`;
  }
  const base = (name: string) => COLUMN_BASE[name] ?? 80;
  const total = headers.reduce((sum, name) => sum + base(name), 0);
  return `${((base(header) / total) * 100).toFixed(2)}%`;
}

const TABLE_PAGE_SIZE = 6;

const ROW_ICON_SRC: Record<"agent" | "tool", string> = {
  agent: "icons/overview/row-icon-agent.svg",
  tool: "icons/overview/row-icon-tool.svg",
};

function protocolTagClass(value: string) {
  const key = value.toUpperCase();
  if (key === "A2A") return "ov-tag a2a";
  if (key === "MCP") return "ov-tag mcp";
  if (key === "ANP") return "ov-tag anp";
  return "ov-tag";
}

function successRateClass(value: string) {
  if (!value || value === "-" || value === "—") return "ov-rate mute";
  const num = Number.parseFloat(value.replace("%", ""));
  if (!Number.isFinite(num)) return "ov-rate mute";
  if (num >= 95) return "ov-rate good";
  if (num >= 80) return "ov-rate warn";
  return "ov-rate bad";
}

type LoadState = "loading" | "ready" | "error";
type SortState = { index: number; direction: "asc" | "desc" } | null;

const FILTERABLE_HEADERS = new Set(["协议类型", "状态"]);

function tableSortValue(value: string) {
  const normalized = value.replaceAll(",", "").replace(/(ms|%|s|m)$/i, "").trim();
  const number = Number(normalized);
  return normalized !== "" && Number.isFinite(number) ? number : value;
}

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  textarea.remove();
}

function ChartLoadState(props: {
  state: LoadState;
  onRetry: () => void;
}) {
  if (props.state === "ready") return null;
  if (props.state === "error") {
    return (
      <div className="ov-chart-state error" role="alert">
        <span>数据加载失败</span>
        <button type="button" onClick={props.onRetry}>重新加载</button>
      </div>
    );
  }
  return (
    <div className="ov-chart-state loading" role="status" aria-label="数据加载中">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

function SearchTable(props: {
  title: string;
  icon: string;
  rowIcon: "agent" | "tool";
  headers: string[];
  rows: string[][];
  statusCol?: number;
  colored?: boolean;
  loadState?: LoadState;
  onRetry?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<SortState>(null);
  const [page, setPage] = useState(1);
  const [copiedName, setCopiedName] = useState<string | null>(null);
  useEffect(() => {
    if (!copiedName) return;
    const timer = window.setTimeout(() => setCopiedName(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copiedName]);
  const filterOptions = useMemo(
    () =>
      props.headers.flatMap((header, index) => {
        if (!FILTERABLE_HEADERS.has(header)) return [];
        const values = [...new Set(props.rows.map((row) => row[index]).filter(Boolean))];
        return values.map((value) => ({
          key: `${index}:${value}`,
          index,
          value,
        }));
      }),
    [props.headers, props.rows],
  );
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const selected = filterOptions.find((option) => option.key === filter);
    const filtered = props.rows.filter((row) => {
      const matchesQuery =
        !q || row.some((cell) => cell.toLowerCase().includes(q));
      const matchesFilter =
        !selected || row[selected.index] === selected.value;
      return matchesQuery && matchesFilter;
    });
    if (!sort) return filtered;
    return [...filtered].sort((left, right) => {
      const a = tableSortValue(left[sort.index] ?? "");
      const b = tableSortValue(right[sort.index] ?? "");
      const result =
        typeof a === "number" && typeof b === "number"
          ? a - b
          : String(a).localeCompare(String(b), "zh-CN", {
            numeric: true,
            sensitivity: "base",
          });
      return sort.direction === "asc" ? result : -result;
    });
  }, [filter, filterOptions, props.rows, query, sort]);
  const pageCount = Math.max(1, Math.ceil(rows.length / TABLE_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = rows.slice(
    (currentPage - 1) * TABLE_PAGE_SIZE,
    currentPage * TABLE_PAGE_SIZE,
  );
  const renderCell = (cell: string, index: number, header: string) => {
    if (props.statusCol === index) {
      return (
        <span className={cell === "在线" ? "ov-status on" : "ov-status off"}>
          {cell}
        </span>
      );
    }
    if (index === 0) {
      return (
        <span className="ov-cell-primary">
          <img
            className="ov-cell-primary-icon"
            src={publicAssetPath(ROW_ICON_SRC[props.rowIcon])}
            alt=""
            aria-hidden="true"
          />
          <button
            type="button"
            className="ov-cell-primary-text"
            title={`点击复制：${cell}`}
            onClick={() => {
              void copyText(cell)
                .then(() => setCopiedName(cell))
                .catch(() => setCopiedName("复制失败"));
            }}
          >
            {cell}
          </button>
        </span>
      );
    }
    if (props.colored && header === "协议类型") {
      return <span className={protocolTagClass(cell)}>{cell}</span>;
    }
    if (props.colored && header === "成功率") {
      return <span className={successRateClass(cell)}>{cell}</span>;
    }
    return cell;
  };

  return (
    <section className="ov-card ov-table-card">
      {copiedName ? (
        <div
          className={`ov-copy-toast${copiedName === "复制失败" ? " error" : ""}`}
          role="status"
        >
          {copiedName === "复制失败" ? "复制失败" : "名称已复制"}
        </div>
      ) : null}
      <header className="ov-card-head">
        <h3
          style={{
            backgroundImage: `url("${publicAssetPath("icons/overview/chart-title-bg.svg")}")`,
          }}
        >
          <img src={publicAssetPath(props.icon)} alt="" />
          {props.title}
        </h3>
        <div className="ov-table-controls">
          {filterOptions.length > 0 ? (
            <select
              className="ov-table-filter"
              value={filter}
              aria-label={`${props.title}筛选`}
              onChange={(event) => {
                setFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部</option>
              {filterOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.value}
                </option>
              ))}
            </select>
          ) : null}
          <label className="ov-search">
            <Search size={14} strokeWidth={1.75} />
            <input
              type="search"
              autoComplete="off"
              value={query}
              placeholder="请输入"
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          </label>
        </div>
      </header>
      <div className="ov-table-wrap">
        <table>
          <colgroup>
            {props.headers.map((header) => (
              <col key={header} style={{ width: columnWidth(props.headers, header) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {props.headers.map((header) => (
                <th
                  key={header}
                  title={`按${header}排序`}
                  aria-sort={
                    sort?.index === props.headers.indexOf(header)
                      ? sort.direction === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="ov-sort-button"
                    onClick={() => {
                      const index = props.headers.indexOf(header);
                      setSort((current) =>
                        current?.index === index
                          ? {
                            index,
                            direction: current.direction === "asc" ? "desc" : "asc",
                          }
                          : { index, direction: "asc" },
                      );
                      setPage(1);
                    }}
                  >
                    <span>{header}</span>
                    {sort?.index === props.headers.indexOf(header) ? (
                      <i aria-hidden="true">
                        {sort.direction === "asc" ? "↑" : "↓"}
                      </i>
                    ) : null}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.loadState === "loading" ? (
              <tr>
                <td colSpan={props.headers.length} className="ov-table-message">
                  <span className="ov-loading-dot" />
                  正在加载数据...
                </td>
              </tr>
            ) : props.loadState === "error" ? (
              <tr>
                <td colSpan={props.headers.length} className="ov-table-message error">
                  数据加载失败
                  <button type="button" onClick={props.onRetry}>重新加载</button>
                </td>
              </tr>
            ) : pageRows.length === 0 ? (
              <tr>
                <td colSpan={props.headers.length} className="ov-empty">
                  没有匹配数据
                </td>
              </tr>
            ) : (
              pageRows.map((row, rowIndex) => (
                <tr key={`${currentPage}-${rowIndex}-${row.join("|")}`}>
                  {row.map((cell, index) => (
                    <td key={`${cell}-${index}`} title={cell}>
                      {renderCell(cell, index, props.headers[index])}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="ov-pager">
        <span>共 {rows.length} 条</span>
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => setPage(currentPage - 1)}
        >
          上一页
        </button>
        <b>
          {currentPage} / {pageCount}
        </b>
        <button
          type="button"
          disabled={currentPage >= pageCount}
          onClick={() => setPage(currentPage + 1)}
        >
          下一页
        </button>
      </div>
    </section>
  );
}

function toolStatusLabel(status: string) {
  return status === "offline" ? "离线" : "在线";
}

function toolEndpointKey(address: string) {
  try {
    return new URL(address).href;
  } catch {
    return address;
  }
}

export function OverviewDashboard() {
  const tMcpTools = useTranslations("mcpTools");
  const navigate = useNavigate();
  const [firstPageData, setFirstPageData] = useState<FirstPageData | null>(null);
  const [toolSummary, setToolSummary] = useState<ToolSummary | null>(null);
  const mcpTools = useMcpTools(!USE_MOCK_DATA && Boolean(toolSummary?.tools.length));
  const [firstPageState, setFirstPageState] = useState<LoadState>("loading");
  const [toolState, setToolState] = useState<LoadState>("loading");
  const [modelState, setModelState] = useState<LoadState>("loading");
  const [tokenState, setTokenState] = useState<LoadState>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [modelRange, setModelRange] = useState<LogTimeRange>({
    mode: "preset",
    preset: "24h",
  });
  const [tokenRange, setTokenRange] = useState<LogTimeRange>({
    mode: "preset",
    preset: "24h",
  });
  const [modelCalls, setModelCalls] = useState(USE_MOCK_DATA ? MODEL_CALLS : []);
  const [tokenChart, setTokenChart] = useState<TokenChartData>(
    USE_MOCK_DATA ? MOCK_TOKEN_CHART : { series: [], points: [] },
  );
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--kpi-card-bg",
      `url("${publicAssetPath("icons/overview/top-card.svg")}")`,
    );
    if (USE_MOCK_DATA) {
      setFirstPageState("ready");
      setToolState("ready");
      return;
    }

    const controller = new AbortController();
    setFirstPageState("loading");
    setToolState("loading");
    void fetchFirstPageData(controller.signal)
      .then((data) => {
        setFirstPageData(data);
        setFirstPageState("ready");
        setUpdatedAt(new Date());
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Failed to load first-page data.", error);
          setFirstPageState("error");
        }
      });
    void fetchToolSummary(controller.signal)
      .then((data) => {
        setToolSummary(data);
        setToolState("ready");
        setUpdatedAt(new Date());
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Failed to load tool summary.", error);
          setToolState("error");
        }
      });
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (USE_MOCK_DATA) {
      setModelCalls(MODEL_CALLS);
      setModelState("ready");
      return;
    }
    const timeRange = logTimeRangeToApi(modelRange);
    if (!timeRange.from || !timeRange.to) return;

    const controller = new AbortController();
    setModelState("loading");
    void analyticsSummary(
      {
        timeRange,
        groupBy: [{ field: "requestModel" }],
        bucketCount: 6,
      },
      controller.signal,
    )
      .then((data) => {
        setModelCalls(toModelCallRanks(data.groups ?? []));
        setModelState("ready");
        setUpdatedAt(new Date());
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Failed to load model-call ranks.", error);
          setModelState("error");
        }
      });
    return () => controller.abort();
  }, [modelRange, reloadKey]);

  useEffect(() => {
    if (USE_MOCK_DATA) {
      setTokenChart(MOCK_TOKEN_CHART);
      setTokenState("ready");
      return;
    }
    const { timeRange, bucketCount, bucketSeconds } = overviewTokenBucketParams(tokenRange);
    if (!timeRange.from || !timeRange.to) return;

    const controller = new AbortController();
    setTokenState("loading");
    void analyticsSummary(
      {
        timeRange,
        groupBy: [{ field: "requestModel" }],
        bucketCount,
        bucketSeconds,
      },
      controller.signal,
    )
      .then((data) => {
        setTokenChart(
          toTokenChart(
            data.groups ?? [],
            data.buckets ?? [],
            bucketSeconds,
            data.timeRange ?? timeRange,
          ),
        );
        setTokenState("ready");
        setUpdatedAt(new Date());
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Failed to load token usage.", error);
          setTokenState("error");
        }
      });
    return () => controller.abort();
  }, [tokenRange, reloadKey]);

  const toolCount = toolSummary ? formatCount(toolSummary.total) : "—";

  const kpis = useMemo(() => {
    if (!firstPageData) {
      return KPI.map((item) =>
        item.split
          ? { ...item, online: "—", offline: "—" }
          : { ...item, value: item.label === "工具数量" ? toolCount : "—" },
      );
    }
    const { counts } = firstPageData;
    const { A2A, MCP, ANP } = counts.byProtocol;
    return [
      { ...KPI[0], value: formatCount(counts.llmModels) },
      {
        ...KPI[1],
        value: formatCount(counts.total),
        hint: `A2A ${A2A} · MCP ${MCP} · ANP ${ANP}`,
      },
      {
        ...KPI[2],
        online: formatCount(counts.online),
        offline: formatCount(counts.offline),
      },
      { ...KPI[3], value: toolCount },
      { ...KPI[4], value: formatCount(counts.rules) },
    ];
  }, [firstPageData, toolCount]);

  const toolRows = useMemo(() => {
    if (!toolSummary) {
      return USE_MOCK_DATA
        ? TOOL_ROWS.map(([name, address, status]) => [name, address, "—", status])
        : [];
    }
    const serverByTool = new Map(
      (mcpTools.data ?? []).map((server) => [
        JSON.stringify([server.name, toolEndpointKey(server.endpoint)]),
        server,
      ]),
    );
    return toolSummary.tools.map((tool) => {
      const server = serverByTool.get(
        JSON.stringify([tool.name, toolEndpointKey(tool.address)]),
      );
      return [
        tool.name || "unknown",
        tool.address || "-",
        mcpTools.isPending
          ? tMcpTools("loading")
          : formatMcpToolLatency(server?.probeLatencyMs),
        toolStatusLabel(server?.status ?? tool.status),
      ];
    });
  }, [toolSummary, mcpTools.data, mcpTools.isPending, tMcpTools]);

  const protocolData = useMemo(() => {
    if (!firstPageData) {
      return USE_MOCK_DATA
        ? PROTOCOL
        : [
          { name: "A2A", count: 0, value: 0, color: "#f5c542" },
          { name: "MCP", count: 0, value: 0, color: "#3ec6ff" },
          { name: "ANP", count: 0, value: 0, color: "#7c5cff" },
        ];
    }
    const { byProtocol } = firstPageData.counts;
    const total = byProtocol.A2A + byProtocol.MCP + byProtocol.ANP;
    return [
      { name: "A2A", count: byProtocol.A2A, color: "#f5c542" },
      { name: "MCP", count: byProtocol.MCP, color: "#3ec6ff" },
      { name: "ANP", count: byProtocol.ANP, color: "#7c5cff" },
    ].map((item) => ({
      ...item,
      value: total === 0 ? 0 : Math.round((item.count / total) * 100),
    }));
  }, [firstPageData]);

  const healthRows = useMemo(() => {
    if (!firstPageData) return USE_MOCK_DATA ? HEALTH_ROWS : [];
    return firstPageData.agents.map((agent) => [
      agent.name,
      agent.agentType,
      formatMetric(agent.probeLatencyMs, "ms"),
      formatMetric(agent.successRate, "%"),
      formatMetric(agent.tokens),
      agent.status === "online" ? "在线" : "离线",
    ]);
  }, [firstPageData]);

  const protocolTotal = firstPageData?.counts.total ?? (USE_MOCK_DATA ? 156 : 0);
  const loadStates = [
    firstPageState,
    toolState,
    modelState,
    tokenState,
  ];
  const loadingCount = loadStates.filter((state) => state === "loading").length;
  const failedCount = loadStates.filter((state) => state === "error").length;
  const retryAll = () => setReloadKey((value) => value + 1);
  const updatedAtLabel = updatedAt
    ? updatedAt.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    })
    : "--:--:--";
  return (
    <div className="ov-page">
      <div className="ov-ambient" aria-hidden="true">
        <div className="ov-ambient-layer ov-ambient-dots">
          <i />
        </div>
      </div>
      <header className="ov-title">
        <div className="ov-title-main">
          <div className="ov-title-heading">
            <h2>概览</h2>
            <div className="ov-refresh-row">
              <time dateTime={updatedAt?.toISOString()}>
                最后更新于 {updatedAtLabel}
              </time>
              <button
                type="button"
                className={loadingCount > 0 ? "is-loading" : ""}
                disabled={loadingCount > 0}
                onClick={retryAll}
                aria-label={loadingCount > 0 ? "正在刷新" : "刷新数据"}
                title={loadingCount > 0 ? "正在刷新" : "刷新数据"}
              >
                <RefreshCw size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
          <p>统一的模型接入、智能体管控与运行观测平台，助力构建安全、稳定、高效的Agent应用。</p>
        </div>
        <div className="ov-title-slogan">
          <strong>连接智能，开放能力</strong>
          <span>让每一个Agent都安全、可控、可观测</span>
        </div>
      </header>

      {loadingCount > 0 || failedCount > 0 ? (
        <div
          className={`ov-page-feedback${failedCount > 0 ? " error" : " loading"}`}
          role={failedCount > 0 ? "alert" : "status"}
        >
          <span className={failedCount > 0 ? "ov-feedback-mark" : "ov-loading-dot"} />
          {failedCount > 0
            ? `${failedCount} 项数据加载失败，请重新加载`
            : `正在加载概览数据（${loadingCount}）...`}
          {failedCount > 0 ? (
            <button type="button" onClick={retryAll}>重新加载</button>
          ) : null}
        </div>
      ) : null}

      <section className="ov-kpis">
        {kpis.map((item) => {
          return (
            <article
              key={item.label}
              className={`ov-card ov-kpi ov-kpi-link${firstPageState === "loading" || (item.label === "工具数量" && toolState === "loading")
                ? " is-loading"
                : ""
                }`}
              role="link"
              tabIndex={0}
              aria-label={`前往${item.label}`}
              onClick={() => void navigate({ to: item.to })}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  void navigate({ to: item.to });
                }
              }}
            >
              <span className="ov-kpi-icon">
                <img src={publicAssetPath(item.icon)} alt="" />
              </span>
              <div>
                <div className="ov-kpi-label">{item.label}</div>
                {item.split ? (
                  <div className="ov-kpi-value ov-kpi-split">
                    <span className="on">{item.online}</span>
                    <span className="sep">/</span>
                    <span className="off">{item.offline}</span>
                  </div>
                ) : (
                  <div className="ov-kpi-value">{item.value}</div>
                )}
                {item.hint ? <div className="ov-kpi-hint">{item.hint}</div> : null}
              </div>
            </article>
          );
        })}
      </section>

      <section className="ov-charts">
        <article className="ov-card">
          <ChartTitle
            icon="icons/overview/chart-icon-calls.svg"
            title="大模型调用次数"
            range={{ value: modelRange, onChange: setModelRange }}
          />
          {modelState !== "ready" ? (
            <ChartLoadState state={modelState} onRetry={retryAll} />
          ) : modelCalls.length === 0 ? (
            <div className="ov-chart-empty">暂无调用数据</div>
          ) : (
            <ul
              className="ov-rank"
              key={modelCalls.map((item) => `${item.name}:${item.percent}`).join("|")}
            >
              {modelCalls.map((item) => (
                <li key={item.name}>
                  <span className="ov-rank-name">
                    <img src={publicAssetPath(modelIcon(item.name))} alt="" />
                    {item.name}
                  </span>
                  <span className="ov-rank-track">
                    <span
                      className="ov-rank-bar"
                      style={{ width: `${item.percent}%`, background: item.color }}
                    />
                  </span>
                  <span className="ov-rank-meta">
                    {item.percent}% {item.count}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className="ov-card">
          <ChartTitle
            icon="icons/overview/chart-icon-protocol.svg"
            title="智能体协议分布"
          />
          {firstPageState !== "ready" ? (
            <ChartLoadState state={firstPageState} onRetry={retryAll} />
          ) : (
            <div className="ov-donut-row">
              <div className="ov-donut">
                <div className="ov-donut-plot">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart
                      key={protocolData.map((item) => `${item.name}:${item.value}`).join("|")}
                      margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
                    >
                      <Pie
                        data={protocolData}
                        dataKey="value"
                        innerRadius="58%"
                        outerRadius="88%"
                        paddingAngle={1.5}
                        startAngle={90}
                        endAngle={-270}
                        stroke="none"
                        isAnimationActive
                        animationBegin={80}
                        animationDuration={1100}
                        animationEasing="ease-out"
                      >
                        {protocolData.map((item) => (
                          <Cell key={item.name} fill={item.color} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="ov-donut-center">
                  <span>总数</span>
                  <strong>{formatCount(protocolTotal)}</strong>
                </div>
              </div>
              <ul className="ov-proto-legend">
                {protocolData.map((item) => (
                  <li key={item.name}>
                    <i style={{ background: item.color }} />
                    {item.name}
                    <b>{item.value}%</b>
                    <em>{item.count}</em>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </article>

        <article className="ov-card ov-token-card">
          <ChartTitle
            icon="icons/overview/chart-icon-token.svg"
            title="大模型 Token 消耗"
            range={{ value: tokenRange, onChange: setTokenRange }}
          />
          {tokenState === "ready" ? (
            <div className="ov-legend ov-token-legend">
              {tokenChart.series.map((item) => (
                <span key={item.key}>
                  <i className="swatch" style={{ background: item.color }} />
                  {item.name}
                </span>
              ))}
            </div>
          ) : null}
          <div className="ov-chart">
            {tokenState !== "ready" ? (
              <ChartLoadState state={tokenState} onRetry={retryAll} />
            ) : tokenChart.points.length === 0 ? (
              <div className="ov-chart-empty">暂无 Token 数据</div>
            ) : (
              <TokenConsumptionChart
                data={tokenChart.points}
                series={tokenChart.series}
                replayKey={`${tokenRange.mode}-${tokenChart.points.length}-${tokenChart.series.length}`}
              />
            )}
          </div>
        </article>
      </section>

      <section className="ov-tables">
        <SearchTable
          title="智能体健康状态与链路状态"
          icon="icons/overview/table-icon-health.svg"
          rowIcon="agent"
          headers={["智能体名称", "协议类型", "链路延迟", "成功率", "token\u00A0消耗", "状态"]}
          rows={healthRows}
          statusCol={5}
          colored
          loadState={firstPageState}
          onRetry={retryAll}
        />
        <SearchTable
          title="工具列表"
          icon="icons/overview/table-icon-tools.svg"
          rowIcon="tool"
          headers={["工具名称", "服务地址", "链路延迟", "状态"]}
          rows={toolRows}
          statusCol={3}
          loadState={toolState}
          onRetry={retryAll}
        />
      </section>
    </div>
  );
}
