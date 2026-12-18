// @ts-nocheck
import { cn } from "@/lib/utils";

const detailLabelClass = "font-['PingFang_SC'] text-[14px] font-normal text-[#00C5FF]";
const detailValueClass =
  "font-['PingFang_SC'] text-[14px] font-normal text-[rgba(0,197,255,0.5)]";

interface ResourceDetailListProps {
  title: string;
  items: string[];
  maxRows?: number;
}

export function ResourceDetailList({ title, items, maxRows = 4 }: ResourceDetailListProps) {
  const rowHeight = 49;
  const rows = Array.from({ length: Math.ceil(items.length / 2) }, (_, rowIndex) => ({
    leftIndex: rowIndex * 2,
    rightIndex: rowIndex * 2 + 1,
  }));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-[10px]">
        <span className={detailLabelClass}>{title}</span>
      </div>

      <div
        className="overflow-visible rounded-sm border border-[rgba(78,178,253,0.1)]"
        style={{ maxHeight: `${maxRows * rowHeight}px` }}
      >
        {rows.map(({ leftIndex, rightIndex }, rowIndex) => (
          <div
            key={`${title}-row-${rowIndex}`}
            className={cn(
              "grid grid-cols-[40px_minmax(0,1fr)_40px_minmax(0,1fr)] items-start gap-x-2",
              rowIndex !== rows.length - 1 && "border-b border-[rgba(78,178,253,0.1)]"
            )}
          >
            <span className={cn(detailValueClass, "px-4 py-3 text-center leading-5")}>
              {leftIndex + 1}
            </span>

            <div className={cn(detailValueClass, "px-4 py-3")}>
              <span
                title={items[leftIndex] ?? ""}
                className="block max-w-[220px] break-all whitespace-normal leading-5"
              >
                {items[leftIndex] ?? ""}
              </span>
            </div>

            <span className={cn(detailValueClass, "px-4 py-3 text-center leading-5")}>
              {items[rightIndex] ? rightIndex + 1 : ""}
            </span>

            <div className={cn(detailValueClass, "px-4 py-3")}>
              <span
                title={items[rightIndex] ?? ""}
                className="block max-w-[220px] break-all whitespace-normal leading-5"
              >
                {items[rightIndex] ?? ""}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}