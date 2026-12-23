import "./drawer.css";
import { IconButton, Icons } from "@apx/ui";
import { type ReactNode, useEffect, useRef } from "react";
import { useT } from "../i18n/index.ts";

/** Escape inside an open menu, list or dialog closes that first; only a bare Escape closes the drawer. */
const POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const OPEN_POPUP = '[role="dialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]';

/**
 * A panel over the right edge of the page: the list beside it keeps its place and width; on a narrow window it takes
 * the whole width. × or Escape closes it; `back` steps out of a nested view (a routine's run → the routine).
 * `inset` floats it over its positioned parent instead of the page (a canvas), and as a bottom sheet on a phone.
 * `peek` sits it beside the open chat, under its header, and a wide chat steps aside for it.
 * `page` makes it the page's own column beside its list, with nothing to close; on a phone it takes the list's place.
 * `docked` makes it a column of its parent's row instead (a tab's body): the header and tabs above stay in place.
 * `footer` stays at the bottom edge while the body scrolls: what the person does with the thing shown.
 */
export function Drawer(props: {
  label: string;
  title: ReactNode;
  onClose: () => void;
  back?: { label: string; onClick: () => void };
  actions?: ReactNode;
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
  const close = useRef(props.onClose);
  close.current = props.back?.onClick ?? props.onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      // A dialog the drawer itself sits in (a full-screen editor) is not a popup over it.
      const popup = target?.closest(POPUP);
      if ((popup && !popup.contains(self.current)) || document.querySelector(OPEN_POPUP)) return;
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // A class, not :has(): a chat's width query is not looked at again when a drawer comes or goes.
  useEffect(() => {
    if (!props.peek) return;
    document.body.classList.add("has-peek");
    return () => document.body.classList.remove("has-peek");
  }, [props.peek]);
  return (
    <aside
      ref={self}
      className={[
        "drawer",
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
      {props.children}
      {props.footer && <footer className="drawer__foot">{props.footer}</footer>}
    </aside>
  );
}
