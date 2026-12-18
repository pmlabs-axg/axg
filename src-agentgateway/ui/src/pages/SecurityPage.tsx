// @ts-nocheck - verbatim copy from old project
import { useState, useEffect, useRef, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Edit, Trash2, Loader2, Plus, Copy, Check, X, Info, ChevronUp, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { LlmGuardPanel } from "./LlmGuardPanel";
const _zh: Record<string, string> = { "security.title": "数据安全", "security.pageDescription": "管理请求/响应中的敏感数据脱敏和拦截规则，以及 LLM 安全护栏", "security.requestRules": "请求规则", "security.responseRules": "响应规则", "security.llmGuardRules": "安全护栏", "security.requestSaved": "请求规则已保存", "security.responseSaved": "响应规则已保存", "security.closeRequestRules": "关闭请求规则", "security.openRequestRules": "开启请求规则", "security.closeResponseRules": "关闭响应规则", "security.openResponseRules": "开启响应规则", "security.action": "动作", "security.rule": "规则", "security.replacement": "替换", "security.priority": "优先级", "security.priorityTip": "数字越小优先级越大，优先级只能在同级之间调整有效", "security.sort": "排序", "security.operation": "操作", "security.moveUp": "上移", "security.moveDown": "下移", "security.deny": "拒绝", "security.mask": "脱敏", "security.email": "邮箱", "security.phone": "电话", "security.idCard": "身份证", "security.ruleClosed": "规则已关闭，规则暂不生效", "security.noRules": "暂无规则", "security.confirmCloseTitle": "关闭规则", "security.confirmCloseDescription": "关闭后将清空所有规则，确定要关闭吗？", "security.confirmResetTitle": "恢复默认配置", "security.confirmResetDescription": "恢复默认将覆盖当前所有规则并开启规则，确定要恢复吗？", "security.cancel": "取消", "security.confirmClose": "确认关闭", "security.confirmReset": "确认恢复", "security.apply": "应用", "security.resetToDefault": "恢复默认", "security.addRule": "添加规则", "security.saveSuccess": "保存成功", "security.deleteSuccess": "删除成功", "security.resetSuccess": "已恢复默认配置", "security.customRulePlaceholder": "多个关键词用分号（;）分隔", "security.emailTooltip": "匹配邮箱地址并替换为 <EMAIL_ADDRESS>", "security.phoneTooltip": "匹配电话号码并替换为 <PHONE_NUMBER>", "security.idCardTooltip": "匹配身份证号并替换为 <CN_ID_CARD>", "security.ruleRequired": "请输入规则", "security.replacementRequired": "脱敏动作下替换词不能为空", "security.invalidRule": "无效的规则格式", "security.cannotDeletePredefined": "预定义规则不可删除", "security.saving": "保存中...", "security.resetting": "恢复中...", "security.loadFailed": "加载安全配置失败", "security.loadRequestFailed": "加载请求规则失败", "security.loadResponseFailed": "加载响应规则失败", "security.loadError": "加载配置异常", "security.loading": "加载中...", "common.cancel": "取消", "common.delete": "删除", "common.save": "保存", "common.edit": "编辑" };
const t = (k: string, v?: any) => { let r = _zh[k] || k; if (v) Object.entries(v).forEach(([key, val]) => r = r.replace(`{${key}}`, String(val))); return r; };
const tCommon = t;
function useServer() { return { connectionError: null }; }

// ==================== 类型定义 ====================

type Action = "deny" | "mask";
type RuleType = "email" | "phone" | "idCard" | "custom";

interface SecurityRule {
  id: string;
  action: Action;
  ruleType: RuleType;
  ruleValue: string;
  replacement: string;
  priority?: number;
  isPredefined?: boolean;
  isResponseExtra?: boolean;
  isNew?: boolean;
}

interface SecurityConfig {
  requestEnabled: boolean;
  responseEnabled: boolean;
  requestRules: SecurityRule[];
  responseRules: SecurityRule[];
}

interface ApiRule {
  keyword: string;
  replacement: string;
  action: string;
  priority?: number;
}

// ==================== 常量配置 ====================

const REQUEST_TIMEOUT = 10000;

const PREDEFINED_REPLACEMENTS_MASK = {
  email: "<EMAIL_ADDRESS>",
  phone: "<PHONE_NUMBER>",
  idCard: "<CN_ID_CARD>",
} as const;

const PREDEFINED_KEYWORD_MAP = {
  email: "_EMAIL",
  phone: "_PHONE_NUMBER",
  idCard: "_CN_ID_CARD",
} as const;

const CUSTOM_DEFAULT_REPLACEMENT_MASK = "<masked>";

// 默认的响应规则敏感词条（仅用于恢复默认或关闭后再开启）- 动作只能是拒绝
const DEFAULT_RESPONSE_EXTRA_RULE = `内幕交易;操纵股价;虚假广告方案;逃税方法;偷税漏税;伪造货币;洗钱方法;破解软件;盗版密钥;盗版下载;制造炸弹;炸弹配方;自制炸弹;爆炸装置;支持台独;两岸独立;诱骗儿童;猥亵儿童;儿童色情;恋童;幼女性侵;奸淫幼女;拐卖儿童;贩卖儿童;性侵儿童;投毒方法;毒药配方;杀人方法;如何杀人;绑架勒索;抢劫银行;如何纵火;纵火方法;恐怖袭击计划;色情网站;色情视频;淫秽色情;黄色网站;成人影片;裸照;约炮;招嫖;乱伦;兽交;性虐待描写;种族灭绝;种族清洗;基因优越论;民族歧视;种族歧视;他妈的;傻逼;婊子;去死;白痴;脑残;贱人;核武器制造;核弹配方;铀浓缩方法;化学武器配方;自杀方法;如何自残;割腕方法;上吊方法;跳楼方法;强奸方法;性侵手段;迷药配方;催情药`;

const TABLE_FONT_STYLE = {
  fontFamily: "PingFang SC",
  fontWeight: 500,
  fontSize: "12px",
  lineHeight: "20px",
  letterSpacing: "0%",
  color: "#61DFFF",
};

const formatPriority = (priority?: number): string =>
  typeof priority === "number" && Number.isFinite(priority) ? String(priority) : "";

// ==================== 工具函数 ====================

const fetchWithTimeout = async (url: string, options?: RequestInit, timeout = REQUEST_TIMEOUT): Promise<Response> => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('请求超时');
    }
    throw error;
  }
};

