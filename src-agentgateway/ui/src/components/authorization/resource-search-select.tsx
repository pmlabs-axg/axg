// @ts-nocheck
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ResourceTags } from "@/components/authorization/resource-tags";
import { cn } from "@/lib/utils";

interface ResourceSearchSelectProps {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  fetchOptions: (keyword?: string) => Promise<string[]>;
  placeholder: string;
  emptyText: string;
}

const detailLabelClass = "font-['PingFang_SC'] text-[14px] font-normal text-[#00C5FF]";
const detailValueClass = "font-['PingFang_SC'] text-[14px] font-normal text-[rgba(0,197,255,0.5)]";

export function ResourceSearchSelect({
  label,
  value,
  onChange,
  fetchOptions,
  placeholder,
  emptyText,
}: ResourceSearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [options, setOptions] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;

    const loadOptions = async () => {
      const nextOptions = await fetchOptions(keyword.trim() || undefined);
      setOptions(nextOptions);
    };

    void loadOptions();
  }, [fetchOptions, keyword, open]);

  const displayOptions = useMemo(
    () => Array.from(new Set([...value, ...options])),
    [options, value]
  );

  const handleSelect = (item: string) => {
    onChange(value.includes(item) ? value.filter((current) => current !== item) : [...value, item]);
  };

  return (
    <div className="space-y-2">
      <div className={cn(detailLabelClass, "authz-field-label")}>{label}</div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "flex min-h-[44px] w-full items-center justify-between rounded-[2px] border px-3 py-2 text-left whitespace-normal",
              "border-[rgba(78,178,253,0.2)] bg-transparent"
            )}
          >
            <div className="max-w-[80%] flex-1 overflow-hidden">
              {value.length > 0 ? (
                <ResourceTags
                  items={value}
                  maxVisible={3}
                  onRemove={(item) => onChange(value.filter((current) => current !== item))}
                  maxWidthClassName="max-w-full"
                />
              ) : (
                <span className="font-['PingFang_SC'] text-[14px] text-[rgba(34,185,243,0.3)]">
                  {placeholder}
                </span>
              )}
            </div>
            {open ? (
              <Search className="h-4 w-4 shrink-0 text-[#00C5FF]" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-[#00C5FF]" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={6}
          className={cn(
            "authz-resource-menu w-[var(--radix-popover-trigger-width)] min-w-full rounded-[2px] border border-[rgba(35,81,127,0.6)]",
            "bg-[rgba(10,22,53,0.5)] p-3 shadow-none backdrop-blur-[12px]"
          )}
        >
          <div className="space-y-3">
            <Input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={placeholder}
              className="w-full"
            />
            <div className="max-h-[240px] overflow-y-auto rounded-[2px] border border-[rgba(78,178,253,0.1)]">
              {displayOptions.length > 0 ? (
                displayOptions.map((item, index) => {
                  const selected = value.includes(item);

                  return (
                    <button
                      key={item}
                      type="button"
                      className={cn(
                        "flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-[rgba(78,178,253,0.08)]",
                        index !== displayOptions.length - 1 &&
                        "border-b border-[rgba(78,178,253,0.1)]"
                      )}
                      onClick={() => handleSelect(item)}
                    >
                      <span className={cn(detailValueClass, "truncate")}>{item}</span>
                      {selected ? <Check className="h-4 w-4 shrink-0 text-[#00C5FF]" /> : null}
                    </button>
                  );
                })
              ) : (
                <div className="px-3 py-3">
                  <span className={detailValueClass}>{emptyText}</span>
                </div>
              )}
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
