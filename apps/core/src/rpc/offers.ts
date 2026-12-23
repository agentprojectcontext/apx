// The owner's answer on a card that asks before work apart from Home (DECISIONS.md#d-322): New session or New task
// starts it with the agent's brief and no model turn; Do it here leaves it to the chat.
import { DEFAULT_AUTONOMY, type WorkOffer } from "@apx/protocol";
import { ownerIdentity } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import { previewOf, strictestWrite, writeOfMode } from "../domain/threads.ts";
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
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import type { InternalCall } from "./internal.ts";
import type { Handlers } from "./router.ts";
import { briefOrigin, ownersThread } from "./threads.ts";

type Answer = { part: WorkOffer; thread?: string; say?: string };

export function offerHandlers(store: Store, admit: AdmitFn, call: InternalCall) {
  /** The session the card offered, opened now with what holds now: the project's mode, the agent, no move under way. */
  function startSession(offer: OfferAt): WorkOffer {
    const p = offer.part;
    const project = p.project_id ? store.projects.get(p.project_id) : undefined;
    if (p.project_id && !project) throw notFound(`project ${p.project_id}`);
    if (project && store.projectProtection.list().some((m) => m.project === project.id))
      throw conflict(`${project.name} is being moved: start it once the move is done`, { reason: "project_moving" });
    const agent = store.agents.get(p.agent_id ?? "");
    if (!agent || !store.agents.active(agent.id))
      throw conflict("the agent that would do this is no longer active", { reason: "agent_inactive" });
    const author = offer.message.author;
    const from = author.kind === "agent" ? store.agents.get(author.id) : undefined;
    if (!from) throw notFound("the agent that offered it");
    // Never more write than offered, nor than the project allows today.
    const ceiling = project ? writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY) : undefined;
    const write = ceiling && p.write ? strictestWrite(p.write, ceiling) : ceiling;
    const brief = p.brief?.trim() || p.title;
    return store.tx(() => {
      const thread = ownersThread(store, {
        kind: project ? "code" : "loose",
        agent,
        title: p.title,
        project_id: project?.id,
        cwd: project ? p.cwd : undefined,
        write,
        engine: p.engine,
        model: p.model,
        opener: offer.message.thread_id,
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
      return setOffer(store, offer, { state: "started", thread_id: thread.id });
    });
  }

  /** The proposed task the card offered, accepted as the board's Accept does (DECISIONS.md#d-319). */
  async function startTask(
    offer: OfferAt,
    a: { assignee?: string | undefined; description?: string | undefined },
  ): Promise<WorkOffer> {
    const offered = store.tasks.get(offer.part.task_id ?? "");
    if (!offered) throw notFound(`task ${offer.part.task_id}`);
    // Changed since the card asked: it shows the task as it is now, and the owner answers that one.
    if (offer.part.task_updated_at !== offered.updated_at) {
      setOffer(store, offer, taskOffered(offered));
      throw conflict("this task changed since it was offered: read it again", { reason: "proposal_changed" });
    }
    const who = a.assignee ?? offer.part.agent_id;
    if (!who) throw badRequest("choose who does this task", { reason: "needs_assignee" });
    const task = await call(
      "tasks.update",
      {
        task: offered.id,
        proposed: false,
        proposal_updated_at: offered.updated_at,
        ...(a.assignee ? { assignee: a.assignee } : {}),
        ...(a.description && !offered.description.trim() ? { description: a.description } : {}),
      },
      { actor: "human" },
    );
    return setOffer(store, offer, { state: "started", thread_id: task.thread_id });
  }

  const answered = (part: WorkOffer) => ({ part, ...(part.thread_id ? { thread: part.thread_id } : {}) });
  const answering = new Map<string, Promise<Answer>>();

  async function answer(a: {
    thread: string;
    message: string;
    offer: string;
    choice: "start" | "here";
    remember?: true | undefined;
    assignee?: string | undefined;
    description?: string | undefined;
  }): Promise<Answer> {
    const found = offerAt(store, a.message, a.offer);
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
    let result: Answer;
    if (a.choice === "here") {
      if (found.part.kind === "task" && found.part.task_id)
        await call(
          "tasks.close",
          { task: found.part.task_id, state: "dropped", note: "The owner chose to do it in the chat." },
          { actor: "human" },
        );
      const part = setOffer(store, found, { state: "here" });
      const say = doItHere(part.title, ownerIdentity(store).language);
      // The turn those words start, and only it, brings the card's project in (DECISIONS.md#d-322).
      store.threads.mergeContext(a.thread, {
        project_focus: part.project_id ? { project: part.project_id, text: say } : undefined,
      });
      result = { part, say };
    } else {
      const part = found.part.kind === "session" ? startSession(found) : await startTask(found, a);
      result = answered(part);
    }
    // Kept only once the answer took effect.
    if (a.remember) saveWorkOfferPrefs(store, { [found.part.kind]: a.choice });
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
