import { ExternalLink, Globe, Maximize2, Minimize2 } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../cx";
import { Button } from "./Button";
import { IconButton } from "./IconButton";

interface LiveBrowserStep {
  id: string;
  /** Picture URL. */
  src: string;
  /** What the step shows (the page title then). */
  label: string;
  selected?: boolean;
  onSelect: () => void;
  /** The picture could not load: the step is hidden. */
  onError?: () => void;
}

export interface LiveBrowserCardProps {
  /** Page URL shown in the footer. */
  url: string;
  /** Page title; falls back to the URL. */
  title?: ReactNode;
  /** One status line under the URL ("Roby is browsing", "Waiting for your password and 2FA"). */
  status?: ReactNode;
  /** warning = the agent needs you (handoff); neutral = informative. */
  statusTone?: "neutral" | "warning";
  /** Thumbnail image URL (screenshot data URL) or a custom node (screencast). Omit for a placeholder. */
  thumbnail?: string | ReactNode;
  /** No picture yet: a blank page loading instead of the globe placeholder. */
  pending?: boolean;
  /** Shows the "Live" badge with a red dot. */
  live?: boolean;
  liveLabel?: ReactNode;
  /** A small mark on the picture's bottom-right corner (the app the page is in). */
  badge?: ReactNode;
  /** One short row with a small picture instead of the large one. */
  compact?: boolean;
  /** Shows the shrink / enlarge button. */
  onToggleSize?: () => void;
  /** Name of the shrink / enlarge button. */
  toggleLabel?: string;
  /** Pictures of earlier steps, shown as a row under the large picture. */
  steps?: LiveBrowserStep[];
  /** Clicked on the "Live" chip that shows while a step is selected. */
  onLive?: () => void;
  /** Primary action label ("Open live"). */
  actionLabel?: ReactNode;
  /** Click on the preview area. */
  onOpen?: () => void;
  /** Click on the primary action. */
  onAction?: () => void;
  className?: string;
}

/** Inline chat card for a browser task: live picture, page name + status, and an action that opens the page. */
export function LiveBrowserCard({
  url,
  title,
  status,
  statusTone = "neutral",
  thumbnail,
  pending = false,
  live = false,
  liveLabel = "Live",
  badge,
  compact = false,
  onToggleSize,
  toggleLabel,
  steps,
  onLive,
  actionLabel,
  onOpen,
  onAction,
  className,
}: LiveBrowserCardProps) {
  const name = String(title ?? url);
  const picture =
    typeof thumbnail === "string" ? (
      <img className="apx-livebrowser__img" src={thumbnail} alt="" draggable={false} />
    ) : thumbnail ? (
      thumbnail
    ) : pending ? (
      <span className="apx-livebrowser__skeleton" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    ) : (
      <span className="apx-livebrowser__placeholder">
        <Globe size={28} />
      </span>
    );
  const content = (
    <>
      {picture}
      {live && !compact && (
        <span className="apx-livebrowser__badge">
          <span className="apx-livebrowser__dot" aria-hidden="true" />
          {liveLabel}
        </span>
      )}
      {badge && <span className="apx-livebrowser__mark">{badge}</span>}
    </>
  );
  const text = (
    <span className="apx-livebrowser__text">
      <span className="apx-livebrowser__title">{title ?? url}</span>
      {status ? (
        <span className={cx("apx-livebrowser__status", statusTone === "warning" && "is-warning")}>{status}</span>
      ) : (
        <span className="apx-livebrowser__status">{url}</span>
      )}
    </span>
  );
  const toggle = onToggleSize && toggleLabel && (
    <IconButton
      size="sm"
      label={toggleLabel}
      icon={compact ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
      onClick={onToggleSize}
    />
  );
  const action =
    actionLabel &&
    (compact ? (
      <IconButton size="sm" label={String(actionLabel)} icon={<ExternalLink size={14} />} onClick={onAction} />
    ) : (
      <Button size="sm" onClick={onAction}>
        {actionLabel}
      </Button>
    ));
  return (
    <div className={cx("apx-livebrowser", compact && "is-compact", className)}>
      {onOpen ? (
        <button type="button" className="apx-livebrowser__preview" onClick={onOpen} aria-label={name}>
          {content}
        </button>
      ) : (
        <div className="apx-livebrowser__preview" role="img" aria-label={name}>
          {content}
        </div>
      )}
      <div className="apx-livebrowser__foot">
        {!compact && (
          <span className="apx-livebrowser__globe">
            <Globe size={16} />
          </span>
        )}
        {text}
        {action}
        {toggle}
      </div>
      {!compact && steps && steps.length > 0 && (
        <div className="apx-livebrowser__strip">
          {steps.some((s) => s.selected) && onLive && (
            <button type="button" className="apx-livebrowser__chip" onClick={onLive}>
              <span className="apx-livebrowser__dot" aria-hidden="true" />
              {liveLabel}
            </button>
          )}
          {steps.map((s) => (
            <button
              key={s.id}
              type="button"
              className={cx("apx-livebrowser__step", s.selected && "is-selected")}
              aria-label={s.label}
              aria-pressed={s.selected ?? false}
              onClick={s.onSelect}
            >
              <img src={s.src} alt="" draggable={false} onError={s.onError} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
