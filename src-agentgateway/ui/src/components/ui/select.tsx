import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils";

function Select({ value, onValueChange, children, className, menuClassName }: any) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const dropdownRef = React.useRef<HTMLDivElement>(null);
  const mergedClass = cn("relative w-full", className);
  React.useEffect(() => { const h = (e: MouseEvent) => { const t = e.target as Node; if (ref.current && !ref.current.contains(t) && dropdownRef.current && !dropdownRef.current.contains(t)) setOpen(false); }; if (open) document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, [open]);

  const items: { value: string; label: string }[] = [];
  const collect = (c: React.ReactNode) => {
    React.Children.forEach(c, sub => {
      if (React.isValidElement(sub)) {
        const p = (sub as any).props;
        if (p && "value" in (p || {})) items.push({ value: p.value, label: String(p.children ?? p.value) });
        else collect(p?.children);
      }
    });
  };
  collect(children);

  const btnRef = React.useRef<HTMLButtonElement>(null);
  const [dropdownStyle, setDropdownStyle] = React.useState<React.CSSProperties>({});

  const toggleOpen = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setDropdownStyle({ position: "fixed", top: r.bottom + 4, left: r.left, width: r.width, zIndex: 9999 });
    }
    setOpen(!open);
  };

  return (
    <div ref={ref} className={mergedClass} style={{ zIndex: open ? 50 : "auto" }}>
      <button ref={btnRef} type="button" style={{
        display: "flex", height: 32, width: "100%", alignItems: "center", justifyContent: "space-between",
        borderRadius: 2, border: "1px solid rgba(78,178,253,0.3)", background: "rgba(9,38,59,0.1)",
        color: "#22B9F3", padding: "0 28px 0 12px", fontSize: 12, fontFamily: "'PingFang SC', sans-serif",
        fontWeight: 400, lineHeight: "32px", cursor: "pointer", outline: "none",
        appearance: "none", WebkitAppearance: "none", MozAppearance: "none",
        backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%2322B9F3' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E")`,
        backgroundRepeat: "no-repeat", backgroundPosition: "right 12px center", backgroundSize: 14,
      }} onClick={toggleOpen}>
        <span>{(items.find(i => i.value === value) || {}).label || value || ""}</span>
      </button>
      {open ? createPortal(
        <div ref={dropdownRef} style={dropdownStyle}>
          <div className={menuClassName} style={{ borderRadius: 2, border: "1px solid rgba(35,81,127,0.6)", background: "rgba(10,22,53,0.95)", backdropFilter: "blur(12px)", padding: 4, boxShadow: "0 4px 12px rgba(0,0,0,0.3)", maxHeight: 240, overflow: "auto" }}>
            {items.map(item => (
              <div key={item.value} style={{
                padding: "8px 12px", fontSize: 12, fontFamily: "'PingFang SC', sans-serif", fontWeight: 400,
                color: "#88DDFF", cursor: "pointer", borderRadius: 2, transition: "all 0.15s",
                background: item.value === value ? "rgba(78,178,253,0.15)" : "transparent",
              }} onClick={() => { onValueChange?.(item.value); setOpen(false); }}
                onMouseEnter={e => (e.currentTarget.style.background = "rgba(78,178,253,0.15)")}
                onMouseLeave={e => { if (item.value !== value) e.currentTarget.style.background = "transparent"; }}
              >{item.label}</div>
            ))}
          </div>
        </div>,
        document.body
      ) : null}
    </div>
  );
}

const SelectTrigger = ({ children }: any) => <>{children}</>;
SelectTrigger.displayName = "SelectTrigger";
const SelectValue = ({ placeholder }: any) => <span>{placeholder || ""}</span>;
const SelectContent = ({ children }: any) => <>{children}</>;
SelectContent.displayName = "SelectContent";
const SelectItem = ({ children }: any) => <>{children}</>;
SelectItem.displayName = "SelectItem";

export { Select, SelectTrigger, SelectValue, SelectContent, SelectItem };
