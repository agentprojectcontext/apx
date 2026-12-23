// The owner's own Claude Code and Codex sessions: listed from where those CLIs keep them, gone on with in APX as an
// engine session (the engine itself, in the session's folder, resuming its own transcript), or brought in as a
// project whose chats agents take over (import, digest, adopt). Also where a delegated session becomes the owner's
// (promote).

import fs from "node:fs";
import path from "node:path";
import { DEFAULT_AUTONOMY, type Thread } from "@apx/protocol";
import { APX_DIR, needsFolderMove } from "../apc/folder.ts";
import type { ApcSync } from "../apc/sync.ts";
import { projectOrchestrator } from "../domain/agent-directory.ts";
import type { AgentRecord } from "../domain/agents.ts";
import type { AuxAbout } from "../domain/aux-calls.ts";
import { worksForOwner } from "../domain/owner-work.ts";
import { worksIn } from "../domain/projects.ts";
import type { Store } from "../domain/store.ts";
import { summary } from "../domain/surfaces.ts";
import { strictestWrite, writeOfMode } from "../domain/threads.ts";
import { goOnInNew } from "../engine/former-chats.ts";
import { isHatRecord } from "../engine/hats.ts";
import { readOutside } from "../engine/task-handoff.ts";
import { OUTSIDE_IN_SESSION } from "../engine/turn.ts";
import { badRequest, conflict, errorMessage, notFound, unauthorized } from "../errors.ts";
import { applyExtras } from "../import/apply-extras.ts";
import { digestChat } from "../import/native-digest.ts";
import { nativeExtras } from "../import/native-extras.ts";
import { importedThread, importSessions, nativeProjects } from "../import/native-import.ts";
import { type NativeHomes, nativeSession, nativeSessions, nativeTranscript } from "../import/native-sessions.ts";
import { pageAsWidget } from "../import/page-widget.ts";
import { isInside, samePath } from "../paths.ts";
import { modeOf, strictestMode, withProjectAutonomy } from "../tools/policy.ts";
import { createProject } from "./app.ts";
import type { CallContext } from "./context.ts";
import type { InternalCall } from "./internal.ts";
import type { Handlers } from "./router.ts";
import { ownersThread } from "./threads.ts";

/** What bringing a project in needs beyond the store: where APX keeps files, projects, and the auxiliary model. */
export type SessionDeps = {
  home: string;
  apc: ApcSync;
  /** A long read on the models `agent` sends its turns to (the auxiliary one after them). */
  ask(agent: string, about: AuxAbout, system: string, user: string): Promise<string | undefined>;
  /** The router, for what an import brings besides chats (servers, notes, tasks, routines): the owner's own checks. */
  call: InternalCall;
  /** The agent as it acts in a chat: its mode there, its project's and its callers' (engine/permissions.ts). */
  agentIn: (agent: AgentRecord, threadId: string) => AgentRecord;
};

/** What is copied into the APX chat so the owner sees where they left off (the engine has it all already). */
const SHOWN_TURNS = 40;
const TURN_CHARS = 8000;

/** The registered project whose folder holds `dir` (the deepest one), if any. */
function projectOf(store: Store, dir: string): string | undefined {
  let best: { id: string; len: number } | undefined;
  for (const p of store.projects.list()) {
    if (!p.path) continue;
    const root = path.resolve(p.path);
    if (path.isAbsolute(dir) && isInside(root, dir) && root.length > (best?.len ?? -1))
      best = { id: p.id, len: root.length };
  }
  return best?.id;
}

/** The registered project in exactly this folder. */
const projectAt = (store: Store, dir: string) =>
  store.projects.list().find((p) => p.path && path.resolve(p.path) === path.resolve(dir))?.id;

