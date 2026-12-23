import { hatName } from "@apx/protocol/hat-place";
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
  const former = useData((s) => (back ? Boolean(s.threads[id]?.follows) : s.threads[id]?.former));
  return former ? <FormerChat id={id} back={back} /> : <Delegated id={id} back={back} />;
}

/**
 * A chat kept to read because who answered there is a hat now (DECISIONS.md#d-322): what it is and the way to go on
 * with it in a new one, or to where it went on. In that new chat (`back`), the way back to it.
 */
function FormerChat({ id, back }: { id: string; back: boolean }) {
  const t = useT();
  const ready = usePack("threads");
  const { threads, former, agents, projects } = useData((s) => s);
  const [busy, setBusy] = useState(false);
  const here = threads[id];
  const old = back ? threads[here?.follows ?? ""] : here;
  const were = (old?.agent_ids ?? []).flatMap((a) => former[a] ?? []);
  const [was] = were;
  if (!ready || !here) return null;
  if (back)
    return (
      <Button variant="link" size="sm" onClick={() => go.inboxThread(here.follows ?? "")}>
        {was && were.length === 1 ? t("thread.followsWith", { name: was.name }) : t("thread.follows")}
      </Button>
    );
  const stays = projects.find((p) => p.id === was?.project_id)?.hats;
  const agent = agents[stays ?? ""];
  const hat = was && hatName(was);
  return (
    <>
      <span>
        {!was || were.length > 1
          ? t("thread.former.many")
          : hat === was.name
            ? t("thread.former.hat", { name: was.name })
            : t("thread.former", { name: was.name, hat: hat ?? "" })}
      </span>
      {here.moved_to ? (
        <Button variant="link" size="sm" onClick={() => go.inboxThread(here.moved_to ?? "")}>
          {t("thread.former.moved")}
        </Button>
      ) : (
        agent && (
          <Button
            size="sm"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await makeMySession(id);
              setBusy(false);
            }}
          >
            {t("thread.former.goOn", { name: agent.name })}
          </Button>
        )
      )}
    </>
  );
}

function Delegated({ id, back }: { id: string; back: boolean }) {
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
