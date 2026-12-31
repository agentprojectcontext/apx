import { DEFAULT_AUTONOMY, ModelRef, type Thread, WritePolicy } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { z } from "zod";
import { placeName, worksForOwner } from "../domain/owner-work.ts";
import { canFollowUpFromHome, openSession, sessionPeer } from "../domain/project-followup.ts";
import { worksIn } from "../domain/projects.ts";
import { engineOf } from "../domain/refs.ts";
import { askedArg, OFFER_INSTEAD, offerFirst, ownersCall } from "../domain/separate-work.ts";
import type { Store } from "../domain/store.ts";
import { strictestWrite, writeOfMode } from "../domain/threads.ts";
import { movedSession, sessionOf } from "../engine/delegation.ts";
import { workerNamed } from "../engine/hats.ts";
import { errorMessage } from "../errors.ts";
import { bringSession, refreshSession } from "../outside/bring.ts";
import { parseRef } from "../outside/find.ts";
import type { Outside } from "../outside/index.ts";
import {
  acceptTaskCard,
  cardReplaced,
  type Draft,
  type HomeDecision,
  homeDecision,
  offerCard,
  onlyCard,
  proposeSession,
} from "./home-work.ts";
import { modeOf, withProjectAutonomy } from "./policy.ts";
import { reachesOutside } from "./reach-outside.ts";
import { type CheckContext, defineTool, type Tool, type ToolContext } from "./types.ts";

const titleOf = (task: string): string => {
  const line = task.trim().split("\n")[0]?.trim() ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line || "Session";
};

/** Who a call puts to work, as the owner knows them: an id tells nobody whether they asked for it. */
export function whoWorks(store: Store, ref: string | undefined): string {
  const known = ref ? store.agents.get(ref) : undefined;
  return ref ? `, with ${known ? hatName(known) : ref} at work on it` : "";
}

type StartArgs = {
  engine?: string | undefined;
  agent?: string | undefined;
  cwd?: string | undefined;
  model?: string | undefined;
  title?: string | undefined;
  task: string;
};
type Write = z.infer<typeof WritePolicy>;
type OwnersArgs = StartArgs & { write?: Write | undefined; propose?: true | undefined };

/** What a yes in words starts: the work its card showed, never what this call says now (DECISIONS.md#d-322). */
function offeredOn(home: Extract<HomeDecision, { way: "start" }> | undefined): OwnersArgs | undefined {
  const card = home?.yes ? home.open?.part : undefined;
  if (card?.kind !== "session") return undefined;
  const { engine, model, cwd, write, title } = card;
  return { engine, model, cwd, write, title, agent: card.agent_id, task: card.brief?.trim() || title };
}

/**
 * A session the owner asked for: theirs, in their inbox, with the project's write and not the caller's chat's
 * (DECISIONS.md#d-311). Without an engine one of their agents works in it, the caller by default; with no project it
 * is a loose chat. Its first result is told in the caller's chat without a turn there (DECISIONS.md#d-322).
 */