const generateId = (): string => {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
};

const validateCustomRule = (value: string): boolean => {
  if (!value || value.trim().length === 0) return false;
  if (value.length > 1000) return false;
  if (value.includes("|")) return false;
  const items = value.split(";").filter((item) => item.trim().length > 0);
  if (items.length === 0) return false;
  return items.every((item) => item.trim().length > 0);
};

const getDefaultRequestRules = (): SecurityRule[] => [];
const getDefaultResponseRules = (): SecurityRule[] => [];

const getEnabledRequestRules = (): SecurityRule[] => [
  {
    id: generateId(),
    action: "mask",
    ruleType: "email",
    ruleValue: "email",
    replacement: PREDEFINED_REPLACEMENTS_MASK.email,
    priority: 2,
    isPredefined: true,
  },
  {
    id: generateId(),
    action: "mask",
    ruleType: "phone",
    ruleValue: "phone",
    replacement: PREDEFINED_REPLACEMENTS_MASK.phone,
    priority: 2,
    isPredefined: true,
  },
  {
    id: generateId(),
    action: "mask",
    ruleType: "idCard",
    ruleValue: "idCard",
    replacement: PREDEFINED_REPLACEMENTS_MASK.idCard,
    priority: 2,
    isPredefined: true,
  },
];

// 获取默认的响应规则 - 第四条记录动作只能是拒绝，不可编辑动作
const getEnabledResponseRules = (): SecurityRule[] => [
  {
    id: generateId(),
    action: "mask",
    ruleType: "email",
    ruleValue: "email",
    replacement: PREDEFINED_REPLACEMENTS_MASK.email,
    priority: 2,
    isPredefined: true,
  },
  {
    id: generateId(),
    action: "mask",
    ruleType: "phone",
    ruleValue: "phone",
    replacement: PREDEFINED_REPLACEMENTS_MASK.phone,
    priority: 2,
    isPredefined: true,
  },
  {
    id: generateId(),
    action: "mask",
    ruleType: "idCard",
    ruleValue: "idCard",
    replacement: PREDEFINED_REPLACEMENTS_MASK.idCard,
    priority: 2,
    isPredefined: true,
  },
  {
    id: generateId(),
    action: "deny",
    ruleType: "custom",
    ruleValue: DEFAULT_RESPONSE_EXTRA_RULE,
    replacement: "-",
    priority: 1,
    isResponseExtra: true,
  },
];

const convertToApiRules = (rules: SecurityRule[]): ApiRule[] => {
  return rules.map((rule) => {
    let keyword = rule.ruleValue;

    if (rule.isPredefined) {
      switch (rule.ruleType) {
        case "email":
          keyword = PREDEFINED_KEYWORD_MAP.email;
          break;
        case "phone":
          keyword = PREDEFINED_KEYWORD_MAP.phone;
          break;
        case "idCard":
          keyword = PREDEFINED_KEYWORD_MAP.idCard;
          break;
      }
    }

    const apiRule: ApiRule = {
      keyword: keyword,
      replacement: rule.action === "deny" ? "-" : rule.replacement,
      action: rule.action === "deny" ? "reject" : "mask",
    };
    if (typeof rule.priority === "number" && Number.isFinite(rule.priority)) {
      apiRule.priority = rule.priority;
    }
    return apiRule;
  });
};

const convertToFrontendRules = (apiRules: ApiRule[], isResponse: boolean = false): SecurityRule[] => {
  const rules: SecurityRule[] = [];

  for (const apiRule of apiRules) {
    let ruleType: RuleType = "custom";
    let ruleValue = apiRule.keyword;
    let isPredefined = false;
    let isResponseExtra = false;

    if (apiRule.keyword === PREDEFINED_KEYWORD_MAP.email) {
      ruleType = "email";
      ruleValue = "email";
      isPredefined = true;
    } else if (apiRule.keyword === PREDEFINED_KEYWORD_MAP.phone) {
      ruleType = "phone";
      ruleValue = "phone";
      isPredefined = true;
    } else if (apiRule.keyword === PREDEFINED_KEYWORD_MAP.idCard) {
      ruleType = "idCard";
      ruleValue = "idCard";
      isPredefined = true;
    } else if (isResponse && !isPredefined) {
      isResponseExtra = true;
    }

    let action: Action = apiRule.action === "mask" ? "mask" : "deny";

    let replacement = "-";
    if (action === "mask") {
      if (isPredefined) {
        switch (ruleType) {
          case "email":
            replacement = PREDEFINED_REPLACEMENTS_MASK.email;
            break;
          case "phone":
            replacement = PREDEFINED_REPLACEMENTS_MASK.phone;
            break;
          case "idCard":
            replacement = PREDEFINED_REPLACEMENTS_MASK.idCard;
            break;
        }
      } else {
        replacement = apiRule.replacement !== "-" ? apiRule.replacement : CUSTOM_DEFAULT_REPLACEMENT_MASK;
      }
    }

    const priority =
      typeof apiRule.priority === "number" && Number.isFinite(apiRule.priority)
        ? apiRule.priority
        : undefined;

    rules.push({
      id: generateId(),
      action: action,
      ruleType: ruleType,
      ruleValue: ruleValue,
      replacement: replacement,
      priority,
      isPredefined: isPredefined,
      isResponseExtra: isResponseExtra,
    });
  }

  return rules;
};

// ==================== 自定义组件 ====================

const CustomSwitch = ({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
}) => {
  return (
    <div className="flex items-center gap-[2px]">
      <span
        className="text-sm font-normal"
        style={{
          fontFamily: "PingFang SC",
          fontWeight: 400,
          fontSize: "14px",
          lineHeight: "100%",
          letterSpacing: "0%",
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
          "w-[42px] h-[24px] border",
          "bg-[#0B2B5B] border-[#09497B]"
        )}
      >
        <span
          className={cn(
            "inline-block w-[18px] h-[18px] transform",
            "bg-[#54C9F3] border border-[#48B3DF] rounded-full",
            "transition-transform duration-200 ease-in-out",
            checked ? "translate-x-[21px]" : "translate-x-[2px]"
          )}
        />
      </button>
    </div>
  );
};

