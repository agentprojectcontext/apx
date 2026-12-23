// The one service every permission question about an agent goes through: the mode it acts in (its own, its project's,
// its callers'), how far its files reach, and what a running call was let use. The executor, outside agents' tool
// callbacks and every method a tool calls ask it, so no path answers with less than the agent may do
// (DECISIONS.md#d-115).
import type { AgentRecord } from "../domain/agents.ts";
import { isConsult } from "../domain/contact-consult.ts";
import type { Store } from "../domain/store.ts";
import { taskMode } from "../domain/task-session.ts";
import { isInside } from "../paths.ts";
import { withFileReader } from "../services/file-reader.ts";
import { accessPolicy } from "../tools/folder-policy.ts";
import {
  type Access,
  type FolderThread,
  folderAccess,
  harnessRoots,
  judge,
  type Reach,
  type Root,
  rootsOf,
  type workDir,
} from "../tools/folders.ts";
import { limitsOf, wearing } from "../tools/hat-policy.ts";
import { actingAs, modeOf, reachOf, strictestMode, withProjectAutonomy } from "../tools/policy.ts";
import { judgeCommand } from "../tools/shell.ts";
import { ancestors } from "./ancestry.ts";
import { hatsOver } from "./hats.ts";

type ThreadOf = Parameters<typeof workDir>[2] & {
  id: string;
  parent_id?: string | undefined;
  session?: string | undefined;
};

/** Who called a method from a tool, as the router passes it (CallContext.agent). */
export type Caller = { id: string; run_id: string; thread_id: string; call_id?: string | undefined };

const REACH: Record<Reach, number> = { all: 0, read: 1, card: 2, fenced: 3 };
const within = (roots: string[], dir: string) => roots.some((r) => isInside(r, dir));

export type Permissions = ReturnType<typeof createPermissions>;

/** A fenced agent keeps to its folders: what the folder rule would put to the owner is refused, as for APX's tools. */
function fenced<A extends Access | undefined>(thread: FolderThread, r: A): A {
  if (thread.reach !== "fenced" || !r || !("refused" in r) || !r.offer) return r;
  return { refused: r.refused } as A;
}

