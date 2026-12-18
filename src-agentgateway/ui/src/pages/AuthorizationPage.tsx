// @ts-nocheck - verbatim copy from old project, logic unchanged
import { useEffect, useRef, useState } from "react";
const _az: Record<string, string> = { "title": "授权管理", "pageDescription": "统一管理智能体与工具的授权状态", "tabs.a2a": "A2A 智能体授权", "tabs.mcp": "MCP 智能体授权", "tabs.anp": "ANP 智能体授权", "stats.a2aAgent": "A2A智能体", "stats.mcpAgent": "MCP智能体", "stats.anpAgent": "ANP智能体", "table.agentName": "智能体名称", "table.serviceAddress": "服务地址", "table.tools": "服务端工具", "table.agents": "服务端智能体", "table.actions": "操作", "actions.authorize": "授权", "actions.change": "变更", "actions.detail": "详情", "actions.batchAuthorize": "批量授权", "actions.batchChange": "批量变更", "actions.confirmAuthorize": "确认授权", "actions.confirmChange": "确认变更", "actions.close": "关闭", "loading.title": "正在加载授权数据", "loading.description": "智能体数量较多时可能需要一些时间，请稍候", "empty.noAgentResults": "暂无符合条件的智能体授权", "empty.noAgentResultsHint": "你可以调整搜索词或筛选条件后再试一次", "dialog.agentAuthorizeTitle": "智能体授权", "dialog.agentAuthorizeDescription": "为选中的智能体配置工具和代理授权", "dialog.agentChangeTitle": "变更智能体授权", "dialog.agentChangeDescription": "修改当前智能体的工具和代理授权", "dialog.agentDetailTitle": "授权详情", "dialog.agentDetailDescription": "查看当前智能体的授权信息", "dialog.form.batchAddPrefix": "批量添加 ", "dialog.selectors.toolPlaceholder": "搜索工具...", "dialog.selectors.toolEmpty": "暂无工具", "dialog.selectors.agentPlaceholder": "搜索智能体...", "dialog.selectors.agentEmpty": "暂无智能体", "dialog.messages.selectAgentFirst": "请先选择至少一个智能体", "dialog.messages.authorizeSuccess": "授权成功", "dialog.messages.changeSuccess": "变更成功" };
const _cc2: Record<string, string> = { "edit": "编辑", "delete": "删除", "cancel": "取消", "save": "保存", "confirm": "确认" };
const _taz = (m: Record<string, string>) => (k: string, v?: any) => { let r = m[k] || k; if (v) Object.entries(v).forEach(([key, val]) => r = r.replace(`{${key}}`, String(val))); return r; };
const t = _taz(_az);
const tCommon = _taz(_cc2);
function useTranslations(_ns?: string) { return _ns === "common" ? tCommon : t; }
import { cn } from "@/lib/utils";
import {
  AuthorizationDialog,
  type AuthorizationDialogFormData,
} from "@/components/authorization/authorization-dialog";
import { ResourceTags } from "@/components/authorization/resource-tags";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

type AuthorizationTabType = "a2a" | "mcp" | "anp";
type AuthorizationDialogMode = "authorize" | "change" | "detail";

type AuthorizationStats = {
  a2aAgentCount: number;
  mcpAgentCount: number;
  anpAgentCount: number;
};

type AuthorizationRow = {
  id: string;
  agentName: string;
  serviceAddress: string;
  tools: string[];
  agents: string[];
  agentType?: AuthorizationTabType;
  credential?: string;
  batchGroupId?: string;
};

type AuthorizationSubmitPayload = {
  type: AuthorizationTabType;
  id: string;
  agentName: string | string[];
  tools: string[];
  agents: string[];
  toolsChanged: boolean;
  agentsChanged: boolean;
};

type AuthorizationMapItem = {
  backend_type: string;
  backend_name: string;
  created_at?: string;
};
type AuthorizationMap = Record<string, AuthorizationMapItem[]>;
type AgentBackendType = "a2a_agent" | "mcp_agent" | "anp_agent";
type AgentTypeMap = Map<string, Set<AgentBackendType>>;

