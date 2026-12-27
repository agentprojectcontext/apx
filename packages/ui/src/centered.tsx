import { Children, type ReactNode } from "react";

/**
 * A control's words, trimmed to their capitals so they sit in its middle whatever the font (`.apx-cap`). Only words:
 * with anything else among them they are drawn as given.
 */
export function centered(children: ReactNode): ReactNode {
  const parts = Children.toArray(children);
  return parts.length > 0 && parts.every((p) => typeof p === "string" || typeof p === "number") ? (
    <span className="apx-cap">{children}</span>
  ) : (
    children
  );
}
