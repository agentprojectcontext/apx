import type { Hat, Result } from "@apx/protocol";
import { AgentAvatar, Button, Dialog, Icons } from "@apx/ui";
import { Suspense, useEffect, useState } from "react";
import { bootstrap } from "../../data/actions.ts";
import { client } from "../../data/client.ts";
import type { ProjectEntry } from "../../data/identity.ts";
import { notify } from "../../data/notices.ts";
import { useData } from "../../data/state.ts";
import { type T, useT } from "../../i18n/index.ts";
import { ProjectHatsDialog } from "../../lazy.ts";
import "../../styles/project-hats.css";

/** A hat as a row: whose it is, and what it holds the agent to. */
export function HatRow({ hat, t }: { hat: Hat; t: T }) {
  const limits = [
    ...(hat.mode ? [t(`team.autonomy.${hat.mode}`)] : []),
    ...(hat.model ? [t(hat.model_used ? "team.hats.model" : "team.hats.modelOut", { model: hat.model })] : []),
  ];
  return (
    <li className="hats__row">
      <AgentAvatar name={hat.name} blob={hat.blob ?? hat.name} size={28} animated={false} />
      <span className="hats__name">
        <b>{hat.name}</b>
        {hat.role && <span>{hat.role}</span>}
        {limits.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </span>
    </li>
  );
}

/** One agent with hats in this project: the way in while it has a team, and the hats and the way back once it is on. */
export function ProjectHats({ project, team }: { project: ProjectEntry; team: number }) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const on = useData((s) => s.projects.find((p) => p.id === project.id)?.hats === true);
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
    } catch {
      notify(t("team.hats.undoError"), "error");
    } finally {
      setBusy(false);
    }
  };

  if (project.isDefault || (!on && !team)) return null;
  return (
    <section className="hats" aria-label={t("team.hats.title")}>
      <div className="hats__head">
        <div>
          <h3>{t("team.hats.title")}</h3>
          <p>{t(on ? "team.hats.onNote" : "team.hats.offNote")}</p>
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
      {asking === "switch" && (
        <Suspense fallback={null}>
          <ProjectHatsDialog project={project} onClose={() => setAsking(undefined)} />
        </Suspense>
      )}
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
