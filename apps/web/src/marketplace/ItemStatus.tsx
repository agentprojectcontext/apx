import { Badge, Button } from "@apx/ui";
import { useT } from "../i18n/index.ts";

export const TONES = {
  off: "neutral",
  disconnected: "neutral",
  connecting: "info",
  connected: "brand",
  saved: "neutral",
  setup: "warning",
  reconnect: "warning",
  error: "danger",
} as const;

export type ConnectionState = keyof typeof TONES;

export type ItemStatus = {
  title: string;
  tone: (typeof TONES)[ConnectionState];
  label: string;
  hint?: string | undefined;
};

/** Where it stands, with the facts about it: "Connection · Connected", what that means, and a failure to retry. */
export function ItemStatusLine({
  status,
  error,
  onRetry,
}: {
  status?: ItemStatus | undefined;
  error?: string | undefined;
  onRetry?(): void;
}) {
  const t = useT();
  if (!status && !error) return null;
  return (
    <div className="mkt-status">
      {status && (
        <div className="mkt-status__state" role="status">
          <span className="mkt-status__title">{status.title}</span>
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
          {status.hint && <span className="mkt-status__hint">{status.hint}</span>}
        </div>
      )}
      {error && (
        <div className="mkt-status__error">
          <span role="alert">{error}</span>
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {t("box.retry")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
