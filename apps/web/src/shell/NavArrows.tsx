import { IconButton, Icons } from "@apx/ui";
import { useT } from "../i18n/index.ts";
import { go, useNavHistory } from "./nav.ts";

/** Back and forward: beside the window's own buttons on a Mac with the sidebar open, else at the start of the top bar. */
export function NavArrows() {
  const t = useT();
  const canBack = useNavHistory((s) => s.canBack);
  const canForward = useNavHistory((s) => s.canForward);
  return (
    <div className="navarrows">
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
