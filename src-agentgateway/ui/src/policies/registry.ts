import {
  Braces,
  CircuitBoard,
  FileKey2,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  Workflow,
} from "lucide-react";
import type { ComponentType } from "react";
import type { PolicyKey } from "./types";

export const policyUi: Partial<
  Record<
    PolicyKey,
    {
      title: string;
      description?: string;
      icon: ComponentType<{ size?: number }>;
      customEditor?:
      | "authorization"
      | "backendAuth"
      | "cors"
      | "extAuthz"
      | "extProc"
      | "jwtAuth"
      | "localRateLimit"
      | "mcpAuthentication"
      | "mcpAuthorization"
      | "mcpGuardrails"
      | "oidc"
      | "remoteRateLimit"
      | "transformations";
    }
  >
> = {
  apiKey: {
    title: "API 密钥",
    description: "使用 API Key 认证入站请求。",
    icon: KeyRound,
  },
  authorization: {
    title: "鉴权",
    description: "针对入站 HTTP 请求的鉴权规则。",
    icon: ShieldCheck,
    customEditor: "authorization",
  },
  backendAuth: {
    title: "后端认证",
    description: "配置网关访问后端时的认证方式。",
    icon: LockKeyhole,
    customEditor: "backendAuth",
  },
  basicAuth: {
    title: "Basic 认证",
    description:
      "使用 htpasswd 用户库中的 Basic Auth 凭据认证入站请求。",
    icon: LockKeyhole,
  },
  cors: {
    title: "CORS",
    description:
      "处理 CORS 预检请求，并为适用请求附加已配置的 CORS 响应头。",
    icon: Workflow,
    customEditor: "cors",
  },
  csrf: {
    title: "CSRF",
    description: "为浏览器请求启用 CSRF 防护。",
    icon: Shield,
  },
  extAuthz: {
    title: "外部鉴权",
    description: "通过调用外部鉴权服务对入站请求进行授权。",
    icon: CircuitBoard,
    customEditor: "extAuthz",
  },
  extProc: {
    title: "外部处理器",
    description: "将请求/响应发送到外部处理器以进行检查或改写。",
    icon: SlidersHorizontal,
    customEditor: "extProc",
  },
  guardrails: {
    title: "安全防护",
    description: "应用于所有已配置模型的请求/响应安全防护。",
    icon: Shield,
  },
  jwtAuth: {
    title: "JWT 认证",
    description: "使用 JWT Bearer Token 认证入站请求。",
    icon: FileKey2,
    customEditor: "jwtAuth",
  },
  localRateLimit: {
    title: "本地限流",
    description: "对入站请求应用本地限流。",
    icon: Timer,
    customEditor: "localRateLimit",
  },
  mcpAuthentication: {
    title: "MCP 认证",
    description: "校验 MCP 请求携带的 JWT，并配置受保护资源元数据。",
    icon: KeyRound,
    customEditor: "mcpAuthentication",
  },
  mcpAuthorization: {
    title: "MCP 鉴权",
    description: "基于 CEL 表达式对 MCP 工具调用进行鉴权。",
    icon: ShieldCheck,
    customEditor: "mcpAuthorization",
  },
  mcpGuardrails: {
    title: "MCP 安全防护",
    description: "通过远程策略处理器检查 MCP 请求与响应。",
    icon: Shield,
    customEditor: "mcpGuardrails",
  },
  oidc: {
    title: "OIDC",
    description: "通过 OIDC 授权码流程认证浏览器请求。",
    icon: Fingerprint,
    customEditor: "oidc",
  },
  remoteRateLimit: {
    title: "远程限流",
    description: "对入站请求执行远程限流检查。",
    icon: Braces,
    customEditor: "remoteRateLimit",
  },
  transformations: {
    title: "请求变更",
    description: "改写入站请求或出站响应的头、体与元数据。",
    icon: Shield,
    customEditor: "transformations",
  },
};

export function policyDescription(
  key: string,
  fallback?: string | null,
): string | undefined {
  return (
    policyUi[key as PolicyKey]?.description ?? fallback ?? undefined
  );
}
