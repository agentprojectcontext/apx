import type { ReactNode } from "react";
import { cx } from "../cx";
import { Tooltip } from "./Tooltip";

export interface PickRowProps {
  title: ReactNode;
  /** Second line, clamped to one line. */
  description?: ReactNode;
  /** Before the title: an icon, a tile or an avatar. */
  leading?: ReactNode;
  /** After the title: chips, counters, a time. */
  trailing?: ReactNode;
  /** A small status dot at the end: on (brand), idle (brand ring: ready, not running), off (subtle), error, warning. */
  dot?: "on" | "idle" | "off" | "error" | "warning";
  /** What the dot means, said on hover and to screen readers ("Running", "Ready, idle"). */
  dotLabel?: string;
  /** Monospace title (ids: skills, servers, variables). */
  mono?: boolean;
  selected?: boolean;
  /** Faded: turned off, inherited and overridden, muted. */
  muted?: boolean;
  /** The row opens something under itself: whether it is open, and the id of what it opens. */
  expands?: { open: boolean; id: string };
  onClick?: () => void;
  className?: string;
}

/** One row of a MasterDetail list. */
export function PickRow({
  title,
  description,
  leading,
  trailing,
  dot,
  dotLabel,
  mono = false,
  selected = false,
  muted = false,
  expands,
  onClick,
  className,
}: PickRowProps) {
  return (
    <button
      type="button"
      className={cx("apx-pickrow", selected && "is-selected", muted && "is-muted", className)}
      aria-current={selected || undefined}
      {...(expands ? { "aria-expanded": expands.open, "aria-controls": expands.open ? expands.id : undefined } : {})}
      onClick={onClick}
    >
      {leading && <span className="apx-pickrow__lead">{leading}</span>}
      <span className="apx-pickrow__main">
        <span className={cx("apx-pickrow__title", mono && "is-mono")}>{title}</span>
        {description && <span className="apx-pickrow__desc">{description}</span>}
      </span>
      {trailing && <span className="apx-pickrow__trail">{trailing}</span>}
      {dot &&
        (dotLabel ? (
          <Tooltip content={dotLabel}>
            <span className={`apx-pickrow__dot is-${dot}`} role="img" aria-label={dotLabel} />
          </Tooltip>
        ) : (
          <span className={`apx-pickrow__dot is-${dot}`} />
        ))}
    </button>
  );
}