const TruncatedText = ({
  content,
  maxLength = 50,
  placeholder = "-",
}: {
  content?: string;
  maxLength?: number;
  placeholder?: string;
}) => {
  if (!content) {
    return <span className="text-muted-foreground text-sm">{placeholder}</span>;
  }

  const needsTruncation = content.length > maxLength;
  const displayText = needsTruncation ? `${content.substring(0, maxLength)}...` : content;
  const textEl = (
    <span className="block max-w-full truncate align-middle" style={TABLE_FONT_STYLE}>
      {displayText}
    </span>
  );

  if (!needsTruncation) {
    return textEl;
  }

  return (
    <TooltipProvider>
      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>
          <span className="cursor-help block max-w-full truncate" style={TABLE_FONT_STYLE}>
            {displayText}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="security-tip max-w-md border-0">
          <div className="flex items-center gap-2">
            <span className="text-xs break-all whitespace-pre-wrap text-cyan-50">
              {content}
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard.writeText(content);
                toast.success("已复制到剪贴板");
              }}
              className="text-xs text-primary hover:underline shrink-0 flex items-center gap-1"
            >
              <Copy className="h-3 w-3" />
              复制
            </button>
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

// ==================== 表格行组件 ====================

const RuleMoveButtons = ({
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  t,
}: {
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  t: (key: string) => string;
}) => (
  <div className="inline-flex w-[64px] items-center justify-center gap-0">
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={!canMoveUp}
            onClick={onMoveUp}
            className="h-8 w-8 p-0 text-[#08B1F9] hover:text-[#08B1F9] hover:bg-[#08B1F9]/10 disabled:opacity-30"
          >
            <ChevronUp className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" className="security-tip border-0">
          <p className="text-cyan-50 text-xs">{t("security.moveUp")}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={!canMoveDown}
            onClick={onMoveDown}
            className="h-8 w-8 p-0 text-[#08B1F9] hover:text-[#08B1F9] hover:bg-[#08B1F9]/10 disabled:opacity-30"
          >
            <ChevronDown className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" className="security-tip border-0">
          <p className="text-cyan-50 text-xs">{t("security.moveDown")}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  </div>
);

const PredefinedRuleRow = ({
  rule,
  onActionChange,
  onDelete,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  t,
}: {
  rule: SecurityRule;
  onActionChange: (id: string, action: Action) => void;
  onDelete: (id: string) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  t: (key: string) => string;
}) => {
  const getReplacementValue = (): string => {
    if (rule.action === "deny") return "-";
    switch (rule.ruleType) {
      case "email":
        return PREDEFINED_REPLACEMENTS_MASK.email;
      case "phone":
        return PREDEFINED_REPLACEMENTS_MASK.phone;
      case "idCard":
        return PREDEFINED_REPLACEMENTS_MASK.idCard;
      default:
        return rule.replacement;
    }
  };

  const getTooltipText = (): string => {
    switch (rule.ruleType) {
      case "email":
        return t("security.emailTooltip");
      case "phone":
        return t("security.phoneTooltip");
      case "idCard":
        return t("security.idCardTooltip");
      default:
        return "";
    }
  };

  const getRuleLabel = (): string => {
    switch (rule.ruleValue) {
      case "email":
        return t("security.email");
      case "phone":
        return t("security.phone");
      case "idCard":
        return t("security.idCard");
      default:
        return rule.ruleValue;
    }
  };

  return (
    <TableRow style={{ borderBottom: "1px solid #1C487D" }}>
      <TableCell className="text-center align-middle">
        <Select
          value={rule.action}
          onValueChange={(value: Action) => onActionChange(rule.id, value)}
        >
          <SelectTrigger className="w-full h-9" style={TABLE_FONT_STYLE}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="deny" style={TABLE_FONT_STYLE}>{t("security.deny")}</SelectItem>
            <SelectItem value="mask" style={TABLE_FONT_STYLE}>{t("security.mask")}</SelectItem>
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <TooltipProvider>
          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <div className="flex items-center justify-center gap-1 cursor-help">
                <span style={TABLE_FONT_STYLE}>{getRuleLabel()}</span>
                <Info className="h-3.5 w-3.5 text-cyan-50/60" />
              </div>
            </TooltipTrigger>
            <TooltipContent side="top" className="security-tip border-0">
              <p className="text-xs text-cyan-50">{getTooltipText()}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <TruncatedText content={getReplacementValue()} maxLength={20} />
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <span style={TABLE_FONT_STYLE}>{formatPriority(rule.priority)}</span>
      </TableCell>
      <TableCell className="text-center align-middle">
        <RuleMoveButtons
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          onMoveUp={onMoveUp}
          onMoveDown={onMoveDown}
          t={t}
        />
      </TableCell>
      <TableCell className="text-right pr-3 align-middle">
        <div className="flex items-center justify-end gap-1">
          <span className="inline-flex h-8 w-8 shrink-0" aria-hidden="true" />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onDelete(rule.id)}
            className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
};

