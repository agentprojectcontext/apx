import path from "node:path";
import type { Author, Thread } from "@apx/protocol";
import { takesWords } from "@apx/protocol/task-talk";
import type { AgentRecord } from "../domain/agents.ts";
import { ownerActsOn } from "../domain/channels.ts";
import { canReadChat, canReadOwnScope } from "../domain/chat-access.ts";
import { mailDisplayPage, mailMessagePage } from "../domain/mail-display.ts";
import { ownerAgentOf, worksForOwner } from "../domain/owner-work.ts";
import { ownerAcceptsSession } from "../domain/owner-yes.ts";
import { OWNER_ID } from "../domain/persons.ts";
import { engineOf } from "../domain/refs.ts";
import { type Attachment, type Origin, publicRun, TERMINAL } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { ownerOrderHere } from "../domain/task-asked.ts";
import { ownerTalksTo } from "../domain/task-input-wait.ts";
import { toWork } from "../domain/task-session.ts";
import { boardScope, visibleTask } from "../domain/tasks.ts";
import { trimMessage } from "../domain/trim-parts.ts";
import type { Aside } from "../engine/aside.ts";
import { agentTripped, tree, tripped } from "../engine/breaker.ts";
import type { Engine } from "../engine/engine.ts";
import { goOn } from "../engine/go-on.ts";
import { createGroup, type Groups } from "../engine/group.ts";
import { checkWorker, HAT_RECORD, isHatRecord, wearNamed, workerFor } from "../engine/hats.ts";
import { MAX_ACTIVE_DELEGATIONS } from "../engine/limits.ts";
import { relayOwnerWords } from "../engine/owner-relay.ts";
import { answersOwner } from "../engine/task-inbox.ts";
import { sessionFor, startHeld } from "../engine/task-work.ts";
import type { Upkeep } from "../engine/upkeep.ts";
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import { engineLabel } from "../harness/labels.ts";
import { insideReal } from "../paths.ts";
import { folderInProject } from "../tools/folders.ts";
import type { CallContext } from "./context.ts";
import { checkExtensionReceipt } from "./extension-event-admission.ts";
import { reactionHandlers } from "./owner-reactions.ts";
import { attachedFiles, postWords } from "./post-words.ts";
import { sendProjectFollowup } from "./project-followup.ts";
import { fitsAnswer, questionOf } from "./question-answer.ts";

/** Said to the owner who writes in a task's chat that no longer goes on (DECISIONS.md#d-355). */
const TASK_WORK =
  "This is an earlier part of a task's work: it is here to look at. Write in the chat of who works the task now.";

type SendMode = "queue" | "interrupt" | "steer" | "send";
type ChannelSender = NonNullable<CallContext["channel"]>;
type CreateParams = Parameters<Handlers["threads.create"]>[0];

import { NO_ENGINE_SERVING } from "../engine/serving.ts";
import type { Handlers } from "./router.ts";

/**
 * A code thread's folder: inside its project's folder on disk, symlinks resolved, so the agent cannot be pointed
 * outside the project.
 */
export function codeFolder(store: Store, projectId: string | undefined, cwd: string | undefined): string {
  try {
    return folderInProject(store, projectId, cwd);
  } catch (err) {
    const why = (err as Error).message;
    throw badRequest(why.startsWith("needs") ? `a code thread ${why}` : why);
  }
}

function checkSessionBudget(store: Store, caller: string, agent: { id: string; name: string }): void {
  const paused = tripped(store, caller) ?? agentTripped(store, caller, agent.id, agent.name);
  if (paused) throw conflict(paused);
}

