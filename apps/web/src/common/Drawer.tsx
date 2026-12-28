import "./drawer.css";
import { IconButton, Icons } from "@apx/ui";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useT } from "../i18n/index.ts";
import { floatWindow } from "../shell/sideWindows.ts";
import { useEscape } from "./useEscape.ts";

/** The width each kind asks for; the shell may give it less, or none beside the page (shell/layout.ts). */
const WIDTH = { usual: 560, peek: 440 };

/**
 * A floating window at the right edge, for a thing opened from many places (a task, a routine, an agent): it has a ×
 * and pushes the page aside, whatever the page is, so nothing stays under it. The shell makes that room by itself
 * (shell/sideWindows.ts): whoever uses it only renders it. Where the page would be left too narrow it covers it, and
 * on a phone it takes the whole width. What is part of the page itself goes in a SidePane instead.
 *
 * - `title`, `actions`: its first row, then the ×. `back` steps out of a nested view (a routine's run → the routine).
 * - `bar`: a row under the title for the thing's state and what is done to it.
 * - `head`: in place of those two rows, for a thing with a top of its own (a task's); it stays in sight, and closes itself.
 * - `footer`: stays at the bottom edge while the body scrolls.
 * - `peek`: a narrower one, for a thing opened from a chat; covering, it stays under the chat's header.
 *
 * × or Escape closes it. Three kinds do not float: `inset` lies over its positioned parent (a canvas), a bottom sheet on
 * a phone; `page` is the page's own column beside its list, with nothing to close; `docked` is a column of its
 * parent's row (a tab's body), with the header and tabs above left in place.
 */
export function Drawer(props: {
  label: string;
  title?: ReactNode;
  head?: ReactNode;
  onClose: () => void;
  back?: { label: string; onClick: () => void };
  actions?: ReactNode;
  bar?: ReactNode;
  className?: string;
  inset?: boolean;
  peek?: boolean;
  docked?: boolean;
  page?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const self = useRef<HTMLElement>(null);
  useEscape(self, props.back?.onClick ?? props.onClose);
  const floats = !props.inset && !props.docked && !props.page;
  const wants = !floats ? 0 : props.peek ? WIDTH.peek : WIDTH.usual;
  useLayoutEffect(() => (wants ? floatWindow(wants) : undefined), [wants]);
  return (
    <aside
      ref={self}
      className={[
        "drawer",
        floats && "drawer--float",
        props.inset && "drawer--inset",
        props.peek && "drawer--peek",
        props.docked && "drawer--docked",
        props.page && "drawer--page",
        props.className,
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label={props.label}
    >
      {props.head ?? (
        <header className="drawer__head">
          {props.back && (
            <IconButton
              size="sm"
              label={props.back.label}
              icon={<Icons.ArrowLeft size={14} />}
              onClick={props.back.onClick}
            />
          )}
          <h2 className="drawer__title">{props.title}</h2>
          {props.actions}
          <IconButton
            size="sm"
            className="drawer__close"
            label={t("common.close")}
            icon={<Icons.X size={14} />}
            onClick={props.onClose}
          />
        </header>
      )}
      {props.bar && <div className="drawer__bar">{props.bar}</div>}
      {props.children}
      {props.footer && <footer className="drawer__foot">{props.footer}</footer>}
    </aside>
  );
}