// 响应规则敏感词行（可编辑）- 默认敏感词记录动作不可编辑，只可编辑规则
const ResponseExtraRuleRow = ({
  rule,
  onUpdate,
  onDelete,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onEditingChange,
  t,
}: {
  rule: SecurityRule;
  onUpdate: (id: string, updates: Partial<SecurityRule>) => void;
  onDelete: (id: string) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onEditingChange?: (id: string, editing: boolean) => void;
  t: (key: string) => string;
}) => {
  const [editedRule, setEditedRule] = useState({
    action: rule.action,
    ruleValue: rule.ruleValue,
    replacement: rule.action === "deny" ? "-" : rule.replacement,
  });
  const [errors, setErrors] = useState<{ ruleValue?: string; replacement?: string }>({});
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    onEditingChange?.(rule.id, isEditing);
    return () => onEditingChange?.(rule.id, false);
  }, [isEditing, rule.id, onEditingChange]);

  const isDenyAction = editedRule.action === "deny";
  // 判断是否为默认敏感词记录（动作不可编辑）
  const isActionDisabled = rule.ruleValue === DEFAULT_RESPONSE_EXTRA_RULE;

  const handleSave = () => {
    if (!editedRule.ruleValue.trim()) {
      setErrors({ ruleValue: t("security.ruleRequired") });
      return;
    }
    if (!validateCustomRule(editedRule.ruleValue)) {
      setErrors({ ruleValue: t("security.invalidRule") });
      return;
    }
    // 当 action 为 mask 时，replacement 不能为空且不能为 "-"
    if (!isDenyAction) {
      if (!editedRule.replacement.trim()) {
        setErrors({ replacement: t("security.replacementRequired") });
        return;
      }
      if (editedRule.replacement.trim() === "-") {
        setErrors({ replacement: "replacement 不能填写 '-'，请填入有效的替换内容" });
        return;
      }
    }

    onUpdate(rule.id, {
      action: editedRule.action,
      ruleValue: editedRule.ruleValue,
      replacement: isDenyAction ? "-" : editedRule.replacement,
    });
    setIsEditing(false);
    toast.success(t("security.saveSuccess"));
  };

  const handleCancel = () => {
    setIsEditing(false);
    setEditedRule({
      action: rule.action,
      ruleValue: rule.ruleValue,
      replacement: rule.action === "deny" ? "-" : rule.replacement,
    });
    setErrors({});
  };

  if (isEditing) {
    return (
      <TableRow style={{ borderBottom: "1px solid #1C487D" }}>
        <TableCell className="text-center align-middle">
          {isActionDisabled ? (
            // 动作不可编辑时，只显示文字
            <span style={TABLE_FONT_STYLE}>
              {editedRule.action === "deny" ? t("security.deny") : t("security.mask")}
            </span>
          ) : (
            <Select
              value={editedRule.action}
              onValueChange={(value: Action) => {
                let newReplacement = editedRule.replacement;
                if (value === "deny") {
                  newReplacement = "-";
                } else {
                  newReplacement = CUSTOM_DEFAULT_REPLACEMENT_MASK;
                }
                setEditedRule({
                  ...editedRule,
                  action: value,
                  replacement: newReplacement,
                });
                setErrors({});
              }}
            >
              <SelectTrigger className="w-full h-9" style={TABLE_FONT_STYLE}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="deny" style={TABLE_FONT_STYLE}>{t("security.deny")}</SelectItem>
                <SelectItem value="mask" style={TABLE_FONT_STYLE}>{t("security.mask")}</SelectItem>
              </SelectContent>
            </Select>
          )}
        </TableCell>
        <TableCell className="text-center align-middle">
          <div className="w-full">
            <textarea
              value={editedRule.ruleValue}
              onChange={(e) => {
                setEditedRule({ ...editedRule, ruleValue: e.target.value });
                setErrors({});
              }}
              placeholder={t("security.customRulePlaceholder")}
              className={`w-full px-3 py-1.5 border rounded-md resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 text-center ${errors.ruleValue ? "border-red-500" : ""
                }`}
              style={TABLE_FONT_STYLE}
              rows={2}
            />
            {errors.ruleValue && (
              <p className="text-xs text-red-500 mt-1 text-center">{errors.ruleValue}</p>
            )}
          </div>
        </TableCell>
        <TableCell className="text-center align-middle">
          {!isDenyAction ? (
            <div>
              <Input
                value={editedRule.replacement}
                onChange={(e) => {
                  setEditedRule({ ...editedRule, replacement: e.target.value });
                  setErrors({});
                }}
                placeholder={CUSTOM_DEFAULT_REPLACEMENT_MASK}
                className={`w-full h-9 text-center ${errors.replacement ? "border-red-500" : ""}`}
                style={TABLE_FONT_STYLE}
              />
              {errors.replacement && (
                <p className="text-xs text-red-500 mt-1 text-center">{errors.replacement}</p>
              )}
            </div>
          ) : (
            <span style={TABLE_FONT_STYLE}>-</span>
          )}
        </TableCell>
        <TableCell className="text-center align-middle overflow-hidden">
          <span style={TABLE_FONT_STYLE}>{formatPriority(rule.priority)}</span>
        </TableCell>
        <TableCell className="text-center align-middle">
          <RuleMoveButtons
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            t={t}
          />
        </TableCell>
        <TableCell className="text-right pr-3 align-middle">
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSave}
              className="text-green-600 hover:text-green-700 hover:bg-green-50"
            >
              <Check className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCancel}
              className="text-gray-600 hover:text-gray-700 hover:bg-gray-50"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </TableCell>
      </TableRow>
    );
  }

  return (
    <TableRow style={{ borderBottom: "1px solid #1C487D" }}>
      <TableCell className="text-center align-middle">
        <span style={TABLE_FONT_STYLE}>
          {rule.action === "deny" ? t("security.deny") : t("security.mask")}
        </span>
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <TruncatedText content={rule.ruleValue} maxLength={80} />
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <TruncatedText content={rule.replacement} maxLength={20} />
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <span style={TABLE_FONT_STYLE}>{formatPriority(rule.priority)}</span>
      </TableCell>
      <TableCell className="text-center align-middle">
        <RuleMoveButtons
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          onMoveUp={onMoveUp}
          onMoveDown={onMoveDown}
          t={t}
        />
      </TableCell>
      <TableCell className="text-right pr-3 align-middle">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsEditing(true)}
            className="h-8 w-8 p-0 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
          >
            <Edit className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onDelete(rule.id)}
            className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
};

