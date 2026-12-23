// What Home tells the owner about their tasks, written by APX with no model, so it goes out even with none left: one
// ended, one needs them, one got stuck. What comes at once is one message. And every task ends: one that waits for them
// is reminded and then expires, and one nobody touches in a month is asked about once (DECISIONS.md#d-333).
import type { Task } from "@apx/protocol";
import { postAgentWords } from "../domain/agent-words.ts";
import type { Presentation } from "../domain/channels.ts";
import { ownerIdentity } from "../domain/owner.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import { taskWaiting } from "../domain/task-input-wait.ts";
import { settleTaskOffers } from "../domain/work-offers.ts";
import { fromTeam } from "../tools/result.ts";
import { excerpt, nameTasks, oneLine } from "./session-report.ts";
import { closeNews } from "./task-report.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** How often the office clock looks. */
export const HOME_NEWS_EVERY_MS = MIN / 2;
/** An end waits this long for others, and never more than the second. */
const SETTLE_MS = MIN / 3;
const HOLD_MS = 2 * MIN;
/** A question on screen this long with no answer: they are not looking at it. */
export const WAIT_SEEN_MS = MIN;
const REMIND_MS = 3 * DAY;
const EXPIRE_MS = 14 * DAY;
/** With no activity for this long, a task is asked about. */
export const QUIET_MS = 30 * DAY;
/** Who a stuck task's wait is recorded as. */
export const STALL_BY = "system";
/** Tasks one check looks at, and lines one message lists. */
const PAGE = 200;
const LINES = 20;

type Notify = (body: Presentation, threadId: string, messageId: string) => boolean;
type Line = {
  task: Task;
  /** The sentence, given the task's name (a link in the chat). */
  say: (name: string) => string;
  /** What an agent said about it, under the sentence. */
  detail?: string;
  /** Why it is told, for the super-agent's own history. */
  why: "done" | "dropped" | "expired" | "stuck" | "waiting for the owner" | "in review by the owner";
  /** Their chat app already has it: a question goes there as its own card. */
  known?: boolean;
};

const english = (store: Store) => ownerIdentity(store).language === "en";
const nameOf = (task: Task) => oneLine(task.title, 120);
const linkTo = (task: Task) => `[${nameOf(task)}](apx:tasks/${task.id})`;

/** Tasks that ended and Home has not said, once no other is about to; they leave the list as they are told. */
function ended(store: Store, at: Date): { lines: Line[]; told: () => void } {
  const queue = store.threads.context(HOME_THREAD_ID).task_news ?? [];
  const age = (n: { at: string } | undefined) => at.getTime() - Date.parse(n?.at ?? "");
  if (!queue.length || (age(queue.at(-1)) < SETTLE_MS && age(queue[0]) < HOLD_MS)) return { lines: [], told() {} };
  const en = english(store);
  const lines = queue.flatMap(({ task: id }): Line[] => {
    const task = store.tasks.get(id);
    const close = task && closeNews(store, task);
    // Opened again meanwhile: there is nothing to tell.
    if (!task || !close) return [];
    const { closer, state, shown } = close;
    return [
      {
        task,
        why: state,
        detail: shown,
        say: (name) =>
          state === "done"
            ? en
              ? `${closer} finished the task "${name}".`
              : `${closer} terminó la tarea «${name}».`
            : en
              ? `${closer} dropped the task "${name}".`
              : `${closer} dejó la tarea «${name}».`,
      },
    ];
  });
  return { lines, told: () => store.threads.mergeContext(HOME_THREAD_ID, { task_news: undefined }) };
}

/** What a task waits on the owner for: the question or the reason, since when, and whether their chat app has it. */
function waitOf(store: Store, task: Task): { text: string; since: string; stuck: boolean; known: boolean } | undefined {
  const waits = taskWaiting(store, task);
  if (waits.length) {
    const hold = store.tasks.events(task.id).findLast((e) => e.data.awaits_owner !== undefined);
    return {
      text: oneLine(waits.find((w) => w.text)?.text ?? "", 300),
      since:
        waits
          .map((w) => w.at)
          .sort()
          .at(-1) ?? task.activity_at,
      stuck: waits.every((w) => w.kind === "hold") && hold?.by === STALL_BY && Boolean(hold.data.note),
      known: waits.every((w) => w.kind !== "hold"),
    };
  }
  if (task.status !== "review" || task.reviewer) return undefined;
  const put = store.tasks.events(task.id).findLast((e) => e.data.status === "review");
  return { text: "", since: put?.at ?? task.activity_at, stuck: false, known: false };
}

