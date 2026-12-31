// Assigned work stays in the responsible agent's session; the root keeps read-only history.
// Owner agents can reach other projects; scoped callers retain their boundary (DECISIONS.md#d-271).
import { DEFAULT_AUTONOMY, type ProposalFrom, SUPER_AGENT_ID, type Task, type TaskAsked } from "@apx/protocol";
import { planSteps, planText } from "@apx/protocol/task-plan";
import { errandPlace } from "../car/errands.ts";
import { ownerAgentOf, worksForOwner } from "../domain/owner-work.ts";
import { ownerAccepts } from "../domain/owner-yes.ts";
import { worksIn } from "../domain/projects.ts";
import { proposalFrom, strongestFrom } from "../domain/proposal-source.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import { activeUntil, untilOnAccept } from "../domain/task-active.ts";
import { linkedOwnerWords, ownerRelayed, ownerWordsOf } from "../domain/task-asked.ts";
import { noticeTaskProposed, noticeTaskWaiting } from "../domain/task-attention.ts";
import { contactUpdateOf, taskContactUpdates } from "../domain/task-contact-updates.ts";
import { manualTaskWait, taskWaitingShown } from "../domain/task-input-wait.ts";
import { checkTaskParent, taskDepth } from "../domain/task-parents.ts";
import { modeInProject, primaryTaskSession, taskDelivery, toWork } from "../domain/task-session.ts";
import {
  boardScope,
  checkAssignee,
  checkColumn,
  checkSettle,
  columnsOf,
  dueOf,
  personOf,
  reaches,
  tagsOf,
  taskProject,
  visibleTask,
} from "../domain/tasks.ts";
import { settleTaskOffers } from "../domain/work-offers.ts";
import { ancestors } from "../engine/ancestry.ts";
import { agentTrip, trip } from "../engine/breaker.ts";
import type { Engine } from "../engine/engine.ts";
import { workedBy } from "../engine/hats.ts";
import { assignmentProposalReason } from "../engine/task-assignment.ts";
import { checkSelfHandoff, runLineage } from "../engine/task-handoff.ts";
import { reportClose } from "../engine/task-report.ts";
import {
  type Asker,
  proposalReason,
  RESCOPING,
  reviewRequested,
  reworkTask,
  startsLater,
  startTaskWork,
} from "../engine/task-work.ts";
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import { modeOf, strictestMode, withProjectAutonomy } from "../tools/policy.ts";
import type { CallContext } from "./context.ts";
import { assetCaller } from "./media-access.ts";
import type { Handlers } from "./router.ts";
import { taskAssets } from "./task-assets.ts";
import { takeUp } from "./task-hold.ts";
import { asksToStart } from "./task-start.ts";
import { startsDoing, writableTask } from "./task-writer.ts";

const SHOWN = ["title", "description", "goal", "assignee", "hat", "project_id"] as const;
/** An agent's accept that would also change what the card showed the owner; filling in what was empty does not. */
const rewritesProposal = (cur: Task, change: Partial<Record<(typeof SHOWN)[number], string | null | undefined>>) =>
  SHOWN.some((k) => change[k] !== undefined && cur[k] && change[k] !== cur[k]);

/** Its next look, when its end moves: never after it, and none for a task that no longer ends by date. */
const lookBefore = (cur: Task, until: string | null) =>
  until && cur.look_at ? (cur.look_at < until ? cur.look_at : until) : null;

