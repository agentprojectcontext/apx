import path from "node:path";
import { type Author, CHROME_VIA, type Task, type Thread } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { ownerActsOn } from "../domain/channels.ts";
import { canReadChat, canReadOwnScope } from "../domain/chat-access.ts";
import { mailDisplayPage, mailMessagePage } from "../domain/mail-display.ts";
import { ownerAgentOf, worksForOwner } from "../domain/owner-work.ts";
import { ownerAcceptsSession } from "../domain/owner-yes.ts";
import { OWNER_ID } from "../domain/persons.ts";
import { engineOf } from "../domain/refs.ts";
import { type Attachment, type Origin, ownerOrigin, publicRun, TERMINAL } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { ownerSaid } from "../domain/task-asked.ts";
import { acknowledgeTaskComment } from "../domain/task-input-wait.ts";
import { boardScope, visibleTask } from "../domain/tasks.ts";
import { previewOf } from "../domain/threads.ts";
import { trimMessage } from "../domain/trim-parts.ts";
import type { Aside } from "../engine/aside.ts";
import { agentTripped, tree, tripped } from "../engine/breaker.ts";
import type { Admit, Engine } from "../engine/engine.ts";
import { goOn } from "../engine/go-on.ts";
import { createGroup, type Groups } from "../engine/group.ts";
import { HAT_RECORD, hatInWords, isHatRecord, noHatsHere, wearNamed, workerFor } from "../engine/hats.ts";
import { MAX_ACTIVE_DELEGATIONS } from "../engine/limits.ts";
import { relayOwnerWords } from "../engine/owner-relay.ts";
import { answersOwner } from "../engine/task-inbox.ts";
import { assignedTaskOf, sessionFor, startHeld } from "../engine/task-work.ts";
import type { Upkeep } from "../engine/upkeep.ts";
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import { engineLabel } from "../harness/labels.ts";
import { insideReal } from "../paths.ts";
import { folderInProject } from "../tools/folders.ts";
import type { CallContext } from "./context.ts";
import { checkExtensionReceipt } from "./extension-event-admission.ts";

type SendMode = "queue" | "interrupt" | "steer" | "send";
type ChannelSender = NonNullable<CallContext["channel"]>;
type CreateParams = Parameters<Handlers["threads.create"]>[0];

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
  const worker = ctx.client ? { agent: agent_id } : workerFor(store, agent_id);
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
  if (engine && kind !== "code") throw badRequest("an engine session is a code thread: it works in a folder");
  if (model && (!engine || engineOf(model) !== engine))
    throw badRequest("a session's model must belong to its external engine");
  const caller = (engine || for_owner) && ctx.agent ? store.threads.get(ctx.agent.thread_id) : undefined;
  if (caller) checkSessionBudget(store, caller.id, agent);
  // A session the owner asked for is theirs: no parent, the project's folder and write (DECISIONS.md#d-311).
  const owners = Boolean(for_owner && caller && ctx.agent);
  if (owners && !ownerAskedFor(store, ctx, { title: title ?? "", agent_id, project_id }))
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
 * The calling agent works for the owner, and their own words started its turn (`ownerSaid`: never the work APX starts on
 * a task) or say yes in it to the open card for this very session.
 */
function ownerAskedFor(store: Store, ctx: CallContext, session: Parameters<typeof ownerAcceptsSession>[2]): boolean {
  if (!ctx.agent || ctx.client || ctx.channel) return false;
  const thread = store.threads.get(ctx.agent.thread_id);
  if (!thread || !store.runs.get(ctx.agent.run_id) || !worksForOwner(store, thread)) return false;
  return ownerSaid(store, ctx.agent.run_id) || ownerAcceptsSession(store, ctx.agent, session);
}

