import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "../../lib/utils";

type CheckedState = boolean | "indeterminate";

export interface CheckboxProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "checked" | "onChange"> {
  checked?: CheckedState;
  onCheckedChange?: (checked: boolean) => void;
}

const Checkbox = React.forwardRef<HTMLButtonElement, CheckboxProps>(
  ({ className, checked = false, onCheckedChange, disabled, ...props }, ref) => {
    const isIndeterminate = checked === "indeterminate";
    const isChecked = checked === true;
    const state = isIndeterminate ? "indeterminate" : isChecked ? "checked" : "unchecked";

    return (
      <button
        type="button"
        role="checkbox"
        ref={ref}
        aria-checked={isIndeterminate ? "mixed" : isChecked}
        data-state={state}
        disabled={disabled}
        className={cn(
          "peer inline-flex shrink-0 items-center justify-center rounded-sm border border-primary bg-transparent text-current",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
          "data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground",
          className,
        )}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (disabled) return;
          onCheckedChange?.(!(checked === true));
        }}
        {...props}
      >
        {(isChecked || isIndeterminate) && <Check className="h-3 w-3" strokeWidth={3} />}
      </button>
    );
  },
);
Checkbox.displayName = "Checkbox";

export { Checkbox };