export function taskHandlers(
  store: Store,
  engine: Engine,
  home: string,
  checkModel: (ref: string) => string | undefined = () => undefined,
) {
  const assets = taskAssets(store, home);
  const agentScope = (ctx: CallContext) => boardScope(store, ctx.agent, ctx);
  const by = (ctx: CallContext) => ctx.agent?.id ?? "owner";
  /** Its end is the owner's to push back: not its own agent's, whoever asked for the task (DECISIONS.md#d-335). */
  const endsWhen = (text: string | null, ctx: CallContext, cur?: Task) =>
    activeUntil(text, {
      cur: cur?.active_until,
      owner: ctx.agent
        ? store.threads.get(ctx.agent.thread_id)?.task_id !== cur?.id &&
          ownerRelayed(store, ctx.agent.run_id) &&
          !proposalFrom(store, ctx.agent.run_id, 1)
        : true,
    });
  /** What outside content a proposal comes from: what its agent's turn read, or who called (DECISIONS.md#d-322). */
  const outsideOf = (ctx: CallContext): ProposalFrom | undefined =>
    ctx.agent
      ? proposalFrom(store, ctx.agent.run_id)
      : ctx.client || ctx.flowEvent
        ? "app"
        : ctx.channel?.role === "contact"
          ? "contact"
          : undefined;
  /**
   * A task's mode looser than its agent's own was the owner's yes to the task as it was: an agent that re-scopes it
   * (who, what, where) or reopens it for rework drops it (DECISIONS.md#d-322).
   */
  const looserThanOwn = (cur: Task, assignee: string | null | undefined): boolean => {
    if (!cur.mode) return false;
    const agent = assignee ? store.agents.get(assignee) : undefined;
    const own = agent ? modeOf(withProjectAutonomy(store, agent)) : DEFAULT_AUTONOMY;
    return strictestMode(cur.mode, own) !== cur.mode;
  };
  /** Who is asking for work: the owner, or an agent one hop further than the turn it calls from. */
  const askerOf = (ctx: CallContext): Asker =>
    ctx.agent
      ? {
          kind: "agent",
          id: ctx.agent.id,
          name: store.agents.get(ctx.agent.id)?.name ?? ctx.agent.id,
          thread_id: ctx.agent.thread_id,
          run_id: ctx.agent.run_id,
          depth: (store.runs.get(ctx.agent.run_id)?.depth ?? 0) + 1,
        }
      : { kind: "owner" };

  /**
   * What the owner said in the turn an agent writes a task from (DECISIONS.md#d-187). Said in the task's own
   * conversation, it is already there.
   */
  const ownerWords = (ctx: CallContext, taskThread?: string): TaskAsked[] =>
    ctx.agent && ctx.agent.thread_id !== taskThread ? ownerWordsOf(store, ctx.agent.run_id) : [];
  const visible = (id: string, ctx: CallContext): Task => visibleTask(store, id, agentScope(ctx));
  const writable = (id: string, ctx: CallContext): Task => writableTask(store, id, ctx);
  const sourceWords = (id: string | undefined, ctx: CallContext): TaskAsked[] => {
    if (!id) return ownerWords(ctx);
    if (ctx.agent || ctx.client || ctx.channel || ctx.actor !== "human")
      throw unauthorized("only the owner selects a task's source message");
    const message = store.messages.get(id);
    const thread = message && store.threads.get(message.thread_id);
    if (!message || message.author.kind !== "user" || !thread || store.threads.context(thread.id).client)
      throw notFound("owner message unavailable");
    const text = message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
    if (!text.trim()) throw badRequest("source message has no text");
    return [
      {
        text,
        at: message.created_at,
        by: thread.agent_ids[0] ?? SUPER_AGENT_ID,
        message_id: message.id,
        thread_id: thread.id,
      },
    ];
  };
  /** The agent that asked, when this call comes from an agent answering another one (a delegation). */
  const answering = (ctx: CallContext): string | undefined => {
    const thread = ctx.agent && store.threads.get(ctx.agent.thread_id);
    if (thread?.kind !== "a2a") return undefined;
    // A consult the owner opened may hand out the work they ask for (DECISIONS.md#d-120); one an agent's @mention
    // opened is that agent asking (DECISIONS.md#d-132).
    const consult = store.threads.context(thread.id).consult;
    if (consult && !consult.asker) return undefined;
    const caller = consult?.asker?.agent ?? thread.agent_ids.find((id) => id !== ctx.agent?.id);
    return (caller && store.agents.get(caller)?.name) || "the agent that asked you";
  };
  /** The task the agent's chat is about (its own task chat, a consult on a task, or a session under one). */
  const chatTask = (ctx: CallContext): string | undefined => {
    const here = ctx.agent && store.threads.get(ctx.agent.thread_id);
    if (!here) return undefined;
    for (const t of [here, ...ancestors(store, here.id)]) {
      const id = t.task_id ?? store.tasks.byThread(t.id)?.id;
      if (!id) continue;
      try {
        return visible(id, ctx).id;
      } catch {
        return undefined;
      }
    }
    return undefined;
  };
  const refuseHandOn = (ctx: CallContext) => {
    // The owner's agent helping a teammate may still open the work it finds; its answer says so (DECISIONS.md#d-271).
    if (ownerAgentOf(store, ctx)) return;
    const caller = answering(ctx);
    if (caller)
      throw badRequest(
        `assignee: you are answering ${caller}, so you start no task work, yours included: do what you can here yourself, and for a task name the agent in your answer: ${caller} assigns it`,
      );
  };
  /** Who checks a task in review: undefined leaves it, null (or "owner") is the owner, else an agent of its project. */
  const reviewerOf = (reviewer: string | null | undefined, project: string | undefined): string | null | undefined => {
    if (reviewer === undefined) return undefined;
    if (reviewer === null || ["owner", "me", "yo", "vos"].includes(reviewer.trim().toLowerCase())) return null;
    const found = store.agents.resolve(reviewer, project);
    if ("error" in found) throw badRequest(`reviewer: ${found.error}`);
    return found.agent.id;
  };
  /** Agent-created subtasks must be executable when recorded; owner drafts remain a deliberate choice. */
  const requireSubtaskWork = (
    ctx: CallContext,
    parent: string | undefined,
    assignee: string | null | undefined,
    description: string | undefined,
  ): void => {
    if (!parent || (ctx.actor !== "agent" && !ctx.agent)) return;
    if (!assignee)
      throw badRequest(
        "assignee: a subtask needs a responsible agent; create it with an assignee and description, or propose the work to your caller without creating a task",
      );
    if (!description?.trim())
      throw badRequest("description: a subtask needs a non-empty specification so its assigned agent can start");
  };
  /** A close reports to the agent that created the task; from the closer's own chat for it, once that turn ends. */
  const reported = (t: Task, ctx: CallContext): Task => {
    const working = ctx.agent && store.threads.get(ctx.agent.thread_id)?.task_id === t.id;
    if (t.state !== "open" && !working)
      reportClose(store, engine.admit, t.id, {
        immediate: true,
        runStartedAt: ctx.agent ? store.runs.get(ctx.agent.run_id)?.started_at : undefined,
      });
    return t;
  };

  const checkTransfer = (
    ctx: CallContext,
    candidate: {
      assignee?: string | null;
      description?: string;
      project_id?: string;
      proposed?: boolean;
      start_at?: string;
    },
  ) => {
    if (
      ctx.agent &&
      candidate.assignee &&
      candidate.description?.trim() &&
      !candidate.proposed &&
      !startsLater(candidate)
    ) {
      const source = { id: ctx.agent.run_id, thread_id: ctx.agent.thread_id };
      const delegated = runLineage(store, source)
        .flatMap((id) => store.runs.children(id))
        .find((run) => {
          const thread = store.threads.get(run.thread_id);
          return (
            run.agent_id === candidate.assignee &&
            !run.input?.task_independent &&
            thread?.project_id === candidate.project_id &&
            !store.threads.context(run.thread_id).worker
          );
        });
      if (delegated)
        throw conflict(
          "this teammate already received a delegation in this turn: continue its existing session, not a second task executor",
        );
    }
    if (
      !ctx.agent ||
      candidate.assignee !== ctx.agent.id ||
      !candidate.description?.trim() ||
      candidate.proposed ||
      startsLater(candidate) ||
      trip(store, ctx.agent.thread_id) ||
      agentTrip(store, ctx.agent.thread_id, ctx.agent.id)
    )
      return;
    checkSelfHandoff(store, askerOf(ctx), candidate.project_id);
  };

  return {
    "tasks.attach": ({ task, media_ids }, ctx) => {
      const t = writable(task, ctx);
      assetCaller(store, ctx);
      const sources = assets.prepare(media_ids, ctx);
      assets.write((attach) => attach(t, sources, ctx));
      return { attachments: assets.list(task) };
    },
    "tasks.detach": ({ task, media_id }, ctx) => assets.detach(visible(task, ctx), media_id, ctx),
    "tasks.list": ({ project, state, assignee, commitments, person, limit, exhaustive, after }, ctx) => {
      if (after && !exhaustive) throw badRequest("after requires exhaustive listing");
      const scope = agentScope(ctx);
      const named = scope?.owner && project !== undefined && project !== scope.project ? project : undefined;
      if (named && !reaches(store, scope, named))
        throw unauthorized("that project is being moved: its tasks are out of reach until the move ends");
      const projects = named ? [named] : scope ? [scope.project, undefined] : project ? [project] : undefined;
      const found = store.tasks.list({
        projects,
        state: state ?? "open",
        assignee,
        commitments,
        person,
        limit: limit + 1,
        exhaustive,
        after,
      });
      const tasks = found.slice(0, limit);
      return {
        tasks: tasks.map(store.tasks.shown),
        columns: columnsOf(store),
        ...(exhaustive
          ? { next_cursor: found.length > limit ? (tasks.at(-1)?.id ?? null) : null }
          : { truncated: found.length > limit }),
      };
    },
    "tasks.get": ({ task }, ctx) => {
      const scope = agentScope(ctx);
      const found = store.tasks.get(task);
      if (!found || !reaches(store, scope, found.project_id)) throw notFound("task unavailable");
      const t = found;
      const owner = ctx.actor === "human" && !ctx.agent && !ctx.client && !ctx.channel;
      const readable = (thread: { id: string; project_id?: string | undefined }) =>
        (owner || !store.threads.context(thread.id).client) && reaches(store, scope, thread.project_id);
      const sessions = store.threads.byTask(t.id).filter(readable);
      const help = [t.thread_id, ...sessions.map((s) => s.id)].flatMap((id) => store.threads.family(id));
      const consults = [...new Set(help)]
        .flatMap((id) => store.threads.get(id) ?? [])
        .filter((c) => c.kind === "a2a" && readable(c));
      const conversation = store.threads.get(t.thread_id);
      const root = conversation && readable(conversation) ? [t.thread_id] : [];
      const all = [...new Set([...root, ...sessions.map((s) => s.id), ...consults.map((c) => c.id)])];
      // One line per model, whichever loop ran it.
      const usage = [...Map.groupBy(store.runs.usage("", undefined, all), (u) => u.model)].map(([model, rows]) => ({
        model,
        runs: rows.reduce((n, r) => n + r.runs, 0),
        input: rows.reduce((n, r) => n + r.input, 0),
        output: rows.reduce((n, r) => n + r.output, 0),
      }));
      const subtasks = store.tasks
        .list({ parent: t.id, limit: 200 })
        .filter((child) => reaches(store, scope, child.project_id))
        .reverse();
      const comments = root.length ? store.messages.list(t.thread_id, 61) : [];
      const result = taskDelivery(store, t);
      const resultThread = result?.thread_id ? store.threads.get(result.thread_id) : undefined;
      const readableResult = !result?.thread_id || Boolean(resultThread && readable(resultThread));
      let readsAssets = false;
      try {
        assetCaller(store, ctx);
        readsAssets = true;
      } catch {
        /* Metadata readers do not inherit file access. */
      }
      return {
        task: { ...store.tasks.shown(t), ...(t.asked?.length ? { asked: linkedOwnerWords(store, t.asked) } : {}) },
        stages: store.taskStages.list(t.id),
        events: store.tasks.events(t.id),
        attachments: root.length && readsAssets ? assets.list(t.id) : [],
        sessions,
        primary_session: sessions.find((s) => s.id === primaryTaskSession(store, t)?.id),
        ...(owner ? { talk: store.threads.aboutTask(t.id) } : {}),
        waiting: taskWaitingShown(store, t, sessions, owner),
        contact_updates: taskContactUpdates(store, t),
        result: readableResult ? result : undefined,
        consults,
        subtasks: subtasks.map(store.tasks.shown),
        usage,
        comments: comments.slice(-60),
        comments_truncated: comments.length > 60,
      };
    },
    "tasks.create": (given, ctx) => {
      const at = taskProject(store, ctx.agent, given, ctx);
      const { hat, ...p } = { ...given, ...workedBy(store, given.assignee, at, ctx.agent?.id) };
      checkColumn(store, p.status);
      const project = taskProject(store, ctx.agent, p, ctx);
      checkAssignee(store, p.assignee, project, Boolean(ctx.agent));
      // A proposal starts nothing, so even an agent answering another one may make it (for the owner to decide).
      if (p.assignee && !p.propose) refuseHandOn(ctx);
      if (project && !store.projects.get(project)) throw notFound(`project ${project}`);
      if (p.parent) visible(p.parent, ctx);
      // Work handed out from a task's chat stays under it even in another project, so its hand-off depth still counts.
      const parent = p.parent ?? chatTask(ctx);
      checkTaskParent(store, undefined, p.parent, project, agentScope(ctx));
      requireSubtaskWork(ctx, parent, p.assignee, p.description);
      const person = p.person ? personOf(store, p.person) : undefined;
      const due = dueOf(p.due_at);
      const remind = dueOf(p.remind_at);
      const start = dueOf(p.start_at);
      const until = p.active_until ? endsWhen(p.active_until, ctx) : undefined;
      if (until && ((p.kind ?? "task") !== "task" || person || until <= (start ?? new Date().toISOString())))
        throw badRequest("active_until: for a task an agent works for days, and after its start");
      const forced = ctx.agent ? proposalReason(store, parent, p.assignee, ctx.agent.id) : undefined;
      const proposed = Boolean(p.propose) || Boolean(forced);
      if (p.proposal_intent === "capture" && (p.assignee || p.status === "review" || start))
        throw badRequest("a capture has no assignee, review or start time");
      checkTransfer(ctx, {
        assignee: p.assignee,
        description: p.description,
        project_id: project,
        proposed,
        start_at: start ?? undefined,
      });
      // The task's conversation: the assignee answers there, or the super-agent until someone is assigned.
      const home = store.threads.get(HOME_THREAD_ID);
      const agent = p.assignee ?? home?.agent_ids[0] ?? SUPER_AGENT_ID;
      const sources = assets.prepare(p.attachments, ctx);
      // What a contact's chat leaves for the owner waits for them from its first write, never a moment as a plain task.
      const caller = ctx.agent && store.threads.get(ctx.agent.thread_id);
      const fromContact = Boolean(caller && !worksForOwner(store, caller) && person && !p.assignee && !proposed);
      const created = assets.write((attach) => {
        const thread = store.threads.create({ kind: "task", title: p.title, agent_ids: [agent], project_id: project });
        const task = store.tasks.create({
          title: p.title,
          description: p.description,
          project_id: project,
          assignee: p.assignee,
          hat,
          status: p.status ?? columnsOf(store)[0]?.id ?? "todo",
          parent_id: parent,
          due_at: due ?? undefined,
          remind_at: remind ?? undefined,
          start_at: start ?? undefined,
          active_until: until ?? undefined,
          goal: p.goal,
          plan: p.stages?.length ? planText(p.stages.map((step) => ({ step, state: "pending" }))) : undefined,
          asked: sourceWords(p.source_message, ctx),
          proposed,
          proposal_intent: proposed ? (p.proposal_intent ?? "work") : undefined,
          proposal_from: proposed ? outsideOf(ctx) : undefined,
          awaits_owner: fromContact,
          kind: p.kind,
          place: p.kind === "errand" ? errandPlace(p.place, p.title, p.description) : p.place,
          priority: p.priority,
          tags: tagsOf(p.tags),
          person_id: person,
          owed_by: p.owed_by,
          thread_id: thread.id,
          by: by(ctx),
          from: ctx.agent ? { thread: ctx.agent.thread_id, run: ctx.agent.run_id } : undefined,
        });
        attach(task, sources, ctx);
        if (fromContact) {
          manualTaskWait(store, task, true);
          noticeTaskWaiting(store, { ...task, awaits_owner: false }, true);
        }
        if (!proposed && task.assignee)
          startTaskWork(store, engine.admit, task, task.assignee, askerOf(ctx), { transfer: true });
        // Starting it already moved it.
        return store.tasks.get(task.id) ?? task;
      });
      if (proposed) {
        noticeTaskProposed(store, created);
        return store.tasks.shown(created);
      }
      if (created.status === "review") reviewRequested(store, engine.admit, created);
      return store.tasks.shown(created);
    },
    "tasks.update": (
      {
        task,
        attachments,
        person,
        due_at,
        remind_at,
        start_at,
        active_until,
        reviewer,
        project,
        parent,
        tags,
        why,
        save_proposal,
        propose,
        proposal_updated_at,
        model_choice,
        mode,
        ...c
      },
      ctx,
    ) => {
      const { changed, forced, requestReview } = assets.write((attach) => {
        const cur = writable(task, ctx);
        const { hat: named, ...worker } = workedBy(
          store,
          c.assignee,
          project === undefined ? cur.project_id : (project ?? undefined),
          ctx.wearer ?? ctx.agent?.id,
        );
        // The owner giving it to the agent alone takes the hat off; the agent taking it again keeps the one it has.
        const hat = named ?? (c.assignee && !ctx.agent ? null : undefined);
        // Its session would start over with the other one: there the agent changes hats itself.
        if (ctx.agent && named && cur.hat && named !== cur.hat && !cur.proposed)
          throw badRequest("assignee: this task has a hat already; change yours in its own chat with load_skill");
        Object.assign(c, worker);
        // The transactional read is authoritative, including retries with a different idempotency key.
        const ownerYes = Boolean(
          ctx.agent &&
            !ctx.client &&
            ctx.channel?.role !== "contact" &&
            !store.threads.context(ctx.agent.thread_id).client &&
            // Accepted already, a retry changes nothing below.
            (!cur.proposed || ownerAccepts(store, ctx.agent, cur, ctx.asked === "meant")),
        );
        const ownerDirect =
          ctx.actor === "human" &&
          !ctx.agent &&
          !ctx.client &&
          !ctx.flowEvent &&
          !ctx.extensionEvent &&
          (!ctx.channel || ctx.channel.role === "owner");
        if (c.proposed === false && !ownerDirect && !ownerYes)
          throw unauthorized(
            "only the owner accepts a proposed task: ask them, and accept it when they say yes to its card in this chat",
          );
        // A task's model and mode are the owner's own choice, never an agent's (DECISIONS.md#d-322).
        if ((model_choice !== undefined || mode !== undefined) && !ownerDirect)
          throw unauthorized("only the owner picks the model or the mode a task works in");
        for (const ref of [model_choice?.model, ...(model_choice?.fallbacks ?? [])]) {
          const problem = ref ? checkModel(ref) : undefined;
          if (problem) throw badRequest(problem);
        }
        const choice = (project: string | undefined) => ({
          ...(model_choice !== undefined ? { model_choice } : {}),
          ...(mode !== undefined ? { mode: mode && modeInProject(store, mode, project) } : {}),
        });
        // Accepted already: a retry changes nothing, but a model or mode sent with it is still the owner's to keep.
        if (c.proposed === false && !cur.proposed) {
          if (model_choice === undefined && mode === undefined)
            return { changed: cur, forced: undefined, requestReview: false };
          const kept = store.tasks.change(task, choice(cur.project_id), by(ctx)) as Task;
          return { changed: kept, forced: undefined, requestReview: false };
        }
        const accepting = c.proposed === false;
        if (accepting && cur.state !== "open") throw conflict("reopen the proposal before accepting it");
        // What the owner accepts is the proposal they read, not what a turn made of it since (DECISIONS.md#d-322).
        if (accepting && ownerDirect && proposal_updated_at === undefined)
          throw badRequest("proposal_updated_at: say which version of the proposal is accepted");
        if (proposal_updated_at !== undefined && (!accepting || proposal_updated_at !== cur.updated_at))
          throw conflict("the proposal changed; review it before accepting", { reason: "proposal_changed" });
        if (accepting && !ownerDirect && rewritesProposal(cur, { ...c, project_id: project, hat }))
          throw unauthorized("accepting starts the proposal as the owner read it: only fill in what it does not have");
        if (save_proposal && (!accepting || cur.proposal_intent || cur.assignee))
          throw badRequest(
            "save_proposal is only for accepting a legacy proposal without an assignee or recorded intent",
          );
        const capturing = accepting && (cur.proposal_intent === "capture" || save_proposal);
        if (c.awaits_owner !== undefined) c.awaits_owner = manualTaskWait(store, cur, c.awaits_owner);
        const sources = assets.prepare(attachments, ctx);
        checkColumn(store, c.status);
        // The owner, and their own agents, move a task anywhere they reach (null = global); other agents keep it.
        const scope = agentScope(ctx);
        if (project !== undefined && scope && !(scope.owner && reaches(store, scope, project ?? undefined)))
          throw unauthorized("an agent cannot move a task to another project");
        if (project && !store.projects.get(project)) throw notFound(`project ${project}`);
        const moving = project !== undefined && (project ?? undefined) !== cur.project_id;
        const target = moving ? (project ?? undefined) : cur.project_id;
        checkTaskParent(store, cur, parent, target, agentScope(ctx));
        const taskParent = parent === undefined ? cur.parent_id : (parent ?? undefined);
        // Hand-off depth counts parents, so an agent may regroup but never make a task shallower.
        if (ctx.agent && taskDepth(store, taskParent) < taskDepth(store, cur.parent_id))
          throw unauthorized("parent: an agent cannot move a task higher up; the owner can");
        checkAssignee(store, c.assignee, target, Boolean(ctx.agent));
        const until =
          active_until === undefined ? (accepting ? untilOnAccept(cur) : undefined) : endsWhen(active_until, ctx, cur);
        const end = until === undefined ? cur.active_until : until;
        if (end && start_at && (dueOf(start_at) ?? "") >= end)
          throw badRequest("start_at: before its last day (active_until)");
        if (until && ((c.kind ?? cur.kind) !== "task" || cur.state !== "open"))
          throw badRequest("active_until: for an open task an agent works for days");
        const checker = reviewerOf(reviewer, target);
        // Verified owner-started execution counts actual transfers, not the task's historical hierarchy.
        const assignment =
          ctx.agent && c.assignee && c.assignee !== cur.assignee && !cur.proposed
            ? assignmentProposalReason(store, cur, ctx.agent, c.assignee, c.status, { ...c, project_id: project })
            : undefined;
        const limit =
          ctx.agent && c.assignee && c.assignee !== cur.assignee && !cur.proposed
            ? assignment
              ? assignment.reason
              : proposalReason(store, taskParent, c.assignee, ctx.agent.id)
            : undefined;
        // Work that already began is not proposed again: its own hand-off rules hold it.
        const unbegun = !cur.proposed && !accepting && store.threads.byTask(cur.id).length === 0;
        // Something kept with nobody on it (an idea, a note, whatever was written about it since) is no work yet: an agent
        // starts it only when the owner asks for that; otherwise they get its card (DECISIONS.md#d-326).
        const takesUp = unbegun && !ownerDirect && Boolean(c.assignee) && !cur.assignee;
        const unasked = unbegun && (propose || (takesUp && !asksToStart(store, cur, c.assignee, ctx)));
        const forced = limit ?? (unasked ? "the owner did not ask for it" : undefined);
        // Its agent stays only if it can work there.
        const keeper = c.assignee !== undefined ? c.assignee : cur.assignee;
        const taskReviewer = checker === undefined ? cur.reviewer : checker;
        if ((accepting || checker !== undefined) && taskReviewer && taskReviewer === keeper)
          throw badRequest("reviewer: the agent doing it does not review its own work");
        const unassign =
          moving && keeper && !worksIn(store.projects, store.agents.get(keeper)?.project_id, target ?? undefined);
        if ((cur.proposed && cur.proposal_intent === "capture") || capturing) {
          const start = start_at === undefined ? cur.start_at : dueOf(start_at);
          if (keeper || (c.status ?? cur.status) === "review" || start || taskReviewer)
            throw badRequest("a capture has no assignee, review or start time");
        } else if (accepting) {
          if (!keeper || unassign || !store.agents.active(keeper))
            throw badRequest("choose a responsible agent before accepting this proposal");
          checkAssignee(store, keeper, target, Boolean(ctx.agent));
          if (!(c.description ?? cur.description).trim())
            throw badRequest("describe what needs to be done before accepting this proposal");
        }
        const completing =
          cur.state === "open" &&
          !cur.description.trim() &&
          Boolean(c.description?.trim()) &&
          store.threads.byTask(cur.id).length === 0;
        // A legacy/owner draft may be annotated without implicitly assigning or starting work. Moving it, giving
        // it a parent, assigning it or putting it in review with a checker keeps the subtask rules.
        const annotationOnly =
          !moving &&
          parent === undefined &&
          !cur.assignee &&
          c.assignee === undefined &&
          !((c.status ?? cur.status) === "review" && (checker === undefined ? cur.reviewer : checker));
        if ((moving || c.assignee !== undefined || c.description !== undefined) && !annotationOnly)
          requireSubtaskWork(ctx, taskParent, unassign ? null : keeper, c.description ?? cur.description);
        // Its start moved to now (or cleared) before its work began: it begins now.
        const unscheduled =
          start_at !== undefined &&
          Boolean(cur.start_at) &&
          !startsLater({ ...cur, start_at: dueOf(start_at) ?? undefined }) &&
          store.threads.byTask(cur.id).length === 0;
        // Accepting a card already in review starts its reviewer (below), not its assignee again.
        const acceptingReview = accepting && (c.status ?? cur.status) === "review";
        // An agent naming the task's own agent again while none of its chats for the task works has it go on; the
        // owner's edits send every field, so they never restart it (DECISIONS.md#d-210).
        const ownerReleased =
          ctx.actor === "human" &&
          !ctx.agent &&
          !ctx.client &&
          !ctx.channel &&
          cur.awaits_owner &&
          c.awaits_owner === false;
        const resuming =
          (ownerReleased || (Boolean(ctx.agent) && c.assignee !== undefined && c.assignee === cur.assignee)) &&
          Boolean(cur.assignee) &&
          cur.state === "open" &&
          !cur.proposed &&
          (c.status ?? cur.status) !== "review" &&
          !(c.awaits_owner ?? cur.awaits_owner) &&
          !store.threads.busy(store.threads.byTask(cur.id).flatMap((t) => store.threads.family(t.id)));
        const starting =
          !forced &&
          !capturing &&
          !unassign &&
          keeper &&
          !acceptingReview &&
          (keeper !== cur.assignee ||
            (hat !== undefined && hat !== (cur.hat ?? null)) ||
            completing ||
            unscheduled ||
            accepting ||
            resuming);
        if (starting) {
          refuseHandOn(ctx);
          checkTransfer(ctx, {
            ...cur,
            ...c,
            assignee: keeper,
            project_id: target,
            start_at: start_at === undefined ? cur.start_at : (dueOf(start_at) ?? undefined),
          });
        }
        attach(cur, sources, ctx);
        noticeTaskWaiting(store, cur, c.awaits_owner ?? cur.awaits_owner);
        if (moving) store.threads.moveTo(cur.thread_id, target);
        // Rewriting what the task asks passes on what the owner just said about it.
        if (c.title !== undefined || c.description !== undefined || c.goal !== undefined)
          store.tasks.heard(cur.id, ownerWords(ctx, cur.thread_id));
        // A step newly done, or a new agent on it, starts the progress guard's count over (DECISIONS.md#d-188).
        const done = (plan: string | null | undefined) =>
          planSteps(plan ?? "")?.filter((x) => x.state === "done").length ?? 0;
        if ((c.plan !== undefined && done(c.plan) > done(cur.plan)) || (c.assignee && c.assignee !== cur.assignee))
          store.threads.mergeContext(cur.thread_id, { progress_at: new Date().toISOString() });
        const begun = c.plan !== undefined && c.status === undefined && startsDoing(store, cur, ctx);
        // Who does it, where and what it asks: the fields a held start reads, and its title and goal.
        const rescoped =
          Boolean(ctx.agent) &&
          ([...RESCOPING, "title", "goal"] as const).some((k) =>
            k === "project_id"
              ? moving
              : k === "assignee"
                ? ((unassign ? null : keeper) ?? null) !== (cur.assignee ?? null)
                : c[k] !== undefined && c[k] !== cur[k],
          );
        const updated = store.tasks.change(
          task,
          {
            ...c,
            ...(hat !== undefined ? { hat } : {}),
            ...(begun ? { status: "doing" } : {}),
            ...(c.assignee && c.assignee !== cur.assignee ? { status: c.status ?? cur.status } : {}),
            ...(forced
              ? { proposed: true, proposal_intent: "work" as const, proposal_from: outsideOf(ctx) ?? null }
              : {}),
            // A proposal says what outside content any turn that wrote it had read, not only the first.
            ...(cur.proposed && !accepting && !ownerDirect
              ? { proposal_from: strongestFrom(cur.proposal_from, outsideOf(ctx)) ?? null }
              : {}),
            ...(accepting ? { proposal_intent: capturing ? "capture" : "work" } : {}),
            ...(moving ? { project_id: target ?? null } : {}),
            ...(parent !== undefined ? { parent_id: parent } : {}),
            ...(unassign ? { assignee: null } : {}),
            ...(tags !== undefined ? { tags: tagsOf(tags) ?? [] } : {}),
            ...(person !== undefined ? { person_id: person === null ? null : personOf(store, person) } : {}),
            // Someone on the other side makes it a commitment, unless a kind was given.
            ...(person && !c.kind ? { kind: "commitment" as const } : {}),
            ...(due_at !== undefined ? { due_at: dueOf(due_at) } : {}),
            ...(remind_at !== undefined ? { remind_at: dueOf(remind_at) } : {}),
            ...(start_at !== undefined ? { start_at: dueOf(start_at) } : {}),
            ...(until !== undefined ? { active_until: until, look_at: lookBefore(cur, until) } : {}),
            ...(checker !== undefined ? { reviewer: checker } : {}),
            ...choice(target),
            ...(rescoped && looserThanOwn(cur, unassign ? null : keeper) ? { mode: null } : {}),
          },
          by(ctx),
          why,
          ctx.agent
            ? {
                thread: ctx.agent.thread_id,
                run: ctx.agent.run_id,
                call: ctx.agent.call_id,
                contact_update: contactUpdateOf(store, cur, ctx.agent, c),
                ...(!forced && assignment?.verified && assignment.review ? { review: assignment.review } : {}),
              }
            : undefined,
        ) as Task;
        const released = updated.awaits_owner ? 0 : engine.releaseTaskInputs(updated.id);
        // The owner changing the task, or its wait ending, lets the turns it held run (engine/task-freeze.ts).
        engine.thawTask(updated.id, !ctx.agent || accepting);
        if (updated.assignee && starting && !released)
          startTaskWork(store, engine.admit, updated, updated.assignee, accepting ? { kind: "owner" } : askerOf(ctx), {
            transfer: true,
            bare: ownerDirect && !cur.proposed && !cur.assignee && unbegun,
          });
        return {
          // Starting it already moved it.
          changed: store.tasks.get(updated.id) ?? updated,
          forced,
          requestReview:
            !capturing &&
            updated.state === "open" &&
            updated.status === "review" &&
            !answering(ctx) &&
            !(starting && assignment?.verified && assignment.review) &&
            (accepting || cur.status !== "review" || (checker !== undefined && checker !== (cur.reviewer ?? null))),
        };
      });
      if (forced) noticeTaskProposed(store, changed);
      if (requestReview) reviewRequested(store, engine.admit, changed);
      settleTaskOffers(store, changed);
      return store.tasks.shown(changed);
    },
    "tasks.close": ({ task, state, note, rework }, ctx) => {
      const cur = writable(task, ctx);
      if (rework) {
        if (state !== "open") throw badRequest("rework requires state:open");
        refuseHandOn(ctx);
        checkAssignee(store, cur.assignee, cur.project_id);
        const reworked = reworkTask(store, engine.admit, cur, note, askerOf(ctx));
        return ctx.agent && looserThanOwn(reworked, reworked.assignee)
          ? (store.tasks.change(task, { mode: null }, by(ctx)) as Task)
          : reworked;
      }
      // Done by its agent: the step it was on is done too, so no plan call of its own precedes the close.
      const steps =
        state === "done" && ctx.agent && ctx.agent.id === cur.assignee ? planSteps(cur.plan ?? "") : undefined;
      const finished = steps?.some((x) => x.state === "doing")
        ? steps.map((x) => `- [${x.state === "pending" ? " " : "x"}] ${x.step}`).join("\n")
        : undefined;
      const t = store.tasks.change(
        task,
        {
          state,
          ...(state !== "open" ? { awaits_owner: false } : {}),
          ...(finished ? { plan: finished } : {}),
          ...(ctx.agent && state === "open" && cur.state !== "open" && looserThanOwn(cur, cur.assignee)
            ? { mode: null }
            : {}),
        },
        by(ctx),
        note,
        ctx.agent ? { thread: ctx.agent.thread_id, run: ctx.agent.run_id } : undefined,
      ) as Task;
      engine.thawTask(t.id, !ctx.agent);
      settleTaskOffers(store, t);
      // The owner opens it again to have it worked on: its agent goes on (DECISIONS.md#d-355).
      if (
        state === "open" &&
        cur.state !== "open" &&
        ctx.actor === "human" &&
        !ctx.agent &&
        !ctx.client &&
        !t.proposed
      ) {
        if (t.assignee) takeUp(store, engine, toWork(store, t, "owner"), { kind: "owner" }, "reopened");
        return store.tasks.shown(store.tasks.get(t.id) ?? t);
      }
      return reported(t, ctx);
    },
    "tasks.settle": ({ task, outcome, due_at, note }, ctx) => {
      const t = writable(task, ctx);
      checkSettle(t, outcome, due_at);
      if (outcome === "renegotiated")
        return store.tasks.shown(store.tasks.renegotiate(task, dueOf(due_at) ?? "", by(ctx), note) as Task);
      const closed = store.tasks.change(
        task,
        { state: outcome === "kept" ? "done" : "dropped", outcome, awaits_owner: false },
        by(ctx),
        note,
        ctx.agent ? { thread: ctx.agent.thread_id, run: ctx.agent.run_id } : undefined,
      ) as Task;
      engine.thawTask(closed.id, !ctx.agent);
      settleTaskOffers(store, closed);
      return reported(closed, ctx);
    },
    "tasks.comment": ({ task }, ctx) => {
      visible(task, ctx);
      throw badRequest(
        "task comments are read-only; continue in the task's primary session. Agents use ask_owner for a question, delegate for help, and task_close for the result",
      );
    },
    "tasks.tidy": ({ task }, ctx) => {
      visible(task, ctx);
      throw badRequest("task history is read-only and cannot be rewritten");
    },
  } satisfies Partial<Handlers>;
}