/** The owner's attachments as a run keeps them: files uploaded to this chat (or to none) that exist, each once. */
function attachedFiles(store: Store, thread: string, ids: string[]): Attachment[] {
  return [...new Set(ids)].map((id) => {
    const m = store.media.get(id);
    // Not media APX made (it has a service) nor another chat's upload.
    if (!m || m.service || store.taskAttachments.pending(id) || (m.thread_id && m.thread_id !== thread))
      throw badRequest(`no attachment ${id}`);
    return { media_id: m.id, kind: m.kind, mime: m.mime, name: m.prompt ?? m.id };
  });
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

  /** Words into a thread: the message, the preview, then the running turn (steer) or a new run. */
  function post(
    threadId: string,
    text: string,
    author: Author,
    steer: boolean,
    admit: Omit<Admit, "thread_id" | "text">,
    attachmentNotes?: string[],
  ) {
    const files = admit.attachments ?? [];
    const quiet = admit.origin.kind === "user";
    return store.tx(() => {
      const message = store.messages.add({
        thread_id: threadId,
        author,
        quiet,
        via:
          admit.origin?.kind === "channel"
            ? admit.origin.channel
            : admit.origin?.kind === "user" && admit.origin.via === "chrome"
              ? CHROME_VIA
              : undefined,
        parts: [
          { type: "text", text, ...(attachmentNotes?.length ? { attachment_notes: attachmentNotes } : {}) },
          ...files.map((f) =>
            f.kind === "image"
              ? ({ type: "image", media_id: f.media_id, mime: f.mime, alt: f.name } as const)
              : f.kind === "audio"
                ? ({ type: "audio", media_id: f.media_id, mime: f.mime } as const)
                : ({
                    type: "file",
                    media_id: f.media_id,
                    name: f.name,
                    mime: f.mime,
                    bytes: store.media.get(f.media_id)?.bytes ?? 0,
                  } as const),
          ),
        ],
      });
      if (author.kind === "user" && admit.origin.kind === "user") {
        const released = acknowledgeTaskComment(store, threadId);
        if (released) engine.releaseTaskInputs(released);
      }
      store.threads.patch(threadId, { preview: previewOf(text) });
      // Words that change its hat start with that done, so they get a turn of their own (DECISIONS.md#d-322).
      const thread = store.threads.get(threadId);
      const names = Boolean(thread && ownerOrigin(admit.origin) && !noHatsHere(store, thread));
      const swaps = Boolean(names && thread && hatInWords(store, thread, text) !== undefined);
      // Attachments need a turn of their own: a steer only carries words.
      // The owner's words from the app show they wait until the turn takes them; a channel's are not shown so.
      const into =
        steer && !files.length && !swaps
          ? engine.steer(threadId, text, admit.origin?.kind === "user" ? message.id : undefined)
          : undefined;
      // As stored now: the engine may have marked it as waiting for the agent.
      const now = () => {
        const saved = store.messages.get(message.id) ?? message;
        if (quiet) store.messages.publishCreated(saved);
        return saved;
      };
      if (into) {
        store.runs.setReplyTo(into.id, store.threads.context(threadId).reply_to);
        return { message: now(), run: publicRun(into), steered: true };
      }
      const run = engine.admit({
        ...admit,
        names_hat: names,
        origin: ownerOrigin(admit.origin) ? { ...admit.origin, message_id: message.id } : admit.origin,
        thread_id: threadId,
        text,
      });
      return { message: now(), run: publicRun(run) };
    });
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

  /**
   * The owner writing in a task's conversation: a comment there, and the task's agent hears it in its chat for the task,
   * inside the turn working there or as its next one; never a second turn of its own here (DECISIONS.md#d-101).
   */
  function toTaskWork(task: Task & { assignee: string }, text: string, mode: SendMode, attachments: string[]) {
    return store.tx(() => {
      const work = sessionFor(store, task, task.assignee);
      if (mode === "interrupt") engine.interrupt(work.id);
      // The session is the one conversation; the legacy task thread stays read-only.
      const sent = post(work.id, text, { kind: "user" }, mode !== "interrupt" && mode !== "send", {
        ...(mode === "send" ? { waitInChat: true } : {}),
        agent_id: task.assignee,
        trigger: "user",
        origin: { kind: "user" },
        ...(attachments.length ? { attachments: attachedFiles(store, task.thread_id, attachments) } : {}),
      });
      // Its answer comes back on the task, with any of the owner's comments still waiting.
      if (!sent.steered) answersOwner(store, task, sent.run);

      // As in any chat the owner writes in, a paused chain goes on (DECISIONS.md#d-082).
      startHeld(store, engine.admit, tree(store, work.id));
      return { message: sent.message, run: sent.run, ...(sent.steered ? { steered: true } : {}) };
    });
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
    return post(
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
    "threads.create": (params, ctx) => createThread(store, params, ctx),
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
    "threads.send": ({ thread, text, mode, attachments, continue_run, via, about_task }, ctx) => {
      ownClientThread(thread, ctx);
      if (about_task) checkAboutTask(thread, about_task, ctx);
      if (store.threads.context(thread).audience_consult_record)
        throw conflict("This consultation is a read-only record");
      const movedTo = store.threads.context(thread).moved_to;
      if (movedTo)
        throw conflict(`This session moved to the owner's session ${movedTo}: it goes on there.`, {
          reason: "moved",
          thread: movedTo,
        });
      const { agent, thread: target } = threadAgent(thread);
      if (isHatRecord(store, target)) throw conflict(HAT_RECORD);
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
        return post(thread, text, { kind: "user" }, false, {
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
      if (ctx.actor === "human" && !ctx.agent && !ctx.channel && !ctx.client && target.owner_writes === false)
        throw conflict(
          "This chat belongs to the agent that opened it: you can read it here. To change what it does, write in the chat it came from.",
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
      if (store.tasks.byThread(thread) && (ctx.actor === "agent" || !assignedTaskOf(store, thread)))
        throw badRequest("task history is read-only; assign the task and continue in its primary session");
      const task = ctx.actor === "agent" ? undefined : assignedTaskOf(store, thread);
      if (task) return toTaskWork(task, text, mode, attachments ?? []);
      if (mode === "interrupt") engine.interrupt(thread);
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
        return post(thread, text, { kind: "agent", id: from.id }, false, {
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
          const sent = post(thread, text, { kind: "system" }, false, {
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
        store.threads.mergeContext(thread, {
          reply_to: contact ? { channel: contact.id, conversation: contact.conversation } : undefined,
        });
        // There the words need their own turn to be framed as what to answer: they never steer.
        return post(thread, text, { kind: "user" }, mode === "steer" && !contact && !about_task, {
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
      // Enter behind a turn of an outside engine that cannot take words mid-turn (Codex, ACP) runs the message at once.
      if (mode === "steer" && !contact && !about_task && !sent.steered) engine.enterNow(sent.message.id);
      // The owner writing lets a paused chain go on: tasks agents gave meanwhile start (DECISIONS.md#d-082).
      startHeld(store, engine.admit, tree(store, thread));
      return sent;
    },
    "threads.rewind": ({ thread, message, text }) => {
      if (store.tasks.byThread(thread)) throw badRequest("task history is read-only; open its main session");
      const { thread: t, agent } = threadAgent(thread);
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
      return post(thread, words, { kind: "user" }, false, {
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
