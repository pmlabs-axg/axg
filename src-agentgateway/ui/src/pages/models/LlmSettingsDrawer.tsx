import { Server } from "lucide-react";
import { useState } from "react";
import { ensureLlm } from "../../config";
import { ConfigDiffSaveActions } from "../../components/ConfigDiffDrawer";
import {
  GatewayBindingEditor,
  type GatewayBindingValue,
} from "../../components/GatewayBindingEditor";
import { Drawer, StatusBanner } from "../../components/Primitives";
import { PolicySection } from "../../policies/PolicyLayout";
import type { SchemaHelp } from "../../schemaHelp";
import type { GatewayConfig, LlmConfig } from "../../types";

export type LlmSettingsPatch = Partial<Omit<LlmConfig, "gateways" | "port">> & {
  gateways?: LlmConfig["gateways"] | null;
  port?: number | null;
};

export function LlmSettingsDrawer(props: {
  config?: GatewayConfig | null;
  llm?: LlmConfig | null;
  help: SchemaHelp;
  saving: boolean;
  saveError?: string | null;
  onClose: () => void;
  onSave: (settings: LlmSettingsPatch) => void;
}) {
  const [binding, setBinding] = useState<GatewayBindingValue>({
    gateways: props.llm?.gateways ?? null,
    port: props.llm?.port ?? null,
  });
  const patch: LlmSettingsPatch = {
    gateways: binding.gateways ?? [],
    port:
      binding.gateways != null && binding.gateways.length > 0
        ? null
        : binding.port,
  };

  return (
    <Drawer title="设置" className="gw-page" onClose={props.onClose}>
      <form
        className="policy-editor-stack"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSave(patch);
        }}
      >
        <PolicySection
          icon={<Server size={17} />}
          title="网关绑定"
          description="选择大模型流量的暴露方式。"
        >
          <div className="form-grid">
            <GatewayBindingEditor
              config={props.config}
              value={binding}
              defaultPort={4000}
              portLabel="端口"
              gatewayLabel="网关"
              portPlaceholder="4000"
              portTooltip={props.help.field<LlmConfig>(
                "LocalLLMConfig",
                "port",
                "大模型流量使用的网关端口。",
              )}
              onChange={setBinding}
            />
          </div>
        </PolicySection>
        <ConfigDiffSaveActions
          config={props.config}
          diffTitle="大模型设置配置差异"
          saveLabel="保存设置"
          diffLabel="查看差异"
          cancelLabel="取消"
          saving={props.saving}
          onSave={() => props.onSave(patch)}
          applyDiff={(next) => {
            Object.assign(ensureLlm(next), patch);
          }}
        />
      </form>
      {props.saveError ? (
        <StatusBanner state="bad" title="保存失败">
          {props.saveError}
        </StatusBanner>
      ) : null}
    </Drawer>
  );
}