/** A new chat or code thread. An outside app gets a plain chat, named after it, that only it can use. */
function createThread(
  store: Store,
  { kind, agent_id, title, project_id, cwd, write, engine, model, for_owner }: CreateParams,
  ctx: CallContext,
) {
  const named = store.agents.get(agent_id);
  // A chat with a hat is one with its project's agent, with that hat on. An outside app asked for that agent, never for
  // the one that wears it: it goes on with that one.
  const homeHats = (kind === "loose" || kind === "agent") && (!ctx.agent || !!for_owner);
  const worker = ctx.client ? { agent: agent_id } : workerFor(store, agent_id, project_id, homeHats);
  checkWorker(store, worker);
  const agent = store.agents.get(worker.agent);
  if (!named || !agent) throw notFound(`agent ${agent_id}`);
  const pid = project_id ?? named.project_id;
  const opened = (t: Thread): Thread => {
    if (!worker.hat) return t;
    wearNamed(store, t, worker.hat);
    return store.threads.get(t.id) ?? t;
  };
  if (ctx.client) {
    const own = ctx.client.id;
    return store.tx(() => {
      const t = store.threads.create({
        kind: "loose",
        title: `${ctx.client?.name}: ${title ?? agent.name}`.slice(0, 120),
        agent_ids: [agent.id],
        project_id: pid,
      });
      store.threads.mergeContext(t.id, { client: own });
      return t;
    });
  }
  if (agent.serving && kind === "code") throw badRequest(NO_ENGINE_SERVING);
  if (engine && kind !== "code") throw badRequest("an engine session is a code thread: it works in a folder");
  if (model && (!engine || engineOf(model) !== engine))
    throw badRequest("a session's model must belong to its external engine");
  const caller = (engine || for_owner) && ctx.agent ? store.threads.get(ctx.agent.thread_id) : undefined;
  if (caller) checkSessionBudget(store, caller.id, agent);
  // A session the owner asked for is theirs: no parent, the project's folder and write (DECISIONS.md#d-311).
  const owners = Boolean(for_owner && caller && ctx.agent);
  if (owners && !ownerAskedFor(store, ctx, { title: title ?? "", agent_id: agent.id, hat: worker.hat, project_id }))
    throw unauthorized("only the owner's own request opens a session of theirs");
  if (owners && caller)
    return store.tx(() => {
      const t = ownersThread(store, {
        kind,
        agent,
        title,
        project_id: pid,
        cwd,
        write,
        engine,
        model,
        opener: caller.id,
      });
      linkFlow(store, ctx, t.id);
      return opened(t);
    });
  const folder = kind === "code" ? codeFolder(store, pid, cwd ?? caller?.cwd) : undefined;
  if (caller?.cwd && folder && !insideReal(caller.cwd, folder))
    throw unauthorized("an external session must stay inside its caller's folder");
  return store.tx(() => {
    const t = store.threads.create({
      kind,
      title:
        title ??
        (folder ? `${engine ? engineLabel(store, engine) : agent.name} · ${path.basename(folder)}` : agent.name),
      agent_ids: [agent.id],
      project_id: pid,
      ...(folder ? { cwd: folder, write: write ?? "ask" } : {}),
      ...(engine ? { engine } : {}),
      // Keep the caller's permissions and spend limits on every turn of a tool-started session.
      ...(caller ? { parent_id: caller.id } : {}),
    });
    linkFlow(store, ctx, t.id);
    // The engine is the session: it always runs it, never the router.
    if (engine) store.threads.mergeContext(t.id, { model_choice: { model: model ?? engine, router: false } });
    return opened(engine ? (store.threads.get(t.id) ?? t) : t);
  });
}

function linkFlow(store: Store, ctx: CallContext, thread: string): void {
  if (ctx.flowEvent?.graph) store.flowGraphRuns.linkThread({ ...ctx.flowEvent, ...ctx.flowEvent.graph }, thread);
  else if (ctx.flowEvent) store.flows.setThread(ctx.flowEvent.flow, ctx.flowEvent.event, thread);
}

/** An agent's first words to a chat it opened: who, from which turn of which chat; the owner's session is marked. */
export const briefOrigin = (
  from: { id: string; name: string },
  thread_id: string,
  run_id: string,
  o: { session: boolean; outside?: boolean | undefined },
): Origin => ({
  kind: "agent",
  id: from.id,
  name: from.name,
  thread_id,
  run_id,
  ...(o.session ? { owner_session: true as const } : {}),
  ...(o.outside ? { outside: true as const } : {}),
});

/**
 * A session of the owner's, opened from the chat `opener`: no parent, the project's folder (never the opener's) and the
 * write given, the owner writing in it (DECISIONS.md#d-311). An agent's start_session, the owner's answer on a card and
 * sessions.promote open it here; `folder` is one already checked when the delegated session it comes from opened.
 */
