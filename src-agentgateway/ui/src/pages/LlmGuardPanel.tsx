// @ts-nocheck
import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, Brain, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  fetchLlmGuard,
  fetchLlmGuardModels,
  getDefaultLlmGuardDraft,
  saveLlmGuard,
  stopLlmGuard,
  type GuardDirection,
  type LlmGuardConfig,
  type LlmGuardModelOption,
} from "@/api/llmGuardApi";

const SECTION_LABEL_STYLE = {
  fontFamily: "PingFang SC",
  fontWeight: 400,
  fontSize: "14px",
  lineHeight: "20px",
  color: "#88DDFF",
};

const CustomSwitch = ({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
}) => (
  <div className="flex items-center gap-[2px]">
    <span
      className="text-sm font-normal"
      style={{
        fontFamily: "PingFang SC",
        fontWeight: 400,
        fontSize: "14px",
        color: "#4EB2FD",
      }}
    >
      {label}
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "security-custom-switch relative inline-flex items-center rounded-full transition-all duration-200 ease-in-out",
        "w-[42px] h-[24px] border bg-[#0B2B5B] border-[#09497B]",
      )}
    >
      <span
        className={cn(
          "inline-block w-[18px] h-[18px] bg-[#54C9F3] border border-[#48B3DF] rounded-full transition-transform duration-200 ease-in-out",
          checked ? "translate-x-[21px]" : "translate-x-[2px]",
        )}
      />
    </button>
  </div>
);

function resolveGeneralModelName(
  preferred: string | null | undefined,
  models: LlmGuardModelOption[],
): string | null {
  if (preferred && models.some((item) => item.name === preferred)) {
    return preferred;
  }
  return models[0]?.name ?? preferred ?? null;
}

