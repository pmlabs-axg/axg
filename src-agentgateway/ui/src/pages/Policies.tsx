import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";
import { Shield } from "lucide-react";
import { ensureLlm, ensureMcp } from "../config";
import {
  useDeleteConfigResource,
  useEffectiveGatewayConfig,
  useRawGatewayConfig,
  useRuntimeInfo,
  useUpsertPolicyResource,
} from "../hooks";
import { useSchemaHelp } from "../schemaHelp";
import {
  Panel,
  StatusBanner,
  YamlBlock,
} from "../components/Primitives";
import { PolicyDrawer } from "../policies/PolicyDrawer";
import { policyDescription, policyUi } from "../policies/registry";
import type { PolicyKey } from "../policies/types";
import {
  policyEnabled,
  policySummary,
  titleFromKey,
} from "../policies/policyUtils";
import type { GatewayConfig } from "../types";
import type { PolicyResourceKind } from "../api/configResourcesApi";

const llmPolicySections: Array<{ title: string; keys: PolicyKey[] }> = [
  {
    title: "访问控制",
    keys: [
      "cors",
      "apiKey",
      "basicAuth",
      "jwtAuth",
      "oidc",
      "authorization",
      "extAuthz",
    ] as PolicyKey[],
  },
  { title: "安全防护", keys: ["guardrails"] as PolicyKey[] },
  {
    title: "流量整形",
    keys: ["localRateLimit", "remoteRateLimit"] as PolicyKey[],
  },
  { title: "请求变更", keys: ["transformations", "extProc"] as PolicyKey[] },
];

const mcpPolicySections: Array<{ title: string; keys: PolicyKey[] }> = [
  {
    title: "MCP",
    keys: [
      "mcpAuthentication",
      "mcpAuthorization",
      "mcpGuardrails",
    ] as PolicyKey[],
  },
  {
    title: "访问控制",
    keys: ["authorization", "cors", "extAuthz", "jwtAuth"] as PolicyKey[],
  },
  {
    title: "流量整形",
    keys: ["localRateLimit", "remoteRateLimit"] as PolicyKey[],
  },
  { title: "请求变更", keys: ["transformations", "extProc"] as PolicyKey[] },
];

const mcpPolicyKeys = mcpPolicySections.flatMap((section) => section.keys);

export function PoliciesPage() {
  return (
    <PolicyCatalogPage
      title="策略"
      description="配置在模型路由之前生效的顶层行为策略"
      pageClassName="policy-catalog"
      schemaRoot="LocalLLMPolicy"
      resourceKind="llm.policy"
      sections={llmPolicySections}
      yamlDescription="只读查看当前生效的大模型策略（混合模式下含数据库资源）。"
      policies={(config) =>
        config.data?.llm?.policies as Record<string, unknown> | null | undefined
      }
      managedLinks={{
        apiKey: { to: "/llm/keys", summary: "在虚拟密钥页面管理" },
        guardrails: { to: "/security", summary: "在安全页面管理" },
      }}
      onSavePolicy={(next, key, value) => {
        const llm = ensureLlm(next);
        llm.policies ??= {};
        (llm.policies as Record<string, unknown>)[key] = value;
      }}
      onDisablePolicy={(next, key) => {
        const llm = ensureLlm(next);
        if (llm.policies)
          (llm.policies as Record<string, unknown>)[key] =
            key === "localRateLimit" ? undefined : null;
      }}
    />
  );
}

export function McpPoliciesPage() {
  return (
    <PolicyCatalogPage
      title="策略"
      description="配置 MCP 网关流量的顶层行为策略"
      pageClassName="policy-catalog"
      schemaRoot="FilterOrPolicy"
      resourceKind="mcp.policy"
      sections={mcpPolicySections}
      policyKeys={mcpPolicyKeys}
      yamlDescription="只读查看 mcp.policies。"
      policies={(config) =>
        config.data?.mcp?.policies as Record<string, unknown> | null | undefined
      }
      onSavePolicy={(next, key, value) => {
        const mcp = ensureMcp(next);
        mcp.policies ??= {};
        (mcp.policies as Record<string, unknown>)[key] = value;
      }}
      onDisablePolicy={(next, key) => {
        const mcp = ensureMcp(next);
        if (mcp.policies) delete (mcp.policies as Record<string, unknown>)[key];
      }}
    />
  );
}