type AuthorizationRowMap = Record<AuthorizationTabType, AuthorizationRow[]>;
type SelectedRowMap = Record<AuthorizationTabType, string[]>;

const AUTHORIZATION_API_PREFIX = "/agent-api";

const AUTHORIZATION_AGENT_ENDPOINT = `${AUTHORIZATION_API_PREFIX}/auth/agents`;
const AUTHORIZATION_TOOL_SEARCH_ENDPOINT = `${AUTHORIZATION_API_PREFIX}/auth/mcp-tools`;
const AUTHORIZATION_AGENT_SEARCH_ENDPOINT = `${AUTHORIZATION_API_PREFIX}/auth/agents/search`;
const AUTHORIZATION_CREATE_ENDPOINT = `${AUTHORIZATION_API_PREFIX}/auth/authorize`;
const AUTHORIZATION_MAP_ENDPOINT = `${AUTHORIZATION_API_PREFIX}/auth/authorizations/map`;

const AUTHORIZATION_AGENT_TYPE_MAP: Record<AuthorizationTabType, string> = {
  a2a: "a2a_agent",
  mcp: "mcp_agent",
  anp: "anp_agent",
};

const initialSelectedRows: SelectedRowMap = {
  a2a: [],
  mcp: [],
  anp: [],
};

const initialAuthorizationRows: AuthorizationRowMap = {
  a2a: [],
  mcp: [],
  anp: [],
};

const primaryBatchButtonClass = cn(
  "authz-batch-primary",
  "h-[33px] w-[88px] rounded-[2px] border-0 px-0",
  "font-['PingFang_SC'] text-[12px] font-normal text-[#F8FBFC]",
  "bg-[#08B1F9] hover:bg-[#52C8FB] active:bg-[#079FE0]",
  "shadow-none"
);

const secondaryBatchButtonClass = cn(
  "authz-batch-secondary",
  "h-[33px] w-[88px] rounded-[2px] border px-0",
  "font-['PingFang_SC'] text-[12px] font-normal text-[#4EB2FD]",
  "border-[#4EB2FD] bg-[#253F6A]",
  "hover:border-[#4EB2FD] hover:bg-[#3A5378]",
  "active:border-[#1F3A5F] active:bg-[#3A5378]",
  "shadow-none"
);

const tableActionButtonClass = cn(
  "authz-table-action",
  "h-auto min-w-0 p-0",
  "font-['PingFang_SC'] text-[14px] font-normal text-[#00FFFF]",
  "hover:text-[#00FFFF] hover:bg-transparent",
  "active:text-[#00FFFF] active:bg-transparent",
  "shadow-none"
);

const tableCheckboxClass = cn(
  "h-[15px] w-[15px] rounded-[1px] border border-[rgba(78,178,253,0.5)] bg-transparent text-white",
  "data-[state=checked]:border-[#00C5FF] data-[state=checked]:bg-[#00C5FF]",
  "data-[state=indeterminate]:border-[#00C5FF] data-[state=indeterminate]:bg-[#00C5FF]",
  "focus-visible:ring-0 focus-visible:ring-offset-0"
);

function normalizeAgentType(value: unknown): AuthorizationTabType | null {
  const type = String(value ?? "").toLowerCase();

  if (type === "a2a" || type === "a2a_agent") return "a2a";
  if (type === "mcp" || type === "mcp_agent") return "mcp";
  if (type === "anp" || type === "anp_agent") return "anp";

  return null;
}

function mapAuthorizationRow(item: any, index: number): AuthorizationRow | null {
  const agentType = normalizeAgentType(
    item?.type ?? item?.agentType ?? item?.client_type
  );

  if (!agentType) {
    return null;
  }

  return {
    id: String(item?.id ?? `${agentType}-${item?.name ?? index}`),
    agentName: String(item?.name ?? item?.agentName ?? ""),
    serviceAddress: String(item?.url ?? item?.serviceAddress ?? ""),
    tools: Array.isArray(item?.tools) ? item.tools.map(String) : [],
    agents: Array.isArray(item?.agents) ? item.agents.map(String) : [],
    agentType,
    credential: item?.credential ? String(item.credential) : undefined,
    batchGroupId: item?.batchGroupId ? String(item.batchGroupId) : undefined,
  };
}

