// @ts-nocheck - verbatim copy from old project
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Trash2, Loader2, AlertCircle, Copy, Save } from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import { toast } from "sonner";
import { Info } from "lucide-react";
function useServer() { return { connectionError: null, refreshListeners: async () => { } }; }
const _am: Record<string, string> = { "title": "智能体管理", "pageDescription": "管理 MCP、A2A、ANP 智能体的注册与配置", "createAgent": "注册智能体", "editAgent": "编辑智能体", "agentName": "名称", "serviceAddress": "服务地址", "agentType": "类型", "authConfig": "认证方式", "authTypes.none": "无认证", "authTypes.apiKey": "API Key", "authTypes.oauthStatic": "OAuth (静态)", "authTypes.oauthDynamic": "OAuth (动态)", "authTypes.apiKeyAndOauthStatic": "API Key + OAuth (静态)", "authTypes.apiKeyAndOauthDynamic": "API Key + OAuth (动态)", "placeholders.agentName": "输入智能体名称", "placeholders.serviceAddress": "http://example.com:8080", "placeholders.apiKey": "输入 API Key", "placeholders.clientId": "输入 Client ID", "placeholders.clientSecret": "输入 Client Secret", "stats.total": "总计 {count}", "stats.mcp": "MCP {count}", "stats.a2a": "A2A {count}", "stats.anp": "ANP {count}", "tabs.config": "智能体配置", "tabs.query": "智能体查询", "table.seq": "序号", "table.agentName": "名称", "table.agentType": "类型", "table.registerType": "注册类型", "table.serviceAddress": "服务地址", "table.gatewayPort": "网关端口", "table.authApiKey": "Auth API Key", "table.allocatedApiKey": "分配的 API Key", "table.actions": "操作", "tooltips.authApiKey": "向智能体服务鉴权时使用的 API Key", "tooltips.allocatedApiKey": "网关分配给客户端使用的 API Key", "messages.loadFailed": "加载智能体列表失败", "messages.deleteSuccess": "删除成功", "messages.deleteFailed": "删除失败", "messages.createSuccess": "注册成功", "messages.updateSuccess": "更新成功", "messages.createFailed": "注册失败", "messages.updateFailed": "更新失败", "messages.fillRequiredFields": "请填写必填字段", "registerTypeStatic": "静态注册", "registerTypeDynamic": "动态注册", "remoteAgentTip": "远程智能体不可删除", "noAgents": "暂无智能体", "noQueryData": "暂无查询数据", "domainPlaceholder": "请输入 Domain", "domainExample": "例如：agent.example.com" };
const _cm: Record<string, string> = { "edit": "编辑", "delete": "删除", "cancel": "取消", "save": "保存", "confirm": "确认", "confirmDeleteMessage": "确定要删除吗？此操作不可撤销。" };
function _t(m: Record<string, string>) { return (k: string, v?: any) => { let r = m[k] || k; if (v) Object.entries(v).forEach(([key, val]) => r = r.replace(`{${key}}`, String(val))); return r; }; }
const t = _t(_am);
const tCommon = _t(_cm);
function useTranslations(ns?: string) { return ns === "common" ? tCommon : t; }

// 智能体类型定义
interface Agent {
    id: string;
    name: string;
    type: "mcp" | "a2a" | "anp";
    status: "online" | "offline";
    serviceAddress: string;
    port?: number;
    authConfig?: string;
    apikeyToken?: string;
    gwApikeyToken?: string;
    clientId?: string;
    clientSecret?: string;
    registerType?: "static" | "dynamic";
    registerTypeLabel?: string;
    source?: "local" | "remote";
}

// 认证方式枚举 - MCP 和 A2A 统一使用 6 种
type AuthType =
    | "none"
    | "apiKey"
    | "oauthStatic"
    | "oauthDynamic"
    | "apiKeyAndOauthStatic"
    | "apiKeyAndOauthDynamic";

type AgentType = Agent["type"];

const AUTH_TYPE_OPTIONS: { value: AuthType; labelKey: keyof typeof AUTH_TYPE_LABEL_KEYS }[] = [
    { value: "none", labelKey: "none" },
    { value: "apiKey", labelKey: "apiKey" },
    { value: "oauthStatic", labelKey: "oauthStatic" },
    { value: "oauthDynamic", labelKey: "oauthDynamic" },
    { value: "apiKeyAndOauthStatic", labelKey: "apiKeyAndOauthStatic" },
    { value: "apiKeyAndOauthDynamic", labelKey: "apiKeyAndOauthDynamic" },
];

const AUTH_TYPE_LABEL_KEYS = {
    none: "authTypes.none",
    apiKey: "authTypes.apiKey",
    oauthStatic: "authTypes.oauthStatic",
    oauthDynamic: "authTypes.oauthDynamic",
    apiKeyAndOauthStatic: "authTypes.apiKeyAndOauthStatic",
    apiKeyAndOauthDynamic: "authTypes.apiKeyAndOauthDynamic",
} as const;

const getAgentApiUrl = (type: AgentType, internal = false) =>
    `/agent-api/register/${type}${internal ? "-internal" : ""}`;

const getAgentTypeLabel = (type: AgentType) => {
    if (type === "mcp") return "MCP Agent";
    if (type === "a2a") return "A2A Agent";
    return "ANP Agent";
};

const resolveAuthType = (item: any, type: AgentType): AuthType => {
    if (type === "anp") {
        return "none";
    }

    if (item.gw_apikey_token && item.client_id) {
        return "apiKeyAndOauthStatic";
    }

    if (item.gw_apikey_token) {
        return "apiKey";
    }

    if (item.client_id) {
        return "oauthStatic";
    }

    return "none";
};

