import {
  ArrowLeft,
  Bot,
  Braces,
  Cable,
  ChevronRight,
  Clock3,
  FileKey2,
  Fingerprint,
  GitBranch,
  KeyRound,
  LockKeyhole,
  Network,
  RefreshCw,
  Route,
  Save,
  Send,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  Trash2,
  Workflow,
} from "lucide-react";
import type { ComponentType } from "react";
import { useMemo, useState } from "react";
import {
  Drawer,
  EmptyState,
  Tooltip,
  YamlBlock,
} from "../../components/Primitives";
import {
  PolicyEditorBody,
  type PolicyEditorKind,
} from "../../policies/PolicyDrawer";
import { policyUi } from "../../policies/registry";
import {
  policyEnabled,
  policySummary,
  titleFromKey,
} from "../../policies/policyUtils";
import { useSchemaHelp } from "../../schemaHelp";

type TrafficPolicySchemaRoot =
  | "LocalGatewayPolicy"
  | "LocalUIPolicy"
  | "FilterOrPolicy"
  | "TCPFilterOrPolicy"
  | "LocalBackendPolicies"
  | "LocalTCPBackendPolicies";

type TrafficPolicyMeta = {
  key: string;
  title: string;
  description: string;
  icon: ComponentType<{ size?: number }>;
  customEditor?: PolicyEditorKind;
};

type TrafficPolicyItem = TrafficPolicyMeta & {
  enabled: boolean;
  summary: string;
};

const trafficPolicySections: Array<{ title: string; keys: string[] }> = [
  { title: "后端", keys: ["backendTLS", "backendTunnel", "backendAuth"] },
  {
    title: "安全",
    keys: [
      "cors",
      "apiKey",
      "basicAuth",
      "jwtAuth",
      "oidc",
      "authorization",
      "extAuthz",
      "csrf",
    ],
  },
  {
    title: "变更",
    keys: [
      "transformations",
      "extProc",
      "requestHeaderModifier",
      "responseHeaderModifier",
      "directResponse",
      "urlRewrite",
      "requestRedirect",
    ],
  },
  {
    title: "整形",
    keys: [
      "localRateLimit",
      "remoteRateLimit",
      "requestMirror",
      "retry",
      "timeout",
      "buffer",
    ],
  },
  {
    title: "AI",
    keys: [
      "mcpAuthorization",
      "mcpGuardrails",
      "mcpAuthentication",
      "a2a",
      "ai",
    ],
  },
  { title: "路由", keys: ["health", "inferenceRouting", "http", "tcp"] },
];

const trafficPolicyTitles: Record<string, string> = {
  a2a: "A2A",
  ai: "AI",
  backendAuth: "后端认证",
  backendTLS: "后端 TLS",
  backendTunnel: "后端隧道",
  csrf: "CSRF",
  directResponse: "直接响应",
  inferenceRouting: "推理路由",
  mcpAuthentication: "MCP 认证",
  mcpAuthorization: "MCP 授权",
  mcpGuardrails: "MCP 护栏",
  requestHeaderModifier: "请求头",
  requestMirror: "镜像",
  requestRedirect: "重定向",
  responseHeaderModifier: "响应头",
  urlRewrite: "URL 重写",
};

const trafficPolicyIcons: Record<string, ComponentType<{ size?: number }>> = {
  a2a: Bot,
  ai: Bot,
  apiKey: KeyRound,
  authorization: ShieldCheck,
  backendAuth: LockKeyhole,
  backendTLS: FileKey2,
  backendTunnel: Cable,
  basicAuth: LockKeyhole,
  buffer: Server,
  cors: Workflow,
  csrf: Shield,
  directResponse: Send,
  extAuthz: ShieldCheck,
  extProc: SlidersHorizontal,
  health: RefreshCw,
  inferenceRouting: GitBranch,
  jwtAuth: FileKey2,
  localRateLimit: Timer,
  mcpAuthentication: KeyRound,
  mcpAuthorization: ShieldCheck,
  mcpGuardrails: Shield,
  oidc: Fingerprint,
  remoteRateLimit: Braces,
  requestHeaderModifier: SlidersHorizontal,
  requestMirror: Network,
  requestRedirect: Route,
  responseHeaderModifier: SlidersHorizontal,
  retry: RefreshCw,
  timeout: Clock3,
  transformations: Braces,
  urlRewrite: Route,
};

