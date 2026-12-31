// The owner's answer on a card that asks before work apart from Home (DECISIONS.md#d-322): New session or New task
// starts it with the agent's brief and no model turn; Do it here leaves it to the chat.
import { DEFAULT_AUTONOMY, type Params, type WorkOffer } from "@apx/protocol";
import { ownerIdentity } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import { modeInProject } from "../domain/task-session.ts";
import { checkAssignee, columnsOf, dueOf } from "../domain/tasks.ts";
import { modeWithin, previewOf, strictestWrite, writeOfMode } from "../domain/threads.ts";
import {
  doItHere,
  type OfferAt,
  offerAt,
  saveWorkOfferPrefs,
  setOffer,
  taskOffered,
  workOfferPrefs,
} from "../domain/work-offers.ts";
import type { AdmitFn } from "../engine/engine.ts";
import { hatsFor, wearNamed, workedBy } from "../engine/hats.ts";
import { startTaskWork } from "../engine/task-work.ts";
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import type { InternalCall } from "./internal.ts";
import type { Handlers } from "./router.ts";
import { briefOrigin, ownersThread } from "./threads.ts";

type Answer = { part: WorkOffer; thread?: string; say?: string };

type Request = Params<"offers.answer">;

// A task part can occur in several source chats. Bind the answer to the stored part, not just a client-supplied id.
function proposalAt(store: Store, a: Request): OfferAt | undefined {
  const message = store.messages.get(a.message);
  if (message?.author.kind !== "agent" || !a.proposal_updated_at) return;
  const index = message.parts.findIndex((p) => p.type === "task" && p.task_id === a.offer);
  const task = index >= 0 ? store.tasks.get(a.offer) : undefined;
  if (!task) return;
  return { message, index, part: { type: "work_offer", offer_id: task.id, state: "offered", ...taskOffered(task) } };
}

