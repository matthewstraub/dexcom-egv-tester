import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** Why a view has nothing to show, at the height of a chart, and a button that helps. */
export function EmptyView({ children, action, onAction, disabled }: { children: ReactNode; action?: string; onAction?: () => void; disabled?: boolean }) {
  return (
    <div className="flex h-80 flex-col items-center justify-center gap-3 text-center">
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
      {action && <Button variant="outline" size="sm" className="font-mono text-xs" onClick={onAction} disabled={disabled}>{action}</Button>}
    </div>
  );
}
