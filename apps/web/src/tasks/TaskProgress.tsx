import type { Task, TaskStage, TaskStageLink } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { useState } from "react";
import { aheadLabel, shortWhen, untilDay } from "../common/format.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { activeNow, looksAgain } from "./taskStands.ts";

/** How many finished stages show before "See earlier stages". */
const LAST_DONE = 3;

const site = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

/** What a stage points at. A page outside shows its site and opens apart; the rest opens in APX. */
function Evidence({ link }: { link: TaskStageLink }) {
  if (link.kind === "thread")
    return (
      <Button size="sm" variant="link" onClick={() => go.thread(link.ref)}>
        {link.label}
      </Button>
    );
  const host = link.kind === "url" && /^https?:/.test(link.ref) ? site(link.ref) : undefined;
  if (host)
    return (
      <a className="progress__link" href={link.ref} target="_blank" rel="noreferrer noopener">
        {link.label} · {host}
      </a>
    );
  return <span className="progress__ref">{link.label}</span>;
}

/** The task's stages as a line of time: done, going on, and what is left. */
export function TaskProgress({
  task,
  stages,
  waits,
  onStage,
}: {
  task: Task;
  stages: TaskStage[];
  /** Since when it waits for the owner. */
  waits?: string | undefined;
  /** Shows the part of its chat a stage was done in; none while nothing was. */
  onStage?: ((stage: TaskStage) => void) | undefined;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  const again = looksAgain(task);
  const done = stages.filter((s) => s.state === "done");
  const early = all ? [] : done.slice(0, Math.max(0, done.length - LAST_DONE));
  const shown = stages.filter((s) => !early.includes(s));
  return (
    <section className="progress" aria-label={t("taskPanel.progress")}>
      <h3 className="progress__head">{t("taskPanel.progress")}</h3>
      <ol className="progress__line">
        <li className="progress__stage is-done">
          <Mark state="done" />
          <div>
            <h4>{t("taskPanel.begun")}</h4>
            <time dateTime={task.created_at}>{shortWhen(task.created_at)}</time>
          </div>
        </li>
        {early.length > 0 && (
          <li className="progress__stage is-more">
            <span className="progress__mark" aria-hidden="true" />
            <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
              {early.length === 1 ? t("taskPanel.earlier.one") : t("taskPanel.earlier", { n: early.length })}
            </Button>
          </li>
        )}
        {shown.map((s) => (
          <li key={s.id} className={`progress__stage is-${s.state}`}>
            <Mark state={s.state} />
            <div>
              <h4>{s.title}</h4>
              {s.note && <p>{s.note}</p>}
              {s.evidence.length > 0 && (
                <p className="progress__evidence">
                  {s.evidence.map((l) => (
                    <Evidence key={`${l.kind}:${l.ref}`} link={l} />
                  ))}
                </p>
              )}
              <p className="progress__when">
                <StageTime stage={s} waits={waits} />
                {s.state === "done" && onStage && (
                  <>
                    <span aria-hidden="true">·</span>
                    <Button size="sm" variant="link" onClick={() => onStage(s)}>
                      {t("taskPanel.stage.see")}
                    </Button>
                  </>
                )}
              </p>
            </div>
          </li>
        ))}
        {activeNow(task) && (
          <>
            {again && <Ahead title={t("taskPanel.lookAgain")} when={aheadLabel(again)} />}
            <Ahead title={t("taskPanel.tellEnd")} when={untilDay(task.active_until).day} />
          </>
        )}
      </ol>
      {!stages.length && !activeNow(task) && <p className="progress__none">{t("taskPanel.noStages")}</p>}
    </section>
  );
}

/** What APX does by itself on an active task: look again, and tell how it ended. */
function Ahead({ title, when }: { title: string; when: string }) {
  return (
    <li className="progress__stage is-pending">
      <Mark state="pending" />
      <div>
        <h4>{title}</h4>
        <p className="progress__when">
          <time className="progress__ahead">{when}</time>
        </p>
      </div>
    </li>
  );
}

function StageTime({ stage, waits }: { stage: TaskStage; waits: string | undefined }) {
  const t = useT();
  const at = stage.state === "done" ? (stage.done_at ?? stage.updated_at) : stage.updated_at;
  if (stage.state === "pending") return <time>{t("taskPanel.stage.pending")}</time>;
  if (stage.state === "doing" && waits)
    return <time dateTime={waits}>{t("taskPanel.stage.since", { when: shortWhen(waits) })}</time>;
  return at ? <time dateTime={at}>{shortWhen(at)}</time> : null;
}

function Mark({ state }: { state: TaskStage["state"] }) {
  const t = useT();
  return (
    <span className={`progress__mark is-${state}`} role="img" aria-label={t(`taskPanel.stage.${state}`)}>
      {state === "done" && <Icons.Check size={12} />}
    </span>
  );
}
