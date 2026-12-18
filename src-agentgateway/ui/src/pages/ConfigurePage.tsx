// @ts-nocheck - verbatim copy from old project, logic unchanged
import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Loader2,
  XCircle,
  AlertCircle,
  Network,
  ShieldCheck,
  Info,
  Server,
} from "lucide-react";
import { toast } from "sonner";

const _wc: Record<string, string> = {
  title: "配置管理",
  pageDescription: "管理网关地址配置",
  gatewayConfig: "网关配置",
  gatewayAddress: "网关地址",
  gatewayAddressPlaceholder: "输入 IPv4 或 IPv6 地址",
  gatewayAddressRequired: "请输入网关地址",
  gatewayAddressInvalid: "请输入有效的 IPv4 或 IPv6 地址",
  apply: "应用",
  applySuccess: "配置已保存",
  applyFailed: "保存失败",
  applyError: "保存出错",
  noChanges: "没有检测到数据变更",
  guideTitle: "配置说明",
  guideIntro: "网关地址用于标识本节点对外提供服务的访问入口，请填写本机可被其他节点或客户端访问的 IP。",
  tipRoleTitle: "地址作用",
  tipRoleDesc: "作为智能体网关的对外主机地址，影响服务注册与跨节点访问连通。",
  tipFormatTitle: "填写规范",
  tipFormatDesc: "支持标准 IPv4 或 IPv6 地址，保存前会自动校验格式是否合法。",
  tipApplyTitle: "生效方式",
  tipApplyDesc: "修改后点击「应用」写入后台配置；未变更时不会重复提交。",
  noteTitle: "温馨提示",
  noteItems: "请确认填写的地址在当前网络环境中可达；若部署环境发生变更，请及时更新并重新应用。",
};
const _t2 = (m: Record<string, string>) => (k: string, v?: any) => {
  let r = m[k] || k;
  if (v) Object.entries(v).forEach(([key, val]) => (r = r.replace(`{${key}}`, String(val))));
  return r;
};
const t = _t2(_wc);

// ============ 类型定义 ============
interface GatewayConfigResponse {
  agentgateway_host: string;
}

interface GatewayConfigRequest {
  agentgateway_host: string;
}

// ============ 校验函数 ============
const validateIPv4 = (address: string): boolean => {
  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  if (!ipv4Regex.test(address)) return false;
  const parts = address.split(".");
  return parts.every((part) => {
    const num = parseInt(part, 10);
    return num >= 0 && num <= 255;
  });
};

const validateIPv6 = (address: string): boolean => {
  return /^[a-fA-F0-9:]+$/.test(address);
};

// ============ 提取错误信息 ============
const extractErrorMessage = (result: any, defaultMessage: string): string => {
  if (result.error !== undefined && result.message) {
    return result.message;
  }
  if (result.error && typeof result.error === "string") {
    return result.error;
  }
  if (result.message && typeof result.message === "string") {
    return result.message;
  }
  return defaultMessage;
};

// ============ API 基础配置 ============
const API_BASE_URL = "/agent-api";

