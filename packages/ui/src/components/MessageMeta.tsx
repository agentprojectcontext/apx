import type { ReactNode } from "react";
import { cx } from "../cx";

export interface MessageMetaProps {
  /** Agent that answered: plain text, first of the dot-separated parts. */
  agent?: ReactNode;
  /** Their face before the name, 16px. */
  face?: ReactNode;
  /** Engine/model id, e.g. "codex:gpt-6.1". */
  model?: ReactNode;
  /** Reasoning effort, e.g. "medium". */
  effort?: ReactNode;
  /** Extra items (duration, tokens). */
  children?: ReactNode;
  className?: string;
}

/** The line under an agent turn: who answered, with which model and effort. Mono in classic. */
export function MessageMeta({ agent, face, model, effort, children, className }: MessageMetaProps) {
  return (
    <div className={cx("apx-msgmeta", className)}>
      {agent && (
        <span className="apx-msgmeta__part apx-msgmeta__agent">
          {face}
          {agent}
        </span>
      )}
      {model ? <span className="apx-msgmeta__part">{model}</span> : null}
      {effort ? <span className="apx-msgmeta__part">{effort}</span> : null}
      {children}
    </div>
  );
}
