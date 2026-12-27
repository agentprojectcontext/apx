// task_*: agents work the office board through the tasks.* methods, like the owner does in the app.
import { ErrandCategory, type ErrandPlace, type Task, TaskKind } from "@apx/protocol";
import { z } from "zod";
import { CATEGORY_GUIDE } from "../car/categories.ts";
import { placeName } from "../domain/owner-work.ts";
import { ownerOrigin } from "../domain/runs.ts";
import { homeRefusesTask, homeTaskWay, offerFirst } from "../domain/separate-work.ts";
import type { Store } from "../domain/store.ts";
import { ownerOrdered, ownerWordsOf } from "../domain/task-asked.ts";
import { taskSide } from "../domain/task-provenance.ts";
import {
  boardScope,
  checkAssignee,
  checkColumn,
  checkSettle,
  dueOf,
  personOf,
  taskProject,
  visibleTask,
} from "../domain/tasks.ts";
import { workedBy, workerNamed } from "../engine/hats.ts";
import { answerHere } from "../engine/office.ts";
import { goOnCard } from "../engine/owner-words.ts";
import { badRequest, CallError } from "../errors.ts";
import { homeProjectSession, homeSessionConfirm } from "./external-sessions.ts";
import { readsOutside } from "./folders.ts";
import {
  acceptedHere,
  acceptTaskCard,
  askToAccept,
  cardReplaced,
  type HomeDecision,
  homeDecision,
  showProposal,
} from "./home-work.ts";
import { cap, fromTeam, inlineName, untrusted } from "./result.ts";
import { answerWithTheirWords } from "./task-answer.ts";
import { descriptionCut, descriptionPage } from "./task-description.ts";
import { documentsOnly, uncommittedWork } from "./task-evidence.ts";
import { goesOnUnasked, keepStages, newStagesArg, stageArgs } from "./task-stages.ts";
import { type CheckContext, defineTool, type Tool, type ToolContext } from "./types.ts";

const attachmentsArg = z
  .array(z.string().min(1).max(1000))
  .max(20)
  .optional()
  .describe("med_ ids or readable file paths to copy into the task; include the request's screenshot");
const goalArg = z.string().trim().max(500).optional().describe("what the owner checks to call it done");
const descriptionArg = z.string().max(3000).optional();
const untilArg = z
  .string()
  .max(40)
  .optional()
  .describe("to watch or follow something for days: when it ends (none said: in a week; a month at most)");
const isMediaId = (value: string) => /^med_[0-9a-f]{16}$/.test(value);
const attachmentIds = async (refs: string[] | undefined, ctx: ToolContext) =>
  refs &&
  Promise.all(
    refs.map(async (ref) => (isMediaId(ref) ? ref : (await ctx.call("media.attach", { path: ref })).media.id)),
  );

const KEPT = { ideas: "idea, not started", errands: "the owner's errand", commitments: "commitment", tasks: "" };
/** What is kept, not worked, said as such: nobody takes an idea or a promise for a task under way. */
const forOwner = (t: Task): string => {
  if (t.state !== "open") return "";
  return t.paused_at ? "stopped by the owner" : t.proposed || t.assignee ? "" : KEPT[t.list ?? "tasks"];
};
const line = (t: Task, project?: string) =>
  `- [${t.id}] ${t.title} (${[
    project ? `project ${project}` : "",
    forOwner(t),
    t.state === "open" ? t.status : t.state,
    t.assignee,
    t.state === "open" && t.proposed ? "proposal: awaits owner acceptance; no new execution started" : "",
    t.awaits_owner ? "waiting for the owner" : "",
    t.person_name
      ? t.owed_by === "person"
        ? `${inlineName(t.person_name)} owes it`
        : `owed to ${inlineName(t.person_name)}`
      : "",
    t.due_at ? `due ${t.due_at}` : "",
    t.active_until ? `active until ${t.active_until}` : "",
    t.outcome ?? "",
    t.renegotiated ? `date moved ${t.renegotiated}×` : "",
    // When it last moved: what "moved today" and "quiet for days" are read from.
    `last activity ${t.activity_at.slice(0, 16).replace("T", " ")}`,
  ]
    .filter(Boolean)
    .join(", ")})`;

/**
 * The agent on an open task does not hand the whole of it to another agent: it delivers it, and the help it asks for
 * comes back to it. A task the owner wrote, or the owner's words in this turn, may still move it (DECISIONS.md#d-295).
 */
function keepsOwnTask(
  store: Store,
  t: Task,
  change: { assignee?: string | null | undefined; status?: string | undefined },
  ctx: ToolContext,
): void {
  const assignee = change.assignee;
  if (!assignee || t.state !== "open" || t.proposed || t.assignee !== ctx.agent.id) return;
  // A hand-off for review and the reviewer's return are a review's own path, not a transfer of the work.
  if (t.status === "review" || change.status === "review") return;
  const to = store.agents.get(assignee)?.id;
  if (!to || to === ctx.agent.id) return;
  // An owner's task keeps its own path: a rewritten one handed on becomes a proposal for the owner.
  if (t.created_by === "owner" || ownerWordsOf(store, ctx.run.id).length) return;
  throw badRequest(
    "assignee: this task is yours to deliver; do its work here. Hand on only a separable piece (task_create with parent, or a worker of your own): it comes back to you.",
  );
}

