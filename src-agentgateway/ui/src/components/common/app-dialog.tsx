import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface AppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  widthClassName?: string;
  className?: string;
  bodyClassName?: string;
  footerClassName?: string;
}

export function AppDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  widthClassName = "max-w-2xl",
  className,
  bodyClassName,
  footerClassName,
}: AppDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(widthClassName, className)}>
        <DialogHeader className="space-y-2">
          <DialogTitle className="font-['PingFang_SC'] text-[18px] font-medium text-foreground">
            {title}
          </DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>

        <div className={cn("space-y-4 py-2 text-primary-cyan", bodyClassName)}>{children}</div>

        {footer ? (
          <DialogFooter className={cn("gap-4 sm:justify-end sm:space-x-0", footerClassName)}>
            {footer}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