export function TrafficPolicySection(props: {
  title: string;
  schemaRoot: TrafficPolicySchemaRoot;
  policies?: Record<string, unknown> | null;
  readOnly?: boolean;
  onChange: (policies: Record<string, unknown> | null) => void;
}) {
  const help = useSchemaHelp();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const catalog = useMemo(() => {
    return help.objectProperties(["$defs", props.schemaRoot]).map((key) => {
      const ui = (
        policyUi as Record<
          string,
          | {
            title: string;
            icon: ComponentType<{ size?: number }>;
            customEditor?: PolicyEditorKind;
          }
          | undefined
        >
      )[key];
      return {
        key,
        title: trafficPolicyTitles[key] ?? ui?.title ?? titleFromKey(key),
        description:
          help.propertyDescription(
            props.schemaRoot,
            [key],
            "由 schema 配置。",
          ) ?? "由 schema 配置。",
        icon: trafficPolicyIcons[key] ?? ui?.icon ?? Shield,
        customEditor: ui?.customEditor,
      };
    });
  }, [help, props.schemaRoot]);
  const items = useMemo(() => {
    return catalog.map((policy) => ({
      ...policy,
      enabled: policyEnabled(props.policies, policy.key),
      summary: policySummary(props.policies, policy.key),
    }));
  }, [catalog, props.policies]);
  const selectedMeta = items.find((item) => item.key === selected);
  const selectedFormId = selectedMeta
    ? `traffic-policy-editor-${sanitizePolicyFormId(props.schemaRoot)}-${sanitizePolicyFormId(selectedMeta.key)}`
    : undefined;
  const enabled = items.filter((item) => item.enabled);
  const grouped = useMemo(() => groupTrafficPolicies(items), [items]);

  function setPolicy(key: string, value: unknown) {
    if (props.readOnly) return;
    const next = { ...(props.policies ?? {}) };
    if (value === undefined || value === null) delete next[key];
    else next[key] = value;
    props.onChange(Object.keys(next).length ? next : null);
    setSelected(null);
  }

  function closeDrawer() {
    setDrawerOpen(false);
    setSelected(null);
  }

  return (
    <section className="traffic-policy-section">
      <button
        className="traffic-policy-summary"
        type="button"
        onClick={() => setDrawerOpen(true)}
      >
        <span className="policy-form-section-icon">
          <Shield size={17} />
        </span>
        <span>
          <strong>{props.title}</strong>
          <small>
            {enabled.length
              ? enabled
                .map(
                  (policy) =>
                    `${policy.title}${policy.summary ? `: ${policy.summary}` : ""}`,
                )
                .join(" · ")
              : "暂未配置策略"}
          </small>
        </span>
        <ChevronRight size={17} />
      </button>

      {drawerOpen ? (
        <Drawer
          // Remount when switching between the catalog and an individual
          // policy's editor so Drawer's own dirty-tracking (any click on a
          // dropdown option anywhere inside it) doesn't linger after a save
          // has already committed the policy via onSave/setPolicy above —
          // otherwise closing the catalog view falsely prompts to discard
          // changes that were already saved.
          key={selected ?? "catalog"}
          title={selectedMeta ? selectedMeta.title : props.title}
          variant="nested"
          className={
            props.readOnly
              ? "gw-page config-editor-drawer gateway-editor-drawer gateway-view-only"
              : undefined
          }
          dirty={props.readOnly ? false : undefined}
          onClose={closeDrawer}
          headerActions={
            selectedMeta && !props.readOnly ? (
              <Tooltip
                content={
                  policyEnabled(props.policies, selectedMeta.key)
                    ? "删除策略"
                    : "策略未启用"
                }
              >
                <button
                  className="icon-button danger"
                  type="button"
                  aria-label="删除策略"
                  disabled={!policyEnabled(props.policies, selectedMeta.key)}
                  onClick={() => setPolicy(selectedMeta.key, null)}
                >
                  <Trash2 size={17} />
                </button>
              </Tooltip>
            ) : undefined
          }
          footer={
            selectedMeta && selectedFormId && !props.readOnly ? (
              <button
                className="button primary"
                type="submit"
                form={selectedFormId}
              >
                <Save size={16} />
                保存
              </button>
            ) : undefined
          }
        >
          {selectedMeta ? (
            <TrafficPolicyEditor
              formId={selectedFormId}
              policy={selectedMeta}
              schemaRoot={props.schemaRoot}
              policies={props.policies}
              readOnly={props.readOnly}
              onBack={() => setSelected(null)}
              onSave={(value) => setPolicy(selectedMeta.key, value)}
            />
          ) : (
            <TrafficPolicyCatalog
              title={props.title}
              grouped={grouped}
              policies={props.policies}
              onOpen={setSelected}
            />
          )}
        </Drawer>
      ) : null}
    </section>
  );
}

