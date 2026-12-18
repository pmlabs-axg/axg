import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils";

const Popover = ({
  open,
  onOpenChange,
  children,
  className,
}: {
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  children: React.ReactNode;
  className?: string;
}) => {
  const [internal, setInternal] = React.useState(false);
  const triggerRef = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 0,
  });
  const isOpen = open !== undefined ? open : internal;

  const updatePosition = React.useCallback(() => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: r.left, width: r.width });
  }, []);

  const setOpen = (v: boolean) => {
    if (v) updatePosition();
    setInternal(v);
    onOpenChange?.(v);
  };

  React.useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [isOpen, updatePosition]);

  React.useEffect(() => {
    if (!isOpen) return;
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current && !triggerRef.current.contains(t)) {
        const portal = document.getElementById("popover-portal-content");
        if (portal && !portal.contains(t)) setOpen(false);
      }
    };
    setTimeout(() => document.addEventListener("mousedown", h), 0);
    return () => document.removeEventListener("mousedown", h);
  }, [isOpen]);

  return (
    <div ref={triggerRef} className={cn("relative w-full", className)}>
      {React.Children.map(children, (child) => {
        if (React.isValidElement(child) && (child.type as any)?.displayName === "PopoverTrigger")
          return React.cloneElement(child as any, { onClick: () => setOpen(!isOpen) });
        if (React.isValidElement(child) && (child.type as any)?.displayName === "PopoverContent")
          return isOpen
            ? createPortal(
              <div
                id="popover-portal-content"
                style={
                  {
                    position: "fixed",
                    zIndex: 9999,
                    top: pos.top,
                    left: pos.left,
                    ["--radix-popover-trigger-width"]: `${pos.width}px`,
                  } as React.CSSProperties
                }
              >
                {React.cloneElement(child as any, { onClose: () => setOpen(false) })}
              </div>,
              document.body,
            )
            : null;
        return child;
      })}
    </div>
  );
};

const PopoverTrigger = React.forwardRef<HTMLDivElement, any>(
  ({ children, asChild, onClick, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return React.cloneElement(children as any, {
        ref,
        onClick: (e: any) => {
          (children as any).props?.onClick?.(e);
          onClick?.(e);
        },
        ...props,
      });
    }
    return (
      <div ref={ref} onClick={onClick} {...props}>
        {children}
      </div>
    );
  },
);
PopoverTrigger.displayName = "PopoverTrigger";

const PopoverContent = React.forwardRef<HTMLDivElement, any>(
  ({ className, children, align, sideOffset, onClose, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-none", className)}
      {...props}
    >
      {children}
    </div>
  ),
);
PopoverContent.displayName = "PopoverContent";

export { Popover, PopoverTrigger, PopoverContent };
