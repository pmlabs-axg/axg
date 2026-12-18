import { requestJson } from "./base";

// ── Types ──

export type GuardAction = "deny" | "mask";
export type RuleType = "email" | "phone" | "idCard" | "custom";

export interface ApiRule {
  keyword: string;
  replacement: string;
  action: string;
  priority?: number;
}

export interface GuardConfig {
  enabled: boolean;
  rules: ApiRule[];
}

export interface GuardApiResponse {
  code: number;
  data: {
    enabled: boolean;
    rules: ApiRule[];
  };
  message?: string;
}

// ── API ──

export async function fetchGuardRequest(): Promise<GuardConfig> {
  const result = await requestJson<GuardApiResponse>("/guard/request");
  if (result.code === 0 || result.code === 200) {
    return { enabled: result.data.enabled === true, rules: result.data.rules || [] };
  }
  return { enabled: false, rules: [] };
}

export async function fetchGuardResponse(): Promise<GuardConfig> {
  const result = await requestJson<GuardApiResponse>("/guard/response");
  if (result.code === 0 || result.code === 200) {
    return { enabled: result.data.enabled === true, rules: result.data.rules || [] };
  }
  return { enabled: false, rules: [] };
}

export async function saveGuardRequest(config: GuardConfig): Promise<void> {
  const result = await requestJson<GuardApiResponse>("/guard/request", {
    method: "POST",
    body: JSON.stringify(config),
  });
  if (result.code !== 0 && result.code !== 200) {
    throw new Error(result.message || "保存失败");
  }
}

export async function saveGuardResponse(config: GuardConfig): Promise<void> {
  const result = await requestJson<GuardApiResponse>("/guard/response", {
    method: "POST",
    body: JSON.stringify(config),
  });
  if (result.code !== 0 && result.code !== 200) {
    throw new Error(result.message || "保存失败");
  }
}