export function LlmGuardPanel() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);

  const [uiEnabled, setUiEnabled] = useState(false);
  const [directions, setDirections] = useState<GuardDirection[]>([]);
  const [modelName, setModelName] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<LlmGuardModelOption[]>([]);

  const applyConfigToState = useCallback(
    (config: LlmGuardConfig, models: LlmGuardModelOption[] = []) => {
      setUiEnabled(config.enabled);
      setDirections(config.directions);
      setModelName(resolveGeneralModelName(config.model_name, models));
    },
    [],
  );

  const loadModels = useCallback(async () => {
    const models = await fetchLlmGuardModels();
    setModelOptions(models);
    return models;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [config, models] = await Promise.all([fetchLlmGuard(), loadModels()]);
        if (cancelled) return;
        applyConfigToState(config, models);
        if (config.enabled && !config.model_name && models[0]) {
          setModelName(models[0].name);
        }
      } catch (error) {
        if (cancelled) return;
        console.error(error);
        toast.error("加载安全护栏配置失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyConfigToState, loadModels]);

  const toggleDirection = (dir: GuardDirection, checked: boolean) => {
    setDirections((current) => {
      if (checked) {
        return current.includes(dir) ? current : [...current, dir];
      }
      return current.filter((item) => item !== dir);
    });
  };

  const handleSwitchChange = async (nextEnabled: boolean) => {
    if (nextEnabled) {
      setUiEnabled(true);
      const models = modelOptions.length > 0 ? modelOptions : await loadModels();
      const draft = getDefaultLlmGuardDraft(models);
      setDirections(draft.directions);
      setModelName(draft.model_name);
      return;
    }
    setShowCloseConfirm(true);
  };

  const confirmStop = async () => {
    setShowCloseConfirm(false);
    setStopping(true);
    try {
      const stopped = await stopLlmGuard();
      applyConfigToState(stopped);
      toast.success("已停止护栏");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "停止护栏失败");
    } finally {
      setStopping(false);
    }
  };

  const handleApply = async () => {
    if (directions.length === 0) {
      toast.error("护栏方向至少选择一个");
      return;
    }
    if (!modelName) {
      toast.error("请选择模型");
      return;
    }

    setSaving(true);
    try {
      const saved = await saveLlmGuard({
        enabled: true,
        directions,
        model_kind: "general",
        model_name: modelName,
      });
      applyConfigToState(saved, modelOptions);
      toast.success("安全护栏配置已保存");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-48 gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        <span className="text-muted-foreground">加载中...</span>
      </div>
    );
  }

  return (
    <div className="llm-guard-panel space-y-4">
      <Dialog open={showCloseConfirm} onOpenChange={setShowCloseConfirm}>
        <DialogContent className="bg-[#04183E] border border-cyan-500/30">
          <DialogHeader>
            <DialogTitle className="text-white text-lg font-normal">停止护栏</DialogTitle>
            <DialogDescription className="text-cyan-50/60 text-sm">
              关闭后将清除所有护栏配置，确定要停止吗？
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              className="btn-cancel min-w-[80px]"
              onClick={() => setShowCloseConfirm(false)}
            >
              取消
            </Button>
            <Button className="btn-primary min-w-[80px]" onClick={confirmStop} disabled={stopping}>
              {stopping ? <Loader2 className="h-4 w-4 animate-spin" /> : "确认停止"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="flex items-center justify-between">
        <Button
          className="btn-primary"
          style={{ width: "85px" }}
          disabled={!uiEnabled || saving || stopping}
          onClick={handleApply}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "应用"}
        </Button>
        <CustomSwitch
          checked={uiEnabled}
          onCheckedChange={handleSwitchChange}
          label={uiEnabled ? "停止护栏" : "启动护栏"}
        />
      </div>

      {!uiEnabled ? (
        <Card className="llm-guard-card" style={{ border: "1px solid rgba(78,178,253,0.25)" }}>
          <CardContent className="py-10 text-center">
            <span
              style={{
                fontFamily: "PingFang SC",
                fontWeight: 500,
                fontSize: "12px",
                lineHeight: "20px",
                letterSpacing: "0%",
                color: "#61DFFF",
              }}
            >
              护栏已停止，配置暂不生效
            </span>
          </CardContent>
        </Card>
      ) : (
        <Card className="llm-guard-card" style={{ border: "1px solid rgba(78,178,253,0.25)" }}>
          <CardContent className="p-5 space-y-6">
            <div className="llm-guard-section">
              <div className="flex items-center gap-2 mb-3">
                <ArrowLeftRight className="h-4 w-4 text-[#08B1F9]" />
                <span style={SECTION_LABEL_STYLE}>选择护栏方向</span>
              </div>
              <div className="flex flex-wrap items-center gap-6 pl-6">
                <div className="flex items-center gap-2">
                  <Checkbox
                    className="h-4 w-4 min-h-4 min-w-4 cursor-pointer rounded-[1px] border border-[rgba(78,178,253,0.5)] data-[state=checked]:border-[#00C5FF] data-[state=checked]:bg-[#00C5FF]"
                    checked={directions.includes("input")}
                    onCheckedChange={(checked) => toggleDirection("input", checked === true)}
                    aria-label="输入护栏"
                  />
                  <span
                    className="cursor-pointer select-none"
                    style={{ ...SECTION_LABEL_STYLE, color: "#E2E8F0" }}
                    onClick={() => toggleDirection("input", !directions.includes("input"))}
                  >
                    输入护栏
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    className="h-4 w-4 min-h-4 min-w-4 cursor-pointer rounded-[1px] border border-[rgba(78,178,253,0.5)] data-[state=checked]:border-[#00C5FF] data-[state=checked]:bg-[#00C5FF]"
                    checked={directions.includes("output")}
                    onCheckedChange={(checked) => toggleDirection("output", checked === true)}
                    aria-label="输出护栏"
                  />
                  <span
                    className="cursor-pointer select-none"
                    style={{ ...SECTION_LABEL_STYLE, color: "#E2E8F0" }}
                    onClick={() => toggleDirection("output", !directions.includes("output"))}
                  >
                    输出护栏
                  </span>
                </div>
              </div>
            </div>

            <div className="llm-guard-section">
              <div className="flex items-center gap-2 mb-3">
                <Brain className="h-4 w-4 text-[#08B1F9]" />
                <span style={SECTION_LABEL_STYLE}>选择模型</span>
              </div>
              <div className="pl-6 max-w-md">
                <Select
                  value={modelName ?? undefined}
                  onValueChange={(value) => setModelName(value)}
                  disabled={modelOptions.length === 0}
                >
                  <SelectTrigger className="llm-guard-select h-9">
                    <SelectValue
                      placeholder={modelOptions.length === 0 ? "暂无可用模型" : "请选择模型"}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {modelOptions.map((item) => (
                      <SelectItem key={item.name} value={item.name}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p
                  className="mt-2 text-xs leading-relaxed text-cyan-50/60"
                  style={{ fontFamily: "PingFang SC" }}
                >
                  建议优先选响应快的模型（如 deepseek-v4-flash），所选模型的服务端点必须兼容 OpenAI Chat
                  Completions 格式
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