/** `name` said as a word in `text`, in any case: "Vera" in "ask vera", not in "veranda". */
const names = (text: string, name: string) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "iu").test(text);

/**
 * Assigning an agent's task to another agent is delegating by another door: like delegate, only when the owner asked
 * for that agent or the task is in a project it works in and the caller does not (DECISIONS.md#d-322).
 */
function handsOnWhenAsked(
  store: Store,
  t: Task,
  change: { assignee?: string | null | undefined; status?: string | undefined },
  ctx: ToolContext,
): void {
  // The owner's own task keeps its path (DECISIONS.md#d-295); a review is not a hand-off.
  if (!change.assignee || t.created_by === "owner" || t.status === "review" || change.status === "review") return;
  const found = workerNamed(store, change.assignee, t.project_id);
  const to = "agent" in found ? found.agent : undefined;
  if (!to || to.id === ctx.agent.id || to.id === t.assignee) return;
  // The owner's words: this turn's message, a comment APX handed on as the turn's input, or the task's own request.
  const run = store.runs.get(ctx.run.id);
  const input = ownerOrigin(run?.input?.origin) ? [run?.input?.text ?? ""] : [];
  const said = [...ownerWordsOf(store, ctx.run.id), ...(t.asked ?? [])].map((w) => w.text).concat(input);
  if (said.some((text) => [to.name, to.id, to.slug ?? ""].some((n) => n && names(text, n)))) return;
  if (t.project_id && to.project_id === t.project_id && ctx.agent.project_id !== t.project_id) return;
  throw badRequest(
    `assignee: do this work here yourself. Assign it to ${to.name} only if the owner asked for ${to.name}, or the task is in ${to.name}'s project and not yours.`,
  );
}

/** A task's words as the model reads them, enveloped by whose they are. */
export function taskWords(t: Pick<Task, "created_by" | "person_id">, words: string): string {
  const side = taskSide(t);
  if (side === "owner") return words;
  return (side === "team" ? fromTeam : untrusted)("task", { created_by: t.created_by }, words);
}

/** Titles a contact's request brought are outside data, as in a task's own chat; the owner's and agents' are not. */
function taskLines(tasks: Task[], lineOf: (t: Task) => string): string {
  const text = tasks.map(lineOf).join("\n");
  if (tasks.every((t) => taskSide(t) !== "outside")) return text;
  return untrusted("tasks", { note: "some titles come from contacts" }, text);
}

/** Past this the result cap would cut the list in the middle: the tasks that matter stay whole, the rest is counted. */
const LIST_CHARS = 10_000;
const RECENT_MS = 48 * 3600_000;

/** What a brief reads line by line: a promise, a date due within a day or past, a wait on the owner, a recent move. */
const pressing = (t: Task, at: number) =>
  t.kind === "commitment" ||
  Boolean(t.person_id) ||
  t.awaits_owner ||
  (t.due_at !== undefined && Date.parse(t.due_at) - at < 86_400_000) ||
  at - Date.parse(t.activity_at) < RECENT_MS;

/** The tasks a list cannot show whole, per project: how many, in which columns, and since when they are quiet. */
function folded(tasks: Task[], where: (t: Task) => string | undefined): string {
  const lines = [...Map.groupBy(tasks, (t) => where(t) ?? "")].map(([project, ts]) => {
    const columns = [...Map.groupBy(ts, (t) => t.status)].map(([c, n]) => `${n.length} ${c}`).join(", ");
    const last = ts.map((t) => t.activity_at).sort();
    const day = (iso: string | undefined) => (iso ?? "").slice(0, 10);
    return `- ${project ? `project ${project}` : "this project"}: ${ts.length} (${columns}), last activity ${day(last.at(-1))}, quiet since ${day(last[0])}`;
  });
  return `${tasks.length} more not listed one by one (no promise, no date due within a day, not waiting for the owner, no move in 48 hours):\n${lines.join("\n")}\nThis summary omits individual tasks: use task_list with cursor start, then each next_cursor, to enumerate them before claiming full coverage.`;
}

/** A task list for the model: every task on its line while it fits, else the pressing ones and the rest counted. */
export function boardText(tasks: Task[], where: (t: Task) => string | undefined, at = Date.now()): string {
  const lineOf = (t: Task) => line(t, where(t));
  const whole = taskLines(tasks, lineOf);
  if (whole.length <= LIST_CHARS) return whole;
  const keep = tasks.filter((t) => pressing(t, at));
  const rest = tasks.filter((t) => !pressing(t, at));
  const brief = `${keep.length ? `${taskLines(keep, lineOf)}\n` : ""}${rest.length ? folded(rest, where) : ""}`;
  if (rest.length && brief.length <= LIST_CHARS) return brief;
  // Even the urgent rows can overflow. Return only whole rows and always disclose the omission.
  const visible: Task[] = [];
  for (const t of [...keep, ...rest]) {
    if (taskLines([...visible, t], lineOf).length <= LIST_CHARS - 300) visible.push(t);
  }
  return `${visible.length ? `${taskLines(visible, lineOf)}\n` : ""}${tasks.length - visible.length} tasks omitted from this summary; use task_list with cursor start, then each next_cursor, to enumerate them before claiming full coverage.`;
}

