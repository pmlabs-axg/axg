// @ts-nocheck
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";

const resourceTagClass = cn(
  "inline-flex min-w-0 max-w-[168px] items-center gap-1 rounded-[2px] px-1.5 py-0.5",
  "font-['PingFang_SC'] text-[12px] font-normal leading-4 text-[#00C5FF]",
  "bg-[rgba(0,197,255,0.1)] whitespace-nowrap"
);

interface ResourceTagsProps {
  items: string[];
  maxVisible?: number;
  onRemove?: (item: string) => void;
  className?: string;
  maxWidthClassName?: string;
}

export function ResourceTags({
  items,
  maxVisible = 3,
  onRemove,
  className,
  maxWidthClassName,
}: ResourceTagsProps) {
  const visibleItems = items.slice(0, maxVisible);
  const hiddenItems = items.slice(maxVisible);

  return (
    <div className={cn("flex flex-wrap gap-1", maxWidthClassName, className)}>
      {visibleItems.map((item) => (
        <span key={item} className={resourceTagClass} title={item}>
          <span className="min-w-0 truncate">{item}</span>
          {onRemove ? (
            <button
              type="button"
              className="inline-flex h-3 w-3 shrink-0 items-center justify-center text-[#00C5FF]/80 transition-colors hover:text-[#00C5FF]"
              onClick={(event) => {
                event.stopPropagation();
                onRemove(item);
              }}
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </span>
      ))}

      {hiddenItems.length > 0 ? (
        <Popover className="!w-auto inline-flex shrink-0">
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(
                resourceTagClass,
                "max-w-none cursor-pointer hover:bg-[rgba(0,197,255,0.16)]"
              )}
              onClick={(event) => event.stopPropagation()}
            >
              +{hiddenItems.length}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className={cn(
              "w-max max-w-[min(360px,calc(100vw-32px))] rounded-[2px] border border-[rgba(35,81,127,0.6)]",
              "bg-[rgba(10,22,53,0.92)] p-2 shadow-none backdrop-blur-[12px]"
            )}
          >
            <div className="flex max-h-[240px] flex-col gap-1 overflow-y-auto">
              {hiddenItems.map((item) => (
                <span
                  key={`hidden-${item}`}
                  title={item}
                  className={cn(
                    "inline-flex w-fit max-w-full items-center rounded-[2px] px-1.5 py-0.5",
                    "bg-[rgba(0,197,255,0.1)] font-['PingFang_SC'] text-[12px] font-normal leading-4 text-[#00C5FF]"
                  )}
                >
                  <span className="break-all">{item}</span>
                </span>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
