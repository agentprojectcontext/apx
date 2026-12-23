import type { HatsPreview } from "@apx/protocol";
import { Button, Dialog } from "@apx/ui";
import { useEffect, useState } from "react";
import { bootstrap } from "../../data/actions.ts";
import { client } from "../../data/client.ts";
import type { ProjectEntry } from "../../data/identity.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";
import { HatRow } from "./ProjectHats.tsx";
import "../../styles/project-hats.css";

/** What working with one agent would change in a project, and the yes to exactly that. */
export function ProjectHatsDialog({ project, onClose }: { project: ProjectEntry; onClose(): void }) {
  const t = useT();
  const [seen, setSeen] = useState<HatsPreview>();
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"read" | "apply">();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` asks for a fresh reading
  useEffect(() => {
    let live = true;
    client
      .call("projects.hats_preview", { project: project.id })
      .then((p) => live && setSeen(p))
      .catch(() => live && setFailed((f) => f ?? "read"));
    return () => {
      live = false;
    };
  }, [project.id, again]);

  const apply = async () => {
    if (!seen || seen.blockers.length) return;
    setBusy(true);
    setFailed(undefined);
    try {
      await client.call("projects.hats_apply", { project: project.id, id: seen.id, revision: seen.revision });
      await bootstrap();
      notify(t("team.hats.done", { name: project.name }), "info");
      onClose();
    } catch {
      // Something changed since it was read: show it as it is now, for a new yes.
      setFailed("apply");
      setSeen(undefined);
      setAgain((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const blocked = Boolean(seen?.blockers.length);
  return (
    <Dialog
      open
      size="lg"
      title={t("team.hats.dialogTitle", { name: project.name })}
      description={t("team.hats.dialogLead", { agent: seen?.agent?.name ?? t("agent.super") })}
      closeLabel={t("common.close")}
      onOpenChange={(open) => !open && !busy && onClose()}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy || (!seen && !failed)} disabled={!seen || blocked} onClick={() => void apply()}>
            {t("team.hats.apply")}
          </Button>
        </>
      }
    >
      <div className="hats__review" aria-busy={!seen}>
        {failed && (
          <p role="alert" className="hats__alert">
            {t(`team.hats.error.${failed}`)}
          </p>
        )}
        {seen && <Review seen={seen} />}
      </div>
    </Dialog>
  );
}

function Review({ seen: p }: { seen: HatsPreview }) {
  const t = useT();
  const asking = p.routines.filter((r) => r.asks_more).map((r) => r.name);
  const counts = [
    ["notes", p.notes],
    ["tasks", p.tasks],
    ["routines", p.routines.length],
    ["chats", p.chats],
  ] as const;
  return (
    <>
      {p.blockers.length > 0 && (
        <div role="alert" className="hats__alert">
          <h3>{t("team.hats.blocked")}</h3>
          <ul>
            {p.blockers.map((b) => (
              <li key={b.code}>
                {t(`team.hats.blocker.${b.code}`)}
                {b.names.length > 0 && <b> {b.names.join(", ")}</b>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.hats.length > 0 && (
        <section>
          <h3>{t("team.hats.list")}</h3>
          <ul className="hats__list">
            {p.hats.map((h) => (
              <HatRow key={h.id} hat={h} t={t} />
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>{t("team.hats.moves")}</h3>
        <dl className="hats__counts">
          {counts.map(([key, n]) => (
            <div key={key}>
              <dt>{t(`team.hats.count.${key}`)}</dt>
              <dd>{n}</dd>
            </div>
          ))}
        </dl>
        <ul className="hats__notes">
          <li>{t("team.hats.permissions")}</li>
          {asking.length > 0 && <li>{t("team.hats.asksMore", { names: asking.join(", ") })}</li>}
          {p.chats_read_only > 0 && <li>{t("team.hats.readOnly", { n: p.chats_read_only })}</li>}
          {p.notes_apart > 0 && <li>{t("team.hats.apart", { n: p.notes_apart })}</li>}
        </ul>
      </section>
    </>
  );
}
