import "./task-log.css";
import type { Task, TaskWorkEntry } from "@apx/protocol";
import { Button, Icons, Skeleton } from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { stepLabel } from "../chat/parts/toolKind.ts";
import { Drawer } from "../common/Drawer.tsx";
import { clockOf, dayOf, sameDay } from "../common/format.ts";
import { client } from "../data/client.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { TaskToChat } from "./TaskToChat.tsx";
import { joinWork } from "./workPages.ts";

/** What was done on a task, by day, newest first: to look at, with nothing to answer or change. */
export function TaskLog({
  task,
  onBack,
  onClose,
  peek,
  page,
  stage,
}: {
  task: Task;
  onBack(): void;
  onClose(): void;
  peek: boolean;
  page: boolean;
  /** The stage whose work was asked for: the log opens there when it is among the latest. */
  stage?: string | undefined;
}) {
  const t = useT();
  const agents = useShownAgents();
  const [log, setLog] = useState<{ entries: TaskWorkEntry[]; next?: string | undefined }>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  // Its chats move while it is worked: the newest page is read again each time one does.
  const moved = useData((s) =>
    Object.values(s.threads).reduce((at, c) => (c.task_id === task.id && c.updated_at > at ? c.updated_at : at), ""),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when its chats or the task move, or on a retry.
  useEffect(() => {
    let current = true;
    client.call("tasks.work", { task: task.id }).then(
      (page) => {
        if (!current) return;
        setFailed(false);
        setLog((had) => (had ? { entries: joinWork(had.entries, page.entries), next: had.next } : page));
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [task.id, task.activity_at, moved, tries]);
  const older = async () => {
    if (!log?.next || busy) return;
    setBusy(true);
    try {
      const page = await client.call("tasks.work", { task: task.id, before: log.next });
      setLog((had) => ({ entries: joinWork(had?.entries ?? [], page.entries), next: page.next }));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const entries = log?.entries ?? [];
  const at = stage ? entries.find((e) => e.kind === "stage" && e.state === "done" && e.text === stage)?.id : undefined;
  const line = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (at) line.current?.scrollIntoView({ block: "center" });
  }, [at]);
  const several = new Set(entries.map((e) => e.by)).size > 1;
  const nameOf = (id: string) => (id === "owner" ? t("taskPanel.log.you") : (agents[id]?.name ?? id));
  return (
    <Drawer
      className="taskpanel tasklog"
      peek={peek}
      page={page}
      label={t("taskPanel.log")}
      title={t("taskPanel.log")}
      back={{ label: t("taskPanel.log.back"), onClick: onBack }}
      onClose={onClose}
      footer={<TaskToChat task={task} />}
    >
      <div className="taskpanel__body">
        <p className="tasklog__task">{task.title}</p>
        {!log && !failed && (
          <div className="taskpanel__skeleton" aria-busy="true">
            {[60, 75, 50].map((w) => (
              <Skeleton key={w} width={`${w}%`} />
            ))}
          </div>
        )}
        {log && !entries.length && <p className="tasklog__none">{t("taskPanel.log.none")}</p>}
        <ol className="tasklog__lines">
          {entries.map((e, i) => {
            const above = entries[i - 1];
            return (
              <li
                key={e.id}
                ref={e.id === at ? line : undefined}
                className={`tasklog__line is-${e.kind}${e.status === "error" ? " is-failed" : ""}`}
              >
                {(!above || !sameDay(above.at, e.at)) && <h3 className="tasklog__day">{dayOf(e.at)}</h3>}
                <time dateTime={e.at}>{clockOf(e.at)}</time>
                <div>
                  <p>
                    {e.kind === "stage" && e.state === "done" && <Icons.Check size={13} />}
                    {e.kind === "step" ? stepLabel(e.tool ?? "", e.text) : e.text}
                  </p>
                  <Under entry={e} by={several ? nameOf(e.by) : undefined} />
                </div>
              </li>
            );
          })}
        </ol>
        {failed && (
          <div className="taskview__paused" role="alert">
            <span>{t("taskPanel.log.error")}</span>
            <Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>
              {t("common.retry")}
            </Button>
          </div>
        )}
        {log?.next && !failed && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void older()}>
            {t("taskPanel.log.older")}
          </Button>
        )}
      </div>
    </Drawer>
  );
}

/** What a line needs said under it: how it stands, and who, when several worked it. */
function Under({ entry, by }: { entry: TaskWorkEntry; by: string | undefined }) {
  const t = useT();
  const state =
    entry.kind === "stage"
      ? t(entry.state === "done" ? "taskPanel.log.stageDone" : "taskPanel.log.stageBegun")
      : entry.status === "error"
        ? t("taskPanel.log.failed")
        : entry.status === "running"
          ? t("taskPanel.log.running")
          : undefined;
  const words = [state, by].filter(Boolean).join(" · ");
  return words ? <small>{words}</small> : null;
}
