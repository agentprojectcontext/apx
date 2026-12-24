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

function FoldButton({ rail, onFold }: { rail: boolean; onFold: NonNullable<OnFold> }) {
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

/**
 * Fold or open the sidebar (`onFold`; a phone's rail has none), back and forward: beside the window's own buttons on a
 * Mac with the sidebar open, else at the start of the top bar.
 */
export function NavArrows({ rail, onFold }: { rail: boolean; onFold: OnFold }) {
  const t = useT();
  const canBack = useNavHistory((s) => s.canBack);
  const canForward = useNavHistory((s) => s.canForward);
  return (
    <div className="navarrows">
      {onFold && <FoldButton rail={rail} onFold={onFold} />}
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
