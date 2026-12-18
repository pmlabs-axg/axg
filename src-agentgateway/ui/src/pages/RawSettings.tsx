import { useEffect, useMemo, useState } from "react";
import {
  Dropdown,
  FieldGroup,
  Panel,
  StatusBanner,
} from "../components/Primitives";
import { ConfigDiffSaveActions } from "../components/ConfigDiffDrawer";
import { useEffectiveGatewayConfig, useUpdateConfig } from "../hooks";
import type { LocalUIConfig } from "../gateway-config";
import type { GatewayConfig, TrafficGateway } from "../types";
import type { PolicyKey } from "../policies/types";
import { PolicyCatalogPage } from "./Policies";

const noneGateway = "__none__";

const uiPolicySections: Array<{ title: string; keys: PolicyKey[] }> = [
  {
    title: "UI 访问策略",
    keys: [
      "oidc",
      "jwtAuth",
      "authorization",
      "extAuthz",
      "basicAuth",
      "apiKey",
      "csrf",
      "cors",
    ] as PolicyKey[],
  },
];

export function RawSettingsPage() {
  return (
    <PolicyCatalogPage
      title="设置"
      description="在流量网关上暴露 UI，并配置用于保护 UI 的策略。"
      pageClassName="settings-page"
      schemaRoot="LocalUIPolicy"
      resourceKind="ui.policy"
      sections={uiPolicySections}
      yamlDescription="只读查看当前生效的 UI 策略（混合模式下含数据库资源）。"
      policies={(config) =>
        config.data?.ui?.policies as Record<string, unknown> | null | undefined
      }
      policiesDisabled={(config) => !uiGateway(config.data)}
      policiesDisabledReason="需先将 UI 暴露到网关，才能配置 UI 策略。"
      beforePolicies={<UiGatewayPanel />}
      onSavePolicy={(next, key, value) => {
        next.ui ??= {};
        next.ui.policies ??= {};
        (next.ui.policies as Record<string, unknown>)[key] = value;
      }}
      onDisablePolicy={(next, key) => {
        if (next.ui?.policies) {
          delete (next.ui.policies as Record<string, unknown>)[key];
          if (Object.keys(next.ui.policies).length === 0) {
            delete next.ui.policies;
          }
        }
      }}
    />
  );
}

function UiGatewayPanel() {
  const config = useEffectiveGatewayConfig();
  const update = useUpdateConfig();
  const gatewayOptions = useMemo(
    () => gatewayReferenceOptions(config.data),
    [config.data],
  );
  const selectedGateway = uiGateway(config.data);
  const [draftGateway, setDraftGateway] = useState(
    selectedGateway ?? noneGateway,
  );

  useEffect(() => {
    setDraftGateway(selectedGateway ?? noneGateway);
  }, [selectedGateway]);

  function applyUiGateway(next: GatewayConfig) {
    if (draftGateway === noneGateway) {
      delete next.ui;
      return;
    }
    next.ui ??= {};
    if (implicitDefaultUiGateway(next, draftGateway)) {
      delete next.ui.gateways;
    } else {
      next.ui.gateways = draftGateway;
    }
  }

  return (
    <Panel>
      <div className="form-grid">
        <FieldGroup
          label="公共 UI 网关"
          tooltip="由哪个流量网关暴露 UI。"
        >
          <Dropdown
            ariaLabel="公共 UI 网关"
            value={draftGateway}
            options={[
              {
                value: noneGateway,
                label: "无（仅管理接口）",
                description: "不在流量网关上暴露 UI。",
              },
              ...gatewayOptions,
            ]}
            disabled={update.isPending}
            onChange={setDraftGateway}
          />
        </FieldGroup>
      </div>
      <div className="button-row">
        <ConfigDiffSaveActions
          config={config.data}
          diffTitle="UI 网关配置差异"
          saveLabel="保存 UI 网关"
          saving={update.isPending}
          saveDisabled={
            !config.data || draftGateway === (selectedGateway ?? noneGateway)
          }
          onSave={() =>
            update.mutate((next) => {
              applyUiGateway(next);
            })
          }
          applyDiff={applyUiGateway}
        />
      </div>
      {!gatewayOptions.length ? (
        <StatusBanner state="warn" title="尚未配置网关">
          请先添加网关，再暴露 UI。
        </StatusBanner>
      ) : null}
      {update.isError ? (
        <StatusBanner state="bad" title="保存失败">
          {update.error.message}
        </StatusBanner>
      ) : null}
      {update.isSuccess ? (
        <StatusBanner state="ok" title="网关已保存" />
      ) : null}
    </Panel>
  );
}

function gatewayReferenceOptions(config: GatewayConfig | null | undefined) {
  return Object.entries(config?.gateways ?? {}).flatMap(([name, gateway]) => {
    const listeners = gateway.listeners ?? [];
    if (!listeners.length) {
      return [
        {
          value: name,
          label: name,
          description: gateway.port ? `端口 ${gateway.port}` : undefined,
        },
      ];
    }
    return [
      {
        value: name,
        label: `${name}（全部监听器）`,
        description: gatewayDescription(gateway),
      },
      ...listeners.map((listener, index) => {
        const listenerName = listener.name ?? `listener${index}`;
        return {
          value: `${name}/${listenerName}`,
          label: `${name}/${listenerName}`,
          description: listener.hostname || gatewayDescription(gateway),
        };
      }),
    ];
  });
}

function gatewayDescription(gateway: TrafficGateway) {
  return gateway.port ? `端口 ${gateway.port}` : undefined;
}

function firstGatewayRef(gateways: LocalUIConfig["gateways"] | undefined) {
  if (Array.isArray(gateways)) return gateways[0];
  return gateways;
}

function uiGateway(config: GatewayConfig | null | undefined) {
  return (
    firstGatewayRef(config?.ui?.gateways) ?? implicitDefaultUiGatewayRef(config)
  );
}

function implicitDefaultUiGatewayRef(config: GatewayConfig | null | undefined) {
  return config?.ui && config.gateways?.default ? "default" : undefined;
}

function implicitDefaultUiGateway(config: GatewayConfig, gateway: string) {
  return Boolean(config.gateways?.default) && gateway === "default";
}