export function offerHandlers(
  store: Store,
  admit: AdmitFn,
  call: InternalCall,
  checkModel: (ref: string) => string | undefined = () => undefined,
) {
  /** The session the card offered, opened now with what holds now: the project's mode, the agent, no move under way. */
  function startSession(offer: OfferAt, a: Request): WorkOffer {
    const old = offer.part;
    const project_id = a.project === undefined ? old.project_id : (a.project ?? undefined);
    const agent_id = a.assignee ?? old.agent_id;
    const changed = old.project_id !== project_id || old.agent_id !== agent_id;
    const hat = a.hat === undefined ? (changed ? undefined : old.hat) : (a.hat ?? undefined);
    const p = { ...old, agent_id, project_id, hat };
    for (const ref of [a.model_choice?.model, ...(a.model_choice?.fallbacks ?? [])]) {
      const problem = ref && checkModel(ref);
      if (problem) throw badRequest(problem);
    }
    const project = p.project_id ? store.projects.get(p.project_id) : undefined;
    if (p.project_id && !project) throw notFound(`project ${p.project_id}`);
    if (project && store.projectProtection.list().some((m) => m.project === project.id))
      throw conflict(`${project.name} is being moved: start it once the move is done`, { reason: "project_moving" });
    const agent = store.agents.get(p.agent_id ?? "");
    if (!agent || !store.agents.active(agent.id))
      throw conflict("the agent that would do this is no longer active", { reason: "agent_inactive" });
    checkAssignee(store, agent.id, project?.id);
    const author = offer.message.author;
    const from = author.kind === "agent" ? store.agents.get(author.id) : undefined;
    if (!from) throw notFound("the agent that offered it");
    // Never more write than offered, nor than the project allows today.
    const ceiling = project ? writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY) : undefined;
    const write = ceiling && p.write ? strictestWrite(p.write, ceiling) : ceiling;
    const brief = p.brief?.trim() || p.title;
    // Work with a date belongs on the board. Accept and settle the single card in the same transaction.
    if (a.start_at || a.due_at) {
      const start = dueOf(a.start_at),
        due = dueOf(a.due_at);
      if (start && due && due < start) throw badRequest("due date before start", { reason: "date_order" });
      if (
        hat &&
        (!hatsFor(store, agent).some((h) => h.id === hat) ||
          workedBy(store, hat, project_id, agent.id).assignee !== agent.id)
      )
        throw badRequest("choose a hat available to this agent");
      const model =
        a.model_choice === undefined && !changed && p.engine
          ? { model: p.model ?? p.engine, router: false }
          : a.model_choice;
      if (model?.model) {
        const problem = checkModel(model.model);
        if (problem) throw badRequest(problem);
      }
      const mode = p.write
        ? modeWithin(a.mode ?? agent.autonomy ?? project?.autonomy ?? DEFAULT_AUTONOMY, p.write)
        : a.mode;
      return store.tx(() => {
        const thread = store.threads.create({ kind: "task", title: p.title, agent_ids: [agent.id], project_id });
        const created = store.tasks.create({
          title: p.title,
          description: brief,
          project_id,
          assignee: agent.id,
          hat,
          status: columnsOf(store)[0]?.id ?? "todo",
          start_at: start ?? undefined,
          due_at: due ?? undefined,
          thread_id: thread.id,
          by: from.id,
          proposed: true,
          proposal_from: p.untrusted ? "app" : undefined,
          ...(offer.message.run_id ? { from: { thread: offer.message.thread_id, run: offer.message.run_id } } : {}),
        });
        const task = store.tasks.change(
          created.id,
          {
            proposed: false,
            ...(model ? { model_choice: model } : {}),
            ...(mode ? { mode: modeInProject(store, mode, project_id) } : {}),
          },
          "owner",
        );
        if (!task) throw notFound(`task ${created.id}`);
        startTaskWork(store, admit, task, agent.id, { kind: "owner" }, { transfer: true });
        return setOffer(store, offer, {
          ...taskOffered(store.tasks.get(task.id) ?? task),
          state: "started",
          thread_id: thread.id,
          hat,
        });
      });
    }
    return store.tx(() => {
      const thread = ownersThread(store, {
        kind: project ? "code" : "loose",
        agent,
        title: p.title,
        project_id: project?.id,
        cwd: project && old.project_id === project.id ? p.cwd : undefined,
        write,
        engine: changed || a.model_choice !== undefined ? undefined : p.engine,
        model: changed || a.model_choice !== undefined ? undefined : p.model,
        opener: offer.message.thread_id,
      });
      if (hat) {
        if (!hatsFor(store, agent, thread).some((h) => h.id === hat))
          throw badRequest("choose a hat available to this agent");
        wearNamed(store, thread, hat);
      }
      store.threads.mergeContext(thread.id, {
        ...(a.model_choice ? { model_choice: a.model_choice } : {}),
        ...(a.mode ? { session_mode: { agent: agent.id, mode: a.mode } } : {}),
      });
      // The agent's brief, as its words to the session: team content, or untrusted when its turn read outside content.
      const origin = briefOrigin(from, offer.message.thread_id, offer.message.run_id ?? "", {
        session: true,
        outside: p.untrusted,
      });
      store.messages.add({
        thread_id: thread.id,
        author: { kind: "agent", id: from.id },
        parts: [{ type: "text", text: brief }],
      });
      store.threads.patch(thread.id, { preview: previewOf(brief) });
      admit({ thread_id: thread.id, agent_id: agent.id, trigger: "a2a", origin, text: brief });
      return setOffer(store, offer, { state: "started", thread_id: thread.id, project_id, agent_id, hat });
    });
  }

  /** The proposed task the card offered, accepted as the board's Accept does (DECISIONS.md#d-319). */
  async function startTask(offer: OfferAt, a: Request): Promise<WorkOffer> {
    const offered = store.tasks.get(offer.part.task_id ?? "");
    if (!offered) throw notFound(`task ${offer.part.task_id}`);
    const who = a.assignee ?? offer.part.agent_id;
    if (!who && offered.proposal_intent !== "capture")
      throw badRequest("choose who does this task", { reason: "needs_assignee" });
    const project = a.project === undefined ? offered.project_id : (a.project ?? undefined);
    const same = who === offered.assignee && project === offered.project_id;
    const hat = a.hat === undefined ? (same ? offered.hat : undefined) : a.hat;
    if (hat) {
      const agent = who && store.agents.get(who);
      const worker = workedBy(store, hat, project, who);
      if (!agent || worker.assignee !== who || worker.hat !== hat || !hatsFor(store, agent).some((h) => h.id === hat))
        throw badRequest("choose a hat available to this agent");
    }
    const assignee = hat ?? (a.hat === null || !same ? who : undefined);
    const task = await call(
      "tasks.update",
      {
        task: offered.id,
        proposed: false,
        project: a.project,
        model_choice: a.model_choice,
        mode: a.mode,
        start_at: a.start_at,
        due_at: a.due_at,
        proposal_updated_at: offered.updated_at,
        ...(assignee ? { assignee } : {}),
        ...(a.description && !offered.description.trim() ? { description: a.description } : {}),
      },
      { actor: "human", wearer: who },
    );
    const done = { ...taskOffered(task), state: "started" as const, thread_id: task.thread_id };
    return offer.message.parts[offer.index]?.type === "task"
      ? { ...offer.part, ...done }
      : setOffer(store, offer, done);
  }

  const answered = (part: WorkOffer) => ({ part, ...(part.thread_id ? { thread: part.thread_id } : {}) });
  const answering = new Map<string, Promise<Answer>>();

  async function answer(a: Request): Promise<Answer> {
    const found = offerAt(store, a.message, a.offer) ?? proposalAt(store, a);
    if (!found || found.message.thread_id !== a.thread) throw notFound(`card ${a.offer}`);
    // Answered already (another device, a retry, the board): as it is now.
    if (found.part.state !== "offered") return answered(found.part);
    // A task's proposal decided on the board meanwhile: the card follows it.
    const task = found.part.task_id ? store.tasks.get(found.part.task_id) : undefined;
    if (found.part.kind === "task" && task?.state === "open" && !task.proposed)
      return answered(setOffer(store, found, { state: "started", thread_id: task.thread_id }));
    if (found.part.kind === "task" && task?.state !== "open") {
      setOffer(store, found, { state: "closed" });
      throw conflict("this task was already closed", { reason: "task_closed" });
    }
    if (
      task &&
      (task.updated_at !== found.part.task_updated_at ||
        (a.proposal_updated_at && task.updated_at !== a.proposal_updated_at))
    ) {
      if (found.message.parts[found.index]?.type === "work_offer") setOffer(store, found, taskOffered(task));
      throw conflict("this task changed since it was offered: read it again", { reason: "proposal_changed" });
    }
    let result: Answer;
    if (a.choice !== "start") {
      const project = a.project === undefined ? found.part.project_id : (a.project ?? undefined);
      const say = doItHere(found.part.title, ownerIdentity(store).language);
      if (a.choice === "here") {
        if (project && !store.projects.get(project)) throw notFound(`project ${project}`);
        store.threads.mergeContext(a.thread, { project_focus: project ? { project, text: say } : undefined });
        if (a.deliver) {
          try {
            await call(
              "threads.send",
              { thread: a.thread, text: say, mode: "queue" },
              { actor: "human" },
              `offer-here:${a.offer}`,
            );
          } catch (error) {
            store.threads.mergeContext(a.thread, { project_focus: undefined });
            throw error;
          }
        }
      }
      if (found.part.kind === "task" && found.part.task_id)
        await call(
          "tasks.close",
          {
            task: found.part.task_id,
            state: "dropped",
            ...(a.choice === "here" ? { note: "The owner chose to do it in the chat." } : {}),
          },
          { actor: "human" },
        );
      const part = setOffer(store, found, { state: a.choice === "here" ? "here" : "closed" });
      if (a.choice === "discard") return { part };
      result = a.deliver ? { part } : { part, say };
    } else {
      const part = found.part.kind === "session" ? startSession(found, a) : await startTask(found, a);
      result = answered(part);
    }
    // Kept only once the answer took effect.
    if (a.preference || a.remember) saveWorkOfferPrefs(store, { [found.part.kind]: a.preference ?? a.choice });
    return result;
  }

  return {
    "offers.prefs": () => workOfferPrefs(store),
    "offers.set_prefs": (change) => saveWorkOfferPrefs(store, change),
    "offers.answer": async (params, ctx: CallContext) => {
      // The owner's own hand: never an agent's tool, an outside app or a contact.
      if (ctx.agent || ctx.client || (ctx.channel && ctx.channel.role !== "owner"))
        throw unauthorized("only the owner answers this card");
      // Two devices answering one card: the second gets the first's outcome, never a second start.
      const running = answering.get(params.offer);
      if (running) return running;
      const done = answer(params).finally(() => answering.delete(params.offer));
      answering.set(params.offer, done);
      return done;
    },
  } satisfies Partial<Handlers>;
}
