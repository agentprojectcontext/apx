import "./side-pane.css";
import { IconButton, Icons, ResizeHandle } from "@apx/ui";
import { type ReactNode, useRef } from "react";
import { setPrefs } from "../data/prefs.ts";
import { useT } from "../i18n/index.ts";
import { coverNativeViews } from "../panel/nativeCover.ts";
import { LAYOUT } from "../shell/layout.ts";
import { useShellLayout } from "../shell/useShellLayout.ts";
import { useEscape } from "./useEscape.ts";

/**
 * A pane of the page's own grid, for what is part of what is open (the work done on a task): a column beside the page,
 * like the chat's tools, that the owner widens by its edge. It never lies over the page; without room for one more
 * column it takes the place of the window it came from, with an arrow back to it. The shell mounts it and counts its
 * width (shell/layout.ts). A thing of its own, opened from many places, is a Drawer.
 */
export function SidePane(props: {
  label: string;
  title: ReactNode;
  /** What the arrow back says, when it took the place of what opened it. */
  back: string;
  onClose: () => void;
  /** A row under the title: the state of what is looked at. */
  bar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const self = useRef<HTMLElement>(null);
  const layout = useShellLayout();
  useEscape(self, props.onClose, true);
  const beside = Boolean(layout?.workW);
  return (
    <aside ref={self} className={`sidepanel sidepane${beside ? "" : " is-over"}`} aria-label={props.label}>
      {layout && beside && (
        <ResizeHandle
          edge="left"
          className="sidepanel__resize"
          width={layout.workW}
          min={LAYOUT.panelMinW}
          max={layout.workMaxW}
          onResize={(w) => setPrefs({ panelW: w })}
          onReset={() => setPrefs({ panelW: 0 })}
          onDragChange={coverNativeViews}
          label={t("panel.resize")}
        />
      )}
      <header className="sidepanel__head">
        {!beside && (
          <IconButton size="sm" label={props.back} icon={<Icons.ArrowLeft size={14} />} onClick={props.onClose} />
        )}
        <h2 className="sidepanel__headmain sidepane__title">{props.title}</h2>
        {beside && <IconButton label={t("common.close")} icon={<Icons.X size={16} />} onClick={props.onClose} />}
      </header>
      {props.bar && <div className="sidepane__bar">{props.bar}</div>}
      <div className="sidepane__body">{props.children}</div>
      {props.footer && <footer className="sidepane__foot">{props.footer}</footer>}
    </aside>
  );
}