// 可复制带 Tooltip 的单元格组件
const CopyableCell = ({
    content,
    placeholder = "—",
}: {
    content?: string;
    placeholder?: string;
}) => {
    if (!content) return <span className="agent-empty-dash">{placeholder}</span>;

    const truncated = content.length > 25 ? `${content.substring(0, 25)}...` : content;

    const handleCopy = (e: React.MouseEvent, text: string) => {
        e.stopPropagation();
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => toast.success("已复制到剪贴板")).catch(() => fallbackCopy(text));
        } else {
            fallbackCopy(text);
        }
    };
    function fallbackCopy(text: string) {
        const el = document.createElement("textarea");
        el.value = text; el.style.position = "fixed"; el.style.opacity = "0";
        document.body.appendChild(el); el.select();
        document.execCommand("copy"); document.body.removeChild(el);
        toast.success("已复制到剪贴板");
    }

    return (
        <TooltipProvider>
            <Tooltip delayDuration={200}>
                <TooltipTrigger asChild>
                    <span
                        className="agent-copy-value font-mono text-sm truncate block cursor-pointer hover:text-primary transition-colors"
                        onClick={(e) => handleCopy(e, content)}
                    >
                        {truncated}
                    </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-md">
                    <div className="flex items-center gap-2">
                        <span className="text-xs font-mono break-all">{content}</span>
                        <button
                            onClick={(e) => handleCopy(e, content)}
                            className="text-xs text-primary hover:underline shrink-0 flex items-center gap-1"
                        >
                            <Copy className="h-3 w-3" />
                            复制
                        </button>
                    </div>
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
};

// Gateway API SectionName: 小写字母、数字、'-' 和 '.'；'+' 和 '_' 为 MCP 保留分隔符
const AGENT_NAME_MAX_LEN = 253;
const AGENT_NAME_RE =
    /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;

function getAgentNameError(name: string): string | null {
    const trimmed = name.trim();
    if (!trimmed) return null;
    if (trimmed.length > AGENT_NAME_MAX_LEN) {
        return `名称长度不能超过 ${AGENT_NAME_MAX_LEN} 个字符`;
    }
    if (!AGENT_NAME_RE.test(trimmed)) {
        return "名称须符合 Gateway API SectionName 规则（小写字母、数字、'-' 和 '.'，不能以 '-' 开头或结尾；'+' 和 '_' 为 MCP 保留分隔符）";
    }
    return null;
}

