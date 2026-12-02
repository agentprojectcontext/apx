import { Icons, Tooltip } from "@apx/ui";
import { Suspense } from "react";
import { useData } from "../data/state.ts";
import { useUpdates } from "../data/updates.ts";
import { useT } from "../i18n/index.ts";
import { CoreBehind, UpdateDialog } from "../lazy.ts";
import { go } from "./nav.ts";

/** After an update, until it is read: the chat in which the super-agent told what the new release brought. */
export function WhatsNewPill() {
  const t = useT();
  const told = useData((s) => {
    const unread = Object.values(s.threads).filter((x) => x.release && x.unread > 0 && !x.archived);
    return unread.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  });
  if (!told?.release) return null;
  return (
    <Tooltip content={t("update.whatsNewTitle", { v: told.release })} side="bottom">
      <button type="button" className="updatepill" aria-label={t("update.whatsNew")} onClick={() => go.thread(told.id)}>
        <Icons.Sparkles size={12} />
        <span className="updatepill__label">{t("update.whatsNew")}</span>
      </button>
    </Tooltip>
  );
}

/** The update dialog and how to bring an older core up, wherever they were opened from (their cards, the app menu). */
export function UpdateDialogHost() {
  const open = useUpdates((s) => s.open);
  const coreBehind = useUpdates((s) => s.coreBehind);
  const coreHelp = useUpdates((s) => s.coreHelp);
  return (
    <Suspense fallback={null}>
      {open && <UpdateDialog />}
      {coreHelp && coreBehind && <CoreBehind version={coreBehind} />}
    </Suspense>
  );
}
