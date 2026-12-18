import * as React from "react";
import { cn } from "../../lib/utils";

const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, style, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card"
      className={cn("rounded border py-6 shadow-sm text-[#00C5FF]", className)}
      style={{
        border: "none",
        backgroundColor: "rgba(217, 217, 217, 0.05)",
        borderRadius: 4,
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        ...style,
      }}
      {...props}
    />
  ),
);
Card.displayName = "Card";

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, style, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card-content"
      className={className}
      style={{ background: "transparent", ...style }}
      {...props}
    />
  ),
);
CardContent.displayName = "CardContent";

export { Card, CardContent };