function TrafficPolicyCatalog(props: {
  title: string;
  grouped: Array<{ title: string; policies: TrafficPolicyItem[] }>;
  policies?: Record<string, unknown> | null;
  onOpen: (key: string) => void;
}) {
  return (
    <div className="traffic-policy-drawer-stack">
      {props.grouped.length ? (
        props.grouped.map((section) => (
          <section
            className="policy-page-section traffic-policy-catalog-section"
            key={section.title}
          >
            <h3>{section.title}</h3>
            <div className="traffic-policy-catalog-grid">
              {section.policies.map((policy) => (
                <TrafficPolicyTile
                  key={policy.key}
                  policy={policy}
                  onOpen={props.onOpen}
                />
              ))}
            </div>
          </section>
        ))
      ) : (
        <EmptyState
          title="无策略字段"
          description="此策略对象没有可用的 schema 属性。"
        />
      )}
      {props.policies ? (
        <details className="nested-details">
          <summary>Current policy YAML</summary>
          <YamlBlock value={props.policies} />
        </details>
      ) : null}
    </div>
  );
}

function TrafficPolicyTile(props: {
  policy: TrafficPolicyItem;
  onOpen: (key: string) => void;
}) {
  const Icon = props.policy.icon;
  return (
    <button
      className={
        props.policy.enabled
          ? "traffic-policy-list-item enabled"
          : "traffic-policy-list-item"
      }
      type="button"
      onClick={() => props.onOpen(props.policy.key)}
    >
      <span className="policy-icon">
        <Icon size={17} />
      </span>
      <span>
        <strong>{props.policy.title}</strong>
        <small>{props.policy.summary || props.policy.description}</small>
      </span>
      <span className={props.policy.enabled ? "badge ok" : "badge"}>
        {props.policy.enabled ? "enabled" : "disabled"}
      </span>
    </button>
  );
}

function TrafficPolicyEditor(props: {
  formId?: string;
  policy: TrafficPolicyItem;
  schemaRoot: TrafficPolicySchemaRoot;
  policies?: Record<string, unknown> | null;
  readOnly?: boolean;
  onBack: () => void;
  onSave: (value: unknown) => void;
}) {
  const help = useSchemaHelp();
  return (
    <div className="traffic-policy-drawer-stack">
      <div className="traffic-policy-editor-topbar">
        <button className="button" type="button" onClick={props.onBack}>
          <ArrowLeft size={16} />
          Policies
        </button>
      </div>
      <div className="section-heading">
        <p>{props.policy.description}</p>
      </div>
      {props.readOnly ? (
        <fieldset disabled className="gateway-readonly-fields">
          <PolicyEditorBody
            formId={props.formId}
            policyKey={props.policy.key}
            customEditor={props.policy.customEditor}
            policyValue={props.policies?.[props.policy.key] ?? null}
            help={help}
            saving={false}
            schemaRoot={props.schemaRoot}
            showGenericSchemaDescription={false}
            onSave={props.onSave}
          />
        </fieldset>
      ) : (
        <PolicyEditorBody
          formId={props.formId}
          policyKey={props.policy.key}
          customEditor={props.policy.customEditor}
          policyValue={props.policies?.[props.policy.key] ?? null}
          help={help}
          saving={false}
          schemaRoot={props.schemaRoot}
          showGenericSchemaDescription={false}
          onSave={props.onSave}
        />
      )}
    </div>
  );
}

function sanitizePolicyFormId(value: string) {
  return value.replace(/[^A-Za-z0-9_-]+/g, "-");
}

function groupTrafficPolicies(items: TrafficPolicyItem[]) {
  const byKey = new Map(items.map((policy) => [policy.key, policy]));
  const known = new Set(
    trafficPolicySections.flatMap((section) => section.keys),
  );
  const sections = trafficPolicySections
    .map((section) => ({
      title: section.title,
      policies: section.keys
        .map((key) => byKey.get(key))
        .filter((policy): policy is TrafficPolicyItem => Boolean(policy))
        .sort(
          (a, b) =>
            Number(b.enabled) - Number(a.enabled) ||
            section.keys.indexOf(a.key) - section.keys.indexOf(b.key),
        ),
    }))
    .filter((section) => section.policies.length > 0);
  const other = items
    .filter((policy) => !known.has(policy.key))
    .sort(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) || a.title.localeCompare(b.title),
    );
  return other.length
    ? [...sections, { title: "其他", policies: other }]
    : sections;
}