export function PolicyCatalogPage(props: {
  title: string;
  description: string;
  pageClassName?: string;
  actions?: ReactNode;
  beforePolicies?: ReactNode;
  schemaRoot: string;
  resourceKind: PolicyResourceKind;
  sections: Array<{ title: string; keys: PolicyKey[] }>;
  policyKeys?: PolicyKey[];
  yamlDescription: string;
  policies: (
    config: ReturnType<typeof useEffectiveGatewayConfig>,
  ) => Record<string, unknown> | null | undefined;
  policiesDisabled?: (
    config: ReturnType<typeof useEffectiveGatewayConfig>,
  ) => boolean;
  policiesDisabledReason?: string;
  managedLinks?: Partial<Record<PolicyKey, { to: string; summary: string }>>;
  onSavePolicy: (config: GatewayConfig, key: PolicyKey, value: unknown) => void;
  onDisablePolicy: (config: GatewayConfig, key: PolicyKey) => void;
}) {
  const rawConfig = useRawGatewayConfig();
  const config = useEffectiveGatewayConfig();
  const runtime = useRuntimeInfo();
  const hybrid = runtime.data?.ui.configStoreMode === "hybrid";
  const upsertPolicy = useUpsertPolicyResource();
  const deleteResource = useDeleteConfigResource();
  const filePolicies = props.policies(rawConfig);
  const policies = props.policies(config);
  const policyDataLoading =
    config.isLoading || rawConfig.isLoading || runtime.isLoading;
  const policyDataUnavailable =
    policyDataLoading || config.isError || rawConfig.isError || runtime.isError;
  const policiesDisabled = props.policiesDisabled?.(config) ?? false;
  const [selected, setSelected] = useState<PolicyKey | null>(() =>
    policyKeyFromHash(),
  );
  const pendingScrollRestore = useRef<{ x: number; y: number } | null>(null);
  const help = useSchemaHelp();
  const policyCatalog = useMemo(() => {
    const schemaKeys = help.objectProperties([
      "$defs",
      props.schemaRoot,
    ]) as PolicyKey[];
    const keys =
      props.policyKeys ??
      (schemaKeys.length > 0
        ? schemaKeys
        : (Object.keys(policyUi) as PolicyKey[]));
    return keys.map((key) => {
      const policyKey = key as PolicyKey;
      const ui = policyUi[policyKey];
      return {
        key: policyKey,
        title: ui?.title ?? titleFromKey(policyKey),
        description:
          policyDescription(
            policyKey,
            help.propertyDescription(
              props.schemaRoot,
              [policyKey],
              "由 schema 配置。",
            ),
          ) ?? "由 schema 配置。",
        icon: ui?.icon ?? Shield,
        customEditor: ui?.customEditor,
      };
    });
  }, [help, props.policyKeys, props.schemaRoot]);
  const selectedMeta = policyCatalog.find((policy) => policy.key === selected);
  const selectedFileOwned = Boolean(
    selected &&
    filePolicies &&
    Object.prototype.hasOwnProperty.call(filePolicies, selected),
  );
  const saving = upsertPolicy.isPending || deleteResource.isPending;
  const saveError =
    upsertPolicy.error?.message ?? deleteResource.error?.message ?? null;

  const policyItems = useMemo(() => {
    return policyCatalog.map((meta) => ({
      ...meta,
      enabled: policyEnabled(policies, meta.key),
      summary: policySummary(policies, meta.key),
    }));
  }, [policies, policyCatalog]);
  const groupedPolicyItems = useMemo(() => {
    const byKey = new Map(policyItems.map((policy) => [policy.key, policy]));
    const known = new Set(props.sections.flatMap((section) => section.keys));
    const sections = props.sections
      .map((section) => ({
        ...section,
        policies: section.keys
          .map((key) => byKey.get(key))
          .filter((policy): policy is NonNullable<typeof policy> =>
            Boolean(policy),
          )
          .sort(
            (a, b) =>
              Number(b.enabled) - Number(a.enabled) ||
              section.keys.indexOf(a.key) - section.keys.indexOf(b.key),
          ),
      }))
      .filter((section) => section.policies.length > 0);
    const otherPolicies = policyItems
      .filter((policy) => !known.has(policy.key))
      .sort(
        (a, b) =>
          Number(b.enabled) - Number(a.enabled) ||
          a.title.localeCompare(b.title),
      );
    return otherPolicies.length
      ? [...sections, { title: "其他", keys: [], policies: otherPolicies }]
      : sections;
  }, [policyItems, props.sections]);

  useEffect(() => {
    function syncSelectedFromUrl() {
      upsertPolicy.reset();
      deleteResource.reset();
      setSelected(policyKeyFromHash());
    }
    window.addEventListener("hashchange", syncSelectedFromUrl);
    window.addEventListener("popstate", syncSelectedFromUrl);
    return () => {
      window.removeEventListener("hashchange", syncSelectedFromUrl);
      window.removeEventListener("popstate", syncSelectedFromUrl);
    };
  }, [deleteResource, upsertPolicy]);

  useLayoutEffect(() => {
    const scroll = pendingScrollRestore.current;
    if (!scroll) return;
    pendingScrollRestore.current = null;
    window.scrollTo(scroll.x, scroll.y);
  }, [selected]);

  function openPolicy(policyKey: PolicyKey) {
    upsertPolicy.reset();
    deleteResource.reset();
    setSelected(policyKey);
    setPolicyHash(policyKey, "push");
  }

  function closePolicy() {
    upsertPolicy.reset();
    deleteResource.reset();
    pendingScrollRestore.current = { x: window.scrollX, y: window.scrollY };
    setSelected(null);
    setPolicyHash(null, "replace");
  }

  return (
    <div
      className={`gw-page policies-page${props.pageClassName ? ` ${props.pageClassName}` : ""} container mx-auto py-8 px-4`}
    >
      <div className="page-stack">
        <div className="policies-header mb-2 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title tracking-tight">{props.title}</h1>
            <p className="text-muted-foreground mt-1 text-primary-cyan-50">
              {props.description}
            </p>
          </div>
          {props.actions ? (
            <div className="button-row">{props.actions}</div>
          ) : null}
        </div>
        {config.isError || rawConfig.isError || runtime.isError ? (
          <StatusBanner state="bad" title="配置接口不可用">
            {config.error?.message ??
              rawConfig.error?.message ??
              runtime.error?.message}
          </StatusBanner>
        ) : null}
        {policyDataLoading ? (
          <StatusBanner state="loading" title="正在加载策略" />
        ) : null}
        {saveError && !selected ? (
          <StatusBanner state="bad" title="保存失败">
            {saveError}
          </StatusBanner>
        ) : null}
        {props.beforePolicies}
        {policiesDisabled ? (
          <StatusBanner
            state="warn"
            title={props.policiesDisabledReason ?? "策略已禁用"}
          />
        ) : null}

        <div className="policy-section-list">
          {groupedPolicyItems.map((section) => (
            <section className="policy-page-section" key={section.title}>
              <h3>{section.title}</h3>
              <div className="policy-page-grid">
                {section.policies.map((policy) => (
                  <PolicyTile
                    key={policy.key}
                    policy={policy}
                    managedLink={props.managedLinks?.[policy.key]}
                    disabled={policiesDisabled || policyDataUnavailable}
                    onOpen={openPolicy}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>

        <details className="schema-details policy-yaml-details">
          <summary>当前顶层策略 YAML</summary>
          <Panel>
            <div className="section-heading">
              <p>{props.yamlDescription}</p>
            </div>
            <YamlBlock value={policies ?? {}} />
          </Panel>
        </details>

        {selected &&
          selectedMeta &&
          !policiesDisabled &&
          !policyDataUnavailable ? (
          <PolicyDrawer
            key={selected}
            policyKey={selected}
            title={selectedMeta.title}
            customEditor={selectedMeta.customEditor}
            policyValue={policies?.[selected] ?? null}
            policies={policies as Record<string, unknown> | null | undefined}
            help={help}
            schemaRoot={props.schemaRoot}
            saving={saving}
            saveError={saveError}
            config={config.data}
            databaseBacked={hybrid && !selectedFileOwned}
            onClose={closePolicy}
            applySaveDiff={(next, value) => {
              props.onSavePolicy(next, selected, value);
            }}
            onSave={(value) => {
              upsertPolicy.mutate(
                { kind: props.resourceKind, id: selected, value },
                { onSuccess: closePolicy },
              );
            }}
            onDisable={() => {
              deleteResource.mutate(
                { kind: props.resourceKind, id: selected },
                { onSuccess: closePolicy },
              );
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function PolicyTile(props: {
  policy: {
    key: PolicyKey;
    title: string;
    enabled: boolean;
    summary: string;
    description: string;
    icon: ComponentType<{ size?: number }>;
  };
  managedLink?: { to: string; summary: string };
  disabled?: boolean;
  onOpen: (policyKey: PolicyKey) => void;
}) {
  const className = props.policy.enabled
    ? "policy-tile enabled"
    : "policy-tile";
  if (props.managedLink) {
    return (
      <Link className={className} to={props.managedLink.to}>
        <PolicyTileContent
          policy={props.policy}
          summary={props.managedLink.summary}
        />
      </Link>
    );
  }
  return (
    <button
      className={className}
      type="button"
      disabled={props.disabled}
      onClick={() => props.onOpen(props.policy.key)}
    >
      <PolicyTileContent policy={props.policy} />
    </button>
  );
}

function policyKeyFromHash(): PolicyKey | null {
  const raw = decodeURIComponent(window.location.hash.replace(/^#/, ""));
  if (!raw) return null;
  const policy = raw.startsWith("policy=") ? raw.slice("policy=".length) : raw;
  return policy ? (policy as PolicyKey) : null;
}

function setPolicyHash(policyKey: PolicyKey | null, mode: "push" | "replace") {
  const nextUrl = `${window.location.pathname}${window.location.search}${policyKey ? `#${encodeURIComponent(policyKey)}` : ""}`;
  if (
    nextUrl ===
    `${window.location.pathname}${window.location.search}${window.location.hash}`
  )
    return;
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  if (mode === "push") {
    History.prototype.pushState.call(window.history, null, "", nextUrl);
  } else {
    History.prototype.replaceState.call(window.history, null, "", nextUrl);
  }
  window.scrollTo(scrollX, scrollY);
}

function PolicyTileContent(props: {
  policy: {
    title: string;
    enabled: boolean;
    summary: string;
    description: string;
    icon: ComponentType<{ size?: number }>;
  };
  summary?: string;
}) {
  const Icon = props.policy.icon;
  const summary = props.summary ?? props.policy.summary;
  return (
    <>
      <div className="policy-tile-header">
        <span className="policy-icon">
          <Icon size={18} />
        </span>
        <span className={props.policy.enabled ? "badge ok" : "badge"}>
          {props.policy.enabled ? "已启用" : "未启用"}
        </span>
      </div>
      <strong>{props.policy.title}</strong>
      {summary ? <span>{summary}</span> : null}
      <small>{props.policy.description}</small>
    </>
  );
}
