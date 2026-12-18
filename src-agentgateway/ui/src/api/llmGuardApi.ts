import { requestJson } from "./base";

export type GuardDirection = "input" | "output";
export type LlmGuardModelKind = "general";

export interface LlmGuardModelOption {
  name: string;
  provider?: string;
}

/** 与后端约定：POST 只传这 4 个字段；GET 里 mode 恒为 null，前端忽略 */
export interface LlmGuardConfig {
  enabled: boolean;
  directions: GuardDirection[];
  model_kind: LlmGuardModelKind;
  model_name: string | null;
}

interface LlmGuardApiResponse {
  code: number;
  message?: string;
  data: (Partial<LlmGuardConfig> & { mode?: unknown }) | null;
}

interface LlmGuardModelsApiResponse {
  code: number;
  message?: string;
  data: LlmGuardModelOption[] | { models?: LlmGuardModelOption[] };
}

// ========== API 模拟（与 TopologyPage 相同，改此开关即可）==========
const USE_MOCK = false;

const MOCK_GENERAL_MODELS: LlmGuardModelOption[] = [
  { name: "deepseek-v4-flash" },
  { name: "qwen2.7-plus" },
  { name: "qwen2.7-max-preview" },
  { name: "glm-5.1" },
];

let mockStore: LlmGuardConfig = {
  enabled: false,
  directions: [],
  model_kind: "general",
  model_name: null,
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertSuccess(result: { code: number; message?: string }) {
  if (result.code !== 0 && result.code !== 200) {
    throw new Error(result.message || "请求失败");
  }
}

function normalizeConfig(
  data: (Partial<LlmGuardConfig> & { mode?: unknown }) | null | undefined,
): LlmGuardConfig {
  return {
    enabled: data?.enabled === true,
    directions: Array.isArray(data?.directions) ? (data.directions as GuardDirection[]) : [],
    model_kind: "general",
    model_name: data?.model_name ?? null,
  };
}

function validateEnabledConfig(config: LlmGuardConfig) {
  if (config.enabled && config.directions.length === 0) {
    throw new Error("护栏方向至少选择一个");
  }
  if (config.enabled && !config.model_name?.trim()) {
    throw new Error("请选择模型");
  }
}

function buildSavedConfig(config: LlmGuardConfig): LlmGuardConfig {
  return {
    enabled: config.enabled,
    directions: config.directions,
    model_kind: "general",
    model_name: config.model_name,
  };
}

export function getDefaultLlmGuardDraft(
  models: LlmGuardModelOption[],
): Omit<LlmGuardConfig, "enabled"> {
  return {
    directions: ["input", "output"],
    model_kind: "general",
    model_name: models[0]?.name ?? null,
  };
}

async function fetchLlmGuardMock(): Promise<LlmGuardConfig> {
  await delay(180);
  return { ...mockStore };
}

async function fetchLlmGuardModelsMock(): Promise<LlmGuardModelOption[]> {
  await delay(120);
  return [...MOCK_GENERAL_MODELS];
}

async function saveLlmGuardMock(config: LlmGuardConfig): Promise<LlmGuardConfig> {
  await delay(config.enabled ? 280 : 200);
  validateEnabledConfig(config);
  if (!config.enabled) {
    mockStore = {
      enabled: false,
      directions: [],
      model_kind: "general",
      model_name: null,
    };
    return { ...mockStore };
  }
  mockStore = buildSavedConfig(config);
  return { ...mockStore };
}

export async function fetchLlmGuard(): Promise<LlmGuardConfig> {
  if (USE_MOCK) {
    return fetchLlmGuardMock();
  }

  const result = await requestJson<LlmGuardApiResponse>("/guard/llm");
  if (result.code !== 0 && result.code !== 200) {
    return normalizeConfig(null);
  }
  return normalizeConfig(result.data);
}

export async function fetchLlmGuardModels(): Promise<LlmGuardModelOption[]> {
  if (USE_MOCK) {
    return fetchLlmGuardModelsMock();
  }

  const result = await requestJson<LlmGuardModelsApiResponse>("/guard/llm/models");
  assertSuccess(result);
  if (Array.isArray(result.data)) {
    return result.data;
  }
  return result.data?.models ?? [];
}

export async function saveLlmGuard(config: LlmGuardConfig): Promise<LlmGuardConfig> {
  const payload = buildSavedConfig(config);
  validateEnabledConfig(payload);

  if (USE_MOCK) {
    return saveLlmGuardMock(payload);
  }

  const result = await requestJson<LlmGuardApiResponse>("/guard/llm", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  assertSuccess(result);
  return normalizeConfig(result.data ?? payload);
}

/** 停止护栏：复用 POST /guard/llm，传 enabled: false */
export async function stopLlmGuard(): Promise<LlmGuardConfig> {
  return saveLlmGuard({
    enabled: false,
    directions: [],
    model_kind: "general",
    model_name: null,
  });
}

interface LlmGuardModelUseResponse {
  code: number;
  message?: string;
  data: boolean | null;
}

/** 查询模型是否被安全护栏引用；true = 使用中不可删 */
export async function checkLlmGuardModelInUse(modelName: string): Promise<boolean> {
  const name = modelName.trim();
  if (!name) {
    throw new Error("model_name is required");
  }

  if (USE_MOCK) {
    await delay(120);
    return mockStore.enabled && mockStore.model_name === name;
  }

  const result = await requestJson<LlmGuardModelUseResponse>(
    `/guard/llm/model_use?model_name=${encodeURIComponent(name)}`,
  );
  if (result.code !== 0 && result.code !== 200) {
    throw new Error(result.message || "查询模型护栏占用失败");
  }
  return result.data === true;
}
