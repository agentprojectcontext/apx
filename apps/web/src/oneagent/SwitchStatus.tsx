import { AgentAvatar, Button, Dialog, Icons, Spinner } from "@apx/ui";
import { useState } from "react";
import { client } from "../data/client.ts";
import { blobOf } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { switchProgress } from "../data/oneAgentCard.ts";
import { useData } from "../data/state.ts";
import { type T, useLanguage, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import type { Switch } from "./OneAgentNotice.tsx";

type Row = Switch["projects"][number];

const waitsFor = (t: T, p: Row): string | undefined => {
  const w = p.waits?.[0];
  return w && t(`oneagent.waits.${w.code}`, { names: w.names.join(", ") });
};

/** How it goes, project by project. Closing it stops nothing. */
export function SwitchGoing({ now, onHide }: { now: Switch; onHide(): void }) {
  const t = useT();
  const rows = now.projects.filter((p) => p.state !== "skipped");
  const far = switchProgress(now);
  // One at a time, in order: the first still to do is the one under way.
  const current = now.state === "going" ? rows.find((p) => p.state === "waiting" && !p.waits) : undefined;
  return (
    <Dialog
      open
      size="lg"
      title={t("oneagent.going")}
      description={t(now.state === "copying" ? "oneagent.copying" : "oneagent.goingLead")}
      closeLabel={t("common.close")}
      onOpenChange={(open) => !open && onHide()}
      footer={
        <>
          <span className="oneask__note">{far ? t("oneagent.count", far) : t("oneagent.copy")}</span>
          <Button variant="secondary" onClick={onHide}>
            {t("oneagent.keepUsing")}
          </Button>
        </>
      }
    >
      <progress className="corner__progress" aria-label={t("oneagent.going")} max={far?.all} value={far?.done} />
      <ul className="oneask__list" aria-live="polite">
        {rows.map((p) => (
          <li key={p.project} className="oneask__row">
            <Who row={p} />
            <span className="oneask__state">{waitsFor(t, p) ?? t(`oneagent.state.${stateOf(p)}`)}</span>
            {p === current ? (
              <Spinner size={18} />
            ) : p.state === "done" ? (
              <Icons.CircleCheck size={18} />
            ) : (
              <Icons.Circle size={18} className="oneask__todo" />
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

const stateOf = (p: Row) => (p.state === "skipped" ? "done" : p.state);

/** How it ended: what needs the owner first, then who stayed in each project. */
export function SwitchDone({ now, onSeen }: { now: Switch; onSeen(): void }) {
  const t = useT();
  const lang = useLanguage();
  const agents = useData((s) => s.agents);
  const nameOf = useProjectName();
  const [busy, setBusy] = useState<string>();
  const rows = now.projects.filter((p) => p.state !== "skipped");
  const seen = async (then?: () => void) => {
    onSeen();
    then?.();
    try {
      await client.call("projects.hats_seen", { id: now.id });
    } catch {
      // It shows again next time.
    }
  };
  const retry = async (p: Row) => {
    setBusy(p.project);
    try {
      await client.call("projects.hats_start", {
        id: crypto.randomUUID(),
        projects: [{ project: p.project, agent: p.agent }],
      });
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      title={t("oneagent.done")}
      description={t("oneagent.doneLead")}
      closeLabel={t("common.close")}
      onOpenChange={(open) => !open && void seen()}
      footer={<Button onClick={() => void seen()}>{t("oneagent.ok")}</Button>}
    >
      <div className="oneask">
        {rows
          .filter((p) => p.state === "done" && p.asks_more?.length)
          .map((p) => (
            <div key={p.project} className="oneask__asked">
              <div>
                <b>{t("oneagent.asked.title", { project: nameOf(p.project) })}</b>
                <p>
                  {t("oneagent.asked.body", {
                    agent: agents[p.agent]?.name ?? "",
                    names: new Intl.ListFormat(lang).format(p.asks_more ?? []),
                  })}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => void seen(() => go.project(p.project, "routines"))}>
                {t("oneagent.asked.see")}
              </Button>
            </div>
          ))}
        <ul className="oneask__list">
          {rows.map((p) => (
            <li key={p.project} className="oneask__row">
              <Who
                row={p}
                note={
                  waitsFor(t, p) ??
                  (p.state === "failed"
                    ? t("oneagent.state.failed")
                    : p.answers?.length
                      ? t("oneagent.answers", { names: new Intl.ListFormat(lang).format(p.answers) })
                      : undefined)
                }
              />
              {p.state === "failed" ? (
                <Button size="sm" variant="secondary" loading={busy === p.project} onClick={() => void retry(p)}>
                  {t("oneagent.retry")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("oneagent.open", { project: nameOf(p.project) })}
                  onClick={() => void seen(() => go.project(p.project, "team"))}
                >
                  <Icons.ChevronRight size={16} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

function useProjectName() {
  const projects = useData((s) => s.projects);
  return (id: string) => projects.find((p) => p.id === id)?.name ?? "";
}

function Who({ row, note }: { row: Row; note?: string | undefined }) {
  const agent = useData((s) => s.agents[row.agent]);
  const nameOf = useProjectName();
  return (
    <>
      <AgentAvatar name={agent?.name ?? ""} blob={blobOf(agent)} size={44} />
      <span className="oneask__who">
        <b>{agent?.name}</b>
        <span>{nameOf(row.project)}</span>
        {note && <span>{note}</span>}
      </span>
    </>
  );
}