export function ownersThread(
  store: Store,
  p: {
    kind: CreateParams["kind"];
    agent: { id: string; name: string };
    title?: string | undefined;
    project_id?: string | undefined;
    cwd?: string | undefined;
    write?: CreateParams["write"];
    engine?: string | undefined;
    model?: string | undefined;
    opener?: string | undefined;
    folder?: string | undefined;
  },
): Thread {
  const folder = p.kind === "code" ? (p.folder ?? codeFolder(store, p.project_id, p.cwd)) : undefined;
  return store.tx(() => {
    const t = store.threads.create({
      kind: p.kind,
      title:
        p.title ??
        (folder
          ? `${p.engine ? engineLabel(store, p.engine) : p.agent.name} · ${path.basename(folder)}`
          : p.agent.name),
      agent_ids: [p.agent.id],
      project_id: p.project_id,
      ...(folder ? { cwd: folder, write: p.write ?? "ask" } : {}),
      ...(p.engine ? { engine: p.engine } : {}),
    });
    if (p.opener) store.threads.mergeContext(t.id, { opened_for_owner: p.opener });
    if (p.engine) store.threads.mergeContext(t.id, { model_choice: { model: p.model ?? p.engine, router: false } });
    return store.threads.get(t.id) ?? t;
  });
}

/**
 * The calling agent works for the owner, and their own words in this chat started its turn or the one it goes on with
 * (`ownerOrderHere`: never the work APX starts on a task), or say yes in it to the open card for this very session.
 */
function ownerAskedFor(store: Store, ctx: CallContext, session: Parameters<typeof ownerAcceptsSession>[2]): boolean {
  if (!ctx.agent || ctx.client || ctx.channel) return false;
  const thread = store.threads.get(ctx.agent.thread_id);
  if (!thread || !store.runs.get(ctx.agent.run_id) || !worksForOwner(store, thread)) return false;
  return ownerOrderHere(store, ctx.agent.run_id) || ownerAcceptsSession(store, ctx.agent, session);
}