/** Tasks that wait for the owner: told once, reminded once, and expired when they never answered. */
function waiting(store: Store, at: Date): Line[] {
  const en = english(store);
  const now = at.toISOString();
  const since = (when: string) => at.getTime() - Date.parse(when);
  return store.taskLanes.waiting(PAGE).flatMap((id): Line[] => {
    const task = store.tasks.get(id);
    if (!task || store.tasks.quiet(task)) return [];
    const wait = waitOf(store, task);
    if (!wait) return [];
    const review = !task.awaits_owner;
    const told = store.threads.context(task.thread_id).wait_told;
    const keep = (wait_told: typeof told) => store.threads.mergeContext(task.thread_id, { wait_told });
    const why = wait.stuck ? "stuck" : review ? "in review by the owner" : "waiting for the owner";
    const text = wait.text ? ` ${wait.text}` : "";
    if (!told || wait.since > told.since) {
      if (since(wait.since) < WAIT_SEEN_MS) return [];
      keep({ since: wait.since, at: now });
      return [
        {
          task,
          why,
          known: wait.known,
          say: (name) =>
            wait.stuck
              ? en
                ? `"${name}" got stuck.${text}`
                : `«${name}» se trabó.${text}`
              : review
                ? en
                  ? `"${name}" is ready for you to check.`
                  : `«${name}» está lista para que la revises.`
                : en
                  ? `"${name}" needs you to go on.${text}`
                  : `«${name}» te necesita para seguir.${text}`,
        },
      ];
    }
    if (!told.again) {
      if (since(told.at) < REMIND_MS) return [];
      keep({ ...told, again: now });
      store.notifications.add({
        kind: "task",
        level: "warn",
        title: task.title,
        body: wait.text || (en ? "It still waits for you." : "Te sigue esperando."),
        thread_id: task.thread_id,
        ref: review ? `review:${task.id}` : task.id,
      });
      const days = Math.max(1, Math.round((EXPIRE_MS - since(told.at)) / DAY));
      return [
        {
          task,
          why,
          say: (name) =>
            en
              ? `"${name}" still waits for you.${text} With no answer it expires in ${days} days.`
              : `«${name}» te sigue esperando.${text} Si no contestás, vence en ${days} días.`,
        },
      ];
    }
    // Reminded late (the computer was off): there is still a day to answer.
    if (since(told.at) < EXPIRE_MS || since(told.again) < DAY) return [];
    store.tx(() => {
      const closed = store.tasks.change(id, { state: "dropped", outcome: "expired", awaits_owner: false }, STALL_BY);
      if (closed) settleTaskOffers(store, closed);
      keep(undefined);
    });
    return [
      {
        task,
        why: "expired",
        say: (name) =>
          en
            ? `"${name}" expired: it waited two weeks for you. All it did is kept, and you can take it up again.`
            : `«${name}» venció: te esperó dos semanas. Quedó guardado todo lo que hizo y la podés retomar.`,
      },
    ];
  });
}

function post(
  store: Store,
  o: { text: (link: boolean) => string; said: string; note: string },
  notify?: Notify,
  app = "",
): void {
  const agent = store.threads.get(HOME_THREAD_ID)?.agent_ids[0] ?? "";
  const messageId = postAgentWords(store, {
    thread_id: HOME_THREAD_ID,
    agent_id: agent,
    text: o.text(false),
    parts: [{ type: "text", text: o.text(true) }],
    note: `<system_note>\n${o.note}\n</system_note>`,
    said: o.said,
    unread: true,
  });
  if (app) notify?.({ text: app }, HOME_THREAD_ID, messageId);
}