const pageName = (file: string) =>
  path
    .basename(file)
    .replace(/\.html?$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "page";

/**
 * A chat kept to read goes on in a new one with its project's one agent (engine/former-chats.ts). Otherwise a
 * delegated session made the owner's (DECISIONS.md#d-322): a new session with no parent, the same agent, project,
 * folder and engine and the delegated one's write (never more than its project allows now); the delegated one archived
 * with a link to it. An engine's conversation moves to the new session; APX's own loop is told on its first turn what
 * the delegated one did (promotedBrief). No model turn runs here.
 */
function promote(store: Store, agentIn: SessionDeps["agentIn"], id: string): Thread {
  const source = store.threads.get(id);
  if (!source) throw notFound(`thread ${id}`);
  const done = store.threads.context(source.id).moved_to;
  const already = done ? store.threads.get(done) : undefined;
  if (already) return already;
  const former = isHatRecord(store, source);
  if (!source.parent_id && !former)
    throw badRequest(`${source.title} is not a delegated session`, { reason: "not_delegated" });
  if (store.threads.context(source.id).audience_consult_record)
    throw badRequest("a consultation record stays as it is", { reason: "record" });
  const agent = former ? undefined : canBeOwners(store, source);
  if (!agent) movable(store, source);
  if (store.threads.busy(store.threads.family(source.id)))
    throw conflict("it is still working: stop it first", { reason: "busy" });
  if (!agent) return goOnInNew(store, source);
  return store.tx(() => {
    const t = ownersCopy(store, agentIn, source, agent);
    if (source.engine) {
      store.harnessSessions.move(source.id, t.id);
      // What the engine read from outside is still in its conversation: its turns here start untrusted too.
      if (readOutside(store, source.id))
        store.modelLog.append(t.id, undefined, [{ role: "user", content: OUTSIDE_IN_SESSION }]);
    }
    store.threads.mergeContext(source.id, { moved_to: t.id });
    store.threads.arrange(source.id, { archived: true });
    return store.threads.patch(t.id, { preview: source.preview });
  });
}

/** Refuses to take out of its place a session that works for someone else, or whose project is being moved. */
function movable(store: Store, source: Thread): void {
  // A helper of a contact's chat, a room, a Flow bot or a consult keeps its walls (DECISIONS.md#d-271).
  if (!worksForOwner(store, source))
    throw badRequest("this session works for someone other than you", { reason: "outside" });
  const project = source.project_id ? store.projects.get(source.project_id) : undefined;
  if (project && store.projectProtection.list().some((m) => m.project === project.id))
    throw conflict(`${project.name} is being moved: try again once the move is done`, { reason: "project_moving" });
}

/** The agent that would go on with a session in a chat of the owner's, or why it cannot. */
export function canBeOwners(store: Store, source: Thread): AgentRecord {
  movable(store, source);
  const agent = store.agents.get(source.agent_ids[0] ?? "");
  if (!agent || !store.agents.active(agent.id))
    throw conflict("the agent that would go on with it is no longer active", { reason: "agent_inactive" });
  return agent;
}

/** A chat of the owner's made from `source`: its agent, project, folder, engine and hat, and never more write. */
export function ownersCopy(store: Store, agentIn: SessionDeps["agentIn"], source: Thread, agent: AgentRecord): Thread {
  const project = source.project_id ? store.projects.get(source.project_id) : undefined;
  // A tap never makes it ask less: the chain's mode stays when stricter than the agent's own, and the write never
  // exceeds the delegated one's, that mode's or the project's now (DECISIONS.md#d-322).
  const chain = modeOf(agentIn(agent, source.id));
  const own = modeOf(withProjectAutonomy(store, agent));
  const kept = strictestMode(chain, own) === own ? undefined : chain;
  const ceiling = project ? writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY) : undefined;
  const write = source.write && strictestWrite(source.write, writeOfMode(chain), ...(ceiling ? [ceiling] : []));
  return store.tx(() => {
    const t = ownersThread(store, {
      kind: source.cwd ? "code" : "loose",
      agent,
      title: source.title,
      project_id: source.project_id,
      folder: source.cwd,
      write,
      engine: source.engine,
      model: store.threads.context(source.id).model_choice?.model,
    });
    store.threads.mergeContext(t.id, { promoted_from: source.id, ...(kept ? { kept_mode: kept } : {}) });
    store.threads.mergeContext(t.id, { hat: store.threads.context(source.id).hat });
    return store.threads.get(t.id) ?? t;
  });
}