export function threadHandlers(
  store: Store,
  engine: Engine,
  upkeep: Pick<Upkeep, "compact">,
  aside: Pick<Aside, "ask">,
  groups?: Pick<Groups, "is" | "send" | "stop" | "settings" | "configure">,
  checkModel?: (ref: string) => string | undefined,
) {
  const threadAgent = (threadId: string) => {
    const thread = store.threads.get(threadId);
    if (!thread) throw notFound(`thread ${threadId}`);
    const agent = store.agents.get(thread.agent_ids[0] ?? "");
    if (!agent) throw notFound(`agent of thread ${threadId}`);
    return { thread, agent };
  };

  /** The owner's agents working for the owner read the owner's chats anywhere; any other caller keeps its own scope. */
  function chatReader(ctx: CallContext): (agent: AgentRecord, thread: Thread) => boolean {
    const wide = Boolean(ownerAgentOf(store, ctx));
    return (agent, thread) => (wide ? canReadChat : canReadOwnScope)(store, agent, thread);
  }

  /** An outside app reads and writes only in the chats it started. */
  function ownClientThread(threadId: string, ctx: CallContext): void {
    if (ctx.client && store.threads.context(threadId).client !== ctx.client.id)
      throw unauthorized(`${ctx.client.name} can only use the chats it started`);
  }

  /** A chat this caller may read; else not found, whether it exists or not. */
  function readable(threadId: string, ctx: CallContext): Thread {
    const t = store.threads.get(threadId);
    if (!t) throw notFound(`thread ${threadId}`);
    ownClientThread(threadId, ctx);
    if (ctx.agent) {
      const agent = store.agents.get(ctx.agent.id);
      if (!agent || !chatReader(ctx)(agent, t)) throw notFound(`thread ${threadId}`);
    } else if (
      ctx.actor !== "human" &&
      t.project_id &&
      store.projectProtection.list().some((p) => p.project === t.project_id)
    )
      throw notFound(`thread ${threadId}`);
    return t;
  }

  /** The owner, in a chat of theirs with an agent that reaches the task, and not in the one that works it. */
  function checkAboutTask(thread: string, id: string, ctx: CallContext): void {
    if (ctx.actor !== "human" || ctx.agent || ctx.client || ctx.channel || ctx.flowEvent)
      throw unauthorized("only the owner writes about a task");
    const chat = store.threads.get(thread);
    const agent = chat?.agent_ids[0];
    if (!chat || !agent) throw notFound(`thread ${thread}`);
    if (!["home", "agent", "loose"].includes(chat.kind) || chat.engine || chat.task_id || store.tasks.byThread(thread))
      throw badRequest("write about a task in your main chat or in a chat with an agent");
    visibleTask(store, id, boardScope(store, { id: agent, thread_id: thread }));
  }

  /** The task a chat of the owner's is about, for what they write there; none once the task was deleted. */
  function chatAbout(thread: string, ctx: CallContext): string | undefined {
    if (ctx.actor !== "human" || ctx.agent || ctx.client || ctx.channel || ctx.flowEvent) return undefined;
    const id = store.threads.context(thread).about_task;
    return id && store.tasks.get(id) ? id : undefined;
  }

  /** A message that arrived on a channel: the owner's own words, or a contact's (a third party's). */
  function channelSend(
    threadId: string,
    agentId: string,
    text: string,
    mode: SendMode,
    ch: ChannelSender,
    files: Attachment[],
  ) {
    const owner = ch.role === "owner";
    // In a room the owner's words were said there (`direct`), unlike what they tell the agent from the app.
    const room = Boolean(store.threads.context(threadId).room);
    // Where the platform cannot vouch for who wrote, the super-agent checks it first (DECISIONS.md#d-144).
    const type = store.settings.read("channels").find((c) => c.id === ch.id)?.type;
    if (owner && !room && !ownerActsOn(type)) {
      const agent = store.agents.get(agentId);
      if (!agent) throw notFound(`agent ${agentId}`);
      const sent = relayOwnerWords(store, engine.admit, {
        threadId,
        agent,
        channel: ch,
        text,
        attachments: files,
      });
      // Outside a room the words are always kept in the chat.
      if (!sent.message) throw notFound("the kept message");
      return { message: sent.message, run: publicRun(sent.run) };
    }
    if (owner && mode === "interrupt") engine.interrupt(threadId);
    // Answers go back where this message came from, until the owner writes somewhere else.
    store.threads.mergeContext(threadId, {
      reply_to: { channel: ch.id, conversation: ch.conversation, ...(ch.message ? { message: ch.message } : {}) },
    });
    return postWords(
      store,
      engine,
      threadId,
      text,
      owner
        ? { kind: "user", ...(room ? { direct: true } : {}) }
        : { kind: "person", id: ch.person_id, name: ch.name, channel: ch.id },
      owner && mode === "steer",
      {
        agent_id: agentId,
        trigger: "channel",
        attachments: files,
        origin: {
          kind: "channel",
          channel: ch.id,
          conversation: ch.conversation,
          ...(ch.source_message ? { source_message: ch.source_message } : {}),
          person_id: ch.person_id,
          name: ch.name,
          role: ch.role,
        },
      },
      ch.attachmentNotes,
    );
  }

  return {
    "documents.list": ({ project_id, thread_id }) => ({
      documents: store.messages.documentsIn({ project_id, thread_id }).map(({ part, message }) => ({
        media_id: part.media_id,
        title: part.document.title,
        name: part.name,
        format: part.document.format,
        ...(part.document.source && { source: part.document.source }),
        bytes: part.bytes,
        thread_id: message.thread_id,
        thread_title: store.threads.get(message.thread_id)?.title ?? "",
        created_at: message.created_at,
      })),
    }),
    "threads.list": ({ project_id, root_thread, include_subthreads, delegated, include_archived, engine }, ctx) => {
      const agent = ctx.agent && store.agents.get(ctx.agent.id);
      const protectedProjects = new Set(store.projectProtection.list().map((p) => p.project));
      const readable = chatReader(ctx);
      const visible = (thread: Thread) =>
        !thread.project_id ||
        !protectedProjects.has(thread.project_id) ||
        (ctx.actor === "human" && !ctx.agent) ||
        !!(agent && readable(agent, thread));
      if (!root_thread) {
        const threads = store.threads
          .list({
            project_id,
            include_subthreads: include_subthreads || Boolean(engine),
            include_archived,
            engine,
          })
          .filter(visible);
        if (!delegated || engine) return { threads };
        const ids = threads.map((t) => t.id);
        const seen = new Set(ids);
        const extra = [
          ...store.threads.delegatedFrom(ids, delegated),
          ...store.threads.delegatedAcross(project_id),
        ].filter((t) => visible(t) && !seen.has(t.id) && Boolean(seen.add(t.id)));
        return { threads: [...threads, ...extra], delegated: store.threads.delegatedCounts(ids) };
      }
      const root = store.threads.get(root_thread);
      if (!root || !visible(root)) throw notFound(`thread ${root_thread}`);
      const asked = store.threads.consultsFrom(root_thread, include_archived).filter(visible);
      return {
        threads: [
          ...store.threads.descendants(root_thread, include_archived),
          ...asked.flatMap((c) => [c, ...store.threads.descendants(c.id, include_archived)]),
        ].filter((t) => visible(t) && (!project_id || t.project_id === project_id) && (!engine || t.engine === engine)),
        ...(asked.length ? { asked: asked.map((c) => c.id) } : {}),
      };
    },
    "threads.get": ({ thread, limit, before, trim }, ctx) => {
      const t = readable(thread, ctx);
      const { messages, more } = mailMessagePage(
        (size, cursor) => store.messages.list(thread, size, cursor),
        (id) => store.runs.get(id)?.input?.origin,
        limit,
        before,
      );
      // An older page brings the runs its messages came from; the first, the chat's latest ones.
      const runs = before === undefined ? store.runs.list(thread) : [];
      const seen = new Set(runs.map((run) => run.id));
      for (const id of new Set(messages.flatMap((m) => m.run_id ?? []))) {
        if (seen.has(id)) continue;
        const run = store.runs.get(id);
        if (run?.thread_id === thread) runs.push(run);
      }
      return {
        thread: t,
        messages: trim ? messages.map(trimMessage) : messages,
        runs: runs.map(publicRun),
        more,
      };
    },
    "threads.part": ({ thread, message, index }, ctx) => {
      readable(thread, ctx);
      const part = store.messages.get(message);
      if (part?.thread_id !== thread) throw notFound(`part ${index} of message ${message}`);
      const shown = mailDisplayPage([part], (id) => store.runs.get(id)?.input?.origin)[0]?.parts[index];
      if (!shown) throw notFound(`part ${index} of message ${message}`);
      return { part: shown };
    },
    "threads.create": ({ about_task, ...params }, ctx) => {
      if (!about_task) return createThread(store, params, ctx);
      return store.tx(() => {
        // With who works it, it is that chat: the first words of the owner may come before any work (DECISIONS.md#d-355).
        const task = store.tasks.get(about_task);
        if (task?.assignee === params.agent_id && takesWords(task)) {
          if (ctx.actor !== "human" || ctx.agent || ctx.client || ctx.channel || ctx.flowEvent)
            throw unauthorized("only the owner writes to who works a task");
          return sessionFor(store, task, task.assignee);
        }
        // One per task: made meanwhile from another window or device, or its answer lost, that one goes on.
        const known = store.threads.aboutTask(about_task);
        if (known) {
          checkAboutTask(known.id, about_task, ctx);
          if (known.archived) store.threads.arrange(known.id, { archived: false });
          return store.threads.get(known.id) ?? known;
        }
        const title = task?.title;
        const chat = createThread(store, { ...params, ...(title ? { title } : {}) }, ctx);
        checkAboutTask(chat.id, about_task, ctx);
        store.threads.mergeContext(chat.id, { about_task, titled: true });
        return store.threads.get(chat.id) ?? chat;
      });
    },
    "threads.group": ({ agent_ids, title, project_id }) => {
      if (!groups) throw conflict("group chats are not available in this core");
      try {
        return createGroup(store, { agent_ids, title, project_id });
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
    "threads.group_get": ({ thread }) => {
      if (!groups?.is(thread)) throw notFound(`group chat ${thread}`);
      return groups.settings(thread);
    },
    "threads.group_set": ({ thread, agent_ids, models, model, router_model }) => {
      if (!groups?.is(thread)) throw notFound(`group chat ${thread}`);
      for (const ref of [...Object.values(models ?? {}), model, router_model])
        if (ref) {
          const why = checkModel?.(ref);
          if (why) throw badRequest(why);
        }
      try {
        return groups.configure(thread, {
          ...(agent_ids ? { agent_ids } : {}),
          ...(models ? { models } : {}),
          ...(model !== undefined ? { model } : {}),
          ...(router_model !== undefined ? { router_model } : {}),
        });
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
    "threads.send": ({ thread, text, mode, attachments, continue_run, via, about_task: picked, from: signed }, ctx) => {
      ownClientThread(thread, ctx);
      if (signed && (ctx.actor !== "agent" || ctx.agent || ctx.channel || ctx.extensionEvent || ctx.flowEvent))
        throw badRequest("only an agent client outside APX signs its message");
      const app = signed && (ctx.client?.name ?? signed.name);
      const about_task = picked ?? chatAbout(thread, ctx);
      if (about_task) checkAboutTask(thread, about_task, ctx);
      if (store.threads.context(thread).audience_consult_record)
        throw conflict("This consultation is a read-only record");
      if (store.threads.context(thread).post)
        throw conflict("Each comment here is answered with its own reply, under that comment");
      const movedTo = store.threads.context(thread).moved_to;
      if (movedTo)
        throw conflict(`This session moved to the owner's session ${movedTo}: it goes on there.`, {
          reason: "moved",
          thread: movedTo,
        });
      const { agent, thread: target } = threadAgent(thread);
      if (isHatRecord(store, target)) throw conflict(HAT_RECORD);
      if (ctx.sessionFollowup && ctx.agent) {
        const legacy = target.kind === "code" && target.engine && target.parent_id === ctx.agent.thread_id;
        if (!legacy) return sendProjectFollowup(store, engine, ctx, target, agent, text);
        if (target.archived || target.state === "canceled")
          throw conflict("This chat was archived or stopped; the owner must continue it first");
      }
      if (continue_run) {
        if (ctx.actor !== "human" || ctx.client || ctx.channel)
          throw unauthorized("only the owner can continue a stopped delegated session");
        if (!target.parent_id || target.kind !== "a2a" || target.archived || mode !== "queue" || attachments?.length)
          throw badRequest("continue a delegated session with a queued text message");
        const latest = store.runs.list(thread, 1)[0];
        if (
          !latest ||
          latest.id !== continue_run ||
          !TERMINAL.has(latest.state) ||
          ["queued", "submitted", "working", "input-required"].includes(target.state) ||
          (latest.state === "completed" && latest.end_reason !== "step_limit" && latest.end_reason !== "deadline")
        )
          throw conflict("the session changed or is no longer stopped; refresh its status");
        if (!latest.parent_run_id || !store.runs.get(latest.parent_run_id))
          throw conflict("the session's caller is no longer available");
        // Keep the delegated workspace, cap and result destination; the owner's click starts only one more turn.
        return postWords(store, engine, thread, text, { kind: "user" }, false, {
          agent_id: latest.agent_id,
          trigger: "a2a",
          origin: { kind: "user" },
          parent_run_id: latest.parent_run_id,
          depth: latest.depth,
          continues: latest.id,
          queued: store.runs.activeDelegations(target.parent_id) >= MAX_ACTIVE_DELEGATIONS,
        });
      }
      // Who may write is the core's call, not each app's (DECISIONS.md#d-311).
      const owner = ctx.actor === "human" && !ctx.agent && !ctx.channel && !ctx.client;
      const work = owner && target.owner_writes === false ? ownerTalksTo(store, target) : undefined;
      if (owner && target.owner_writes === false && !work)
        throw conflict(
          target.task_id || target.kind === "task"
            ? TASK_WORK
            : "This chat belongs to the agent that opened it: you can read it here. To change what it does, write in the chat it came from.",
        );
      if (groups?.is(thread)) {
        if (ctx.actor !== "human" || ctx.agent || ctx.channel || ctx.client)
          throw unauthorized("only the owner writes in a group chat");
        // Members answer in line, so words written while one works always wait for the next turn.
        if (attachments?.length || mode === "interrupt") throw badRequest("a group chat takes text messages");
        return groups.send(thread, text).then(({ message, run }) => {
          if (!run) throw conflict("nobody in the group could answer");
          return { message, run: publicRun(run) };
        });
      }
      if (attachments?.length && ctx.actor === "agent" && !ctx.channel)
        throw badRequest("only the owner or a channel attaches files");
      if (ctx.channel) {
        const files = attachedFiles(store, thread, attachments ?? []);
        if (files.some((f) => store.media.get(f.media_id)?.thread_id !== thread))
          throw badRequest("channel attachments must belong to this chat");
        return channelSend(thread, agent.id, text, mode === "send" ? "queue" : mode, ctx.channel, files);
      }
      if (store.tasks.byThread(thread)) throw badRequest("task history is read-only; continue in its primary session");
      const question = work && mode !== "interrupt" ? questionOf(store, thread) : undefined;
      if (question && fitsAnswer(text, attachments?.length ?? 0)) {
        engine.respond(question.input.id, { text });
        // They show on its card, as its answer: that is the message they became.
        const message = store.messages.get(question.message.id) ?? question.message;
        return { message, run: publicRun(store.runs.get(question.run.id) ?? question.run), steered: true };
      }
      if (mode === "interrupt" || question) engine.interrupt(thread);
      // The agent that opened an owner's session gives it its first words, then it is the owner's (DECISIONS.md#d-311).
      const opener =
        target.parent_id ??
        (store.runs.list(thread, 1).length ? undefined : store.threads.context(thread).opened_for_owner);
      if (ctx.agent && opener && opener === ctx.agent.thread_id && (target.engine || !target.parent_id)) {
        const parent = store.runs.get(ctx.agent.run_id);
        const from = store.agents.get(ctx.agent.id);
        if (!parent || !from || parent.agent_id !== from.id || parent.thread_id !== opener)
          throw unauthorized("the session's caller is no longer available");
        checkSessionBudget(store, opener, agent);
        return postWords(store, engine, thread, text, { kind: "agent", id: from.id }, false, {
          agent_id: agent.id,
          trigger: "a2a",
          origin: briefOrigin(from, parent.thread_id, parent.id, {
            session: !target.parent_id,
            outside: store.threads.context(thread).opened_outside,
          }),
          // Kept so the opener's card shows how the first turn went (DECISIONS.md#d-322).
          parent_run_id: parent.id,
          depth: parent.depth + 1,
          queued: Boolean(target.parent_id) && store.runs.activeDelegations(opener) >= MAX_ACTIVE_DELEGATIONS,
        });
      }
      // A model-driven client (another tool's agent) is not the owner: its text arrives as untrusted data, and it
      // never steers a running turn.
      if (ctx.actor === "agent")
        return store.tx(() => {
          if (ctx.extensionEvent) checkExtensionReceipt(store, ctx.extensionEvent, thread);
          const author: Author =
            signed && app
              ? {
                  kind: "agent",
                  id: ctx.client ? `client:${ctx.client.id}` : "external",
                  from_session: {
                    name: app,
                    project: signed.place ?? "",
                    ...(signed.session ? { title: signed.session } : {}),
                    outside: true,
                  },
                }
              : { kind: "system" };
          const sent = postWords(store, engine, thread, text, author, false, {
            agent_id: agent.id,
            trigger: "channel",
            origin: {
              kind: "agent",
              id: ctx.extensionEvent
                ? `client:extension:${ctx.extensionEvent.extension}`
                : ctx.flowEvent
                  ? `client:flow:${ctx.flowEvent.flow}`
                  : ctx.client
                    ? `client:${ctx.client.id}`
                    : "external",
              name: ctx.extensionEvent
                ? `an observation from extension ${ctx.extensionEvent.extension}`
                : ctx.flowEvent
                  ? "an external Flow event"
                  : signed && app
                    ? [app, signed.session && `session "${signed.session}"`, signed.place].filter(Boolean).join(" · ")
                    : ctx.client
                      ? `${ctx.client.name} (an outside app)`
                      : "an external agent client",
              thread_id: thread,
              run_id: "",
            },
          });
          if (ctx.extensionEvent) store.extensionEvents.admitted(ctx.extensionEvent.receipt, sent.run.id);
          if (ctx.flowEvent?.graph)
            store.flowGraphRuns.linkRun({ ...ctx.flowEvent, ...ctx.flowEvent.graph }, sent.run.id, thread);
          else if (ctx.flowEvent) store.flows.admitted(ctx.flowEvent.flow, ctx.flowEvent.event, sent.run.id);
          return sent;
        });
      // The owner writing in the app: answers stay in the app (not on the channel the last message came from), except in
      // a contact's chat or a room's, where the owner is telling the agent what to answer or post there.
      const t = store.threads.get(thread);
      const room = t?.channel && store.threads.context(thread).room ? t.channel : undefined;
      const contact = room ?? (t?.channel?.person_id && t.channel.person_id !== OWNER_ID ? t.channel : undefined);
      // Only the owner's own words choose their Chrome; from anyone else the flag is ignored.
      const chrome = via === "chrome" && ctx.actor === "human" && !ctx.client && !ctx.channel && !ctx.agent;
      // One commit for the words and where answers go (DECISIONS.md#d-251).
      const sent = store.tx(() => {
        // Their words put it to work: what was left, scheduled or delivered goes on with them (DECISIONS.md#d-355).
        if (work) toWork(store, work, "owner");
        store.threads.mergeContext(thread, {
          reply_to: contact ? { channel: contact.id, conversation: contact.conversation } : undefined,
        });
        // There the words need their own turn to be framed as what to answer: they never steer.
        const midTurn = mode === "steer" || (mode === "send" && !chrome);
        return postWords(store, engine, thread, text, { kind: "user" }, midTurn && !contact && !about_task, {
          ...(mode === "send" ? { waitInChat: true } : {}),
          agent_id: agent.id,
          trigger: "user",
          origin: {
            kind: "user",
            ...(chrome ? { via: "chrome" as const } : {}),
            ...(about_task ? { about_task } : {}),
          },
          ...(attachments?.length ? { attachments: attachedFiles(store, thread, attachments) } : {}),
        });
      });
      // The task keeps what they said to who works it, as it keeps what they say about it: no agent misses it.
      if (work?.state === "open") {
        if (text.trim())
          store.tasks.heard(work.id, [
            { text, at: sent.message.created_at, by: agent.id, message_id: sent.message.id, thread_id: thread },
          ]);
        if (!sent.steered) answersOwner(store, work, sent.run);
      }
      // Enter behind a turn of an outside engine that cannot take words mid-turn (Codex, ACP) runs the message at once.
      if (mode === "steer" && !contact && !about_task && !sent.steered) engine.enterNow(sent.message.id);
      // The owner writing lets a paused chain go on: tasks agents gave meanwhile start (DECISIONS.md#d-082).
      startHeld(store, engine.admit, tree(store, thread));
      return sent;
    },
    "threads.rewind": ({ thread, message, text }) => {
      const { thread: t, agent } = threadAgent(thread);
      if (t.task_id || t.kind === "task") throw conflict(TASK_WORK);
      if (t.channel) throw conflict("this chat's messages were delivered on a channel: they cannot be taken back");
      if (t.engine) throw conflict("an engine session keeps its own history: it cannot be rewound");
      if (store.threads.busy([thread])) throw conflict("a turn is running in this chat: stop it first");
      const list = store.messages.list(thread, 100_000);
      const at = list.findIndex((m) => m.id === message);
      if (at < 0) throw notFound(`message ${message} in this chat`);
      // An answer goes back to the owner's message that asked for it.
      const from = list.slice(0, at + 1).findLast((m) => m.author.kind === "user");
      if (!from) throw badRequest("there is no message of yours before it to send again");
      const words = text ?? from.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
      if (!words.trim()) throw badRequest("that message has no text to send again");
      const files = from.parts.flatMap((p) =>
        (p.type === "image" || p.type === "file" || p.type === "audio") && p.media_id ? [p.media_id] : [],
      );
      // Written again, it is still about the task they picked for it.
      const about_task = list
        .flatMap((m) => (m.seq > from.seq && m.run_id && store.runs.get(m.run_id)?.input?.origin) || [])
        .flatMap((o) => (o.kind === "user" && o.message_id === from.id && o.about_task) || [])[0];
      store.tx(() => {
        store.modelLog.dropRuns(thread, store.messages.cutFrom(thread, from.seq));
        if (about_task) store.tasks.unheard(about_task, from.id);
        // The blocks those turns carried left with them: the next turn says them again.
        store.threads.mergeContext(thread, { blocks_shown: undefined });
      });
      return postWords(store, engine, thread, words, { kind: "user" }, false, {
        agent_id: agent.id,
        trigger: "user",
        origin: { kind: "user", ...(about_task ? { about_task } : {}) },
        ...(files.length ? { attachments: attachedFiles(store, thread, files) } : {}),
      });
    },
    "threads.cancel": ({ thread }) => {
      // A group's line goes first, so the member stopped below hands the turn to nobody.
      groups?.stop(thread);
      return { canceled: engine.cancel(thread) };
    },
    "threads.go_on": ({ thread, mode }) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      return { started: goOn(store, engine.admit, engine.release, thread, mode) };
    },
    "threads.flow_editor": ({ thread, editor }) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      if (editor && !store.projects.get(editor.project)) throw notFound(`project ${editor.project}`);
      const flow = editor?.flow ? store.flows.get(editor.flow) : undefined;
      if (editor?.flow && flow?.projectId !== editor.project) throw notFound(`flow ${editor.flow}`);
      store.threads.mergeContext(thread, { flow_editor: editor ?? undefined });
      return { ok: true as const };
    },
    "threads.voice": ({ thread, on }, ctx) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      if (ctx.agent && ctx.agent.thread_id !== thread) throw unauthorized("an agent changes only its own chat");
      store.threads.mergeContext(thread, { voice_replies: on });
      return { on };
    },
    "threads.search": ({ query, limit }) => ({
      hits: store.messages.search(query, limit).map(({ message: m, snippet }) => ({
        thread_id: m.thread_id,
        message_id: m.id,
        seq: m.seq,
        author: m.author,
        snippet,
        created_at: m.created_at,
      })),
    }),
    "threads.compact": async ({ thread }) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      return upkeep.compact(thread);
    },
    "threads.aside": (p) => aside.ask(p),
    ...reactionHandlers(store),
    "threads.read": ({ thread }) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      store.tx(() => {
        store.threads.patch(thread, { unread: 0 }, false);
        store.notifications.readThread(thread);
      });
      return { ok: true as const };
    },
  } satisfies Partial<Handlers>;
}