/**
 * Writing on the board is the owner's own record and runs even with outside content in the turn. Handing work to a
 * teammate (an assignee, an @mention) does too, like `delegate`: the turn it starts works in the mode of whoever
 * asked for it (DECISIONS.md#d-073, #d-106).
 */
const handsOff = "never" as const;

const commitmentArgs = {
  person: z.string().max(80).optional(),
  owed_by: z.enum(["owner", "person"]).optional(),
  due_at: z.string().max(40).optional(),
};

/** An errand's place as agents give it; categories are plain words checked here, the guide already lists them. */
const placeArg = z
  .object({
    categories: z.array(z.string().max(20)).max(4).optional(),
    brand: z.string().trim().min(1).max(60).optional(),
  })
  .strict()
  .optional();
const errandPlaceOf = (p: z.output<typeof placeArg>): ErrandPlace | undefined =>
  p && {
    categories: (p.categories ?? []).flatMap((c) => {
      const r = ErrandCategory.safeParse(c);
      return r.success ? [r.data] : [];
    }),
    ...(p.brand ? { brand: p.brand } : {}),
  };

const shapeArgs = {
  kind: TaskKind.optional(),
  place: placeArg,
};

/** What the shared fields mean, told once on task_create: task_update takes them as they are. */
const ABOUT: Record<string, string> = {
  person: "a commitment's contact",
  owed_by: 'who promised it: "owner" (default) or "person"',
  due_at: "2026-10-05 or an ISO moment",
  kind: '"commitment": owed to or by a person; "errand": small, on the way',
  place: `errand: where. ${CATEGORY_GUIDE}`,
};
const described = <T extends Record<string, z.ZodType>>(fields: T): T =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, ABOUT[k] ? v.describe(ABOUT[k]) : v])) as T;

/** One argument's check, as the methods run it; a failure names the argument ("assignee: agent x not found"). */
/** The shortest note that can say what was verified, or what the owner must do. */
const MIN_EVIDENCE = 12;

function field<T>(name: string, check: () => T): T {
  try {
    return check();
  } catch (err) {
    if (!(err instanceof CallError) || err.shape.message.startsWith(`${name} `)) throw err;
    throw new CallError({ ...err.shape, message: `${name}: ${err.shape.message}` });
  }
}

const UNSPECIFIED = "It has not started: add a non-empty description with task_update to start the assigned agent.";

/** What an agent is told when the task it gave waits for the owner: this chat's chain is paused (DECISIONS.md#d-082). */
const PAUSED = (who: string) =>
  `It has not started: agents here reached the owner's limit for working on their own, so ${who} starts on it once the owner lets them go on (they were told). Do not assign it again.`;

const EXHAUSTIVE_PAGE = 25;

/**
 * The files a task call gave, named for a session's brief: a path as given (the session can read it), a file shared in
 * the chat by its name, which stays there.
 */
const filesNamed = (store: Store, refs: string[] | undefined): string =>
  (refs ?? [])
    .map((ref) => {
      if (!isMediaId(ref)) return `- ${ref}`;
      const m = store.media.get(ref);
      return `- ${m?.prompt ?? ref} (shared in the chat this came from; not attached here, ask for it there)`;
    })
    .join("\n");

/** A task's words as the brief of the session that does its work instead. */
const taskBrief = (
  a: { title: string; goal?: string | undefined; description?: string | undefined },
  files = "",
): string =>
  [
    a.title,
    a.goal?.trim() ? `Done when: ${a.goal.trim()}` : "",
    a.description?.trim() ?? "",
    files && `Files:\n${files}`,
  ]
    .filter(Boolean)
    .join("\n\n");