export function createPermissions(o: { store: Store; home: string }) {
  const { store, home } = o;
  /** Each running call's thread as the executor let it run (lent folders included), by run and call. */
  const held = new Map<string, FolderThread>();
  const key = (runId: string, callId: string) => `${runId}\n${callId}`;

  /** The agent as it acts in a thread: its own mode, else its project's; a helper in its callers' (DECISIONS.md#d-106). */
  const agentIn = (agent: AgentRecord, threadId: string): AgentRecord => {
    // A Flow step's or a routine's mode is the one the owner picked on it, over the agent's own, and its helpers work
    // in it too (DECISIONS.md#d-172, DECISIONS.md#d-223).
    const asIn = (a: AgentRecord, thread: string): AgentRecord => {
      // Deleted for good, nobody knows what it was held to: what still runs as it only reads (DECISIONS.md#d-322).
      if (store.agents.purged(a.id)) return { ...a, autonomy: "plan" };
      const ctx = store.threads.context(thread);
      const mode = ctx.flow_step?.autonomy ?? ctx.routine_autonomy;
      if (mode) return { ...a, autonomy: mode };
      const own = withProjectAutonomy(store, a);
      // A task's mode is the owner's pick while it is open; closed, only a stricter pick still holds (DECISIONS.md#d-322).
      const forTask = taskMode(store, thread);
      const picked = forTask && (forTask.open ? forTask.mode : strictestMode(forTask.mode, modeOf(own)));
      const working = picked ? { ...own, autonomy: picked } : own;
      // A session made the owner's from a delegated one keeps its chain's mode when stricter (DECISIONS.md#d-322).
      return ctx.kept_mode ? { ...working, autonomy: strictestMode(modeOf(working), ctx.kept_mode) } : working;
    };
    const above = ancestors(store, threadId);
    const callers = above.flatMap((t) => {
      const a = store.agents.get(t.agent_ids[0] ?? "");
      return a ? [asIn(a, t.id)] : [];
    });
    return withHats(actingAs(asIn(agent, threadId), callers), threadId, above);
  };

  /** Over everything above, routine and task modes included: a hat only makes it ask more (DECISIONS.md#d-322). */
  const withHats = (agent: AgentRecord, threadId: string, above = ancestors(store, threadId)): AgentRecord =>
    wearing(
      agent,
      hatsOver(store, threadId, above).map((h) => withProjectAutonomy(store, h)),
    );
  /** The acting agent of a turn with the hats on now: one put on part way holds from the next call. */
  const asNow = (agent: AgentRecord, threadId: string): AgentRecord => {
    const [self = agent] = limitsOf(agent);
    const now = withHats(self, threadId);
    return now.limits ? now : agent;
  };

  /** The thread as the folder rule sees it for an agent as it acts (agentIn): its reach and the folders granted for good. */
  function scope<T extends ThreadOf>(agent: AgentRecord, thread: T): T & FolderThread {
    // Answering a contact's agent, the super-agent keeps to the project's folders and its own temp folder, and other
    // projects' restrictions hold for it as for that project's agents (DECISIONS.md#d-269).
    if (isConsult(thread))
      return { ...thread, reach: "fenced", principal: { project: thread.project_id, owner: false }, confined: true };
    // With a hat on, the shortest reach of the two, as that project's agent, and only folders both were granted.
    const limits = limitsOf(agent);
    const reach = limits.map(reachOf).reduce((a, b) => (REACH[b] > REACH[a] ? b : a));
    const as = limits[1] ?? agent;
    const principal = { project: as.project_id, owner: as.kind === "secretary" };
    if (reach === "all" || reach === "fenced") return { ...thread, reach, principal };
    const granted = limits
      .filter((a) => reachOf(a) !== "all")
      .map((a) => store.approvals.writeFolders(a.id))
      .reduce((a, b) => [...a.filter((d) => within(b, d)), ...b.filter((d) => within(a, d) && !a.includes(d))]);
    return { ...thread, reach, principal, ...(granted.length ? { granted } : {}) };
  }

  return {
    agentIn,
    asNow,
    scope,
    /** While a tool runs, the thread its call was let use, for the methods it calls; the returned function lets go. */
    hold(runId: string, callId: string, thread: FolderThread): () => void {
      const k = key(runId, callId);
      held.set(k, thread);
      return () => {
        if (held.get(k) === thread) held.delete(k);
      };
    },
    /**
     * The thread a method called from an agent's tool judges paths with: the running call's own, else the agent's in
     * that thread now. Undefined when the agent or the thread is gone.
     */
    forCaller(caller: Caller): FolderThread | undefined {
      const own = caller.call_id ? held.get(key(caller.run_id, caller.call_id)) : undefined;
      if (own) return own;
      const thread = store.threads.get(caller.thread_id);
      const agent = store.agents.get(caller.id);
      return thread && agent ? scope(agentIn(agent, thread.id), thread) : undefined;
    },
    /** What the agent may do with a path it names (folders.ts folderAccess). */
    path: (thread: FolderThread, file: string, opts?: Parameters<typeof folderAccess>[4]): Access =>
      folderAccess(store, home, thread, file, opts),
    pathAsync: (thread: FolderThread, file: string): Promise<Access> =>
      withFileReader((reader) => reader.policy(accessPolicy(store, home, thread, file, { bind: true }))),
    roots: (thread: FolderThread): Root[] => rootsOf(store, home, thread),
    /** The same folders for an outside agent (Claude, Codex, ACP), which works in its side folder. */
    harnessRoots: (thread: FolderThread): Root[] => harnessRoots(store, home, thread),
    /** What an outside agent may do with a path its own tool names, from the folder it works in. */
    harnessPath(thread: FolderThread, file: string, write: boolean): Access {
      const roots = harnessRoots(store, home, thread);
      return fenced(
        thread,
        judge(roots, file, roots[0]?.dir ?? home, { home, project: Boolean(thread.project_id), write }),
      );
    },
    /**
     * A command an outside agent runs, by the shell tool's folder rule: refused, offered to the owner as a folder card
     * (as ours is), or undefined when its folders allow it.
     */
    harnessCommand(thread: FolderThread, command: string, cwd: string) {
      return fenced(
        thread,
        judgeCommand(harnessRoots(store, home, thread), command, cwd, { home, project: Boolean(thread.project_id) }),
      );
    },
  };
}
