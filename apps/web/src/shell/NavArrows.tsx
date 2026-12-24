import { IconButton, Icons } from "@apx/ui";
import { useT } from "../i18n/index.ts";
import { go, useNavHistory } from "./nav.ts";

export type OnFold = ((fold: boolean) => void) | undefined;

/** Pressed: the button is drawn again in the other bar, and takes the focus with it. */
let moved = false;
const keepFocus = (el: HTMLButtonElement | null) => {
  if (!el || !moved) return;
  moved = false;
  el.focus();
};

/** Folds or opens the sidebar, always at its edge: the end of the open sidebar's bar, or the start of the top bar. */
export function FoldButton({ rail, onFold }: { rail: boolean; onFold: NonNullable<OnFold> }) {
  const t = useT();
  return (
    <IconButton
      ref={keepFocus}
      size="sm"
      className="foldbtn"
      label={t(rail ? "nav.unfold" : "nav.fold")}
      icon={rail ? <Icons.PanelLeftOpen size={16} /> : <Icons.PanelLeftClose size={16} />}
      onClick={() => {
        moved = true;
        onFold(!rail);
      }}
    />
  );
}

/** Search as an icon: in the rail, or in the top bar where the Mac's own buttons sit over the rail. */
export function SearchIcon({ className, side }: { className: string; side: "right" | "bottom" }) {
  const t = useT();
  return (
    <IconButton
      className={className}
      label={t("nav.search")}
      tooltipSide={side}
      icon={<Icons.Search />}
      onClick={() => go.palette(true)}
    />
  );
}

/** The start of the top bar: with the sidebar folded its button (and search, on a Mac), then back and forward. */
export function NavArrows({ rail, search, onFold }: { rail: boolean; search: boolean; onFold: OnFold }) {
  const t = useT();
  const canBack = useNavHistory((s) => s.canBack);
  const canForward = useNavHistory((s) => s.canForward);
  return (
    <div className="navarrows">
      {search && <SearchIcon className="navarrows__search" side="bottom" />}
      {rail && onFold && <FoldButton rail onFold={onFold} />}
      <IconButton
        size="sm"
        label={t("nav.back")}
        icon={<Icons.ArrowLeft size={16} />}
        disabled={!canBack}
        onClick={go.back}
      />
      <IconButton
        size="sm"
        label={t("nav.forward")}
        icon={<Icons.ArrowRight size={16} />}
        disabled={!canForward}
        onClick={go.forward}
      />
    </div>
  );
}