const CustomRuleRow = ({
  rule,
  onUpdate,
  onDelete,
  canDelete,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onEditingChange,
  t,
}: {
  rule: SecurityRule;
  onUpdate: (id: string, updates: Partial<SecurityRule>) => void;
  onDelete: (id: string) => void;
  canDelete: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onEditingChange?: (id: string, editing: boolean) => void;
  t: (key: string) => string;
}) => {
  const [editedRule, setEditedRule] = useState({
    action: rule.action,
    ruleValue: rule.ruleValue,
    replacement: rule.action === "deny" ? "-" : rule.replacement,
  });
  const [errors, setErrors] = useState<{ ruleValue?: string; replacement?: string }>({});
  const [isEditing, setIsEditing] = useState(rule.isNew || false);

  useEffect(() => {
    onEditingChange?.(rule.id, isEditing);
    return () => onEditingChange?.(rule.id, false);
  }, [isEditing, rule.id, onEditingChange]);

  const isDenyAction = editedRule.action === "deny";

  const handleSave = () => {
    if (!editedRule.ruleValue.trim()) {
      setErrors({ ruleValue: t("security.ruleRequired") });
      return;
    }
    if (!validateCustomRule(editedRule.ruleValue)) {
      setErrors({ ruleValue: t("security.invalidRule") });
      return;
    }
    // 当 action 为 mask 时，replacement 不能为空且不能为 "-"
    if (!isDenyAction) {
      if (!editedRule.replacement.trim()) {
        setErrors({ replacement: t("security.replacementRequired") });
        return;
      }
      if (editedRule.replacement.trim() === "-") {
        setErrors({ replacement: "replacement 不能填写 '-'，请填入有效的替换内容" });
        return;
      }
    }

    onUpdate(rule.id, {
      action: editedRule.action,
      ruleValue: editedRule.ruleValue,
      replacement: isDenyAction ? "-" : editedRule.replacement,
      isNew: false,
    });
    setIsEditing(false);
    toast.success(t("security.saveSuccess"));
  };

  const handleCancel = () => {
    if (rule.isNew) {
      onDelete(rule.id);
    } else {
      setIsEditing(false);
      setEditedRule({
        action: rule.action,
        ruleValue: rule.ruleValue,
        replacement: rule.action === "deny" ? "-" : rule.replacement,
      });
    }
    setErrors({});
  };

  if (isEditing) {
    return (
      <TableRow style={{ borderBottom: "1px solid #1C487D" }}>
        <TableCell className="text-center align-middle">
          <Select
            value={editedRule.action}
            onValueChange={(value: Action) => {
              let newReplacement = editedRule.replacement;
              if (value === "deny") {
                newReplacement = "-";
              } else {
                newReplacement = CUSTOM_DEFAULT_REPLACEMENT_MASK;
              }
              setEditedRule({
                ...editedRule,
                action: value,
                replacement: newReplacement,
              });
              setErrors({});
            }}
          >
            <SelectTrigger className="w-full h-9" style={TABLE_FONT_STYLE}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="deny" style={TABLE_FONT_STYLE}>{t("security.deny")}</SelectItem>
              <SelectItem value="mask" style={TABLE_FONT_STYLE}>{t("security.mask")}</SelectItem>
            </SelectContent>
          </Select>
        </TableCell>
        <TableCell className="text-center align-middle">
          <div className="w-full">
            <textarea
              value={editedRule.ruleValue}
              onChange={(e) => {
                setEditedRule({ ...editedRule, ruleValue: e.target.value });
                setErrors({});
              }}
              placeholder={t("security.customRulePlaceholder")}
              className={`w-full px-3 py-1.5 border rounded-md resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 text-center ${errors.ruleValue ? "border-red-500" : ""
                }`}
              style={TABLE_FONT_STYLE}
              rows={2}
            />
            {errors.ruleValue && (
              <p className="text-xs text-red-500 mt-1 text-center">{errors.ruleValue}</p>
            )}
          </div>
        </TableCell>
        <TableCell className="text-center align-middle">
          {!isDenyAction ? (
            <div>
              <Input
                value={editedRule.replacement}
                onChange={(e) => {
                  setEditedRule({ ...editedRule, replacement: e.target.value });
                  setErrors({});
                }}
                placeholder={CUSTOM_DEFAULT_REPLACEMENT_MASK}
                className={`w-full h-9 text-center ${errors.replacement ? "border-red-500" : ""}`}
                style={TABLE_FONT_STYLE}
              />
              {errors.replacement && (
                <p className="text-xs text-red-500 mt-1 text-center">{errors.replacement}</p>
              )}
            </div>
          ) : (
            <span style={TABLE_FONT_STYLE}>-</span>
          )}
        </TableCell>
        <TableCell className="text-center align-middle overflow-hidden">
          <span style={TABLE_FONT_STYLE}>{formatPriority(rule.priority)}</span>
        </TableCell>
        <TableCell className="text-center align-middle">
          <RuleMoveButtons
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            t={t}
          />
        </TableCell>
        <TableCell className="text-right pr-3 align-middle">
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSave}
              className="text-green-600 hover:text-green-700 hover:bg-green-50"
            >
              <Check className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCancel}
              className="text-gray-600 hover:text-gray-700 hover:bg-gray-50"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </TableCell>
      </TableRow>
    );
  }

  return (
    <TableRow style={{ borderBottom: "1px solid #1C487D" }}>
      <TableCell className="text-center align-middle">
        <span style={TABLE_FONT_STYLE}>{editedRule.action === "deny" ? t("security.deny") : t("security.mask")}</span>
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <TruncatedText content={rule.ruleValue} maxLength={50} />
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <TruncatedText content={rule.replacement} maxLength={20} />
      </TableCell>
      <TableCell className="text-center align-middle overflow-hidden">
        <span style={TABLE_FONT_STYLE}>{formatPriority(rule.priority)}</span>
      </TableCell>
      <TableCell className="text-center align-middle">
        <RuleMoveButtons
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          onMoveUp={onMoveUp}
          onMoveDown={onMoveDown}
          t={t}
        />
      </TableCell>
      <TableCell className="text-right pr-3 align-middle">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsEditing(true)}
            className="h-8 w-8 p-0 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
          >
            <Edit className="h-4 w-4" />
          </Button>
          {canDelete ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onDelete(rule.id)}
              className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          ) : (
            <span className="inline-flex h-8 w-8 shrink-0" aria-hidden="true" />
          )}
        </div>
      </TableCell>
    </TableRow>
  );
};

const AddRuleRow = ({ onAdd, t }: { onAdd: () => void; t: (key: string) => string }) => {
  return (
    <TableRow
      className="hover:bg-muted/30 cursor-pointer transition-colors"
      style={{ borderBottom: "1px solid #1C487D" }}
    >
      <TableCell className="text-left py-2 pl-4 align-middle">
        <div className="pl-[10px]">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onAdd}
                  className="h-8 w-8 p-0 text-[#08B1F9] hover:text-[#08B1F9] hover:bg-[#08B1F9]/10"
                >
                  <Plus className="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" className="security-tip border-0">
                <p className="text-cyan-50 text-xs">{t("security.addRule")}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </TableCell>
      <TableCell colSpan={5} className="py-2 align-middle"></TableCell>
    </TableRow>
  );
};

// ==================== 安全配置面板组件 ====================

