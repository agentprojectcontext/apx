import { IconButton, Icons } from "@apx/ui";
import { useEffect } from "react";
import { useData } from "../data/state.ts";
import { openDeleteDialog, updateThread } from "../data/threadAdmin.ts";
import { usePack, useT } from "../i18n/index.ts";
import { clearPicks, usePicks } from "./chatPicks.ts";
import "../styles/picks-bar.css";

/** What can be done to the marked chats together, over the foot of the list. Escape, or the ×, marks none. */
export function PicksBar() {
  const t = useT();
  const ready = usePack("threads");
  const ids = usePicks();
  const threads = useData((s) => s.threads);
  const picked = [...ids].flatMap((id) => threads[id] ?? []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=dialog][data-open], [role=menu][data-open]"))
        clearPicks();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!ready || !picked.length) return null;
  const pinned = picked.every((th) => th.pinned);
  const archived = picked.every((th) => th.archived);
  const all = (patch: { pinned?: boolean; archived?: boolean }) => {
    clearPicks();
    for (const th of picked) void updateThread(th.id, patch);
  };
  return (
    <div className="picksbar" role="toolbar" aria-label={t("picks.label")}>
      <IconButton size="sm" label={t("picks.clear")} icon={<Icons.X size={14} />} onClick={clearPicks} />
      <span className="picksbar__count" role="status">
        {t("picks.count", { n: picked.length })}
      </span>
      <IconButton
        size="sm"
        variant="secondary"
        label={t(pinned ? "thread.menu.unpin" : "thread.menu.pin")}
        icon={pinned ? <Icons.PinOff size={15} /> : <Icons.Pin size={15} />}
        onClick={() => all({ pinned: !pinned })}
      />
      <IconButton
        size="sm"
        variant="secondary"
        label={t(archived ? "thread.menu.unarchive" : "thread.menu.archive")}
        icon={archived ? <Icons.ArchiveRestore size={15} /> : <Icons.Archive size={15} />}
        onClick={() => all({ archived: !archived })}
      />
      <IconButton
        size="sm"
        variant="secondary"
        className="picksbar__delete"
        label={t("thread.menu.delete")}
        icon={<Icons.Trash2 size={15} />}
        onClick={() => openDeleteDialog(picked.map((th) => th.id))}
      />
    </div>
  );
}
