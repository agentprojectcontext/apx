import type { Result } from "@apx/protocol";
import { ApxError } from "@apx/protocol/client";
import { Button, Dialog, Icons } from "@apx/ui";
import { useEffect, useState } from "react";
import { bootstrap } from "../../data/actions.ts";
import { client } from "../../data/client.ts";
import type { ProjectEntry } from "../../data/identity.ts";
import { notify } from "../../data/notices.ts";
import { useData } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { HatRow } from "./HatRow.tsx";
import { ProjectHatsDialog } from "./ProjectHatsDialog.tsx";
import "../../styles/project-hats.css";

/** One agent with hats in this project: the way in while it has a team, and the hats and the way back once it is on. */
export function ProjectHats({ project, team }: { project: ProjectEntry; team: number }) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const one = useData((s) => s.projects.find((p) => p.id === project.id)?.hats);
  const on = Boolean(one);
  const agent = (one ? agents[one]?.name : undefined) ?? "";
  const [seen, setSeen] = useState<Result<"projects.hats">>();
  const [asking, setAsking] = useState<"switch" | "undo">();
  const [busy, setBusy] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `agents` is the signal that a hat's file changed
  useEffect(() => {
    if (!on) return;
    let live = true;
    client
      .call("projects.hats", { project: project.id })
      .then((r) => live && setSeen(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [on, project.id, agents]);

  const undo = async () => {
    setBusy(true);
    try {
      const { kept } = await client.call("projects.hats_restore", { project: project.id });
      await bootstrap();
      setAsking(undefined);
      notify(kept ? t("team.hats.undoneKept", { n: kept }) : t("team.hats.undone"), "info");
    } catch (e) {
      const why = e instanceof ApxError ? (e.detail as { reason?: string; names?: string[] } | undefined) : undefined;
      const kept = why?.reason === "kept_work" && why.names?.length ? why.names.join(", ") : undefined;
      notify(kept ? t("team.hats.undoKept", { names: kept }) : t("team.hats.undoError"), "error");
    } finally {
      setBusy(false);
    }
  };

  if (project.isDefault || (!on && team < 2)) return null;
  return (
    <section className="hats" aria-label={t("team.hats.title")}>
      <div className="hats__head">
        <div>
          <h3>{t("team.hats.title")}</h3>
          <p>{on ? t("team.hats.onNote", { agent }) : t("team.hats.offNote")}</p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          leadingIcon={on ? <Icons.RotateCcw size={14} /> : undefined}
          onClick={() => setAsking(on ? "undo" : "switch")}
        >
          {t(on ? "team.hats.undo" : "team.hats.review")}
        </Button>
      </div>
      {on && seen && (
        <ul className="hats__list">
          {seen.hats.map((h) => (
            <HatRow key={h.id} hat={h} t={t} />
          ))}
        </ul>
      )}
      {asking === "switch" && <ProjectHatsDialog project={project} onClose={() => setAsking(undefined)} />}
      {asking === "undo" && (
        <Dialog
          open
          title={t("team.hats.undoTitle", { name: project.name })}
          description={t("team.hats.undoBody")}
          onOpenChange={(open) => !open && !busy && setAsking(undefined)}
          footer={
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setAsking(undefined)}>
                {t("common.cancel")}
              </Button>
              <Button loading={busy} onClick={() => void undo()}>
                {t("team.hats.undo")}
              </Button>
            </>
          }
        />
      )}
    </section>
  );
}
