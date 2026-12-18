import * as React from "react";
import { cn } from "../../lib/utils";

const Dialog = ({
  open,
  onOpenChange,
  children,
}: {
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  children: React.ReactNode;
}) => {
  React.useEffect(() => {
    if (open) document.body.style.overflow = "hidden";
    else document.body.style.overflow = "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/50" onClick={() => onOpenChange?.(false)} />
      {React.Children.map(children, (child) => {
        if (React.isValidElement(child)) {
          return React.cloneElement(child as any, { onClose: () => onOpenChange?.(false) });
        }
        return child;
      })}
    </div>
  );
};

const DialogContent = ({ className, children, onClose, ...props }: any) => {
  const cls = String(className || "");
  const maxWidthClass = cls.includes("max-w-md")
    ? "max-w-md"
    : cls.includes("max-w-lg")
      ? "max-w-lg"
      : cls.includes("max-w-sm")
        ? "max-w-sm"
        : cls.includes("max-w-2xl")
          ? "max-w-2xl"
          : "max-w-md";

  return (
    <div
      role="dialog"
      className={cn(
        "relative z-50 w-full max-h-[90vh] overflow-auto rounded-[2px] border border-white/20 bg-[#04183E] p-6 shadow-[0_4px_20px_rgba(0,0,0,0.4)] backdrop-blur-[12px]",
        maxWidthClass,
        className,
      )}
      {...props}
    >
      {React.Children.map(children, (child) => {
        if (React.isValidElement(child) && (child.type as any)?.displayName === "DialogHeader") {
          return React.cloneElement(child as any, { onClose });
        }
        if (React.isValidElement(child) && (child.type as any)?.displayName === "DialogFooter") {
          return React.cloneElement(child as any, { onClose });
        }
        return child;
      })}
    </div>
  );
};

const DialogHeader = ({ className, children, onClose, ...props }: any) => {
  return (
    <div className={cn("relative mb-4 flex flex-col space-y-1.5 text-center sm:text-left", className)} {...props}>
      {React.Children.map(children, (child) => {
        if (React.isValidElement(child) && (child.type as any)?.displayName === "DialogTitle") return child;
        return child;
      })}
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          className="absolute right-0 top-0 rounded-sm text-slate-300 opacity-70 transition-opacity hover:opacity-100"
        >
          ✕
        </button>
      ) : null}
    </div>
  );
};
DialogHeader.displayName = "DialogHeader";

const DialogTitle = React.forwardRef<HTMLHeadingElement, any>(({ className, ...props }, ref) => (
  <h2
    ref={ref}
    data-slot="dialog-title"
    className={cn("text-lg font-semibold leading-none tracking-tight", className)}
    {...props}
  />
));
DialogTitle.displayName = "DialogTitle";

const DialogFooter = ({ className, children, onClose, ...props }: any) => (
  <div className={cn("mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:space-x-2", className)} {...props}>
    {children}
  </div>
);
DialogFooter.displayName = "DialogFooter";

const DialogDescription = React.forwardRef<HTMLParagraphElement, any>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    data-slot="dialog-description"
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
));
DialogDescription.displayName = "DialogDescription";

export { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription };
