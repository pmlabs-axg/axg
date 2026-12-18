import * as React from "react";
import { cn } from "../../lib/utils";

interface TabsCtx { value: string; setValue: (v: string) => void }
const Ctx = React.createContext<TabsCtx>({ value: "", setValue: () => { } });

function Tabs({ defaultValue, value, onValueChange, children, className }: any) {
  const [internal, setInternal] = React.useState(defaultValue || "");
  const current = value !== undefined ? value : internal;
  const setValue = React.useCallback((v: string) => {
    setInternal(v);
    onValueChange?.(v);
  }, [onValueChange]);
  const ctx = React.useMemo(() => ({ value: current, setValue }), [current, setValue]);
  return <Ctx.Provider value={ctx}><div className={className}>{children}</div></Ctx.Provider>;
}

function TabsList({ className, children, ...props }: any) {
  return <div role="tablist" className={cn("inline-flex items-center", className)} {...props}>{children}</div>;
}
TabsList.displayName = "TabsList";

function TabsTrigger({ value, className, children, onClick, style, ...props }: any) {
  const { value: current, setValue } = React.useContext(Ctx);
  const active = value === current;
  return (
    <button
      type="button"
      role="tab"
      {...props}
      data-state={active ? "active" : "inactive"}
      aria-selected={active}
      className={cn("gw-tab-trigger", active ? "is-active" : "is-inactive", className)}
      style={{
        ...style,
        // Keep selected chrome out of border/opacity transitions (those can stick until hover).
        border: "none",
        boxShadow: "none",
        background: "transparent",
        color: active ? "#61DFFF" : "rgba(0, 197, 255, 0.5)",
      }}
      onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(e);
        if (!e.defaultPrevented) setValue(value);
      }}
    >
      {children}
      <span
        className="gw-tab-trigger-underline"
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: 2,
          pointerEvents: "none",
          display: active ? "block" : "none",
          background: active ? "#61DFFF" : "transparent",
        }}
      />
    </button>
  );
}
TabsTrigger.displayName = "TabsTrigger";

function TabsContent({ value, children }: any) {
  const { value: current } = React.useContext(Ctx);
  if (value !== current) return null;
  return <>{children}</>;
}
TabsContent.displayName = "TabsContent";

export { Tabs, TabsList, TabsTrigger, TabsContent };