function buildAuthorizationStats(rows: AuthorizationRowMap): AuthorizationStats {
  return {
    a2aAgentCount: rows.a2a.length,
    mcpAgentCount: rows.mcp.length,
    anpAgentCount: rows.anp.length,
  };
}

async function fetchAuthorizationList(
  type: AuthorizationTabType
): Promise<AuthorizationRow[]> {
  const queryType = AUTHORIZATION_AGENT_TYPE_MAP[type];
  const requestUrl = `${AUTHORIZATION_AGENT_ENDPOINT}?type=${queryType}`;

  try {
    console.log("[authorization] request url:", requestUrl);

    const response = await fetch(requestUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Failed to load authorization list: ${response.status}`);
    }

    const result = await response.json();
    console.log("[authorization] raw result:", result);

    const rows = Array.isArray(result?.data) ? result.data : [];
    const mappedRows = rows
      .map((item, index) => mapAuthorizationRow(item, index))
      .filter((item): item is AuthorizationRow => item !== null);

    console.log("[authorization] mapped rows:", mappedRows);

    return mappedRows;
  } catch (error) {
    console.error("[authorization] fetch failed:", error);
    return [];
  }
}

async function fetchToolOptions(keyword?: string): Promise<string[]> {
  const params = new URLSearchParams();

  if (keyword?.trim()) {
    params.set("keyword", keyword.trim());
  }

  const requestUrl = params.toString()
    ? `${AUTHORIZATION_TOOL_SEARCH_ENDPOINT}?${params.toString()}`
    : AUTHORIZATION_TOOL_SEARCH_ENDPOINT;

  try {
    const response = await fetch(requestUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Failed to load tool options: ${response.status}`);
    }

    const result = await response.json();

    const rows = Array.isArray(result?.data)
      ? result.data
      : Array.isArray(result)
        ? result
        : [];

    return rows
      .map((item) => {
        if (typeof item === "string") return item;

        return String(
          item.tool_name ??
          item.toolName ??
          item.name ??
          item.tool ??
          item.id ??
          ""
        );
      })
      .filter(Boolean);
  } catch (error) {
    console.error("[authorization] tool search failed:", error);
    return [];
  }
}

async function fetchBatchAuthorizedAgents(
  rowId: string,
  rows: AuthorizationRow[]
): Promise<string[]> {
  const currentRow = rows.find((row) => row.id === rowId);
  if (!currentRow?.batchGroupId) return [];

  return rows
    .filter((row) => row.batchGroupId === currentRow.batchGroupId)
    .map((row) => row.agentName);
}

async function postAuthorizationWithRetry(body: {
  client_id: string | string[];
  client_type: string;
  backend_type: "mcp_tool" | AgentBackendType;
  targets: string[];
}): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch(AUTHORIZATION_CREATE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...body, replace: true }),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        if (
          response.status === 503 &&
          text.includes("Config is locked by another operation, please retry") &&
          attempt < 2
        ) {
          // Release the request timer before the retry delay.
        } else {
          throw new Error(`Failed to authorize: ${response.status}`);
        }
      } else {
        const result = text ? JSON.parse(text) : null;
        if (result?.code !== undefined && result.code !== 0) {
          throw new Error("Authorization API reported a business error");
        }
        return;
      }
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

function rememberAgentType(types: AgentTypeMap, name: string, value: unknown) {
  const type = normalizeAgentType(value);
  if (!name || !type) return;
  const backendType = AUTHORIZATION_AGENT_TYPE_MAP[type] as AgentBackendType;
  const knownTypes = types.get(name) ?? new Set<AgentBackendType>();
  knownTypes.add(backendType);
  types.set(name, knownTypes);
}

