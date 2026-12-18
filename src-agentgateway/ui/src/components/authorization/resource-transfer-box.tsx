"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const detailLabelClass = "font-['PingFang_SC'] text-[14px] font-normal text-[#00C5FF]";
const detailValueClass = "font-['PingFang_SC'] text-[14px] font-normal text-[rgba(0,197,255,0.5)]";
const transferActionButtonClass = cn(
  "h-9 w-9 rounded-[2px] border px-0",
  "border-[#4EB2FD] bg-[#253F6A] text-[#4EB2FD]",
  "hover:bg-[#3A5378] hover:text-[#4EB2FD]",
  "disabled:border-[#1F3A5F] disabled:bg-[#1F3A5F] disabled:text-[rgba(78,178,253,0.4)]"
);
const transferCheckboxClass = cn(
  "h-[13px] w-[13px] rounded-[1px] border border-[rgba(78,178,253,0.5)] bg-transparent",
  "data-[state=checked]:border-[#00C5FF] data-[state=checked]:bg-[#00C5FF]",
  "focus-visible:ring-0 focus-visible:ring-offset-0"
);

interface ResourceTransferBoxProps {
  resources: string[];
  selectedResources: string[];
  onChange: (resources: string[]) => void;
  leftSummaryLabel: string;
  rightSummaryLabel: string;
  searchPlaceholder: string;
  selectedCountSuffix: string;
}

export function ResourceTransferBox({
  resources,
  selectedResources,
  onChange,
  leftSummaryLabel,
  rightSummaryLabel,
  searchPlaceholder,
  selectedCountSuffix,
}: ResourceTransferBoxProps) {
  const [leftKeyword, setLeftKeyword] = useState("");
  const [rightKeyword, setRightKeyword] = useState("");
  const [leftChecked, setLeftChecked] = useState<string[]>([]);
  const [rightChecked, setRightChecked] = useState<string[]>([]);

  const normalizedLeftKeyword = leftKeyword.trim().toLowerCase();
  const normalizedRightKeyword = rightKeyword.trim().toLowerCase();

  const filteredLeftResources = resources.filter((resource) =>
    resource.toLowerCase().includes(normalizedLeftKeyword)
  );
  const filteredRightResources = selectedResources.filter((resource) =>
    resource.toLowerCase().includes(normalizedRightKeyword)
  );

  const availableLeftChecked = leftChecked.filter(
    (resource) => !selectedResources.includes(resource)
  );

  const toggleChecked = (checked: string[], resource: string, nextChecked: boolean) =>
    nextChecked ? [...checked, resource] : checked.filter((item) => item !== resource);

  const moveRight = () => {
    if (availableLeftChecked.length === 0) return;
    onChange(Array.from(new Set([...selectedResources, ...availableLeftChecked])));
    setLeftChecked([]);
  };

  const moveLeft = () => {
    if (rightChecked.length === 0) return;
    onChange(selectedResources.filter((resource) => !rightChecked.includes(resource)));
    setRightChecked([]);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_40px_minmax(0,1fr)] items-center gap-4">
      <div className="space-y-3 rounded-sm border border-[rgba(78,178,253,0.1)] p-3">
        <div className="flex items-center justify-between text-sm">
          <span className={detailLabelClass}>{leftSummaryLabel}</span>
          <span className={detailValueClass}>
            {availableLeftChecked.length}/{resources.length}
          </span>
        </div>
        <Input
          value={leftKeyword}
          onChange={(e) => setLeftKeyword(e.target.value)}
          placeholder={searchPlaceholder}
          className="w-full"
        />
        <div className="h-[320px] overflow-y-auto rounded-sm border border-[rgba(78,178,253,0.1)]">
          {filteredLeftResources.map((resource, index) => {
            const disabled = selectedResources.includes(resource);
            const checked = leftChecked.includes(resource);

            return (
              <label
                key={`left-${resource}`}
                className={cn(
                  "flex cursor-pointer items-center gap-3 px-3 py-2.5",
                  index !== filteredLeftResources.length - 1 &&
                    "border-b border-[rgba(78,178,253,0.1)]",
                  disabled && "cursor-not-allowed opacity-40"
                )}
                title={resource}
              >
                <Checkbox
                  className={transferCheckboxClass}
                  checked={checked}
                  disabled={disabled}
                  onCheckedChange={(value) =>
                    setLeftChecked((current) => toggleChecked(current, resource, Boolean(value)))
                  }
                />
                <span className={cn(detailValueClass, "truncate")}>{resource}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col items-center gap-3">
        <Button
          type="button"
          className={transferActionButtonClass}
          disabled={availableLeftChecked.length === 0}
          onClick={moveRight}
        >
          &gt;
        </Button>
        <Button
          type="button"
          className={transferActionButtonClass}
          disabled={rightChecked.length === 0}
          onClick={moveLeft}
        >
          &lt;
        </Button>
      </div>

      <div className="space-y-3 rounded-sm border border-[rgba(78,178,253,0.1)] p-3">
        <div className="flex items-center justify-between text-sm">
          <span className={detailLabelClass}>{rightSummaryLabel}</span>
          <span className={detailValueClass}>
            {selectedResources.length}
            {selectedCountSuffix}
          </span>
        </div>
        <Input
          value={rightKeyword}
          onChange={(e) => setRightKeyword(e.target.value)}
          placeholder={searchPlaceholder}
          className="w-full"
        />
        <div className="h-[320px] overflow-y-auto rounded-sm border border-[rgba(78,178,253,0.1)]">
          {filteredRightResources.map((resource, index) => {
            const checked = rightChecked.includes(resource);

            return (
              <label
                key={`right-${resource}`}
                className={cn(
                  "flex cursor-pointer items-center gap-3 px-3 py-2.5",
                  index !== filteredRightResources.length - 1 &&
                    "border-b border-[rgba(78,178,253,0.1)]"
                )}
                title={resource}
              >
                <Checkbox
                  className={transferCheckboxClass}
                  checked={checked}
                  onCheckedChange={(value) =>
                    setRightChecked((current) => toggleChecked(current, resource, Boolean(value)))
                  }
                />
                <span className={cn(detailValueClass, "truncate")}>{resource}</span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
