import { Badge, Button } from "@apx/ui";
import type { ReactNode } from "react";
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

/** Where it stands and what to do with it, right under its name: the same for every kind of extension. */
export function ItemControl({
  status,
  error,
  onRetry,
  children,
}: {
  status?: ItemStatus | undefined;
  error?: string | undefined;
  onRetry?(): void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div className="mkt-control" {...(status ? { role: "region", "aria-label": status.title } : {})}>
      {status && (
        <div className="mkt-control__state" role="status">
          <span className="mkt-control__title">{status.title}</span>
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
          {status.hint && <span className="mkt-control__hint">{status.hint}</span>}
        </div>
      )}
      <div className="mkt-control__actions">{children}</div>
      {error && (
        <div className="mkt-control__error">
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