function authorizationSelectionChanged(current: string[], initial: string[]): boolean {
  const currentNames = new Set(current);
  const initialNames = new Set(initial);
  return currentNames.size !== initialNames.size ||
    [...currentNames].some((name) => !initialNames.has(name));
}

async function submitAuthorization(
  payload: AuthorizationSubmitPayload,
  agentTypes: AgentTypeMap
): Promise<void> {
  let agentBackendType: AgentBackendType | undefined;
  for (const name of payload.agentsChanged ? payload.agents : []) {
    const types = agentTypes.get(name);
    if (!types || types.size !== 1) {
      throw new Error("无法确定目标智能体类型，需要后端返回明确且唯一的类型字段");
    }
    agentBackendType ??= Array.from(types)[0];
  }

  if (!agentBackendType) {
    // Backend confirms all three agent types share one replace domain.
    // Use a2a_agent once with targets: [] and replace: true to clear that
    // entire domain without affecting the tool family.
    agentBackendType = "a2a_agent";
  }

  if (payload.toolsChanged) {
    await postAuthorizationWithRetry({
      client_id: payload.agentName,
      client_type: AUTHORIZATION_AGENT_TYPE_MAP[payload.type],
      backend_type: "mcp_tool",
      targets: payload.tools,
    });
  }
  if (payload.agentsChanged) {
    // authorize() maps every concrete agent type to the same agent family.
    // authorize_agents() resolves each target's actual type by name, so send
    // all targets together using the first selected agent's type as the entry.
    await postAuthorizationWithRetry({
      client_id: payload.agentName,
      client_type: AUTHORIZATION_AGENT_TYPE_MAP[payload.type],
      backend_type: agentBackendType,
      targets: payload.agents,
    });
  }
}

async function submitAuthorizationChange(
  payload: AuthorizationSubmitPayload,
  agentTypes: AgentTypeMap
): Promise<void> {
  await submitAuthorization(payload, agentTypes);
}

