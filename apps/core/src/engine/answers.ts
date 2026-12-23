// Whom each of a turn's calls answers to: the agent and the hats it has on now, what their `tools:` say of the call,
// and which of them the owner's grants already cover (DECISIONS.md#d-322). The executor and an outside app's own tools
// ask here, so both are held to the same.
import type { AgentRecord } from "../domain/agents.ts";
import type { ApprovalTarget } from "../domain/approvals.ts";
import type { Store } from "../domain/store.ts";
import { isInside } from "../paths.ts";
import { freesFrom, hatSays, hatSaysOfKind, limitsOf, strictest } from "../tools/hat-policy.ts";
import { reachOf } from "../tools/policy.ts";
import type { Tool } from "../tools/types.ts";
import type { Permissions } from "./permissions.ts";

export function answersOf(o: {
  store: Store;
  permissions: Permissions;
  agent: AgentRecord;
  threadId: string;
  /** Every tool APX has, to read a hat's list by. */
  known: readonly string[];
  /** A turn that does not work for the owner: a hat's list keeps out what it does not name, with no card. */
  walled: boolean;
}) {
  const { store, known, walled } = o;
  const list = (agent: AgentRecord) => ({ known, walled, agent: agent.id });
  /** Asked for each call: a hat put on part way through the turn holds from the next one. */
  const acting = () => o.permissions.asNow(o.agent, o.threadId);
  const ofKind = (kind: string, reads: boolean, limit: AgentRecord, agent: AgentRecord, frees = false) =>
    strictest([hatSaysOfKind(kind, reads, limit, list(agent)), freesFrom(limit, agent, frees)]);
  return {
    acting,
    ofKind,
    ofTool: (tool: Tool, args: Record<string, unknown>, limit: AgentRecord, agent: AgentRecord) =>
      strictest([hatSays(tool, args, limit, list(agent)), freesFrom(limit, agent, tool.changesAgents?.(args))]),
    /** Whether the owner's grants cover it: with a hat on, both the agent's and the hat's, unless one needs none. */
    grantedTo: (
      agent: AgentRecord,
      a: ApprovalTarget,
      needs: (limit: AgentRecord) => boolean = () => true,
      args?: Record<string, unknown>,
      ownersOnly?: boolean,
      chat: string | undefined = o.threadId,
    ) =>
      // A browser consent is this run's agent's alone, given for the call the owner saw.
      (a.browser ? [agent] : limitsOf(agent)).every(
        (l) => !needs(l) || store.approvals.allows(a, chat, l.id, args, ownersOnly),
      ),
    /** Whose folders fall short of these: those let everywhere, or already in them for good, did not ask. */
    lacking: (agent: AgentRecord, folders: readonly string[]) =>
      limitsOf(agent).filter(
        (l) =>
          reachOf(l) !== "all" &&
          folders.some((dir) => !store.approvals.writeFolders(l.id).some((root) => isInside(root, dir))),
      ),
    /** Whether a hat keeps changes of another app's own, or its web, for the owner's yes, or out of its hands. */
    heldBack: (what: "changes" | "web") => {
      const agent = acting();
      return (what === "web" ? ["fetch"] : ["edit", "execute"]).some((k) =>
        limitsOf(agent).some((l) => ofKind(k, false, l, agent).kind !== "allow"),
      );
    },
  };
}
