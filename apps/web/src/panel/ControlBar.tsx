import "../styles/panel-parts.css";
import { Button, Icons } from "@apx/ui";
import type { ReactNode } from "react";

/**
 * A strip under a tool's bar, only while there is something to decide about who drives its screen: who has it and the
 * one button that changes it. `warning` while the agent waits on the owner, `brand` while the owner holds it.
 */
export function ControlBar({
  tone,
  action,
  busy = false,
  onAct,
  children,
}: {
  tone: "neutral" | "brand" | "warning";
  /** The button's words; without one the strip only tells. */
  action?: string | undefined;
  busy?: boolean;
  onAct?(): void;
  children: ReactNode;
}) {
  return (
    <div className={`ctrlbar is-${tone}`} role="status">
      <Icons.Hand size={14} />
      <span className="ctrlbar__text">{children}</span>
      {action && (
        <Button size="sm" variant={tone === "neutral" ? "secondary" : "primary"} loading={busy} onClick={onAct}>
          {action}
        </Button>
      )}
    </div>
  );
}
