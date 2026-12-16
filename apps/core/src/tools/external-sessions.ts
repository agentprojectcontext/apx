import { DEFAULT_AUTONOMY, ModelRef, type Thread, WritePolicy } from "@apx/protocol";
import { z } from "zod";
import { placeName, worksForOwner } from "../domain/owner-work.ts";
import { worksIn } from "../domain/projects.ts";
import { engineOf } from "../domain/refs.ts";
import { OFFER_INSTEAD, offerFirst } from "../domain/separate-work.ts";
import type { Store } from "../domain/store.ts";
import { strictestWrite } from "../domain/threads.ts";
import { sessionOf } from "../engine/delegation.ts";
import { readableSession } from "./agents.ts";
import { modeOf, withProjectAutonomy } from "./policy.ts";
import { defineTool, type Tool, type ToolContext } from "./types.ts";

const writeOfMode = (mode: string): z.infer<typeof WritePolicy> =>
  mode === "plan" ? "read-only" : mode === "manual" ? "ask" : "auto";

const titleOf = (task: string): string => {
  const line = task.trim().split("\n")[0]?.trim() ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line || "Session";
};

type StartArgs = { engine: string; cwd?: string | undefined; model?: string | undefined; task: string };
type Write = z.infer<typeof WritePolicy>;

/**
 * A session the owner asked for: theirs, in their inbox, with the project's write and not the caller's chat's
 * (DECISIONS.md#d-311). Its first answer still reaches the caller, who can tell the owner.
 */
async function ownersSession(
  a: StartArgs & { write?: Write | undefined },
  project: { id: string; autonomy?: string | undefined },
  ctx: ToolContext,
): Promise<string> {
  const ceiling = writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY);
  const write = a.write ? strictestWrite(a.write, ceiling) : ceiling;
  let thread: Thread;
  try {
    thread = await ctx.call("threads.create", {
      kind: "code",
      agent_id: ctx.agent.id,
      project_id: project.id,
      engine: a.engine,
      title: titleOf(a.task),
      write,
      for_owner: true,
      ...(a.cwd !== undefined ? { cwd: a.cwd } : {}),
      ...(a.model ? { model: a.model } : {}),
    });
  } catch (err) {
    return `refused: ${err instanceof Error ? err.message : String(err)}`;
  }
  try {
    const sent = await ctx.call("threads.send", { thread: thread.id, text: a.task });
    ctx.upsertPart((p) => p.type === "subthread" && p.thread_id === thread.id, {
      type: "subthread",
      thread_id: thread.id,
      agent_id: ctx.agent.id,
      engine: a.engine,
      title: thread.title,
      state: sent.run.state === "queued" ? "queued" : "working",
    });
    return JSON.stringify({ thread: thread.id, engine: a.engine, write, owner: true, state: sent.run.state });
  } catch (err) {
    return `session ${thread.id} was created but not started: ${err instanceof Error ? err.message : String(err)}; do not create a duplicate`;
  }
}

export function externalSessionTools(store: Store): Tool[] {
  return [
    defineTool({
      name: "start_session",
      description:
        "Start a visible external-engine chat; owner:true when the owner wants one to talk in. Omit model for engine default, or use engine/model#effort. Answer arrives later; don't poll.",
      args: z.object({
        engine: z.string().min(1).max(80),
        project: z.string().min(1).max(500).optional().describe("id or name; default current"),
        cwd: z.string().max(1024).optional(),
        model: ModelRef.optional(),
        write: WritePolicy.optional(),
        task: z.string().min(1).max(50_000),
        owner: z.literal(true).optional(),
      }),
      effect: "external",
      // Its calls pass the same policy in the caller's mode and its write is never more than the caller's: like a
      // delegation it runs in Auto, unless outside content in the turn could have asked for it (DECISIONS.md#d-266).
      confirm: "untrusted",
      deadlineMs: 15_000,
      when: () => store.projects.list().length > 0,
      title: (a) => `Started a ${a.engine} session`,
      async run(a, ctx) {
        if (offerFirst(store, ctx.agent.id, ctx.run.id)) return OFFER_INSTEAD;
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
        if (a.model && engineOf(a.model) !== a.engine) return `refused: model must belong to ${a.engine}`;
        if (a.owner) return ownersSession(a, project, ctx);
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
        const thread = await ctx.call("threads.create", {
          kind: "code",
          agent_id: ctx.agent.id,
          project_id: project.id,
          engine: a.engine,
          // Named after what it was asked, as a delegation is: the engine's name is its face, not its title.
          title: titleOf(a.task),
          write,
          ...(a.cwd !== undefined ? { cwd: a.cwd } : {}),
          ...(a.model ? { model: a.model } : {}),
        });
        try {
          const sent = await ctx.call("threads.send", { thread: thread.id, text: a.task });
          ctx.upsertPart((p) => p.type === "subthread" && p.thread_id === thread.id, {
            type: "subthread",
            thread_id: thread.id,
            agent_id: ctx.agent.id,
            engine: a.engine,
            title: thread.title,
            state: sent.run.state === "queued" ? "queued" : "working",
          });
          return JSON.stringify({
            thread: thread.id,
            run: sent.run.id,
            engine: a.engine,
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
        "Send a message to an external-engine chat this chat opened (list_sessions), keeping its conversation and folder. Never start a new one to continue.",
      args: z.object({
        session: z.string().min(1).max(60).describe("its id or name (list_sessions)"),
        task: z.string().min(1).max(50_000),
      }),
      effect: "external",
      // The same policy as starting one (DECISIONS.md#d-266); the chat keeps the folder and write it was given.
      confirm: "untrusted",
      deadlineMs: 15_000,
      // Offered only once this chat opened an external chat: a tool every turn would carry for nothing.
      when: (thread) => store.threads.sessions(thread.id).some((t) => t.kind === "code" && Boolean(t.engine)),
      title: (a) => `Continued session ${String(a.session ?? "").slice(0, 60)}`,
      async run(a, ctx) {
        const sub = sessionOf(store, ctx.thread.id, a.session) ?? readableSession(store, ctx, a.session);
        if (!sub) return `refused: no session "${a.session}" opened from this chat (see list_sessions)`;
        if (sub.kind !== "code" || !sub.engine) return `refused: "${a.session}" is not an external-engine chat`;
        const sent = await ctx.call("threads.send", { thread: sub.id, text: a.task });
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