/** One line whole, with what its agent said under it; several as a list, one line each. */
function compose(store: Store, lines: Line[], link: boolean): string {
  const name = (t: Task) => (link ? linkTo(t) : nameOf(t));
  const [first] = lines;
  if (!first) return "";
  if (lines.length === 1) {
    const detail = first.detail?.trim();
    return `${first.say(name(first.task))}${detail ? `\n\n${nameTasks(store, excerpt(detail), link)}` : ""}`;
  }
  const en = english(store);
  const shown = lines.slice(0, LINES).map((l) => {
    const detail = oneLine(l.detail?.trim().split("\n")[0] ?? "", 160);
    return `- ${l.say(name(l.task))}${detail ? ` ${nameTasks(store, detail, link)}` : ""}`;
  });
  const more = lines.length - shown.length;
  return [
    en ? "News from your tasks:" : "Novedades de tus tareas:",
    ...shown,
    ...(more ? [en ? `And ${more} more, in Tasks.` : `Y ${more} más, en Tareas.`] : []),
  ].join("\n");
}

/** Tasks nobody touched in a month, stopped ones too: whether to close them, asked once for each quiet spell. */
function askQuiet(store: Store, at: Date): boolean {
  const ids = store.taskLanes.quiet(new Date(at.getTime() - QUIET_MS).toISOString(), at.toISOString(), PAGE);
  const tasks = ids.flatMap((id) => store.tasks.get(id) ?? []).filter((t) => !store.tasks.quiet(t));
  if (!tasks.length) return false;
  const en = english(store);
  const shown = tasks.slice(0, LINES);
  const text = (link: boolean) =>
    [
      en ? "Nothing has happened to these tasks for over a month:" : "Estas tareas llevan más de un mes quietas:",
      ...shown.map(
        (t) =>
          `- ${link ? linkTo(t) : nameOf(t)}${t.paused_at ? (en ? " (you stopped it)" : " (la detuviste vos)") : ""}`,
      ),
      ...(tasks.length > shown.length
        ? [
            en
              ? `And ${tasks.length - shown.length} more, in Tasks.`
              : `Y ${tasks.length - shown.length} más, en Tareas.`,
          ]
        : []),
      "",
      en ? "Which ones do I close? The rest stay as they are." : "¿Cuáles cierro? Las demás quedan como están.",
    ].join("\n");
  store.tx(() => {
    for (const t of tasks) store.threads.mergeContext(t.thread_id, { quiet_told: t.activity_at });
    post(store, {
      text,
      said: text(false),
      note: `APX asked the owner which of these tasks, quiet for over a month, to close. When they answer, close only the ones they name (task_close, state dropped):\n${tasks.map((t) => `- ${t.id} "${nameOf(t)}"`).join("\n")}`,
    });
  });
  return true;
}

/** Says in Home what is new about the owner's tasks, on the office clock; how many tasks it told. */
export function homeNews(store: Store, at: Date, notify?: Notify): number {
  // Its own turn first: words put in the middle of it would break what the model reads next.
  if (
    !store.threads.get(HOME_THREAD_ID)?.agent_ids[0] ||
    store.runs.list(HOME_THREAD_ID, 5).some((r) => r.state === "working")
  )
    return 0;
  return store.tx(() => {
    const { lines: ends, told } = ended(store, at);
    const lines = [...ends, ...waiting(store, at)];
    told();
    if (lines.length) {
      const report = ({ task, why, detail }: Line) =>
        `- ${task.id} "${nameOf(task)}": ${why}${detail?.trim() ? `\n${fromTeam("task_result", { task: task.id }, excerpt(detail))}` : ""}`;
      post(
        store,
        {
          text: (link) => compose(store, lines, link),
          // The agents' reports are others' words: in the note as team content, never as this agent's own.
          said: lines.map((l) => l.say(nameOf(l.task))).join("\n"),
          note: `APX told the owner this about their tasks. Nothing is expected of you here.\n${lines.map(report).join("\n")}`,
        },
        notify,
        compose(
          store,
          lines.filter((l) => !l.known),
          false,
        ),
      );
      const over = lines.filter((l) => l.why === "done" || l.why === "dropped" || l.why === "expired");
      const [only] = over;
      const en = english(store);
      if (only)
        store.notifications.add({
          kind: "task",
          level: "info",
          title:
            over.length === 1
              ? only.task.title
              : en
                ? `${over.length} tasks ended`
                : `Terminaron ${over.length} tareas`,
          body:
            over.length === 1
              ? oneLine(only.say(nameOf(only.task)), 200)
              : oneLine(over.map((l) => nameOf(l.task)).join(", "), 200),
          thread_id: HOME_THREAD_ID,
          ref: over.length === 1 ? `ended:${only.task.id}` : "tasks-ended",
        });
    }
    askQuiet(store, at);
    return lines.length;
  });
}
