import type { Agent, Result } from "@apx/protocol";
import { ApxError } from "@apx/protocol/client";
import { ConfirmDialog, Icons, PickRow } from "@apx/ui";
import { useEffect, useState } from "react";
import { bootstrap } from "../data/actions.ts";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { useLanguage, useT } from "../i18n/index.ts";
import { HatWords } from "../project/team/HatWords.tsx";
import { go } from "../shell/nav.ts";

/** What a project had before it worked with one agent: the text left out of this one, and the way back while it lasts. */
export function OneAgentPast({ agent, project }: { agent: Agent; project: string }) {
  const t = useT();
  const lang = useLanguage();
  const name = useData((s) => s.projects.find((p) => p.id === project)?.name ?? "");
  const [seen, setSeen] = useState<Result<"projects.hats">>();
  const [open, setOpen] = useState<"words" | "undo">();
  useEffect(() => {
    let live = true;
    client
      .call("projects.hats", { project })
      .then((r) => live && setSeen(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [project]);
  const move = seen?.move;
  // A project that only ever had one agent has nothing to go back to.
  const canUndo = move?.state === "on" && (!move.until || Date.parse(move.until) > Date.now());
  const until = move?.until && new Date(move.until).toLocaleDateString(lang, { day: "numeric", month: "long" });
  const undo = async () => {
    try {
      const { kept } = await client.call("projects.hats_restore", { project });
      await bootstrap();
      // This card was of the project's one agent: its team is back, in its tab.
      go.agent(null);
      go.project(project, "team");
      notify(kept ? t("team.hats.undoneKept", { n: kept }) : t("team.hats.undone"), "info");
    } catch (e) {
      const why = e instanceof ApxError ? (e.detail as { reason?: string; names?: string[] } | undefined) : undefined;
      const kept = why?.reason === "kept_work" && why.names?.length ? why.names.join(", ") : undefined;
      notify(kept ? t("team.hats.undoKept", { names: kept }) : t("team.hats.undoError"), "error");
    }
  };
  const close = () => setOpen(undefined);
  return (
    <>
      {seen?.trimmed.includes(agent.id) && (
        <PickRow
          title={t("card.trimmed")}
          trailing={<Icons.ChevronRight size={14} />}
          onClick={() => setOpen("words")}
        />
      )}
      {canUndo && (
        <PickRow
          title={t("team.hats.undo")}
          description={until ? t("team.one.backUntil", { date: until }) : t("team.one.backHint")}
          trailing={<Icons.RotateCcw size={14} />}
          onClick={() => setOpen("undo")}
        />
      )}
      {open === "words" && <HatWords id={agent.id} name={agent.name} onClose={close} />}
      {open === "undo" && (
        <ConfirmDialog
          title={t("team.hats.undoTitle", { name })}
          description={t("team.hats.undoBody")}
          confirmLabel={t("team.hats.undo")}
          cancelLabel={t("common.cancel")}
          danger={false}
          onConfirm={undo}
          onClose={close}
        />
      )}
    </>
  );
}
