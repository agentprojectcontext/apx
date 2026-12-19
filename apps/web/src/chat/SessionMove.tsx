import { Button } from "@apx/ui";
import { useState } from "react";
import { makeMySession } from "../data/promote.ts";
import { useData } from "../data/state.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";

/**
 * Where a delegated session stands for the owner (DECISIONS.md#d-322), in its read-only banner: "Make it my session",
 * or, once made theirs, the way to where it goes on. In the owner's session it came to (`back`), the way back to it.
 */
export function SessionMove({ id, back }: { id: string; back: boolean }) {
  const t = useT();
  const ready = usePack("threads");
  const thread = useData((s) => s.threads[id]);
  const [busy, setBusy] = useState(false);
  const other = back ? thread?.promoted_from : thread?.moved_to;

  if (!ready || !thread) return null;
  // Both carry the same title: what tells them apart is which one is the owner's.
  if (other)
    return (
      <Button variant="link" size="sm" onClick={() => go.inboxThread(other)}>
        {t(back ? "thread.cameFrom" : "thread.movedTo")}
      </Button>
    );
  if (back || !thread.parent_id) return null;
  return (
    <Button
      size="sm"
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        await makeMySession(id);
        setBusy(false);
      }}
    >
      {t("thread.promote")}
    </Button>
  );
}
