import type { Result, Task } from "@apx/protocol";
import { planSteps } from "@apx/protocol/task-plan";
import { Button, IconButton, Icons, MarkdownView, Textarea } from "@apx/ui";
import { useEffect, useState } from "react";
import { PlanCard } from "../chat/parts/PlanPart.tsx";
import { shortWhen } from "../common/format.ts";
import { useMarkdownLabels } from "../common/useMarkdownLabels.ts";
import { client } from "../data/client.ts";
import { useData } from "../data/state.ts";
import { updateTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";

/** How many of the owner's messages show before "show all": the newest. */
const ASKED_SHOWN = 3;

/** Where the work must arrive, beside the owner's words: read as a line, the pencil (or an empty goal) edits it. */
export function TaskGoalLine({ task }: { task: Task }) {
  const t = useT();
  const [draft, setDraft] = useState(task.goal ?? "");
  const [editing, setEditing] = useState(false);
  useEffect(() => setDraft(task.goal ?? ""), [task.goal]);
  const label = t("taskPanel.goal");
  if (!editing && task.goal?.trim())
    return (
      <p className="taskpanel__goal">
        <Icons.MapPin size={13} />
        <span>
          <b>{label}</b>
          {task.goal}
        </span>
        <IconButton
          size="sm"
          label={t("taskPanel.goal.edit")}
          icon={<Icons.Pencil size={12} />}
          onClick={() => setEditing(true)}
        />
      </p>
    );
  return (
    <div className="taskpanel__goal taskpanel__goal--edit">
      <Icons.MapPin size={13} />
      <b>{label}</b>
      <Textarea
        aria-label={label}
        placeholder={t("taskPanel.goal.hint")}
        rows={1}
        maxLength={500}
        autoFocus={editing}
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value.replace(/\n/g, " "))}
        onBlur={() => {
          setEditing(false);
          if (draft.trim() !== (task.goal ?? "")) void updateTask(task.id, { goal: draft.trim() || null });
        }}
      />
    </div>
  );
}

/** The original words lead; further owner additions can be expanded without replacing them. */
export function TaskAsked({ task, bare = false }: { task: Task; bare?: boolean }) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const [all, setAll] = useState(false);
  const [opening, setOpening] = useState<string>();
  const [sourceError, setSourceError] = useState<string>();
  const asked = task.asked ?? [];
  const openOriginal = async (thread: string, message: string) => {
    setOpening(message);
    setSourceError(undefined);
    try {
      await client.call("threads.part", { thread, message, index: 0 });
      go.message(thread, message);
    } catch {
      setSourceError(message);
    } finally {
      setOpening(undefined);
    }
  };
  if (!asked.length) return null;
  const shown = all ? asked : asked.slice(0, ASKED_SHOWN);
  return (
    <section className="taskdetail__asked" aria-label={t("tasks.asked")}>
      {!bare && (
        <h3 className="taskdetail__sectionhead">
          <Icons.Quote size={13} />
          {t("tasks.asked")}
        </h3>
      )}
      {shown.map((a) => (
        <blockquote key={`${a.at}-${a.message_id ?? a.text.slice(0, 20)}`} className="taskdetail__said">
          <header>
            {agents[a.by]?.name
              ? t("tasks.askedTo", { when: shortWhen(a.at), agent: agents[a.by]?.name ?? "" })
              : shortWhen(a.at)}
            {a.thread_id && a.message_id && (
              <Button
                size="sm"
                variant="ghost"
                disabled={opening === a.message_id}
                onClick={() => {
                  if (a.thread_id && a.message_id) void openOriginal(a.thread_id, a.message_id);
                }}
              >
                {t("tasks.openOriginal")}
              </Button>
            )}
          </header>
          {sourceError && sourceError === a.message_id && <p role="alert">{t("tasks.originalOpenError")}</p>}
          <p>{a.text}</p>
        </blockquote>
      ))}
      {asked.length > shown.length && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {t("tasks.askedAll", { count: asked.length })}
        </Button>
      )}
    </section>
  );
}

export function TaskContactUpdates({ updates }: { updates: Result<"tasks.get">["contact_updates"] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (!updates.length) return null;
  const shown = all ? updates : updates.slice(-3);
  return (
    <section className="taskdetail__asked" aria-label={t("tasks.contactUpdates")}>
      <h3 className="taskdetail__sectionhead">{t("tasks.contactUpdates")}</h3>
      {shown.map((update) => (
        <blockquote key={`${update.at}-${update.summary}`} className="taskdetail__said">
          <header>{shortWhen(update.at)}</header>
          <p>{[update.summary, update.when, update.details].filter(Boolean).join("\n")}</p>
        </blockquote>
      ))}
      {updates.length > shown.length && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {t("tasks.askedAll", { count: updates.length })}
        </Button>
      )}
    </section>
  );
}

/** What the task is about, read as formatted text; the pencil (or an empty task) opens it to edit. */
export function TaskDescription({ task }: { task: Task }) {
  const t = useT();
  const labels = useMarkdownLabels();
  const [draft, setDraft] = useState(task.description);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  useEffect(() => setDraft(task.description), [task.description]);
  if (!editing && task.description.trim())
    return (
      <div className="taskdetail__descview">
        <IconButton
          className="taskdetail__descedit"
          size="sm"
          label={t("tasks.descriptionEdit")}
          icon={<Icons.Pencil size={13} />}
          onClick={() => setEditing(true)}
        />
        <MarkdownView source={task.description} size="sm" labels={labels} />
      </div>
    );
  return (
    <>
      {saveError && <p role="alert">{t("tasks.descriptionSaveError")}</p>}
      <Textarea
        disabled={saving}
        className="taskdetail__desc"
        aria-label={t("tasks.description")}
        placeholder={t("tasks.descriptionHint")}
        rows={Math.min(14, Math.max(6, draft.split("\n").length))}
        autoFocus={editing}
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={() => {
          if (saving) return;
          if (draft === task.description) {
            setEditing(false);
            return;
          }
          setSaving(true);
          void updateTask(task.id, { description: draft }).then((ok) => {
            setSaving(false);
            setSaveError(!ok);
            if (ok) setEditing(false);
          });
        }}
      />
    </>
  );
}

/** The plan its agent keeps: each step pending, under way or done, as the agent marks them while it works. */
export function TaskPlan({ plan }: { plan: string }) {
  const t = useT();
  const labels = useMarkdownLabels();
  const steps = planSteps(plan);
  return (
    <PlanCard label={t("tasks.plan")} {...(steps ? { steps } : {})}>
      <MarkdownView source={plan} size="sm" labels={labels} />
    </PlanCard>
  );
}