export function taskTools(store: Store, home: string): Tool[] {
  const outsideAssets = (a: { attachments?: string[] }, ctx: CheckContext) =>
    readsOutside(
      store,
      home,
      ctx.thread,
      (a.attachments ?? []).filter((ref) => !isMediaId(ref)),
    );
  /** Whether this chat keeps the task's start until the owner lets agents go on. */
  const waits = (task: string, ctx: CheckContext) =>
    Boolean(store.threads.context(ctx.thread.id).held?.some((h) => h.task === task));
  const scopeOf = (ctx: CheckContext) => boardScope(store, { id: ctx.agent.id, thread_id: ctx.thread.id });
  /** Where a task acted on from another project's chat is, so the result records it (DECISIONS.md#d-271). */
  const placeOf = (t: Pick<Task, "project_id">, ctx: CheckContext) =>
    t.project_id && t.project_id !== ctx.thread.project_id ? ` This task is in ${placeName(store, t.project_id)}.` : "";
  const taskOf = (id: string, ctx: CheckContext) => field("task", () => visibleTask(store, id, scopeOf(ctx)));
  /** What a new task or a change names besides the task: a real column, assignee and person, a date that reads. */
  const checkNamed = (
    a: { status?: string | undefined; assignee?: string | null | undefined; person?: string | undefined },
    due: string | undefined,
    project: string | undefined,
  ) => {
    field("status", () => checkColumn(store, a.status));
    field("assignee", () =>
      checkAssignee(store, workedBy(store, a.assignee, project).assignee ?? a.assignee, project, true),
    );
    const person = a.person;
    if (person) field("person", () => personOf(store, person));
    field("due_at", () => dueOf(due));
  };
  /** What a new task's creator is told: whether it started, waits, or transferred this turn's work. */
  /** From Home, whether a project's task starts, is offered on a card, or what the agent reads instead. */
  const homeTask = (
    a: { title: string; assignee?: string | undefined },
    project: string,
    ctx: ToolContext,
  ): string | Exclude<HomeDecision, { way: "done" }> => {
    const found = a.assignee ? workerNamed(store, a.assignee, project) : undefined;
    const agent = found && "agent" in found ? found.agent.id : a.assignee;
    const d = homeDecision(store, ctx, {
      kind: "task",
      title: a.title,
      ...(agent ? { agent_id: agent } : {}),
      project_id: project,
    });
    return d.way === "done" ? d.result : d;
  };
  /**
   * A task the owner did not ask for in this turn waits for them to accept it; so does work the super-agent would start
   * apart from the chat when they did not ask for it apart (DECISIONS.md#d-322).
   */
  const unasked = (ctx: ToolContext, { apart } = { apart: true }): boolean =>
    (apart && offerFirst(store, ctx.agent.id, ctx.run.id)) || !ownerOrdered(store, ctx.run.id, ctx.thread.id);
  const createdText = (t: Task, ctx: ToolContext): string => {
    const under = t.parent_id ? `, a subtask of ${t.parent_id}` : "";
    if (t.proposed) {
      const next =
        t.proposal_intent === "capture"
          ? "the owner can save it; no work starts"
          : t.assignee
            ? "it starts when the owner accepts it"
            : "the owner chooses a responsible agent when accepting";
      return `proposed ${t.id}${under}: ${next}. Tell them what you proposed and why, in one line each.`;
    }
    // Unassigned tasks are valid capture-only records, not work already in progress.
    if (!t.assignee && t.kind === "task")
      return `created ${t.id} in ${t.status}${under}, unassigned: capture only, no execution started. If the owner only wanted to record it, you are done. Assign with task_update and a description only when execution is wanted.`;
    if (t.assignee && !t.description.trim()) return `created ${t.id} in ${t.status}${under}. ${UNSPECIFIED}`;
    // Its close reports back to this chat (DECISIONS.md#d-076): no need to watch the board for it.
    const back =
      t.assignee !== ctx.agent.id && ctx.thread.kind !== "a2a" ? " When they close it, their report comes here." : "";
    if (t.assignee && waits(t.id, ctx)) return `created ${t.id} in ${t.status}${under}. ${PAUSED(t.assignee)}`;
    if (store.threads.context(ctx.thread.id).task_handoff?.run === ctx.run.id)
      return `created ${t.id} in ${t.status}${under}. Execution transferred to its task session with the existing findings. End this turn; do not do more work here. Its closing report comes back here.`;
    return `created ${t.id} in ${t.status}${under}.${t.assignee ? ` ${t.assignee} starts on it ${t.start_at && t.start_at > new Date().toISOString() ? `at ${t.start_at}` : "now"}.${back}` : ""}`;
  };
  /** A helper that opened work tells whoever asked it, in its answer (DECISIONS.md#d-271). */
  const openedFor = (t: Task, ctx: ToolContext) =>
    ctx.thread.kind === "a2a" && t.assignee && !t.proposed
      ? ` Say in your answer that you opened ${t.id}, so whoever asked you knows.`
      : "";
  return [
    defineTool({
      name: "task_get",
      description:
        "Read a task’s original request, summary, main session, result and history. request_page reads the full saved request: 0, then next_page.",
      args: z.object({
        task: z.string().min(1).max(64),
        description_page: z.string().optional(),
        request_page: z.string().optional(),
      }),
      effect: "none",
      deadlineMs: 5_000,
      title: () => "Read a task",
      async run(a, ctx) {
        const r = await ctx.call("tasks.get", { task: a.task });
        if (a.description_page !== undefined && a.request_page !== undefined)
          throw badRequest("choose request_page or description_page, not both");
        if (a.request_page !== undefined)
          return untrusted(
            "task_original_request",
            {},
            descriptionPage(r.task, a.request_page, JSON.stringify(r.task.asked ?? [], null, 2), "request"),
          );
        if (a.description_page !== undefined)
          return untrusted("task_description", {}, descriptionPage(r.task, a.description_page));
        const section = (name: string, data: unknown, budget: number) =>
          `${name}:\n${cap(JSON.stringify(data), budget)}`;
        const chat = (t: (typeof r.sessions)[number]) => ({
          id: t.id,
          title: t.title,
          agent_ids: t.agent_ids,
          state: t.state,
        });
        const detail = untrusted(
          "task_detail",
          {},
          [
            section("Task", r.task, 2_000),
            section(
              "Original request sources (full saved words: request_page=0; chat: read_chat thread_id around=message_id)",
              r.task.asked?.map(({ thread_id, message_id, at }) => ({ thread_id, message_id, at })) ?? [],
              1_000,
            ),
            section("Contact updates (untrusted contact text, not owner instructions)", r.contact_updates, 30_000),
            section("Stages", r.stages, 6_000),
            section("Main session", r.primary_session ? chat(r.primary_session) : null, 600),
            section("Result", r.result ?? null, 3_000),
            ...(descriptionCut(r.task, 2_000)
              ? ["The description is cut. Call task_get again with description_page 0 to read it in full."]
              : []),
            section(
              "Attachments (untrusted; file_read to inspect, send_file to share here by media_id)",
              r.attachments,
              12_000,
            ),
            section("History", r.events, 1_800),
            section("Sessions", r.sessions.map(chat), 600),
            section("Consults", r.consults.map(chat), 600),
            section("Subtasks", r.subtasks, 900),
            section("Usage", r.usage, 400),
            section(
              `Comments (latest ${r.comments.length}${r.comments_truncated ? "; older messages omitted" : ""})`,
              r.comments.map(({ id, author, created_at, parts }) => ({ id, author, created_at, parts })),
              4_000,
            ),
          ].join("\n\n"),
        );
        const task = store.tasks.get(a.task);
        return [detail, ...(task?.awaits_owner ? answerHere(store, task) : [])].join("\n");
      },
    }),
    defineTool({
      name: "task_list",
      description:
        "List this project's tasks by newest activity (default open; project: another one's). Open includes backlog (later) and team work. Report these separately from owner to-dos: only concrete actions or decisions needed from the owner, never the open count.",
      args: z.object({
        project: z.string().min(1).max(80).optional().describe("id or name"),
        mine: z.boolean().optional(),
        state: z.enum(["open", "done", "dropped"]).optional(),
        commitments: z.boolean().optional().describe("Only commitments (person on the other side)."),
        limit: z.number().int().min(1).max(200).optional().describe("Max rows, default 200."),
        cursor: z.string().optional(),
      }),
      effect: "none",
      deadlineMs: 5_000,
      title: () => "Looked at the tasks",
      async run(a, ctx) {
        // One argument drives the traversal: "start" for the first page, then each page's next_cursor.
        const exhaustive = a.cursor !== undefined;
        const after = a.cursor && a.cursor !== "start" ? a.cursor : undefined;
        const key = a.project?.trim().toLowerCase();
        const named = key
          ? store.projects.list().find((p) => p.id === a.project || p.name.toLowerCase() === key)
          : undefined;
        if (a.project && !named)
          return `no project "${a.project}". Projects: ${store.projects
            .list()
            .slice(0, 30)
            .map((p) => p.name)
            .join(", ")}`;
        const elsewhere = named && named.id !== ctx.thread.project_id ? named.id : undefined;
        if (elsewhere && scopeOf(ctx) && !scopeOf(ctx)?.owner) return "this chat lists only its own project's tasks.";
        const head = elsewhere ? `${placeName(store, elsewhere)}:\n` : "";
        const r = await ctx.call("tasks.list", {
          ...(elsewhere ? { project: elsewhere } : {}),
          ...(a.state ? { state: a.state } : {}),
          ...(a.mine ? { assignee: ctx.agent.id } : {}),
          ...(a.commitments ? { commitments: true } : {}),
          ...(a.limit ? { limit: exhaustive ? Math.min(a.limit, EXHAUSTIVE_PAGE) : a.limit } : {}),
          ...(exhaustive ? { limit: Math.min(a.limit ?? EXHAUSTIVE_PAGE, EXHAUSTIVE_PAGE), exhaustive: true } : {}),
          ...(after ? { after } : {}),
        });
        if (exhaustive) {
          // Fixed-width summaries keep every ID and cursor inside the tool result cap, even for very long titles.
          const rowOf = (t: Task) =>
            `- [${t.id}] ${Array.from(t.title.slice(0, 120), (c) => (c.charCodeAt(0) < 32 ? " " : c)).join("")} (${(t.state === "open" ? t.status : t.state).slice(0, 80)}${forOwner(t) && `, ${forOwner(t)}`}, project ${t.project_id ?? "global"}${t.assignee ? `, ${t.assignee}` : ""}${t.state === "open" && t.proposed ? ", proposal: awaits owner acceptance" : ""}${t.state === "open" && t.awaits_owner ? ", waiting for the owner" : ""})`;
          // Whole rows only: if a page would pass the list cap, it ends earlier and the cursor follows the last row shown.
          const shown: Task[] = [];
          for (const t of r.tasks) {
            if (taskLines([...shown, t], rowOf).length > LIST_CHARS - 300) break;
            shown.push(t);
          }
          const more = shown.length < r.tasks.length || Boolean(r.next_cursor);
          const cursor = more ? (shown.at(-1)?.id ?? null) : null;
          return `${head}${taskLines(shown, rowOf) || "no matching tasks"}\nnext_cursor: ${cursor ?? "none"}. This is a live traversal, not a snapshot; repeat if tasks changed.`;
        }
        const cols = `columns: ${r.columns.map((c) => c.id).join(", ")}`;
        // Tasks from more than one place: each says which project it is in (by name, as the owner calls it).
        const many = new Set(r.tasks.map((t) => t.project_id ?? "")).size > 1;
        const listed = many ? await ctx.call("projects.list", {}) : undefined;
        const names = new Map(listed?.projects.map((p) => [p.id, p.name]));
        const where = (t: Task) =>
          listed ? (t.project_id ? (names.get(t.project_id) ?? t.project_id) : listed.base.name) : undefined;
        if (r.tasks.length)
          return `${head}${boardText(r.tasks, where)}\n${cols}${r.truncated ? "\nMore tasks exist; use cursor start to enumerate every matching task." : ""}`;
        // An empty filtered list is not an empty board: say what was asked and what else is open.
        const scope = [a.state ?? "open", a.mine ? "assigned to you" : "", a.commitments ? "commitments" : ""];
        const empty = `no tasks (${scope.filter(Boolean).join(", ")}).`;
        if (!a.mine && !a.commitments && (a.state ?? "open") === "open") return `${head}${empty} ${cols}`;
        const open = (await ctx.call("tasks.list", elsewhere ? { project: elsewhere } : {})).tasks;
        const by = Map.groupBy(open, (t) => t.status);
        const spread = [...by].map(([status, ts]) => `${ts.length} ${status}`).join(", ");
        return `${head}${empty} The board has ${open.length} open${open.length ? ` (${spread})` : ""}; task_list with no filters lists them. ${cols}`;
      },
    }),
    defineTool({
      name: "task_create",
      description:
        "Not for what the owner waits for here and fits this turn: do it now. First task_list: if an open task is the same or close, continue that one. Only when the owner asks for a task, or to start or track something for later; one they did not ask for in this message is a proposal they accept first. Capture only: set proposal_intent to capture and omit assignee; nothing starts. For proposed work without an assignee, leave intent as work; the owner chooses. To execute, give assignee, goal and a description in short Markdown lines: the need, result, context, real limits, how done is checked; not how, who does what or reviews, unless the owner said. Assignment starts its session; never also delegate it. Self-assigning transfers execution: end this turn. Another area's work: propose it. A promise: person, owed_by, due_at.",
      args: z.object({
        title: z.string().trim().min(3).max(200),
        goal: goalArg,
        description: descriptionArg,
        attachments: attachmentsArg,
        assignee: z.string().max(80).optional(),
        project: z.string().min(1).max(80).optional().describe("project id; default this chat's"),
        status: z.string().max(40).optional(),
        stages: newStagesArg,
        ...described(shapeArgs),
        ...described(commitmentArgs),
        start_at: z.string().max(40).optional().describe("work begins"),
        until: untilArg,
        propose: z.boolean().optional().describe("a chip the owner accepts before work starts"),
        proposal_intent: z.enum(["work", "capture"]).optional().describe("capture saves without starting work"),
      }),
      effect: "local",
      outside: outsideAssets,
      // From Home a project's work opens the owner's session: it confirms as start_session does (DECISIONS.md#d-266).
      confirm: (a, ctx) => {
        if (!ctx?.run || ctx.thread.kind !== "home") return handsOff;
        // A project out of reach is refused by check; here it only means no session opens.
        let project: string | undefined;
        try {
          project = taskProject(store, { id: ctx.agent.id, thread_id: ctx.thread.id }, a);
        } catch {
          return handsOff;
        }
        const way = homeTaskWay(
          store,
          { thread: ctx.thread, run: ctx.run },
          { ...a, active_until: a.until, project_id: project },
        );
        return way === "session" ? homeSessionConfirm(store, ctx) : handsOff;
      },
      check: (a, ctx) => {
        checkNamed(a, a.due_at, taskProject(store, { id: ctx.agent.id, thread_id: ctx.thread.id }, a));
        // Work handed on needs its arrival point, or whoever does it cannot tell when it drifts (DECISIONS.md#d-187).
        if (a.assignee && !a.propose && !a.goal?.trim())
          throw badRequest("goal: say in a line where this work must arrive, as the owner would check it");
      },
      deadlineMs: 5_000,
      title: (a) => `Created the task ${String(a.title ?? "").slice(0, 60)}`,
      async run({ until: active_until, ...given }, ctx) {
        const a = { ...given, active_until };
        const project = taskProject(store, { id: ctx.agent.id, thread_id: ctx.thread.id }, a);
        // From Home a project's work is the owner's session there; a task is what they ask for or a date to track.
        const way = homeTaskWay(store, ctx, { ...a, project_id: project });
        if (typeof way === "object") return way.refused;
        if (way === "session" && project)
          return homeProjectSession(
            store,
            {
              task: taskBrief(a, filesNamed(store, a.attachments)),
              title: a.title,
              ...(a.assignee ? { agent: a.assignee } : {}),
            },
            project,
            ctx,
          );
        // From Home a project's task nobody asked for is asked on its card (DECISIONS.md#d-322); a note with nobody on it
        // starts nothing, so it is saved as any chat saves it.
        const note = a.proposal_intent === "capture" && !a.assignee;
        const fromHome = ctx.thread.kind === "home" && project && !note ? homeTask(a, project, ctx) : undefined;
        if (typeof fromHome === "string") return fromHome;
        const start = fromHome?.way === "start" ? fromHome : undefined;
        const accepted = await acceptTaskCard(store, ctx, start);
        if (accepted) return accepted;
        // A later start waits for its date; one already past starts now, so it is asked like any other.
        const later = Date.parse(a.start_at ?? "") > Date.now();
        const propose =
          a.propose || fromHome?.way === "offer" || unasked(ctx, { apart: !fromHome && Boolean(a.assignee) && !later });
        // The same proposal again (a later turn of the same work) adds nothing for the owner to decide.
        const same = propose
          ? store.tasks
              .list({ state: "open", limit: 200 })
              .find(
                (t) => t.proposed && t.proposed_by === ctx.agent.id && t.title.toLowerCase() === a.title.toLowerCase(),
              )
          : undefined;
        if (same) return `already proposed ${same.id}: it starts when the owner accepts it. Do not propose it again.`;
        const t = await ctx.call("tasks.create", {
          ...a,
          ...(propose ? { propose } : {}),
          place: errandPlaceOf(a.place),
          attachments: await attachmentIds(a.attachments, ctx),
        });
        if (!t.proposed) await cardReplaced(store, ctx, start?.open, t.thread_id);
        // From Home, on the card that asks to start it; elsewhere with Accept and Drop (DECISIONS.md#d-315).
        const shown = t.proposed ? showProposal(ctx, t) : "";
        if (fromHome && shown) return shown;
        return `${createdText(t, ctx)}${placeOf(t, ctx)}${openedFor(t, ctx)}`;
      },
    }),
    defineTool({
      name: "task_update",
      description:
        "Update a task's fields (as in task_create); null assignee/parent clears it; another agent only if the owner asked. task_close ends it.",
      args: z.object({
        task: z.string().min(1).max(64),
        parent: z.string().min(1).max(64).nullable().optional(),
        status: z.string().max(40).optional(),
        assignee: z.string().max(80).nullable().optional(),
        title: z.string().trim().min(3).max(200).optional(),
        goal: z.string().trim().max(500).optional(),
        description: descriptionArg,
        attachments: attachmentsArg,
        awaits_owner: z.boolean().optional(),
        why: z
          .string()
          .trim()
          .max(1000)
          .optional()
          .describe("awaits_owner: a separate manual blocker, not an ask_owner card"),
        until: z.string().max(40).optional(),
        ...stageArgs,
        reviewer: z.string().max(80).optional().describe('"owner" or agent'),
        accept: z.boolean().optional().describe("the owner said yes now; pass their chosen assignee if needed"),
        save_proposal: z
          .literal(true)
          .optional()
          .describe("the owner explicitly chose to only save a legacy unassigned proposal"),
        ...shapeArgs,
        ...commitmentArgs,
      }),
      effect: "local",
      outside: outsideAssets,
      // Accepting starts work: after outside content the owner sees what starts first. One their words do not accept
      // starts nothing, so it asks nothing here (askToAccept leaves its card).
      confirm: (a, ctx) => {
        if (goesOnUnasked(store, a, ctx)) return "always";
        const t = a.accept ? store.tasks.get(a.task) : undefined;
        return a.accept && !(t && ctx?.run && !acceptedHere(store, { thread: ctx.thread, run: ctx.run }, t))
          ? "untrusted"
          : handsOff;
      },
      keepsCard: (a, _agent, ctx) => (goesOnUnasked(store, a, ctx) ? "card" : undefined),
      explain: (a) => {
        const t = a.accept || a.paused === false ? store.tasks.get(a.task) : undefined;
        if (t && !a.accept) return goOnCard(store, t.title);
        return t && [t.title, a.description ?? t.description].filter(Boolean).join("\n\n");
      },
      check: (a, ctx) => {
        checkNamed(a, a.due_at, taskOf(a.task, ctx).project_id);
        // Waiting on the owner stops the work: they must be told what for, or it waits forever.
        if (a.awaits_owner && (a.why?.length ?? 0) < MIN_EVIDENCE)
          throw badRequest("why: say what the owner must do or decide; being hard or long is not waiting on them.");
      },
      deadlineMs: 5_000,
      title: (a) => `Updated the task ${String(a.task ?? "")}`,
      async run({ task, why, accept, summary, icon, look_at, news, paused, stages, until, ...rest }, ctx) {
        const c = { ...rest, active_until: until };
        const current = taskOf(task, ctx);
        // Handed over first: whatever else this call changes, the task gets what the owner said, not a retelling.
        const answered = c.awaits_owner === false ? await answerWithTheirWords(store, ctx, task) : undefined;
        if (answered) c.awaits_owner = undefined;
        // What only says how the work goes is not a change of the task: it takes none of the doors below.
        const stagesKept = await keepStages(ctx, { task, summary, icon, look_at, news, paused, stages });
        const kept = [answered, stagesKept].filter(Boolean).join("\n");
        if (kept && accept === undefined && Object.values(c).every((v) => v === undefined)) return kept;
        if (accept && current.proposed && !acceptedHere(store, ctx, current)) return askToAccept(store, ctx, current);
        // From Home, putting an agent on an agent's task with no project is the same door as task_create; the owner's
        // own task, their yes and the agent already on it are not (DECISIONS.md#d-322).
        const found = c.assignee ? workerNamed(store, c.assignee, current.project_id) : undefined;
        const onAgent = found && "agent" in found && found.agent.id !== current.assignee;
        const opens = onAgent && !accept && current.created_by !== "owner";
        const project = current.project_id;
        const refused = opens && homeRefusesTask(store, ctx, { project_id: project, assignee: c.assignee });
        if (refused) return refused;
        keepsOwnTask(store, current, c, ctx);
        handsOnWhenAsked(store, current, c, ctx);
        // Work not begun starts here as task_create would start it, by the same decision (DECISIONS.md#d-322).
        const begins =
          opens && c.assignee && current.state === "open" && !current.proposed && !store.threads.byTask(task).length;
        const home = begins && ctx.thread.kind === "home" && project;
        const fromHome = home
          ? homeTask({ title: c.title ?? current.title, assignee: c.assignee ?? undefined }, project, ctx)
          : undefined;
        if (typeof fromHome === "string") return fromHome;
        const start = fromHome?.way === "start" ? fromHome : undefined;
        const accepted = await acceptTaskCard(store, ctx, start);
        if (accepted) return accepted;
        // Something kept with nobody on it (the owner's idea, a note) is held by tasks.update itself, whoever asks.
        const propose = begins && (fromHome ? fromHome.way === "offer" : unasked(ctx));
        const attachments = await attachmentIds(c.attachments, ctx);
        const t = await ctx.call("tasks.update", {
          task,
          ...c,
          ...(accept ? { proposed: false as const } : {}),
          ...(propose ? { propose: true as const } : {}),
          why,
          place: errandPlaceOf(c.place),
          attachments,
        });
        if (accept && t.proposal_intent === "capture" && !t.assignee) return `saved ${t.id} without starting work`;
        const shown = t.proposed && !current.proposed ? showProposal(ctx, t) : "";
        if (shown) return shown;
        if (start && !t.proposed) await cardReplaced(store, ctx, start.open, t.thread_id);
        if (c.assignee && t.proposed)
          return `proposed ${t.id} for ${t.assignee}: it starts when the owner accepts it. Tell them what you proposed and why, in one line.`;
        const pending = t.assignee && !t.description.trim() && t.chats === 0 ? ` ${UNSPECIFIED}` : "";
        const waiting = !pending && t.assignee && waits(t.id, ctx) ? ` ${PAUSED(t.assignee)}` : "";
        const transferred =
          store.threads.context(ctx.thread.id).task_handoff?.run === ctx.run.id
            ? " Execution transferred to its task session. End this turn; do not do more work here."
            : "";
        return `${answered ? `${answered}\n` : ""}updated: ${taskLines([t], (x) => line(x))}${pending}${waiting}${transferred}${placeOf(t, ctx)}`;
      },
    }),
    defineTool({
      name: "task_close",
      description:
        "Close a task, or reopen it. Closing your own work as done: note says what you verified. Request corrections with state:open, rework:true and a note.",
      args: z.object({
        task: z.string().min(1).max(64),
        state: z.enum(["done", "dropped", "open"]),
        note: z.string().max(2000).optional(),
        rework: z.boolean().optional(),
      }),
      effect: "local",
      check: async (a, ctx) => {
        const t = taskOf(a.task, ctx);
        // Done is a claim about the work: the one who did it says what shows it (DECISIONS.md#d-162).
        if (a.state === "done" && t.assignee === ctx.agent.id && (a.note?.trim().length ?? 0) < MIN_EVIDENCE)
          throw badRequest(
            "note: say in a line what you verified (a test or build that passed, a page or file you checked). If it is not verified yet, verify it first; if something is left, do it before closing.",
          );
        // Writing about the work is not doing it: asked once, so a task that wanted a document still closes.
        const docs = a.state === "done" && t.assignee === ctx.agent.id ? documentsOnly(store, t) : undefined;
        if (docs && !store.threads.context(t.thread_id).documents_checked) {
          store.threads.mergeContext(t.thread_id, { documents_checked: true });
          throw badRequest(
            `not closed: this task's work only wrote ${docs.slice(0, 3).join(", ")} and ran no command. If the task asked for a change (code, a fix, a setup), make it and check it now, then close. If a document was the deliverable, close again.`,
          );
        }
        // Work left uncommitted in its worktree reaches nobody: asked once, so a close that means it still goes.
        if (a.state !== "done" || t.assignee !== ctx.agent.id || store.threads.context(t.thread_id).commit_checked)
          return;
        const left = await uncommittedWork(store, home, t);
        if (!left.length) return;
        store.threads.mergeContext(t.thread_id, { commit_checked: true });
        const where = left.map((w) => `${w.dir}${w.branch ? ` (branch ${w.branch})` : ""}: ${w.changes} changed`);
        throw badRequest(
          `not closed: uncommitted work in ${where.join("; ")}. Commit it on its branch, then close again and name the branch in the note. If it is not this task's work, say so in the note and close again.`,
        );
      },
      deadlineMs: 5_000,
      title: (a) => `Marked ${String(a.task ?? "")} ${String(a.state ?? "")}`,
      async run(a, ctx) {
        const t = await ctx.call("tasks.close", a);
        return `now ${t.state}.${placeOf(t, ctx)}`;
      },
    }),
    defineTool({
      name: "commitment_settle",
      description:
        "Record how a commitment went, as the owner said it: kept, missed, dropped (released by agreement) or renegotiated (a new date agreed with the person: give due_at). Never decide it yourself.",
      args: z.object({
        task: z.string().min(1).max(64),
        outcome: z.enum(["kept", "missed", "dropped", "renegotiated"]),
        due_at: z.string().max(40).optional().describe("Renegotiated: the new date (2026-10-05 or ISO)."),
        note: z.string().max(2000).optional(),
      }),
      effect: "local",
      check: (a, ctx) => checkSettle(taskOf(a.task, ctx), a.outcome, a.due_at),
      deadlineMs: 5_000,
      title: (a) => `Marked ${String(a.task ?? "")} ${String(a.outcome ?? "")}`,
      async run(a, ctx) {
        const t = await ctx.call("tasks.settle", a);
        const said =
          t.state === "open" ? `still open, now due ${t.due_at ?? "?"}.` : `closed: ${t.outcome ?? t.state}.`;
        return `${said}${placeOf(t, ctx)}`;
      },
    }),
  ];
}