export function AgentManagementPage() {
    const { connectionError, refreshListeners } = useServer();

    const [agents, setAgents] = useState<Agent[]>([]);
    const [dynamicAgents, setDynamicAgents] = useState<Agent[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [activeTab, setActiveTab] = useState("static");
    const [formData, setFormData] = useState({
        name: "",
        type: "mcp" as "mcp" | "a2a" | "anp",
        serviceAddress: "",
        authType: "none" as AuthType,
    });
    const [nameError, setNameError] = useState("");

    const [apiKeyValue, setApiKeyValue] = useState("");
    const [clientIdValue, setClientIdValue] = useState("");
    const [clientSecretValue, setClientSecretValue] = useState("");
    const [dynamicOAuthData, setDynamicOAuthData] = useState<{
        clientId: string;
        clientSecret: string;
    } | null>(null);

    const localAgents = agents.filter(agent => agent.source === "local");
    // Domain 相关状态
    const [domain, setDomain] = useState("");
    const [savedDomain, setSavedDomain] = useState("");
    const [isSavingDomain, setIsSavingDomain] = useState(false);
    const [isEditingDomain, setIsEditingDomain] = useState(false);
    const clearAuthFields = () => {
        setApiKeyValue("");
        setClientIdValue("");
        setClientSecretValue("");
        setDynamicOAuthData(null);
    };

    // 加载 Gateway 配置（Domain）
    const loadGatewayConfig = useCallback(async () => {
        try {
            const response = await fetch("/agent-api/register/config", {
                method: "GET",
                headers: {
                    "Content-Type": "application/json",
                },
            });

            if (response.ok) {
                const data = await response.json();
                const nextDomain = data.gw_domain || "";
                setDomain(nextDomain);
                setSavedDomain(nextDomain);
            } else if (response.status === 404) {
                console.log("Gateway config not found, using defaults");
                setDomain("");
                setSavedDomain("");
            } else {
                const errorText = await response.text();
                console.error("Failed to load gateway config:", response.status, errorText);
                toast.error("加载配置失败");
            }
        } catch (error) {
            console.error("Error loading gateway config:", error);
        }
    }, []);

    // 加载静态配置的智能体列表
    const loadAgents = useCallback(async () => {
        setIsLoading(true);
        try {
            const [mcpResponse, a2aResponse, anpResponse] = await Promise.all([
                fetch(getAgentApiUrl("mcp", true)),
                fetch(getAgentApiUrl("a2a", true)),
                fetch(getAgentApiUrl("anp", true)),
            ]);

            const readAgentList = async (response: Response, type: AgentType) => {
                if (!response.ok) {
                    const errorText = await response.text();
                    console.error(`Failed to load ${type} agents:`, response.status, errorText);
                    return [];
                }

                try {
                    return await response.json();
                } catch (error) {
                    console.error(`Failed to parse ${type} agents response:`, error);
                    return [];
                }
            };

            const [mcpData, a2aData, anpData] = await Promise.all([
                readAgentList(mcpResponse, "mcp"),
                readAgentList(a2aResponse, "a2a"),
                readAgentList(anpResponse, "anp"),
            ]);

            const mapAgentList = (data: any, type: AgentType): Agent[] =>
                (Array.isArray(data) ? data : []).map((item: any) => {
                    const portNum = Number(item.port);
                    return {
                        id: String(item.id),
                        name: item.name,
                        type,
                        status: "online" as const,
                        serviceAddress: item.url,
                        port: item.port != null && item.port !== "" && Number.isFinite(portNum) ? portNum : undefined,
                        apikeyToken: item.apikey_token,
                        gwApikeyToken: item.gw_apikey_token,
                        clientId: item.client_id,
                        clientSecret: item.client_secret,
                        registerType: item.source === "remote" ? undefined : ("static" as const),
                        registerTypeLabel: item.source === "remote" ? "-" : t("registerTypeStatic"),
                        source: item.source || "local",
                        authConfig: resolveAuthType(item, type),
                    };
                });

            const mcpAgents = mapAgentList(mcpData, "mcp");
            const a2aAgents = mapAgentList(a2aData, "a2a");
            const anpAgents = mapAgentList(anpData, "anp");

            setAgents([...mcpAgents, ...a2aAgents, ...anpAgents]);
        } catch (error) {
            console.error("Error loading agents:", error);
            toast.error(t("messages.loadFailed"));
        } finally {
            setIsLoading(false);
        }
    }, [t]);

    // 加载动态获取的智能体列表
    const loadDynamicAgents = useCallback(async () => {
        const mockDynamicAgents: Agent[] = [];
        setDynamicAgents(mockDynamicAgents);
    }, []);

    useEffect(() => {
        loadAgents();
        loadDynamicAgents();
        loadGatewayConfig();
    }, [loadAgents, loadDynamicAgents, loadGatewayConfig]);

    const hasRegisteredAgents = agents.length > 0;
    const domainConfigured = savedDomain.trim() !== "";

    useEffect(() => {
        if (!hasRegisteredAgents || !isEditingDomain) return;
        setIsEditingDomain(false);
        setDomain(savedDomain);
    }, [hasRegisteredAgents, isEditingDomain, savedDomain]);

    useEffect(() => {
        if (formData.type === "anp" && formData.authType !== "none") {
            setFormData((current) => ({
                ...current,
                authType: "none",
            }));
            clearAuthFields();
        }
    }, [formData.type, formData.authType]);

    const handleAgentTypeChange = (type: AgentType) => {
        setFormData((current) => ({
            ...current,
            type,
            authType: type === "anp" ? "none" : current.authType,
        }));

        if (type === "anp") {
            clearAuthFields();
        }
    };

    const handleCreate = () => {
        if (!savedDomain.trim()) {
            toast.error("请先完成 Domain 配置并保存");
            return;
        }
        setEditingAgent(null);
        setFormData({
            name: "",
            type: "mcp",
            serviceAddress: "",
            authType: "none",
        });
        clearAuthFields();
        setNameError("");
        setIsSaving(false);
        setDialogOpen(true);
    };

    const handleDelete = async (agent: Agent) => {
        if (!confirm(tCommon("confirmDeleteMessage") || "确定要删除吗？")) {
            return;
        }

        try {
            const AGENT_URL = getAgentApiUrl(agent.type);

            const unreg_param: any = {
                agentName: agent.name,
                agentUrl: agent.serviceAddress,
            };

            if (agent.apikeyToken) {
                unreg_param.apikey_token = agent.apikeyToken;
            }

            const response = await fetch(AGENT_URL, {
                method: "DELETE",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: agent.apikeyToken || "",
                },
                body: JSON.stringify(unreg_param),
            });

            if (response.ok) {
                toast.success(t("messages.deleteSuccess"));
                await loadAgents();
                await refreshListeners();
            } else {
                const errorData = await response.json();
                toast.error(errorData.message || t("messages.deleteFailed"));
            }
        } catch (error) {
            console.error("Error deleting agent:", error);
            toast.error(t("messages.deleteFailed"));
        }
    };

    const hasDataChanged = () => {
        if (!editingAgent) return true;

        if (formData.name !== editingAgent.name) return true;
        if (formData.serviceAddress !== editingAgent.serviceAddress) return true;
        if (formData.authType !== editingAgent.authConfig) return true;

        // API Key 变化检测
        if (formData.authType === "apiKey" && apiKeyValue !== editingAgent.gwApikeyToken) return true;

        // 静态 OAuth 变化检测
        if (formData.authType === "oauthStatic") {
            if (clientIdValue !== editingAgent.clientId) return true;
            if (clientSecretValue !== editingAgent.clientSecret) return true;
        }

        // API Key + 静态 OAuth 变化检测
        if (formData.authType === "apiKeyAndOauthStatic") {
            if (apiKeyValue !== editingAgent.gwApikeyToken) return true;
            if (clientIdValue !== editingAgent.clientId) return true;
            if (clientSecretValue !== editingAgent.clientSecret) return true;
        }

        return false;
    };

    // 获取动态 OAuth 数据
    const fetchDynamicOAuthData = async (): Promise<{
        clientId: string;
        clientSecret: string;
    } | null> => {
        try {
            // TODO: 替换为实际的后端接口
            // const response = await fetch('/api/oauth/dynamic');
            // const data = await response.json();

            // 模拟异步获取 OAuth 数据
            return new Promise((resolve) => {
                setTimeout(() => {
                    const mockData = {
                        clientId: `dynamic_client_${Date.now()}`,
                        clientSecret: `dynamic_secret_${Date.now()}`,
                    };
                    setDynamicOAuthData(mockData);
                    resolve(mockData);
                }, 500);
            });
        } catch (error) {
            console.error("获取动态 OAuth 数据失败:", error);
            toast.error("获取动态 OAuth 数据失败");
            return null;
        }
    };

    const handleSave = async () => {
        if (isSaving) return;

        if (!formData.name || !formData.serviceAddress) {
            toast.error(t("messages.fillRequiredFields"));
            return;
        }

        const agentNameError = getAgentNameError(formData.name);
        if (agentNameError) {
            setNameError(agentNameError);
            toast.error(agentNameError);
            return;
        }

        if (editingAgent && !hasDataChanged()) {
            toast.info("没有检测到数据变更");
            setDialogOpen(false);
            return;
        }

        setIsSaving(true);
        try {
            const AGENT_URL = getAgentApiUrl(formData.type);

            // MCP 和 A2A 参数结构完全一致
            const reg_param: any = {
                agentName: formData.name,
                agentUrl: formData.serviceAddress,
            };

            // 根据认证方式构建参数（MCP 和 A2A 逻辑完全一致）
            if (formData.authType !== "none") {
                reg_param.authKey = {};

                // API Key 认证
                if (formData.authType === "apiKey" && apiKeyValue) {
                    reg_param.authKey.gwToken = apiKeyValue;
                }

                // 静态 OAuth 认证
                if (formData.authType === "oauthStatic") {
                    if (clientIdValue) reg_param.authKey.gwClientId = clientIdValue;
                    if (clientSecretValue) reg_param.authKey.gwClientSecret = clientSecretValue;
                }

                // API Key + 静态 OAuth 认证
                if (formData.authType === "apiKeyAndOauthStatic") {
                    if (apiKeyValue) reg_param.authKey.gwToken = apiKeyValue;
                    if (clientIdValue) reg_param.authKey.gwClientId = clientIdValue;
                    if (clientSecretValue) reg_param.authKey.gwClientSecret = clientSecretValue;
                }

                // 动态 OAuth 认证
                if (formData.authType === "oauthDynamic") {
                    const dynamicData = await fetchDynamicOAuthData();
                    if (dynamicData) {
                        reg_param.authKey.gwClientId = dynamicData.clientId;
                        reg_param.authKey.gwClientSecret = dynamicData.clientSecret;
                    } else {
                        toast.error("获取动态 OAuth 凭证失败");
                        return;
                    }
                }

                // API Key + 动态 OAuth 认证
                if (formData.authType === "apiKeyAndOauthDynamic") {
                    if (apiKeyValue) reg_param.authKey.gwToken = apiKeyValue;
                    const dynamicData = await fetchDynamicOAuthData();
                    if (dynamicData) {
                        reg_param.authKey.gwClientId = dynamicData.clientId;
                        reg_param.authKey.gwClientSecret = dynamicData.clientSecret;
                    } else {
                        toast.error("获取动态 OAuth 凭证失败");
                        return;
                    }
                }

                // 如果没有添加任何认证字段，删除 authKey
                if (Object.keys(reg_param.authKey).length === 0) {
                    delete reg_param.authKey;
                }
            }

            let response;

            if (editingAgent) {
                response = await fetch(AGENT_URL, {
                    method: "PUT",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify(reg_param),
                });
            } else {
                response = await fetch(AGENT_URL, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify(reg_param),
                });
            }

            if (response.ok) {
                toast.success(editingAgent ? t("messages.updateSuccess") : t("messages.createSuccess"));
                await loadAgents();
                await refreshListeners();
                setDialogOpen(false);
            } else {
                const errorData = await response.json();
                toast.error(
                    errorData.message ||
                    (editingAgent ? t("messages.updateFailed") : t("messages.createFailed"))
                );
            }
        } catch (error) {
            console.error("Error saving agent:", error);
            toast.error(editingAgent ? t("messages.updateFailed") : t("messages.createFailed"));
        } finally {
            setIsSaving(false);
        }
    };

    // 顶部统计：本地注册 + 远端通告一并计入
    const allAgentsForQuery = [...agents, ...dynamicAgents];
    const totalAgents = allAgentsForQuery.length;
    const totalMcpAgents = allAgentsForQuery.filter((agent) => agent.type === "mcp").length;
    const totalA2aAgents = allAgentsForQuery.filter((agent) => agent.type === "a2a").length;
    const totalAnpAgents = allAgentsForQuery.filter((agent) => agent.type === "anp").length;

    if (isLoading) {
        return (
            <div className="flex items-center justify-center h-64">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    // 保存 Domain 配置
    const handleSaveDomainConfig = async () => {
        if (agents.length > 0) {
            toast.error("已有智能体，不能修改 Domain");
            setIsEditingDomain(false);
            return;
        }
        if (!domain.trim()) {
            toast.error("请填写 Domain");
            return;
        }
        // Domain 格式验证：只允许字母、数字、连字符（-）
        const domainRegex = /^[a-zA-Z0-9-]*$/;
        if (domain && !domainRegex.test(domain)) {
            toast.error("Domain 格式不正确：只能包含字母、数字和连字符（-）");
            return;
        }

        setIsSavingDomain(true);
        try {
            const response = await fetch("/agent-api/register/config", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ gw_domain: domain || "" }),
            });

            if (response.ok) {
                toast.success("Domain 配置已保存");
                setIsEditingDomain(false);
                await loadGatewayConfig();
            } else {
                let errorMessage = "保存配置失败";
                try {
                    const errorData = await response.json();
                    if (errorData.message) {
                        errorMessage = errorData.message;
                    } else if (errorData.error) {
                        errorMessage = errorData.error;
                    }
                } catch {
                    errorMessage = response.statusText || `请求失败 (${response.status})`;
                }
                toast.error(errorMessage);
            }
        } catch (error) {
            console.error("保存配置失败:", error);
            toast.error("保存配置失败，请检查网络连接");
        } finally {
            setIsSavingDomain(false);
        }
    };
    return (
        <div className="gw-page agent-management-page container mx-auto py-8 px-4">
            <div className="agent-management-header mb-6">
                <div className="flex items-center space-x-3">
                    <div>
                        <h1 className="page-title tracking-tight">{t("title")}</h1>
                        <p className="text-muted-foreground mt-1 text-primary-cyan-50">
                            {t("pageDescription")}
                        </p>
                    </div>
                </div>

                {!isLoading && totalAgents > 0 && (
                    <div className="agent-management-stats mt-4 flex items-center space-x-6 text-sm text-muted-foreground">
                        <div className="flex items-center space-x-2">
                            <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                            <span>{t("stats.total", { count: totalAgents })}</span>
                        </div>
                        <div className="flex items-center space-x-2">
                            <div className="w-2 h-2 bg-primary rounded-full"></div>
                            <span>{t("stats.mcp", { count: totalMcpAgents })}</span>
                        </div>
                        <div className="flex items-center space-x-2">
                            <div className="w-2 h-2 bg-orange-500 rounded-full"></div>
                            <span>{t("stats.a2a", { count: totalA2aAgents })}</span>
                        </div>
                        <div className="flex items-center space-x-2">
                            <div className="w-2 h-2 bg-cyan-400 rounded-full"></div>
                            <span>{t("stats.anp", { count: totalAnpAgents })}</span>
                        </div>
                    </div>
                )}
            </div>

            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
                <div className="relative">
                    <TabsList className="bg-transparent p-0 gap-6">
                        <TabsTrigger
                            value="static"
                            className="px-0 pb-2 pt-0 text-sm font-medium font-normal text-[14px] leading-[28px] font-['PingFang_SC'] rounded-none"
                        >
                            {t("tabs.config")}
                        </TabsTrigger>
                        <TabsTrigger
                            value="query"
                            className="px-0 pb-2 pt-0 text-sm font-medium font-normal text-[14px] leading-[28px] font-['PingFang_SC'] rounded-none"
                        >
                            {t("tabs.query")}
                        </TabsTrigger>
                    </TabsList>
                    <div className="absolute bottom-0 left-0 w-full h-px bg-[rgba(78,178,253,0.2)]" />
                </div>

                <TabsContent value="static">
                    {/* Domain 配置区域 */}
                    <Card
                        className="agent-management-config mb-5"
                        style={{
                            height: "107px",
                            opacity: 1,
                            borderWidth: "1px",
                            background: "#0C80C11A",
                            border: "1px solid #265CA9",
                            backdropFilter: "blur(8px)",
                        }}
                    >
                        <CardContent className="h-full p-4">
                            <div className="flex items-center justify-between gap-6 h-full">
                                {/* Domain 输入组 - 横向排列 */}
                                <div className="agent-config-field flex-1">
                                    <div className="flex items-center gap-3">
                                        <Label
                                            htmlFor="domain-input"
                                            className="text-sm font-medium whitespace-nowrap"
                                            style={{
                                                fontFamily: "PingFang SC",
                                                fontWeight: 400,
                                                fontSize: "14px",
                                                lineHeight: "100%",
                                                letterSpacing: "0%",
                                                textAlign: "right",
                                                color: "#00C5FF",
                                                background: "transparent",
                                            }}
                                        >
                                            Domain
                                        </Label>
                                        <div className="flex-1">
                                            <Input
                                                id="domain-input"
                                                value={domain}
                                                onChange={(e) => setDomain(e.target.value)}
                                                placeholder={t("domainPlaceholder")}
                                                disabled={!isEditingDomain}
                                                style={{
                                                    width: "400px",
                                                    height: "32px",
                                                    borderRadius: "2px",
                                                    borderWidth: "1px",
                                                    background: isEditingDomain ? "#09263B1A" : "#09263B0D",
                                                    border: "1px solid #4EB2FD4D",
                                                    cursor: isEditingDomain ? "text" : "not-allowed",
                                                }}
                                            />
                                        </div>
                                    </div>
                                    <p className="text-xs text-muted-foreground mt-1.5 ml-[52px]">
                                        {t("domainExample")}
                                    </p>
                                </div>

                                {/* 按钮组 */}
                                <div className="agent-config-actions flex items-center gap-3 shrink-0">
                                    {/* 编辑按钮 */}
                                    {!isEditingDomain ? (
                                        <span title={hasRegisteredAgents ? "已有智能体，不能修改 Domain" : undefined}>
                                            <Button
                                                onClick={() => setIsEditingDomain(true)}
                                                disabled={hasRegisteredAgents}
                                                className="btn-cancel"
                                                style={{ width: "60px", minWidth: "60px", fontSize: "14px" }}
                                            >
                                                {tCommon("edit")}
                                            </Button>
                                        </span>
                                    ) : (
                                        <>
                                            {/* 取消按钮 */}
                                            <Button
                                                onClick={() => {
                                                    setIsEditingDomain(false);
                                                    loadGatewayConfig();
                                                }}
                                                className="btn-cancel"
                                                style={{ width: "60px", minWidth: "60px", fontSize: "14px" }}
                                            >
                                                {tCommon("cancel")}
                                            </Button>
                                            {/* 保存按钮 */}
                                            <Button
                                                onClick={handleSaveDomainConfig}
                                                disabled={isSavingDomain}
                                                className="btn-primary"
                                                style={{ width: "60px", minWidth: "60px", fontSize: "14px" }}
                                            >
                                                {isSavingDomain ? (
                                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                ) : (
                                                    tCommon("save")
                                                )}
                                            </Button>
                                        </>
                                    )}
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                    <div className="agent-management-actions mb-5 flex items-center justify-start gap-3">
                        <span title={domainConfigured ? undefined : "请先完成 Domain 配置并保存"}>
                            <Button
                                onClick={handleCreate}
                                disabled={!domainConfigured}
                                className="btn-primary"
                            >
                                {t("createAgent")}
                            </Button>
                        </span>
                        {!domainConfigured ? (
                            <span
                                style={{
                                    color: "#88ddff",
                                    fontFamily: "PingFang SC, Microsoft YaHei, sans-serif",
                                    fontSize: "13px",
                                    lineHeight: "20px",
                                }}
                            >
                                请先填写 Domain，并点击保存，之后才能注册智能体
                            </span>
                        ) : hasRegisteredAgents ? (
                            <span
                                style={{
                                    color: "rgba(171, 207, 235, 0.75)",
                                    fontFamily: "PingFang SC, Microsoft YaHei, sans-serif",
                                    fontSize: "13px",
                                    lineHeight: "20px",
                                }}
                            >
                                已有智能体，Domain 不能修改
                            </span>
                        ) : null}
                    </div>

                    {connectionError ? (
                        <Alert variant="destructive" className="mb-6">
                            <AlertCircle className="h-4 w-4" />
                            <AlertDescription>{connectionError}</AlertDescription>
                        </Alert>
                    ) : (
                        <Card className="agent-management-table-card is-config-table" style={{ border: "none" }}>
                            <CardContent className="p-0">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead className="w-16">{t("table.seq")}</TableHead>
                                            <TableHead>{t("table.agentName")}</TableHead>
                                            <TableHead>{t("table.agentType")}</TableHead>
                                            <TableHead>{t("table.registerType")}</TableHead>
                                            <TableHead>{t("table.serviceAddress")}</TableHead>
                                            <TableHead>{t("table.gatewayPort")}</TableHead>
                                            <TableHead>
                                                <div className="flex items-center gap-1">
                                                    {t("table.authApiKey")}
                                                    <TooltipProvider>
                                                        <Tooltip>
                                                            <TooltipTrigger asChild>
                                                                <Info className="h-3.5 w-3.5 cursor-help text-muted-foreground" />
                                                            </TooltipTrigger>
                                                            <TooltipContent side="top" className="max-w-[200px] text-center">
                                                                <p>{t("tooltips.authApiKey")}</p>
                                                            </TooltipContent>
                                                        </Tooltip>
                                                    </TooltipProvider>
                                                </div>
                                            </TableHead>
                                            <TableHead>
                                                <div className="flex items-center gap-1">
                                                    {t("table.allocatedApiKey")}
                                                    <TooltipProvider>
                                                        <Tooltip>
                                                            <TooltipTrigger asChild>
                                                                <Info className="h-3.5 w-3.5 cursor-help text-muted-foreground" />
                                                            </TooltipTrigger>
                                                            <TooltipContent side="top" className="max-w-[200px] text-center">
                                                                <p>{t("tooltips.allocatedApiKey")}</p>
                                                            </TooltipContent>
                                                        </Tooltip>
                                                    </TooltipProvider>
                                                </div>
                                            </TableHead>
                                            <TableHead className="text-right">{t("table.actions")}</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {localAgents.length === 0 ? (
                                            <TableRow>
                                                <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                                                    {t("noAgents")}
                                                </TableCell>
                                            </TableRow>
                                        ) : (
                                            localAgents.map((agent, index) => (
                                                <TableRow key={`${agent.type}-${agent.id}`}>
                                                    <TableCell>{index + 1}</TableCell>
                                                    <TableCell className="font-medium">{agent.name}</TableCell>
                                                    <TableCell>
                                                        <Badge variant="outline" className={`agent-type-tag ${agent.type}`}>{getAgentTypeLabel(agent.type)}</Badge>
                                                    </TableCell>
                                                    <TableCell>
                                                        {agent.source === "remote" ? (
                                                            <span className="agent-empty-dash">—</span>
                                                        ) : (
                                                            <Badge
                                                                variant="outline"
                                                                className={`agent-register-tag ${agent.registerType === "dynamic" ? "other" : "static"}`}
                                                            >
                                                                {agent.registerTypeLabel || t("registerTypeStatic")}
                                                            </Badge>
                                                        )}
                                                    </TableCell>
                                                    {/* 服务地址 - 带 Tooltip 和复制功能 */}
                                                    <TableCell>
                                                        <CopyableCell content={agent.serviceAddress} />
                                                    </TableCell>
                                                    {/* 网关端口 */}
                                                    <TableCell>
                                                        {agent.port != null ? (
                                                            <span className="font-mono text-sm">{agent.port}</span>
                                                        ) : (
                                                            <span className="agent-empty-dash">—</span>
                                                        )}
                                                    </TableCell>
                                                    {/* 网关 API Key - 带 Tooltip 和复制功能 */}
                                                    <TableCell>
                                                        <CopyableCell content={agent.gwApikeyToken} />
                                                    </TableCell>
                                                    {/* 分配的 API Key - 带 Tooltip 和复制功能 */}
                                                    <TableCell>
                                                        <CopyableCell content={agent.apikeyToken} />
                                                    </TableCell>
                                                    <TableCell className="text-right">
                                                        <div className="flex items-center justify-end gap-2">
                                                            <TooltipProvider>
                                                                <Tooltip>
                                                                    <TooltipTrigger asChild>
                                                                        <span className={agent.source === "remote" ? "cursor-not-allowed" : ""}>
                                                                            <Button
                                                                                variant="ghost"
                                                                                size="sm"
                                                                                onClick={() => {
                                                                                    if (agent.source === "remote") return;
                                                                                    handleDelete(agent);
                                                                                }}
                                                                                className={`agent-delete-action text-destructive hover:text-destructive hover:bg-destructive/10 ${agent.source === "remote" ? "opacity-50 pointer-events-none" : ""
                                                                                    }`}
                                                                                disabled={agent.source === "remote"}
                                                                            >
                                                                                <Trash2 className="h-4 w-4" />
                                                                                <span className="sr-only">{tCommon("delete")}</span>
                                                                            </Button>
                                                                        </span>
                                                                    </TooltipTrigger>
                                                                    {agent.source === "remote" && (
                                                                        <TooltipContent side="top">
                                                                            <p>{t("remoteAgentTip")}</p>
                                                                        </TooltipContent>
                                                                    )}
                                                                </Tooltip>
                                                            </TooltipProvider>
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            ))
                                        )}
                                    </TableBody>
                                </Table>
                            </CardContent>
                        </Card>
                    )}
                </TabsContent>

                <TabsContent value="query">
                    <Card className="agent-management-table-card is-query-table" style={{ border: "none" }}>
                        <CardContent className="p-0">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="w-16">{t("table.seq")}</TableHead>
                                        <TableHead>{t("table.agentName")}</TableHead>
                                        <TableHead>{t("table.agentType")}</TableHead>
                                        <TableHead>{t("table.registerType")}</TableHead>
                                        <TableHead>{t("table.serviceAddress")}</TableHead>
                                        <TableHead>{t("table.gatewayPort")}</TableHead>
                                        <TableHead>
                                            <div className="flex items-center gap-1">
                                                {t("table.authApiKey")}
                                                <TooltipProvider>
                                                    <Tooltip>
                                                        <TooltipTrigger asChild>
                                                            <Info className="h-3.5 w-3.5 cursor-help text-muted-foreground" />
                                                        </TooltipTrigger>
                                                        <TooltipContent side="top" className="max-w-[200px] text-center">
                                                            <p>{t("tooltips.authApiKey")}</p>
                                                        </TooltipContent>
                                                    </Tooltip>
                                                </TooltipProvider>
                                            </div>
                                        </TableHead>
                                        <TableHead>
                                            <div className="flex items-center gap-1">
                                                {t("table.allocatedApiKey")}
                                                <TooltipProvider>
                                                    <Tooltip>
                                                        <TooltipTrigger asChild>
                                                            <Info className="h-3.5 w-3.5 cursor-help text-muted-foreground" />
                                                        </TooltipTrigger>
                                                        <TooltipContent side="top" className="max-w-[200px] text-center">
                                                            <p>{t("tooltips.allocatedApiKey")}</p>
                                                        </TooltipContent>
                                                    </Tooltip>
                                                </TooltipProvider>
                                            </div>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {allAgentsForQuery.length === 0 ? (
                                        <TableRow>
                                            <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                                                {t("noQueryData")}
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        allAgentsForQuery.map((agent, index) => (
                                            <TableRow key={`query-${agent.type}-${agent.id}`}>
                                                <TableCell>{index + 1}</TableCell>
                                                <TableCell className="font-medium">{agent.name}</TableCell>
                                                <TableCell>
                                                    <Badge variant="outline" className={`agent-type-tag ${agent.type}`}>{getAgentTypeLabel(agent.type)}</Badge>
                                                </TableCell>
                                                <TableCell>
                                                    <Badge
                                                        variant="outline"
                                                        className={`agent-register-tag ${agent.registerType === "static" ? "static" : "other"}`}
                                                    >
                                                        {agent.registerTypeLabel ||
                                                            (agent.registerType === "static"
                                                                ? t("registerTypeStatic")
                                                                : t("registerTypeDynamic"))}
                                                    </Badge>
                                                </TableCell>
                                                {/* 服务地址 - 带 Tooltip 和复制功能 */}
                                                <TableCell>
                                                    <CopyableCell content={agent.serviceAddress} />
                                                </TableCell>
                                                {/* 网关端口 */}
                                                <TableCell>
                                                    {agent.port != null ? (
                                                        <span className="font-mono text-sm">{agent.port}</span>
                                                    ) : (
                                                        <span className="agent-empty-dash">—</span>
                                                    )}
                                                </TableCell>
                                                {/* 网关 API Key - 带 Tooltip 和复制功能 */}
                                                <TableCell>
                                                    <CopyableCell content={agent.gwApikeyToken} />
                                                </TableCell>
                                                {/* 分配的 API Key - 带 Tooltip 和复制功能 */}
                                                <TableCell>
                                                    <CopyableCell content={agent.apikeyToken} />
                                                </TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>

            {/* 创建/编辑智能体弹窗 - MCP 和 A2A 参数和认证方式完全一致 */}
            <Dialog
                open={dialogOpen}
                onOpenChange={(open) => {
                    if (isSaving) return;
                    setDialogOpen(open);
                    if (!open) setIsSaving(false);
                }}
            >
                <DialogContent className="agent-dialog max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{editingAgent ? t("editAgent") : t("createAgent")}</DialogTitle>
                    </DialogHeader>

                    <div className="space-y-6 py-4 text-primary-cyan">
                        {/* 智能体名称 */}
                        <div className="flex items-center gap-4">
                            <Label
                                htmlFor="agent-name-input"
                                className="flex items-center gap-1 w-24 flex-shrink-0"
                            >
                                <span className="text-red-500">*</span>
                                {t("agentName")}
                            </Label>
                            <div className="flex-1">
                                <Input
                                    id="agent-name-input"
                                    name="agent-name-input"
                                    autoComplete="new-password"
                                    value={formData.name}
                                    onChange={(e) => {
                                        const newValue = e.target.value;
                                        setFormData({ ...formData, name: newValue });
                                        if (nameError) setNameError("");
                                    }}
                                    onBlur={(e) => {
                                        setNameError(getAgentNameError(e.target.value) ?? "");
                                    }}
                                    placeholder={t("placeholders.agentName")}
                                    className={nameError ? "h-10 border-red-500" : "h-10"}
                                    disabled={!!editingAgent}
                                />
                                {nameError ? (
                                    <p className="text-xs text-red-500 mt-1 leading-relaxed">{nameError}</p>
                                ) : (
                                    <p
                                        className="text-xs mt-1 leading-relaxed"
                                        style={{ color: "rgba(136, 221, 255, 0.65)" }}
                                    >
                                        仅支持小写字母、数字、'-' 和 '.'，不能以 '-' 开头或结尾；'+' 和 '_' 为 MCP 保留分隔符
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* 服务地址 */}
                        <div className="flex items-center gap-4">
                            <Label
                                htmlFor="serviceAddress"
                                className="flex items-center gap-1 w-24 flex-shrink-0"
                            >
                                <span className="text-red-500">*</span>
                                {t("serviceAddress")}
                            </Label>
                            <Input
                                id="agent-service-address"
                                name="agent-service-address"
                                autoComplete="new-password"
                                value={formData.serviceAddress}
                                onChange={(e) => setFormData({ ...formData, serviceAddress: e.target.value })}
                                placeholder={t("placeholders.serviceAddress")}
                                className="flex-1 h-10"
                                disabled={!!editingAgent}
                            />
                        </div>

                        {/* 智能体类型 */}
                        <div className="flex items-center gap-4">
                            <Label className="flex items-center gap-1 w-24 shrink-0">
                                <span className="text-red-500">*</span>
                                {t("agentType")}
                            </Label>
                            <div className="flex items-center gap-6 flex-1">
                                <div className="flex items-center space-x-2">
                                    <input
                                        type="radio"
                                        id="type-mcp"
                                        name="agentType"
                                        checked={formData.type === "mcp"}
                                        onChange={() => handleAgentTypeChange("mcp")}
                                        className="custom-radio"
                                        disabled={!!editingAgent}
                                    />
                                    <Label
                                        htmlFor="type-mcp"
                                        className={`cursor-pointer pl-[5px] ${editingAgent ? "opacity-50" : ""}`}
                                    >
                                        MCP Agent
                                    </Label>
                                </div>
                                <div className="flex items-center space-x-2">
                                    <input
                                        type="radio"
                                        id="type-a2a"
                                        name="agentType"
                                        checked={formData.type === "a2a"}
                                        onChange={() => handleAgentTypeChange("a2a")}
                                        className="custom-radio"
                                        disabled={!!editingAgent}
                                    />
                                    <Label
                                        htmlFor="type-a2a"
                                        className={`cursor-pointer pl-1.25 ${editingAgent ? "opacity-50" : ""}`}
                                    >
                                        A2A Agent
                                    </Label>
                                </div>
                                <div className="flex items-center space-x-2">
                                    <input
                                        type="radio"
                                        id="type-anp"
                                        name="agentType"
                                        checked={formData.type === "anp"}
                                        onChange={() => handleAgentTypeChange("anp")}
                                        className="custom-radio"
                                        disabled={!!editingAgent}
                                    />
                                    <Label
                                        htmlFor="type-anp"
                                        className={`cursor-pointer pl-1.25 ${editingAgent ? "opacity-50" : ""}`}
                                    >
                                        ANP Agent
                                    </Label>
                                </div>
                            </div>
                        </div>

                        {/* 认证方式 - MCP 和 A2A 完全一致，支持全部 6 种 */}
                        <div className="flex items-center gap-4">
                            <Label htmlFor="authType" className="w-24 shrink-0">
                                {t("authConfig")}
                            </Label>
                            {/*
                ANP 只保留 none 选项，避免下拉项重复/无效渲染。
              */}
                            <Select
                                className="agent-auth-select"
                                menuClassName="agent-auth-menu"
                                value={formData.authType}
                                onValueChange={(value: AuthType) => {
                                    setFormData({ ...formData, authType: value });
                                }}
                            >
                                <SelectTrigger className="flex-1 h-10">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {AUTH_TYPE_OPTIONS.filter((option) =>
                                        formData.type === "anp" ? option.value === "none" : true
                                    ).map((option) => (
                                        <SelectItem key={option.value} value={option.value}>
                                            {t(AUTH_TYPE_LABEL_KEYS[option.labelKey])}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        {/* API Key 输入框 */}
                        {(formData.authType === "apiKey" ||
                            formData.authType === "apiKeyAndOauthStatic" ||
                            formData.authType === "apiKeyAndOauthDynamic") && (
                                <div className="flex items-center gap-4">
                                    <Label className="w-24 shrink-0">API Key</Label>
                                    <Input
                                        value={apiKeyValue}
                                        onChange={(e) => setApiKeyValue(e.target.value)}
                                        placeholder={t("placeholders.apiKey")}
                                        className="flex-1 h-10"
                                    />
                                </div>
                            )}

                        {/* 静态 OAuth 输入框 */}
                        {(formData.authType === "oauthStatic" ||
                            formData.authType === "apiKeyAndOauthStatic") && (
                                <>
                                    <div className="flex items-center gap-4">
                                        <Label className="w-24 flex-shrink-0">Client ID</Label>
                                        <Input
                                            value={clientIdValue}
                                            onChange={(e) => setClientIdValue(e.target.value)}
                                            placeholder={t("placeholders.clientId")}
                                            className="flex-1 h-10"
                                        />
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <Label className="w-24 flex-shrink-0">Client Secret</Label>
                                        <Input
                                            value={clientSecretValue}
                                            onChange={(e) => setClientSecretValue(e.target.value)}
                                            placeholder={t("placeholders.clientSecret")}
                                            className="flex-1 h-10"
                                        />
                                    </div>
                                </>
                            )}

                        {/* 动态 OAuth 提示 */}
                        {(formData.authType === "oauthDynamic" ||
                            formData.authType === "apiKeyAndOauthDynamic") && (
                                <div className="flex items-center gap-4">
                                    <Label className="w-24 flex-shrink-0"></Label>
                                    <div className="flex-1 text-sm text-muted-foreground">
                                        <p>动态 OAuth 凭证将在提交时自动获取</p>
                                        {dynamicOAuthData && (
                                            <div className="mt-2 p-2 bg-muted/30 rounded text-xs">
                                                <p>已获取动态凭证：</p>
                                                <p>Client ID: {dynamicOAuthData.clientId}</p>
                                                <p>Client Secret: {dynamicOAuthData.clientSecret}</p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                    </div>

                    <DialogFooter>
                        <Button
                            className="btn-cancel"
                            onClick={() => setDialogOpen(false)}
                            disabled={isSaving}
                        >
                            {tCommon("cancel")}
                        </Button>
                        <Button onClick={handleSave} className="btn-primary" disabled={isSaving}>
                            {isSaving ? (
                                <>
                                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                                    {editingAgent ? tCommon("save") : tCommon("confirm")}
                                </>
                            ) : editingAgent ? (
                                tCommon("save")
                            ) : (
                                tCommon("confirm")
                            )}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
