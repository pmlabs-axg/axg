// @ts-nocheck
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AppDialog } from "@/components/common/app-dialog";
import { ResourceDetailList } from "@/components/authorization/resource-detail-list";
import { ResourceSearchSelect } from "@/components/authorization/resource-search-select";

export type AuthorizationDialogMode = "create" | "update" | "detail";

export interface AuthorizationDialogRecord {
  id: string;
  agentName: string;
  serviceAddress: string;
  tools: string[];
  agents: string[];
}

export interface AuthorizationDialogFormData {
  agentName: string;
  selectedTools: string[];
  selectedAgents: string[];
}

interface AuthorizationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: AuthorizationDialogMode;
  title: string;
  description: string;
  data: AuthorizationDialogRecord | null;
  formData: AuthorizationDialogFormData | null;
  onFormDataChange: (formData: AuthorizationDialogFormData) => void;
  onSubmit: () => void;
  confirmText: string;
  cancelText: string;
  closeText: string;
  primaryButtonClassName: string;
  secondaryButtonClassName: string;
  detailCloseButtonClassName?: string;
  fetchToolOptions: (keyword?: string) => Promise<string[]>;
  fetchAgentOptions: (keyword?: string) => Promise<string[]>;
  batchAddNames?: string[];
}

const detailLabelClass = "font-['PingFang_SC'] text-[14px] font-normal text-[#00C5FF]";
const detailValueClass = "font-['PingFang_SC'] text-[14px] font-normal text-[rgba(0,197,255,0.5)]";

export function AuthorizationDialog({
  open,
  onOpenChange,
  mode,
  title,
  description,
  data,
  formData,
  onFormDataChange,
  onSubmit,
  confirmText,
  cancelText,
  closeText,
  primaryButtonClassName,
  secondaryButtonClassName,
  detailCloseButtonClassName,
  fetchToolOptions,
  fetchAgentOptions,
  batchAddNames = [],
}: AuthorizationDialogProps) {
  if (!data) return null;

  const batchAddText = batchAddNames.join("、");

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      className="authz-dialog"
      widthClassName="max-w-2xl"
      footer={
        mode === "detail" ? (
          <Button
            className={detailCloseButtonClassName ?? secondaryButtonClassName}
            onClick={() => onOpenChange(false)}
          >
            {closeText}
          </Button>
        ) : (
          <>
            <Button className={secondaryButtonClassName} onClick={() => onOpenChange(false)}>
              {cancelText}
            </Button>
            <Button className={primaryButtonClassName} onClick={onSubmit}>
              {confirmText}
            </Button>
          </>
        )
      }
      footerClassName={mode === "detail" ? "gap-2" : "gap-4"}
    >
      {mode === "detail" ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-x-10 gap-y-3">
            <div className="flex items-center gap-[10px]">
              <span className={detailLabelClass}>{"智能体名称"}</span>
              <span className={detailValueClass}>{data.agentName}</span>
            </div>
            <div className="flex items-center gap-[10px]">
              <span className={detailLabelClass}>{"服务地址"}</span>
              <span className={detailValueClass}>{data.serviceAddress}</span>
            </div>
          </div>

          <ResourceDetailList title={"服务端工具"} items={data.tools} />
          <ResourceDetailList title={"服务端智能体"} items={data.agents} />
        </div>
      ) : formData ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <Label className="authz-field-label" htmlFor={`authorization-dialog-name-${data.id}`}>
              {"智能体名称"}
            </Label>
            <Input
              id={`authorization-dialog-name-${data.id}`}
              value={formData.agentName}
              placeholder={data.agentName}
              onChange={(event) =>
                onFormDataChange({
                  ...formData,
                  agentName: event.target.value,
                })
              }
              className="placeholder:font-['PingFang_SC'] placeholder:text-[14px] placeholder:text-[rgba(34,185,243,0.3)]"
            />
            {mode === "update" && batchAddNames.length > 0 ? (
              <button
                type="button"
                title={batchAddText}
                className="flex max-w-[80%] items-center gap-1 text-left text-[rgba(34,185,243,0.3)]"
                onClick={() =>
                  onFormDataChange({
                    ...formData,
                    agentName: batchAddText,
                  })
                }
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-['PingFang_SC'] text-[14px]">
                  {"批量添加 "}
                  {batchAddText}
                </span>
              </button>
            ) : null}
          </div>

          <ResourceSearchSelect
            label={"服务端工具"}
            value={formData.selectedTools}
            onChange={(selectedTools) =>
              onFormDataChange({
                ...formData,
                selectedTools,
              })
            }
            fetchOptions={fetchToolOptions}
            placeholder={"搜索工具..."}
            emptyText={"暂无工具"}
          />

          <ResourceSearchSelect
            label={"服务端智能体"}
            value={formData.selectedAgents}
            onChange={(selectedAgents) =>
              onFormDataChange({
                ...formData,
                selectedAgents,
              })
            }
            fetchOptions={fetchAgentOptions}
            placeholder={"搜索智能体..."}
            emptyText={"暂无智能体"}
          />
        </div>
      ) : null}
    </AppDialog>
  );
}