export function sessionHandlers(store: Store, homes: NativeHomes, deps: SessionDeps) {
  const superAgent = () => store.agents.list().find((a) => a.kind === "secretary") ?? store.agents.list()[0];
  /** The project a folder brought in lands in: the one APX has there, else the folder made one (or, gone, a new one). */
  const projectFor = (cwd: string, name: string): string => {
    const known = projectAt(store, cwd);
    if (known) return known;
    if (!fs.existsSync(cwd)) return createProject(deps.apc, deps.home, { name }).project;
    // A folder that already is a project keeps its own name and files (ones still in .apx/ are offered the move).
    if (fs.existsSync(path.join(cwd, APX_DIR, "project.json")) || needsFolderMove(cwd))
      try {
        return deps.apc.register(cwd).project;
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
    return createProject(deps.apc, deps.home, { name, path: cwd }).project;
  };
  const headOf = (projectId: string) =>
    projectOrchestrator(store.agents.list().filter((a) => a.project_id === projectId))?.agent;
  const imported = (thread: string) => {
    const t = store.threads.get(thread);
    if (!t) throw notFound(`thread ${thread}`);
    if (!store.threads.context(t.id).imported)
      throw badRequest(`${t.title} is not a chat brought from Claude Code or Codex`);
    return t;
  };
  return {
    "sessions.projects": ({ engine }) => ({
      projects: nativeProjects(homes, engine).map((g) => {
        const project_id = projectAt(store, g.cwd);
        return {
          name: g.name,
          cwd: g.cwd,
          ...(project_id ? { project_id } : {}),
          sessions: g.sessions.map(({ id, title, updated_at }) => {
            const thread = importedThread(store, engine, id);
            return { id, title, updated_at, ...(thread ? { thread } : {}) };
          }),
        };
      }),
    }),
    "sessions.import": async ({ engine, cwd, sessions, name, extras }) => {
      const group = nativeProjects(homes, engine).find((g) => path.resolve(g.cwd) === path.resolve(cwd));
      if (!group) throw notFound(`${engine} sessions in ${cwd}`);
      const picked = sessions ? group.sessions.filter((s) => sessions.includes(s.id)) : group.sessions;
      if (!picked.length) throw notFound(`those ${engine} sessions in ${cwd}`);
      const projectId = projectFor(group.cwd, name ?? group.name);
      const project = store.projects.get(projectId);
      if (!project) throw notFound(`project ${projectId}`);
      const owner = headOf(project.id) ?? superAgent();
      if (!owner) throw notFound("an agent to own the chats");
      // Oldest first, so the project's chat list ends with the newest on top.
      const ordered = [...picked].sort((a, b) => a.updated_at.localeCompare(b.updated_at));
      const r = importSessions(store, deps.home, {
        engine,
        sessions: ordered,
        codexHome: homes.codex,
        project_id: project.id,
        owner: owner.id,
      });
      const root = project.path ? path.resolve(project.path) : undefined;
      const brought = extras
        ? await applyExtras(store, deps.call, {
            engine,
            project_id: project.id,
            head: owner.id,
            extras: nativeExtras(homes, engine, group.cwd, picked),
            chatOf: (session) => {
              const t = store.threads.get(importedThread(store, engine, session) ?? "");
              return t ? { title: t.title, agent: t.agent_ids[0] ?? owner.id } : undefined;
            },
          })
        : undefined;
      return {
        project: { id: project.id, name: project.name },
        ...(brought ? { extras: brought } : {}),
        chats: r.chats,
        pages: root
          ? r.pages.filter((p) => isInside(root, p) && !samePath(root, p)).map((p) => path.relative(root, p))
          : [],
      };
    },
    "sessions.digest": async ({ thread, refresh }) => {
      const t = imported(thread);
      const had = store.threads.context(t.id).digest;
      if (had && !refresh) return { thread: t.id, title: t.title, digest: had.text, at: had.at };
      const about: AuxAbout = { purpose: "summary", thread_id: t.id, project_id: t.project_id };
      // The super-agent reads it to make the team: the chat goes only where its turns already go.
      const reader = superAgent()?.id ?? t.agent_ids[0] ?? "";
      const text = await digestChat(store.messages.list(t.id, 100_000), t.title, (system, user) =>
        deps.ask(reader, about, system, user),
      );
      if (!text)
        throw badRequest("no auxiliary model answered: pick one in Settings › Models (an API model, not a CLI)");
      const at = new Date().toISOString();
      store.threads.mergeContext(t.id, { digest: { text, at } });
      return { thread: t.id, title: t.title, digest: text, at };
    },
    "sessions.promote": ({ thread }, ctx: CallContext) => {
      // The owner's own hand: never an agent's tool, an outside app, a contact or a Flow.
      if (ctx.agent || ctx.client || ctx.flowEvent || (ctx.channel && ctx.channel.role !== "owner"))
        throw unauthorized("only the owner makes a delegated session theirs");
      return promote(store, deps.agentIn, thread);
    },
    "sessions.adopt": ({ thread, agent: ref }) => {
      const t = imported(thread);
      const agents = store.agents.list();
      const agent =
        store.agents.get(ref) ??
        agents.find(
          (a) => a.project_id === t.project_id && (a.slug === ref || a.name.toLowerCase() === ref.toLowerCase()),
        );
      if (!agent) throw notFound(`agent ${ref}`);
      if (!worksIn(store.projects, agent.project_id, t.project_id))
        throw badRequest(`${agent.name} is in another project than ${t.title}`);
      const from = t.agent_ids[0];
      if (!from || from === agent.id) return t;
      return store.threads.handOver(t.id, from, agent.id);
    },
    "surfaces.import_page": ({ project_id, path: file, name, title, pinned }) => {
      const project = store.projects.get(project_id);
      if (!project) throw notFound(`project ${project_id}`);
      if (!project.path || !project.present) throw badRequest(`the folder of ${project.name} is not on disk right now`);
      let page: { html: string; title: string };
      try {
        page = pageAsWidget(project.path, file);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
      return summary(
        store.surfaces.upsert({
          name: name ?? pageName(file),
          title: title ?? page.title,
          html: page.html,
          project_id: project.id,
          created_by: "owner",
          pinned,
        }),
      );
    },
    "sessions.native": ({ engine, limit }) => {
      const taken = store.harnessSessions.sessionIds(engine);
      return {
        sessions: nativeSessions(homes, engine, limit ?? 100)
          .filter((s) => !taken.has(s.id))
          .map(({ id, title, cwd, updated_at }) => ({ id, title, cwd, updated_at })),
      };
    },
    "sessions.resume": ({ engine, id }) => {
      const already = store.harnessSessions.threadOf(engine, id);
      const open = already ? store.threads.get(already) : undefined;
      if (open) return open;
      const s = nativeSession(homes, engine, id);
      if (!s) throw notFound(`${engine} session ${id}`);
      if (!fs.existsSync(s.cwd)) throw badRequest(`the session's folder ${s.cwd} is not on this machine anymore`);
      const agent = store.agents.list().find((a) => a.kind === "secretary") ?? store.agents.list()[0];
      if (!agent) throw notFound("an agent to own the session");
      const turns = nativeTranscript(s, SHOWN_TURNS);
      return store.tx(() => {
        const t = store.threads.create({
          kind: "code",
          title: s.title,
          agent_ids: [agent.id],
          project_id: projectOf(store, s.cwd),
          cwd: s.cwd,
          write: "ask",
          engine,
        });
        store.threads.mergeContext(t.id, { model_choice: { model: engine, router: false } });
        store.harnessSessions.set(t.id, engine, id);
        for (const turn of turns)
          store.messages.add({
            thread_id: t.id,
            author: turn.role === "user" ? { kind: "user" } : { kind: "agent", id: agent.id },
            parts: [{ type: "text", text: turn.text.slice(0, TURN_CHARS) }],
            ...(turn.role === "assistant" ? { model: engine } : {}),
          });
        const last = turns.at(-1)?.text ?? "";
        return store.threads.patch(t.id, { preview: last.slice(0, 140) });
      });
    },
  } satisfies Partial<Handlers>;
}