async function fetchAuthorizationMap(): Promise<AuthorizationMap> {
  const response = await fetch(AUTHORIZATION_MAP_ENDPOINT, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Failed to load authorization map: ${response.status}`);
  }
  const result = await response.json();
  if (result?.code !== 0) {
    throw new Error("Authorization map API reported a business error");
  }
  return result.data ?? {};
}

function applyAuthorizationMap(
  rows: AuthorizationRow[],
  authMap: AuthorizationMap
): AuthorizationRow[] {
  return rows.map((row) => {
    const tools = new Set<string>();
    const agents = new Set<string>();
    for (const item of authMap[row.agentName] ?? []) {
      if (item.backend_type === "mcp_tool") {
        tools.add(item.backend_name);
      } else if (
        item.backend_type === "a2a_agent" ||
        item.backend_type === "mcp_agent" ||
        item.backend_type === "anp_agent"
      ) {
        agents.add(item.backend_name);
      }
    }
    return { ...row, tools: Array.from(tools), agents: Array.from(agents) };
  });
}

function StatItem({
  label,
  value,
  dotClassName,
}: {
  label: string;
  value: number;
  dotClassName: string;
}) {
  return (
    <div className="authz-stat-item flex items-center gap-2 text-sm text-muted-foreground">
      <span className={`h-2 w-2 rounded-full ${dotClassName}`} />
      <span>
        {value} {label}
      </span>
    </div>
  );
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-[#4EB2FD]/30 bg-white/5">
        <ShieldCheck className="h-6 w-6 text-[#61DFFF]" />
      </div>
      <p className="text-base text-foreground">{title}</p>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function LoadingState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <Loader2 className="mb-4 h-8 w-8 animate-spin text-[#61DFFF]" />
      <p className="text-base text-foreground">{title}</p>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function getDefaultTransferForm(
  row: Pick<AuthorizationRow, "agentName" | "tools" | "agents">,
  mode: "authorize" | "change"
): AuthorizationDialogFormData {
  return {
    agentName: mode === "change" ? row.agentName : "",
    selectedTools: mode === "change" ? row.tools : [],
    selectedAgents: mode === "change" ? row.agents : [],
  };
}

export function AuthorizationPage() {
  const [activeTab, setActiveTab] = useState<AuthorizationTabType>("a2a");
  const [authorizationRows, setAuthorizationRows] =
    useState<AuthorizationRowMap>(initialAuthorizationRows);
  const [selectedRowIds, setSelectedRowIds] = useState<SelectedRowMap>(initialSelectedRows);
  const [dialog, setDialog] = useState<{
    mode: AuthorizationDialogMode;
    row: AuthorizationRow;
    tab: AuthorizationTabType;
  } | null>(null);
  const [dialogForm, setDialogForm] = useState<AuthorizationDialogFormData | null>(null);
  const [dialogBatchAddNames, setDialogBatchAddNames] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const agentTypes = useRef<AgentTypeMap>(new Map());
  const submitting = useRef(false);

  const currentRows = authorizationRows[activeTab];
  const currentSelectedIds = selectedRowIds[activeTab];
  const authorizationStats = buildAuthorizationStats(authorizationRows);

  const selectedRows = currentRows.filter((item) =>
    currentSelectedIds.includes(item.id)
  );

  const isRowSelectable = (row: AuthorizationRow) => {
    if (!firstSelectedRow) return true;

    if (currentSelectedIds.includes(row.id)) return true;

    return isSameAuthorizationConfig(firstSelectedRow, row);
  };

  const firstSelectedRow = selectedRows[0];

  const normalizeList = (list: string[]) => [...list].sort().join("|");

  const isSameAuthorizationConfig = (
    a: AuthorizationRow,
    b: AuthorizationRow
  ) => {
    return (
      normalizeList(a.tools) === normalizeList(b.tools) &&
      normalizeList(a.agents) === normalizeList(b.agents)
    );
  };

  const fetchAgentOptions = async (keyword?: string): Promise<string[]> => {
    const clientType = AUTHORIZATION_AGENT_TYPE_MAP[activeTab];
    const params = new URLSearchParams();

    if (keyword?.trim()) {
      params.set("keyword", keyword.trim());
    }

    params.set("client_type", clientType);

    const requestUrl = `${AUTHORIZATION_AGENT_SEARCH_ENDPOINT}?${params.toString()}`;

    try {
      const response = await fetch(requestUrl, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error(`Failed to load agent options: ${response.status}`);
      }

      const result = await response.json();
      const rows = Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : [];

      return rows
        .map((item) => {
          if (typeof item === "string") return item;
          const name = String(item.agentName ?? item.name ?? item.agent ?? "");
          rememberAgentType(agentTypes.current, name,
            item.backend_type ?? item.type ?? item.agent_type ?? item.client_type);
          return name;
        })
        .filter(Boolean);
    } catch (error) {
      console.error("[authorization] agent search failed:", error);
      return [];
    }
  };

  const allRowsSelected =
    currentRows.length > 0 && currentSelectedIds.length === currentRows.length;
  const someRowsSelected =
    currentSelectedIds.length > 0 && currentSelectedIds.length < currentRows.length;

  const loadPageData = async () => {
    setIsLoading(true);
    try {
      const [a2aRows, mcpRows, anpRows, authMap] = await Promise.all([
        fetchAuthorizationList("a2a"),
        fetchAuthorizationList("mcp"),
        fetchAuthorizationList("anp"),
        fetchAuthorizationMap(),
      ]);
      for (const row of [...a2aRows, ...mcpRows, ...anpRows]) {
        rememberAgentType(agentTypes.current, row.agentName, row.agentType);
      }
      for (const items of Object.values(authMap)) {
        for (const item of items) {
          rememberAgentType(agentTypes.current, item.backend_name, item.backend_type);
        }
      }
      setAuthorizationRows({
        a2a: applyAuthorizationMap(a2aRows, authMap),
        mcp: applyAuthorizationMap(mcpRows, authMap),
        anp: applyAuthorizationMap(anpRows, authMap),
      });
    } catch (error) {
      toast.error("授权数据加载失败，请检查接口返回");
    } finally {
      setIsLoading(false);
    }
  };

  const refreshAuthorizationMap = async () => {
    const authMap = await fetchAuthorizationMap();
    setAuthorizationRows((current) => ({
      a2a: applyAuthorizationMap(current.a2a, authMap),
      mcp: applyAuthorizationMap(current.mcp, authMap),
      anp: applyAuthorizationMap(current.anp, authMap),
    }));
  };

  useEffect(() => {
    void loadPageData();
  }, []);

  const updateSelectedIds = (
    tab: AuthorizationTabType,
    updater: (currentIds: string[]) => string[]
  ) => {
    setSelectedRowIds((current) => ({
      ...current,
      [tab]: updater(current[tab]),
    }));
  };

  const toggleSelectedRow = (tab: AuthorizationTabType, id: string) => {
    updateSelectedIds(tab, (currentIds) =>
      currentIds.includes(id) ? currentIds.filter((item) => item !== id) : [...currentIds, id]
    );
  };

  const toggleAllRows = (tab: AuthorizationTabType) => {
    const rows = authorizationRows[tab];
    const selectedIds = selectedRowIds[tab];

    if (rows.length === 0) return;

    if (selectedIds.length > 0) {
      const firstSelectedRow = rows.find((row) => row.id === selectedIds[0]);

      if (!firstSelectedRow) return;

      const selectableIds = rows
        .filter((row) => isSameAuthorizationConfig(firstSelectedRow, row))
        .map((row) => row.id);

      const alreadySelectedAllSelectable = selectableIds.every((id) =>
        selectedIds.includes(id)
      );

      setSelectedRowIds((current) => ({
        ...current,
        [tab]: alreadySelectedAllSelectable ? [] : selectableIds,
      }));

      return;
    }

    const firstRow = rows[0];

    const selectableIds = rows
      .filter((row) => isSameAuthorizationConfig(firstRow, row))
      .map((row) => row.id);

    setSelectedRowIds((current) => ({
      ...current,
      [tab]: selectableIds,
    }));
  };

  const openBatchDialog = (mode: AuthorizationDialogMode) => {
    const selectedRows = currentRows.filter((item) => currentSelectedIds.includes(item.id));

    if (selectedRows.length === 0) {
      toast.error(t("dialog.messages.selectAgentFirst"));
      return;
    }

    const primaryRow = selectedRows[0];
    const selectedAgentNames = selectedRows.map((item) => item.agentName);

    setDialog({ mode, row: primaryRow, tab: activeTab });

    const form = getDefaultTransferForm(
      primaryRow,
      mode === "detail" ? "change" : mode
    );

    setDialogForm({
      ...form,
      agentName: selectedAgentNames,
      selectedTools: mode === "authorize" ? [] : form.selectedTools,
      selectedAgents: mode === "authorize" ? [] : form.selectedAgents,
    });

    setDialogBatchAddNames(selectedRows.map((item) => item.agentName));
  };

  const openRowDialog = async (mode: AuthorizationDialogMode, row: AuthorizationRow) => {
    console.log("[authorization] openRowDialog called:", mode, row);

    let batchNames: string[] = [];

    if (mode === "change") {
      if (currentSelectedIds.includes(row.id) && currentSelectedIds.length > 1) {
        batchNames = currentRows
          .filter((item) => currentSelectedIds.includes(item.id))
          .map((item) => item.agentName);
      } else {
        batchNames = await fetchBatchAuthorizedAgents(row.id, authorizationRows[activeTab]);
      }
    }

    setDialog({ mode, row, tab: activeTab });

    setDialogForm(mode === "detail" ? null : getDefaultTransferForm(row, mode));

    setDialogBatchAddNames(batchNames.length > 1 ? batchNames : []);
  };

  const closeDialog = () => {
    setDialog(null);
    setDialogForm(null);
    setDialogBatchAddNames([]);
  };

  const handleSubmitDialog = async () => {
    if (!dialog || !dialogForm || submitting.current) return;

    const targetAgentNames =
      dialogBatchAddNames.length > 0
        ? dialogBatchAddNames
        : [dialog.row.agentName];

    const selectedTools = dialogForm.selectedTools;

    const selectedAgents = dialogForm.selectedAgents.filter(
      (name) => !targetAgentNames.includes(name)
    );

    console.log("[submit selected]", {
      tools: selectedTools,
      agents: selectedAgents,
    });

    // Authorize opens with empty selections; change opens with existing ones.
    // Compare against that initial form so an untouched family is not cleared.
    const initialForm = getDefaultTransferForm(
      dialog.row,
      dialog.mode === "authorize" ? "authorize" : "change"
    );

    const payload: AuthorizationSubmitPayload = {
      type: dialog.tab,
      id: targetAgentNames.join(","),
      agentName: targetAgentNames,
      tools: selectedTools,
      agents: selectedAgents,
      toolsChanged: authorizationSelectionChanged(selectedTools, initialForm.selectedTools),
      agentsChanged: authorizationSelectionChanged(
        selectedAgents,
        initialForm.selectedAgents.filter((name) => !targetAgentNames.includes(name))
      ),
    };

    // if (
    //   dialogForm.selectedTools.length === 0 &&
    //   dialogForm.selectedAgents.length === 0
    // ) {
    //   toast.error("请选择至少一个工具或智能体");
    //   return;
    // }

    submitting.current = true;

    try {
      console.log("[authorization payload]", payload);

      if (dialog.mode === "authorize") {
        await submitAuthorization(payload, agentTypes.current);
      } else if (dialog.mode === "change") {
        await submitAuthorizationChange(payload, agentTypes.current);
      }

      await refreshAuthorizationMap();

      toast.success(
        dialog.mode === "authorize"
          ? t("dialog.messages.authorizeSuccess")
          : t("dialog.messages.changeSuccess")
      );

      closeDialog();
    } catch (error) {
      console.error("[authorization] submit failed:", error);
      toast.error(error instanceof Error ? error.message : "授权提交失败，请检查接口返回");
    } finally {
      submitting.current = false;
    }
  };

  return (
    <div className="gw-page authz-page container mx-auto px-4 py-8">
      <div className="authz-header mb-6">
        <h1 className="page-title tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-muted-foreground text-primary-cyan-50">{t("pageDescription")}</p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as AuthorizationTabType)}
        className="space-y-5"
      >
        <div className="relative">
          <TabsList className="gap-6 bg-transparent p-0">
            {(["a2a", "mcp", "anp"] as AuthorizationTabType[]).map((tab) => (
              <TabsTrigger
                key={tab}
                value={tab}
                className="rounded-none px-0 pb-2 pt-0 text-sm font-['PingFang_SC'] text-[14px] font-normal leading-[28px]"
              >
                {t(`tabs.${tab}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="absolute bottom-0 left-0 h-px w-full bg-[rgba(78,178,253,0.2)]" />
        </div>

        <div className="authz-stats flex flex-wrap items-center gap-6 text-sm text-muted-foreground">
          <StatItem
            label={t("stats.a2aAgent")}
            value={authorizationStats.a2aAgentCount}
            dotClassName="bg-emerald-400"
          />
          <StatItem
            label={t("stats.mcpAgent")}
            value={authorizationStats.mcpAgentCount}
            dotClassName="bg-amber-400"
          />
          <StatItem
            label={t("stats.anpAgent")}
            value={authorizationStats.anpAgentCount}
            dotClassName="bg-cyan-400"
          />
        </div>

        <div className="authz-actions mb-5 mt-0 flex items-center gap-4">
          <Button
            className={primaryBatchButtonClass}
            disabled={isLoading || currentRows.length === 0}
            onClick={() => openBatchDialog("authorize")}
          >
            {t("actions.batchAuthorize")}
          </Button>
          <Button
            className={secondaryBatchButtonClass}
            disabled={isLoading || currentRows.length === 0}
            onClick={() => openBatchDialog("change")}
          >
            {t("actions.batchChange")}
          </Button>
        </div>

        <Card className="authz-table-card py-0" style={{ border: "none" }}>
          <CardContent className="p-0">
            {isLoading ? (
              <LoadingState
                title={t("loading.title")}
                description={t("loading.description")}
              />
            ) : currentRows.length === 0 ? (
              <EmptyState
                title={t("empty.noAgentResults")}
                description={t("empty.noAgentResultsHint")}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[55px] pl-5 pr-0">
                      <Checkbox
                        className={tableCheckboxClass}
                        checked={
                          allRowsSelected ? true : someRowsSelected ? "indeterminate" : false
                        }
                        onCheckedChange={() => toggleAllRows(activeTab)}
                        aria-label={t("actions.batchAuthorize")}
                      />
                    </TableHead>
                    <TableHead>{t("table.agentName")}</TableHead>
                    <TableHead>{t("table.serviceAddress")}</TableHead>
                    <TableHead>{t("table.tools")}</TableHead>
                    <TableHead>{t("table.agents")}</TableHead>
                    <TableHead className="text-left">{t("table.actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {currentRows.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="w-[55px] pl-5 pr-0">
                        <Checkbox
                          className={tableCheckboxClass}
                          checked={currentSelectedIds.includes(item.id)}
                          disabled={!isRowSelectable(item)}
                          onCheckedChange={() => {
                            if (!isRowSelectable(item)) return;
                            toggleSelectedRow(activeTab, item.id);
                          }}
                          title={
                            !isRowSelectable(item)
                              ? "服务端工具或服务端智能体配置不一致，不能批量选择"
                              : undefined
                          }
                          aria-label={`${t("table.agentName")} ${item.agentName}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{item.agentName}</TableCell>
                      <TableCell className="max-w-[260px] truncate">
                        {item.serviceAddress}
                      </TableCell>
                      <TableCell className="max-w-[320px] whitespace-normal">
                        <ResourceTags items={item.tools} />
                      </TableCell>
                      <TableCell className="max-w-[320px] whitespace-normal">
                        <ResourceTags items={item.agents} />
                      </TableCell>
                      <TableCell className="text-left">
                        <div className="flex items-center justify-start gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openRowDialog("authorize", item)}
                            className={tableActionButtonClass}
                          >
                            {t("actions.authorize")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openRowDialog("change", item)}
                            className={tableActionButtonClass}
                          >
                            {t("actions.change")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openRowDialog("detail", item)}
                            className={tableActionButtonClass}
                          >
                            {t("actions.detail")}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </Tabs>

      {console.log("[authorization debug]", {
        dialog,
        dialogForm,
      })}
      <AuthorizationDialog
        open={!!dialog}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
        mode={
          dialog?.mode === "authorize" ? "create" : dialog?.mode === "change" ? "update" : "detail"
        }
        title={
          dialog?.mode === "authorize"
            ? t("dialog.agentAuthorizeTitle")
            : dialog?.mode === "change"
              ? t("dialog.agentChangeTitle")
              : t("dialog.agentDetailTitle")
        }
        description={
          dialog?.mode === "authorize"
            ? t("dialog.agentAuthorizeDescription")
            : dialog?.mode === "change"
              ? t("dialog.agentChangeDescription")
              : t("dialog.agentDetailDescription")
        }
        data={
          dialog
            ? {
              id: dialog.row.id,
              agentName: dialog.row.agentName,
              serviceAddress: dialog.row.serviceAddress,
              tools: dialog.row.tools,
              agents: dialog.row.agents,
            }
            : null
        }
        formData={dialogForm}
        onFormDataChange={setDialogForm}
        onSubmit={handleSubmitDialog}
        confirmText={
          dialog?.mode === "authorize" ? t("actions.confirmAuthorize") : t("actions.confirmChange")
        }
        cancelText={tCommon("cancel")}
        closeText={t("actions.close")}
        primaryButtonClassName={primaryBatchButtonClass}
        secondaryButtonClassName={secondaryBatchButtonClass}
        fetchToolOptions={fetchToolOptions}
        fetchAgentOptions={fetchAgentOptions}
        batchAddNames={dialogBatchAddNames}
      />
    </div>
  );
}