async function ownersSession(
  store: Store,
  asked: OwnersArgs,
  project: { id: string; autonomy?: string | undefined } | undefined,
  ctx: ToolContext,
): Promise<string> {
  const found = !asked.engine && asked.agent ? workerNamed(store, asked.agent, project?.id, ctx.agent.id) : undefined;
  if (found && "error" in found) return `refused: ${found.error}`;
  // A hat named for it is its project's agent with that hat on.
  const hat = found && "hat" in found ? found.hat : undefined;
  const other = found && found.agent.id !== ctx.agent.id ? found.agent : undefined;
  if (other && !store.agents.active(other.id)) return `refused: ${other.name} is archived`;
  // Another agent named for it passes the same fence as the caller: a project being moved stays its team's.
  const moving = (id: string | undefined) => store.projectProtection.list().some((p) => p.project === id);
  if (
    other &&
    !worksIn(store.projects, other.project_id, project?.id) &&
    (moving(project?.id) || moving(other.project_id))
  )
    return `refused: ${other.name} cannot work in that project now`;
  const agentId = other?.id ?? ctx.agent.id;
  const title = asked.title?.trim() || titleOf(asked.task);
  const draft: Draft = {
    kind: "session",
    title,
    agent_id: agentId,
    project_id: project?.id,
    ...(hat ? { hat: hat.id } : {}),
    brief: asked.task,
    ...(asked.engine ? { engine: asked.engine } : {}),
    ...(asked.model ? { model: asked.model } : {}),
    ...(project && asked.cwd !== undefined ? { cwd: asked.cwd } : {}),
    ...(asked.write ? { write: asked.write } : {}),
  };
  const home = sessionDecision(store, ctx, draft, asked);
  if (typeof home === "string") return home;
  const accepted = await acceptTaskCard(store, ctx, home);
  if (accepted) return accepted;
  const a = offeredOn(home) ?? asked;
  const ceiling = project ? writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY) : undefined;
  const write = ceiling && a.write ? strictestWrite(a.write, ceiling) : ceiling;
  let thread: Thread;
  try {
    thread = await ctx.call("threads.create", {
      kind: project ? "code" : "loose",
      agent_id: home?.yes ? (home.open?.part.hat ?? agentId) : (hat?.id ?? agentId),
      ...(project ? { project_id: project.id, write } : {}),
      ...(a.engine ? { engine: a.engine } : {}),
      title,
      for_owner: true,
      ...(project && a.cwd !== undefined ? { cwd: a.cwd } : {}),
      ...(a.model ? { model: a.model } : {}),
    });
  } catch (err) {
    return `refused: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (ctx.untrusted() || (home?.yes && home.open?.part.untrusted))
    store.threads.mergeContext(thread.id, { opened_outside: true });
  const card = (state: "working" | "failed") =>
    ctx.upsertPart((p) => p.type === "subthread" && p.thread_id === thread.id, {
      type: "subthread",
      thread_id: thread.id,
      agent_id: agentId,
      ...(a.engine ? { engine: a.engine } : {}),
      title: thread.title,
      state,
    });
  await cardReplaced(store, ctx, home?.open, thread.id);
  // Shown before its first turn starts: a quick one settles this card itself when it ends.
  card("working");
  try {
    const sent = await ctx.call("threads.send", { thread: thread.id, text: a.task });
    return JSON.stringify({
      thread: thread.id,
      ...(a.engine ? { engine: a.engine } : { agent: agentId }),
      ...(write ? { write } : {}),
      owner: true,
      state: sent.run.state,
    });
  } catch (err) {
    card("failed");
    return `session ${thread.id} was created but not started: ${err instanceof Error ? err.message : String(err)}; do not create a duplicate`;
  }
}

/**
 * From Home, a project's work the super-agent reached for as a task or a delegation: the owner's session in that
 * project, started when asked and asked on its card when not (DECISIONS.md#d-322).
 */
export function homeProjectSession(
  store: Store,
  a: StartArgs,
  projectId: string,
  ctx: ToolContext,
): Promise<string> | string {
  const project = store.projects.get(projectId);
  if (!project) return `refused: no project ${projectId}`;
  if (store.projectProtection.list().some((p) => p.project === project.id))
    return `refused: ${project.name} is being moved; do this once the move is done`;
  return ownersSession(store, a, project, ctx);
}

/**
 * A call from Home that may open the owner's session confirms as start_session does: never when it can only leave a
 * card (the card is the OK), else when outside content in the turn could have asked for it (DECISIONS.md#d-266).
 */
export function homeSessionConfirm(store: Store, ctx: CheckContext | undefined): "never" | "untrusted" {
  return ctx?.run && onlyCard(store, { ...ctx, run: ctx.run }, "session") ? "never" : "untrusted";
}

/** A string ends the call before any start. A proposal is always card-only; automatic decisions belong to Home. */
function sessionDecision(
  store: Store,
  ctx: ToolContext,
  work: Draft,
  { propose }: { propose?: true | undefined },
): string | Extract<HomeDecision, { way: "start" }> | undefined {
  const draft: Draft = ctx.untrusted() ? { ...work, untrusted: true } : work;
  if (propose) return proposeSession(store, ctx, draft);
  if (ctx.thread.kind !== "home") return undefined;
  const d = homeDecision(store, ctx, draft);
  if (d.way === "done") return d.result;
  if (d.way === "offer") return offerCard(ctx, draft);
  return d;
}

export function externalSessionTools(store: Store, outside?: Outside): Tool[] {
  return [
    defineTool({
      name: "start_session",
      description:
        "Start a visible chat: an external engine's, or owner:true for the owner's own to talk in (no engine: an APX agent). Model: engine/model#effort. Don't poll.",
      args: z.object({
        engine: z.string().min(1).max(80).optional(),
        agent: z
          .string()
          .max(80)
          .optional()
          .describe("without engine: who works in it, an agent or a hat; default you"),
        project: z.string().min(1).max(500).optional().describe("id or name; default current"),
        cwd: z.string().max(1024).optional(),
        model: ModelRef.optional(),
        write: WritePolicy.optional(),
        title: z.string().max(80).optional().describe("short name of the work"),
        task: z.string().min(1).max(50_000),
        owner: z.literal(true).optional(),
        asked: askedArg,
        propose: z.literal(true).optional().describe("only show a session card in this chat; never start"),
      }),
      effect: "external",
      // Its calls pass the same policy in the caller's mode and its write is never more than the caller's: like a
      // delegation it runs in Auto, unless outside content in the turn could have asked for it (DECISIONS.md#d-266).
      // A call that can only leave a card needs no other: the card is the owner's OK (DECISIONS.md#d-322).
      // Nor does one refused for not being asked: elsewhere than Home the agent reads how to offer it.
      confirm: (a, ctx) =>
        a.propose || (ctx?.run && ctx.thread.kind !== "home" && offerFirst(store, { ...ctx, run: ctx.run }))
          ? "never"
          : homeSessionConfirm(store, ctx),
      asksFor: (a, ctx) =>
        a.propose || !ctx.run || !ownersCall(store, ctx.agent.id, ctx.run.id)
          ? undefined
          : {
              act: `start a session apart from this chat${whoWorks(store, a.agent ?? a.engine)}: ${a.title ?? titleOf(a.task)}`,
              claimed: a.asked === true,
            },
      deadlineMs: 15_000,
      title: (a) =>
        a.propose ? "Proposed a session" : a.engine ? `Started a ${a.engine} session` : "Started a session",
      async run(a, ctx) {
        if (a.propose && (!worksForOwner(store, ctx.thread) || !["home", "code", "loose"].includes(ctx.thread.kind)))
          return "refused: session proposals belong in the owner's chat";
        if (a.propose && a.engine && !a.owner) return "refused: only an owner's session can be proposed (owner:true)";
        if (!a.engine && !a.owner && !a.propose)
          return "refused: without an engine a session is the owner's (owner:true); to ask another agent for help use delegate";
        if (!a.propose && ctx.thread.kind !== "home" && offerFirst(store, ctx)) return OFFER_INSTEAD;
        // The owner's session without an engine needs no project: from a chat with none it is a loose chat of theirs.
        if (!a.engine && !a.project && !ctx.thread.project_id) return ownersSession(store, a, undefined, ctx);
        const matches = store.projects
          .list()
          .filter((p) =>
            a.project
              ? p.id === a.project || p.name.toLowerCase() === a.project.toLowerCase()
              : p.id === ctx.thread.project_id,
          );
        if (matches.length !== 1) return "refused: name one registered project by its id or exact, unique name";
        const project = matches[0];
        if (!project) return "refused: no project";
        // Working for the owner, any of the owner's projects not being moved (DECISIONS.md#d-271).
        const moving = store.projectProtection.list().some((p) => p.project === project.id);
        const ownersWork = worksForOwner(store, ctx.thread) && !moving;
        if (
          !(worksIn(store.projects, ctx.agent.project_id, project.id) || ownersWork) ||
          (ctx.thread.reach === "fenced" && project.id !== ctx.thread.project_id)
        )
          return "refused: this agent cannot start a session in another project";
        if (a.model && engineOf(a.model) !== a.engine)
          return a.engine ? `refused: model must belong to ${a.engine}` : "refused: a model goes with an engine";
        if (a.owner || a.propose) return ownersSession(store, a, project, ctx);
        const engine = a.engine;
        if (!engine) return "refused: no engine";
        let write = a.write ?? ctx.thread.write ?? "ask";
        if (
          (ctx.thread.write === "read-only" && write !== "read-only") ||
          (ctx.thread.write === "ask" && write === "auto") ||
          (ctx.agent.rules?.write === "off" && write !== "read-only")
        )
          return `refused: a session cannot have more write permission than its caller (${ctx.agent.rules?.write === "off" ? "writing off" : (ctx.thread.write ?? "ask")})`;
        // A global caller in total mode cannot lift a destination project's ceiling (D-126).
        write = strictestWrite(
          write,
          ctx.thread.write ?? writeOfMode(modeOf(withProjectAutonomy(store, ctx.agent))),
          writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY),
        );
        const title = a.title?.trim() || titleOf(a.task);
        // Started from Home on its card, an engine session is the owner's (DECISIONS.md#d-322).
        const draft: Draft = {
          kind: "session",
          title,
          agent_id: ctx.agent.id,
          project_id: project.id,
          brief: a.task,
          engine,
          ...(a.model ? { model: a.model } : {}),
          ...(a.cwd !== undefined ? { cwd: a.cwd } : {}),
          write,
        };
        const home = sessionDecision(store, ctx, draft, a);
        if (typeof home === "string") return home;
        const accepted = await acceptTaskCard(store, ctx, home);
        if (accepted) return accepted;
        // Their yes to its card opens what the card's button opens: the owner's session with the brief it showed.
        const offered = offeredOn(home);
        if (offered) return ownersSession(store, offered, project, ctx);
        const thread = await ctx.call("threads.create", {
          kind: "code",
          agent_id: ctx.agent.id,
          project_id: project.id,
          engine,
          // Named after what it was asked, as a delegation is: the engine's name is its face, not its title.
          title,
          write,
          ...(a.cwd !== undefined ? { cwd: a.cwd } : {}),
          ...(a.model ? { model: a.model } : {}),
        });
        try {
          const sent = await ctx.call("threads.send", { thread: thread.id, text: a.task });
          await cardReplaced(store, ctx, home?.open, thread.id);
          ctx.upsertPart((p) => p.type === "subthread" && p.thread_id === thread.id, {
            type: "subthread",
            thread_id: thread.id,
            agent_id: ctx.agent.id,
            engine,
            title: thread.title,
            state: sent.run.state === "queued" ? "queued" : "working",
          });
          return JSON.stringify({
            thread: thread.id,
            run: sent.run.id,
            engine,
            model: a.model ?? "default",
            write,
            state: sent.run.state,
            ...(project.id === ctx.thread.project_id ? {} : { where: placeName(store, project.id) }),
          });
        } catch (err) {
          return `session ${thread.id} was created but not started: ${err instanceof Error ? err.message : String(err)}; do not create a duplicate`;
        }
      },
    }),
    defineTool({
      name: "continue_session",
      description:
        "Message another of the owner's sessions, in any project or program, or Home (home). It lands in its own conversation, signed by you, with this chat's name. reply:true brings one answer back here; without it, just sends. Also continues an external session opened here.",
      args: z.object({
        session: z.string().min(1).max(200).describe("ID or local session name (list_sessions)"),
        task: z.string().min(1).max(50_000),
        reply: z.boolean().optional().describe("bring one answer back here; do not poll"),
      }),
      effect: "message",
      // Between the owner's own sessions it stays on this machine, told apart when outside content is behind it
      // (DECISIONS.md#d-362); one opened from here takes the brief as its order.
      confirm: (a, ctx) => (ctx && sessionOf(store, ctx.thread.id, String(a.session)) ? "untrusted" : "never"),
      deadlineMs: 60_000,
      when: (thread) =>
        thread.kind === "home" ||
        openSession(store, thread) ||
        store.threads.sessions(thread.id).some((t) => t.kind === "code" && Boolean(t.engine)),
      title: (a) => `Continued session ${String(a.session ?? "").slice(0, 60)}`,
      async run(a, ctx) {
        const local = sessionOf(store, ctx.thread.id, a.session);
        const home = canFollowUpFromHome(ctx.agent, ctx.thread.id);
        const there = !local && outside && reachesOutside(store, ctx) ? parseRef(outside, a.session) : undefined;
        let sub = local ?? store.threads.get(a.session);
        if (!sub && there && outside)
          try {
            // It becomes a chat here, on its own conversation: what is said stays where the owner can read it.
            sub = await bringSession(store, outside, there.engine, there.id);
          } catch (err) {
            return `refused: ${errorMessage(err)}`;
          }
        if (!sub)
          return home
            ? `refused: no session "${a.session}". Use list_sessions with the project to find existing chats, including archived ones. If no chat can be recovered, use start_session once if the owner asked for a replacement.`
            : `refused: no session "${a.session}" (see list_sessions with project)`;
        if (!local && !sessionPeer(store, ctx.thread, sub)) {
          const task = store.tasks.byThread(sub.id)?.id ?? sub.task_id;
          if (task)
            return `refused: this chat can't be continued: it belongs to task ${task}. Read where it stands with task_get.`;
          const opener = sub.parent_id ? store.threads.get(sub.parent_id) : undefined;
          if (opener && opener.id !== ctx.thread.id)
            return `refused: this session was delegated from another chat, "${opener.title}" (${opener.id}), and answers there. Message that chat, or ask the owner to make the session theirs.`;
          return home
            ? "refused: this chat can't be continued from Home. Do not open a replacement to bypass that boundary."
            : "refused: this chat can't be messaged from here (see list_sessions with project)";
        }
        if (local && a.reply)
          return "refused: use reply only for a direct session message; this local session already reports to its opener.";
        const gone = movedSession(store, sub);
        if (gone) return gone;
        if (local && (sub.kind !== "code" || !sub.engine))
          return `refused: "${a.session}" is not an external-engine chat`;
        // What was said in its own program since is in the chat first; one that cannot be read is messaged all the same.
        if (!local && outside && sub.engine) await refreshSession(store, outside, sub.id).catch(() => undefined);
        const sent = await ctx.call("threads.send", { thread: sub.id, text: a.task });
        if (!local) return JSON.stringify({ thread: sub.id, run: sent.run.id, state: sent.run.state });
        ctx.upsertPart((p) => p.type === "subthread" && p.thread_id === sub.id, {
          type: "subthread",
          thread_id: sub.id,
          agent_id: ctx.agent.id,
          engine: sub.engine,
          title: sub.title,
          state: sent.run.state === "queued" ? "queued" : "working",
        });
        return JSON.stringify({ thread: sub.id, run: sent.run.id, engine: sub.engine, state: sent.run.state });
      },
    }),
  ];
}