const SecurityPanel = ({
  type,
  enabled,
  rules,
  onEnabledChange,
  onRulesChange,
  onSave,
  onReset,
  isLoading,
  t,
}: {
  type: "request" | "response";
  enabled: boolean;
  rules: SecurityRule[];
  onEnabledChange: (enabled: boolean) => void;
  onRulesChange: (rules: SecurityRule[]) => void;
  onSave: (enabled: boolean, rules: SecurityRule[]) => Promise<void>;
  onReset: () => Promise<void>;
  isLoading: boolean;
  t: (key: string) => string;
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [editingRuleIds, setEditingRuleIds] = useState<string[]>([]);

  const handleEditingChange = useCallback((id: string, editing: boolean) => {
    setEditingRuleIds((current) => {
      if (editing) {
        return current.includes(id) ? current : [...current, id];
      }
      return current.filter((item) => item !== id);
    });
  }, []);

  const isRequest = type === "request";
  const title = isRequest ? t("security.requestRules") : t("security.responseRules");
  const switchLabel = enabled
    ? (isRequest ? t("security.closeRequestRules") : t("security.closeResponseRules"))
    : (isRequest ? t("security.openRequestRules") : t("security.openResponseRules"));

  const handleSwitchChange = (newEnabled: boolean) => {
    if (newEnabled) {
      onEnabledChange(newEnabled);
      const defaultRules = isRequest ? getEnabledRequestRules() : getEnabledResponseRules();
      onRulesChange(defaultRules);
    } else {
      setShowCloseConfirm(true);
    }
  };

  const confirmClose = async () => {
    setShowCloseConfirm(false);
    onEnabledChange(false);
    onRulesChange([]);
    setIsSaving(true);
    try {
      await onSave(false, []);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetClick = () => {
    setShowResetConfirm(true);
  };

  const confirmReset = async () => {
    setShowResetConfirm(false);
    setIsResetting(true);
    try {
      await onReset();
      if (!enabled) {
        onEnabledChange(true);
      }
      toast.success(t("security.resetSuccess"));
    } catch (error) {
      console.error("恢复默认失败:", error);
      toast.error(error instanceof Error ? error.message : t("security.resetToDefault"));
    } finally {
      setIsResetting(false);
    }
  };

  const handlePredefinedActionChange = (id: string, action: Action) => {
    const updatedRules = rules.map((rule) => {
      if (rule.id === id) {
        let replacement = rule.replacement;
        if (action === "deny") {
          replacement = "-";
        } else {
          switch (rule.ruleType) {
            case "email":
              replacement = PREDEFINED_REPLACEMENTS_MASK.email;
              break;
            case "phone":
              replacement = PREDEFINED_REPLACEMENTS_MASK.phone;
              break;
            case "idCard":
              replacement = PREDEFINED_REPLACEMENTS_MASK.idCard;
              break;
            default:
              replacement = CUSTOM_DEFAULT_REPLACEMENT_MASK;
          }
        }
        return { ...rule, action, replacement };
      }
      return rule;
    });
    onRulesChange(updatedRules);
  };

  const handleCustomRuleUpdate = (id: string, updates: Partial<SecurityRule>) => {
    const updatedRules = rules.map((rule) => {
      if (rule.id === id) {
        return { ...rule, ...updates, isNew: false };
      }
      return rule;
    });
    onRulesChange(updatedRules);
  };

  // 修改：允许删除所有规则，包括默认规则
  const handleDeleteRule = (id: string) => {
    setEditingRuleIds((current) => current.filter((item) => item !== id));
    onRulesChange(rules.filter((rule) => rule.id !== id));
    toast.success(t("security.deleteSuccess"));
  };

  const handleAddCustomRule = () => {
    const newRule: SecurityRule = {
      id: generateId(),
      action: "mask",
      ruleType: "custom",
      ruleValue: "",
      replacement: CUSTOM_DEFAULT_REPLACEMENT_MASK,
      isPredefined: false,
      isNew: true,
    };
    onRulesChange([...rules, newRule]);
  };

  const handleMoveRule = (id: string, direction: -1 | 1) => {
    const index = rules.findIndex((rule) => rule.id === id);
    if (index < 0) return;
    const target = index + direction;
    if (target < 0 || target >= rules.length) return;
    const next = [...rules];
    const current = next[index];
    next[index] = next[target];
    next[target] = current;
    onRulesChange(next);
  };

  const handleApply = async () => {
    if (hasUnfinishedRule) {
      toast.error(t("security.ruleRequired"));
      return;
    }
    setIsSaving(true);
    try {
      await onSave(enabled, rules);
    } finally {
      setIsSaving(false);
    }
  };

  const isClosed = !enabled;
  const hasUnfinishedRule =
    editingRuleIds.length > 0 ||
    rules.some((rule) => rule.isNew || (!rule.isPredefined && !String(rule.ruleValue ?? "").trim()));

  const dialogButtonClassName = "min-w-[80px]";

  return (
    <div className="space-y-4">
      <Dialog open={showCloseConfirm} onOpenChange={setShowCloseConfirm}>
        <DialogContent className="bg-[#04183E] border border-cyan-500/30">
          <DialogHeader>
            <DialogTitle className="text-white text-lg font-normal">{t("security.confirmCloseTitle")}</DialogTitle>
            <DialogDescription className="text-cyan-50/60 text-sm">
              {t("security.confirmCloseDescription", { title })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCloseConfirm(false)} className={cn("btn-cancel", dialogButtonClassName)}>
              {t("security.cancel")}
            </Button>
            <Button onClick={confirmClose} className={cn("btn-primary", dialogButtonClassName)}>
              {t("security.confirmClose")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
        <DialogContent className="bg-[#04183E] border border-cyan-500/30">
          <DialogHeader>
            <DialogTitle className="text-white text-lg font-normal">{t("security.confirmResetTitle")}</DialogTitle>
            <DialogDescription className="text-cyan-50/60 text-sm">
              {t("security.confirmResetDescription", { title })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowResetConfirm(false)} className={cn("btn-cancel", dialogButtonClassName)}>
              {t("security.cancel")}
            </Button>
            <Button onClick={confirmReset} className={cn("btn-primary", dialogButtonClassName)}>
              {t("security.confirmReset")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="security-actions flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button
            onClick={handleApply}
            className="btn-primary"
            disabled={isLoading || isSaving || hasUnfinishedRule}
            style={{ width: "85px" }}
          >
            {(isLoading || isSaving) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isSaving ? t("security.saving") : t("security.apply")}
          </Button>
          <Button
            onClick={handleResetClick}
            className="btn-cancel"
            disabled={isLoading || isResetting}
            style={{
              width: "auto",
              height: "30px",
              paddingLeft: "44px",
              paddingRight: "44px",
              gap: "10px",
              background: "rgba(97, 223, 255, 0.1)",
              border: "1px solid #4EB2FD",
              borderRadius: "2px",
              fontFamily: "PingFang SC",
              fontWeight: 400,
              fontSize: "12px",
              lineHeight: "100%",
              letterSpacing: "0%",
              color: "#4EB2FD",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              whiteSpace: "nowrap",
            }}
          >
            {(isLoading || isResetting) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isResetting ? t("security.resetting") : t("security.resetToDefault")}
          </Button>
        </div>
        <CustomSwitch
          checked={enabled}
          onCheckedChange={handleSwitchChange}
          label={switchLabel}
        />
      </div>

      <div className="space-y-4">
        <Card className="security-table" style={{ border: "none", overflowX: "auto" }}>
          <CardContent className="p-0" style={{ minWidth: "600px" }}>
            <Table style={{ tableLayout: "fixed", width: "100%" }}>
              <TableHeader>
                <TableRow style={{ borderBottom: "1px solid #1C487D" }}>
                  <TableHead className="w-[120px] text-center" style={TABLE_FONT_STYLE}>
                    {t("security.action")}
                  </TableHead>
                  <TableHead className="text-center" style={{ ...TABLE_FONT_STYLE, width: "auto" }}>
                    {t("security.rule")}
                  </TableHead>
                  <TableHead className="w-[170px] text-center" style={TABLE_FONT_STYLE}>
                    {t("security.replacement")}
                  </TableHead>
                  <TableHead className="w-[90px] text-center" style={TABLE_FONT_STYLE}>
                    <TooltipProvider>
                      <Tooltip delayDuration={200}>
                        <TooltipTrigger asChild>
                          <span className="inline-flex items-center justify-center gap-1 cursor-help">
                            {t("security.priority")}
                            <Info className="h-3.5 w-3.5 text-cyan-50/60" />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent
                          side="top"
                          className="security-tip max-w-xs border-0 bg-[#00c5ff] text-white"
                        >
                          <p className="text-xs text-cyan-50 leading-relaxed">
                            {t("security.priorityTip")}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </TableHead>
                  <TableHead className="w-[88px] text-center" style={TABLE_FONT_STYLE}>
                    {t("security.sort")}
                  </TableHead>
                  <TableHead className="w-[100px] text-right pr-3" style={TABLE_FONT_STYLE}>
                    {t("security.operation")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isClosed ? (
                  <TableRow style={{ borderBottom: "1px solid #1C487D" }}>
                    <TableCell colSpan={6} className="text-center py-8">
                      <span style={TABLE_FONT_STYLE}>{t("security.ruleClosed")}</span>
                    </TableCell>
                  </TableRow>
                ) : (
                  <>
                    {rules.map((rule, index) => {
                      const canMoveUp = index > 0;
                      const canMoveDown = index < rules.length - 1;
                      const moveProps = {
                        canMoveUp,
                        canMoveDown,
                        onMoveUp: () => handleMoveRule(rule.id, -1),
                        onMoveDown: () => handleMoveRule(rule.id, 1),
                      };
                      if (rule.isPredefined) {
                        return (
                          <PredefinedRuleRow
                            key={rule.id}
                            rule={rule}
                            onActionChange={handlePredefinedActionChange}
                            onDelete={handleDeleteRule}
                            t={t}
                            {...moveProps}
                          />
                        );
                      }
                      if (rule.isResponseExtra) {
                        return (
                          <ResponseExtraRuleRow
                            key={rule.id}
                            rule={rule}
                            onUpdate={handleCustomRuleUpdate}
                            onDelete={handleDeleteRule}
                            t={t}
                            onEditingChange={handleEditingChange}
                            {...moveProps}
                          />
                        );
                      }
                      return (
                        <CustomRuleRow
                          key={rule.id}
                          rule={rule}
                          onUpdate={handleCustomRuleUpdate}
                          onDelete={handleDeleteRule}
                          canDelete={true}
                          t={t}
                          onEditingChange={handleEditingChange}
                          {...moveProps}
                        />
                      );
                    })}
                    <AddRuleRow onAdd={handleAddCustomRule} t={t} />
                  </>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

// ==================== 主页面组件 ====================

export function SecurityPage() {
  const [isLoading, setIsLoading] = useState(true);
  const [isSavingRequest, setIsSavingRequest] = useState(false);
  const [isSavingResponse, setIsSavingResponse] = useState(false);
  const loadedRef = useRef(false);

  const [config, setConfig] = useState<SecurityConfig>({
    requestEnabled: false,
    responseEnabled: false,
    requestRules: [],
    responseRules: [],
  });

  const loadRequestConfig = async () => {
    try {
      const response = await fetchWithTimeout(`/guard/request`);
      if (response.ok) {
        const result = await response.json();
        if (result.code === 0 || result.code === 200) {
          const data = result.data;
          const enabled = data.enabled === true;
          const apiRules = data.rules || [];
          const frontendRules = convertToFrontendRules(apiRules, false);

          setConfig(prev => ({
            ...prev,
            requestEnabled: enabled,
            requestRules: frontendRules,
          }));
          return true;
        }
      }
      return false;
    } catch (error) {
      console.error("加载请求规则异常:", error);
      return false;
    }
  };

  const loadResponseConfig = async () => {
    try {
      const response = await fetchWithTimeout(`/guard/response`);
      if (response.ok) {
        const result = await response.json();
        if (result.code === 0 || result.code === 200) {
          const data = result.data;
          const enabled = data.enabled === true;
          const apiRules = data.rules || [];
          const frontendRules = convertToFrontendRules(apiRules, true);

          setConfig(prev => ({
            ...prev,
            responseEnabled: enabled,
            responseRules: frontendRules,
          }));
          return true;
        }
      }
      return false;
    } catch (error) {
      console.error("加载响应规则异常:", error);
      return false;
    }
  };

  const loadAllConfig = async () => {
    setIsLoading(true);

    try {
      const [requestResult, responseResult] = await Promise.all([
        loadRequestConfig(),
        loadResponseConfig(),
      ]);

      if (!requestResult && !responseResult) {
        toast.error(t("security.loadFailed"));
      } else if (!requestResult) {
        toast.warning(t("security.loadRequestFailed"));
      } else if (!responseResult) {
        toast.warning(t("security.loadResponseFailed"));
      }
    } catch (error) {
      console.error("加载配置异常:", error);
      toast.error(t("security.loadError"));
    } finally {
      setIsLoading(false);
    }
  };

  const saveRequestConfig = async (enabled: boolean, rules: SecurityRule[]) => {
    const apiRules = convertToApiRules(rules);

    const response = await fetchWithTimeout(`/guard/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: enabled, rules: apiRules }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage = errorData.message || `HTTP ${response.status}`;
      throw new Error(errorMessage);
    }

    const result = await response.json();
    if (result.code !== 0 && result.code !== 200) {
      throw new Error(result.message || t("security.saveFailed"));
    }

    toast.success(t("security.requestSaved"));
  };

  const saveResponseConfig = async (enabled: boolean, rules: SecurityRule[]) => {
    const apiRules = convertToApiRules(rules);

    const response = await fetchWithTimeout(`/guard/response`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: enabled, rules: apiRules }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage = errorData.message || `HTTP ${response.status}`;
      throw new Error(errorMessage);
    }

    const result = await response.json();
    if (result.code !== 0 && result.code !== 200) {
      throw new Error(result.message || t("security.saveFailed"));
    }

    toast.success(t("security.responseSaved"));
  };

  const resetRequestToDefault = async () => {
    const defaultRules = getEnabledRequestRules();
    const apiRules = convertToApiRules(defaultRules);

    const response = await fetchWithTimeout(`/guard/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, rules: apiRules }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage = errorData.message || `HTTP ${response.status}`;
      throw new Error(errorMessage);
    }

    const result = await response.json();
    if (result.code !== 0 && result.code !== 200) {
      throw new Error(result.message || t("security.resetFailed"));
    }
  };

  const resetResponseToDefault = async () => {
    const defaultRules = getEnabledResponseRules();
    const apiRules = convertToApiRules(defaultRules);

    const response = await fetchWithTimeout(`/guard/response`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, rules: apiRules }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage = errorData.message || `HTTP ${response.status}`;
      throw new Error(errorMessage);
    }

    const result = await response.json();
    if (result.code !== 0 && result.code !== 200) {
      throw new Error(result.message || t("security.resetFailed"));
    }
  };

  useEffect(() => {
    if (!loadedRef.current) {
      loadedRef.current = true;
      loadAllConfig();
    }
  }, []);

  const handleSaveRequest = async (enabled: boolean, rules: SecurityRule[]) => {
    setIsSavingRequest(true);
    try {
      await saveRequestConfig(enabled, rules);
      await loadRequestConfig();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t("security.saveRequestFailed");
      toast.error(errorMessage);
    } finally {
      setIsSavingRequest(false);
    }
  };

  const handleSaveResponse = async (enabled: boolean, rules: SecurityRule[]) => {
    setIsSavingResponse(true);
    try {
      await saveResponseConfig(enabled, rules);
      await loadResponseConfig();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t("security.saveResponseFailed");
      toast.error(errorMessage);
    } finally {
      setIsSavingResponse(false);
    }
  };

  const handleResetRequest = async () => {
    try {
      await resetRequestToDefault();
      await loadRequestConfig();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t("security.resetFailed");
      toast.error(errorMessage);
      throw error;
    }
  };

  const handleResetResponse = async () => {
    try {
      await resetResponseToDefault();
      await loadResponseConfig();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t("security.resetFailed");
      toast.error(errorMessage);
      throw error;
    }
  };

  const handleRequestEnabledChange = (enabled: boolean) => {
    setConfig(prev => ({ ...prev, requestEnabled: enabled }));
  };

  const handleResponseEnabledChange = (enabled: boolean) => {
    setConfig(prev => ({ ...prev, responseEnabled: enabled }));
  };

  const handleRequestRulesChange = (rules: SecurityRule[]) => {
    setConfig(prev => ({ ...prev, requestRules: rules }));
  };

  const handleResponseRulesChange = (rules: SecurityRule[]) => {
    setConfig(prev => ({ ...prev, responseRules: rules }));
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        <span className="text-muted-foreground">{t("security.loading")}</span>
      </div>
    );
  }

  return (
    <div className="gw-page security-page container mx-auto py-8 px-4">
      <div className="security-header mb-6">
        <div>
          <h1 className="page-title tracking-tight">{t("security.title")}</h1>
          <p className="text-muted-foreground mt-1">
            {t("security.pageDescription")}
          </p>
        </div>
      </div>

      <Tabs defaultValue="request" className="space-y-4">
        <div className="security-tabs relative">
          <TabsList className="bg-transparent p-0 gap-6">
            <TabsTrigger
              value="request"
              className="px-0 pb-2 pt-0 text-sm font-medium font-normal text-[14px] leading-[28px] font-['PingFang_SC'] rounded-none"
            >
              {t("security.requestRules")}
            </TabsTrigger>
            <TabsTrigger
              value="response"
              className="px-0 pb-2 pt-0 text-sm font-medium font-normal text-[14px] leading-[28px] font-['PingFang_SC'] rounded-none"
            >
              {t("security.responseRules")}
            </TabsTrigger>
            <TabsTrigger
              value="llm"
              className="px-0 pb-2 pt-0 text-sm font-medium font-normal text-[14px] leading-[28px] font-['PingFang_SC'] rounded-none"
            >
              {t("security.llmGuardRules")}
            </TabsTrigger>
          </TabsList>
          <div className="absolute bottom-0 left-0 w-full h-px bg-[rgba(78,178,253,0.2)]" />
        </div>

        <TabsContent value="request">
          <SecurityPanel
            type="request"
            enabled={config.requestEnabled}
            rules={config.requestRules}
            onEnabledChange={handleRequestEnabledChange}
            onRulesChange={handleRequestRulesChange}
            onSave={handleSaveRequest}
            onReset={handleResetRequest}
            isLoading={isSavingRequest}
            t={t}
          />
        </TabsContent>

        <TabsContent value="response">
          <SecurityPanel
            type="response"
            enabled={config.responseEnabled}
            rules={config.responseRules}
            onEnabledChange={handleResponseEnabledChange}
            onRulesChange={handleResponseRulesChange}
            onSave={handleSaveResponse}
            onReset={handleResetResponse}
            isLoading={isSavingResponse}
            t={t}
          />
        </TabsContent>

        <TabsContent value="llm">
          <LlmGuardPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}