// ============ 主组件 ============
export function ConfigurePage() {
  const [gatewayAddress, setGatewayAddress] = useState("");
  const [gatewayError, setGatewayError] = useState("");
  const [originalGatewayAddress, setOriginalGatewayAddress] = useState("");
  const [isLoadingGateway, setIsLoadingGateway] = useState(false);

  useEffect(() => {
    fetchGatewayConfig();
  }, []);

  useEffect(() => {
    if (!gatewayAddress) {
      setGatewayError("");
      return;
    }
    const trimmed = gatewayAddress.trim();
    if (!trimmed) {
      setGatewayError(t("gatewayAddressRequired"));
      return;
    }
    const isValid = validateIPv4(trimmed) || validateIPv6(trimmed);
    setGatewayError(isValid ? "" : t("gatewayAddressInvalid"));
  }, [gatewayAddress]);

  const fetchGatewayConfig = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/register/gateway`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const data: GatewayConfigResponse = await response.json();
      if (data.agentgateway_host !== undefined) {
        setGatewayAddress(data.agentgateway_host);
        setOriginalGatewayAddress(data.agentgateway_host);
      }
    } catch (error) {
      console.error("获取网关配置失败:", error);
    }
  };

  const isGatewayChanged = gatewayAddress.trim() !== originalGatewayAddress.trim();

  const handleApply = async () => {
    if (!isGatewayChanged) {
      toast.info(t("noChanges"));
      return;
    }

    const trimmedGateway = gatewayAddress.trim();
    if (!trimmedGateway) {
      toast.warning(t("gatewayAddressRequired"));
      return;
    }
    const isGatewayValid = validateIPv4(trimmedGateway) || validateIPv6(trimmedGateway);
    if (!isGatewayValid) {
      toast.warning(t("gatewayAddressInvalid"));
      return;
    }

    setIsLoadingGateway(true);

    try {
      const gatewayRequest: GatewayConfigRequest = {
        agentgateway_host: trimmedGateway,
      };

      const gatewayResponse = await fetch(`${API_BASE_URL}/register/gateway`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(gatewayRequest),
      });

      const gatewayResult = await gatewayResponse.json();

      if (!gatewayResponse.ok) {
        const errorMsg = extractErrorMessage(gatewayResult, t("applyFailed"));
        toast.error(errorMsg);
        return;
      }

      setOriginalGatewayAddress(trimmedGateway);
      await fetchGatewayConfig();
      toast.success(t("applySuccess"));
    } catch (error) {
      console.error("应用配置失败:", error);
      toast.error(t("applyError"));
    } finally {
      setIsLoadingGateway(false);
    }
  };

  const isApplyDisabled = () => {
    if (!gatewayAddress.trim() || gatewayError) return true;
    return false;
  };

  return (
    <div className="gw-page configure-page container mx-auto py-6 px-4">
      <div className="configure-header mb-6">
        <h1 className="page-title tracking-tight" style={{ color: "#00C5FF" }}>
          {t("title")}
        </h1>
        <p className="text-muted-foreground mt-1 text-primary-cyan-50">
          {t("pageDescription")}
        </p>
      </div>

      <div className="configure-section mb-6">
        <h3
          className="text-sm font-medium mb-3"
          style={{
            color: "#00C5FF",
            fontFamily: "PingFang SC",
            fontWeight: 600,
            fontSize: "18px",
            lineHeight: "27px",
            letterSpacing: "0%",
          }}
        >
          {t("gatewayConfig")}
        </h3>
        <Card
          className="configure-card"
          style={{
            background: "#0C80C11A",
            border: "1px solid #265CA9",
            backdropFilter: "blur(8px)",
          }}
        >
          <CardContent className="p-4">
            <div className="configure-form-row flex items-start gap-4">
              <div className="configure-field flex-1">
                <div className="flex items-center gap-2">
                  <Label
                    className="text-sm whitespace-nowrap"
                    style={{ color: "#00C5FF" }}
                  >
                    <span className="text-red-500">*</span> {t("gatewayAddress")}
                  </Label>
                  <div className="relative" style={{ width: "400px" }}>
                    <Input
                      value={gatewayAddress}
                      onChange={(e) => setGatewayAddress(e.target.value)}
                      placeholder={t("gatewayAddressPlaceholder")}
                      className={gatewayError ? "border-red-500 pr-8" : ""}
                      style={{
                        width: "100%",
                        height: "32px",
                        borderRadius: "2px",
                        borderWidth: "1px",
                        background: "#09263B1A",
                        border: gatewayError ? "1px solid #ef4444" : "1px solid #4EB2FD4D",
                        opacity: 1,
                      }}
                    />
                    {gatewayError && (
                      <div className="absolute right-2 top-1/2 -translate-y-1/2">
                        <XCircle className="h-4 w-4 text-red-500" />
                      </div>
                    )}
                  </div>
                </div>
                {gatewayError && (
                  <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" />
                    {gatewayError}
                  </p>
                )}
              </div>

              <Button
                onClick={handleApply}
                disabled={isApplyDisabled() || isLoadingGateway}
                style={{
                  width: "60px",
                  height: "32px",
                  borderRadius: "2px",
                  borderWidth: "1px",
                  opacity: 1,
                  padding: 0,
                  gap: "10px",
                  background: "#08B1F933",
                  border: "1px solid #08B1F9",
                  color: "#F8FBFC",
                  fontSize: "14px",
                  fontFamily: "PingFang SC",
                  fontWeight: 400,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  marginTop: "0px",
                  whiteSpace: "nowrap",
                }}
                className="configure-apply hover:opacity-80 transition-opacity px-0"
              >
                {isLoadingGateway ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t("apply")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="configure-section configure-guide mb-6">
        <h3
          className="text-sm font-medium mb-3"
          style={{
            color: "#00C5FF",
            fontFamily: "PingFang SC",
            fontWeight: 600,
            fontSize: "18px",
            lineHeight: "27px",
          }}
        >
          {t("guideTitle")}
        </h3>

        <p className="configure-guide-intro">{t("guideIntro")}</p>

        <div className="configure-tips">
          <div className="configure-tip-card">
            <div className="configure-tip-icon">
              <Network className="h-4 w-4" />
            </div>
            <div className="configure-tip-body">
              <div className="configure-tip-title">{t("tipRoleTitle")}</div>
              <p className="configure-tip-desc">{t("tipRoleDesc")}</p>
            </div>
          </div>

          <div className="configure-tip-card">
            <div className="configure-tip-icon">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="configure-tip-body">
              <div className="configure-tip-title">{t("tipFormatTitle")}</div>
              <p className="configure-tip-desc">{t("tipFormatDesc")}</p>
            </div>
          </div>

          <div className="configure-tip-card">
            <div className="configure-tip-icon">
              <Server className="h-4 w-4" />
            </div>
            <div className="configure-tip-body">
              <div className="configure-tip-title">{t("tipApplyTitle")}</div>
              <p className="configure-tip-desc">{t("tipApplyDesc")}</p>
            </div>
          </div>
        </div>

        <div className="configure-note">
          <Info className="configure-note-icon h-4 w-4" />
          <div>
            <div className="configure-note-title">{t("noteTitle")}</div>
            <p className="configure-note-desc">{t("noteItems")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
