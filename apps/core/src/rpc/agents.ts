// Agents: list, create, edit, archive. A project agent's definition is its file (.apx/agents/<slug>.md): edits are
// written there and read back through the index; what only APX knows (model choice, browser profile) lives in the
// database. Global agents (no project) live in the database.
import { type Agent, BASE_PROJECT_ID, type ModelChoice, names, parentIn, reportsOf } from "@apx/protocol";
import type { ApcSync } from "../apc/sync.ts";
import {
  archiveAgentFile,
  deleteArchivedAgentFiles,
  renameAgentFile,
  restoreAgentFile,
  updateAgentFile,
  writeNewAgent,
} from "../apc/write.ts";
import type { Channels } from "../channels/manager.ts";
import { contactAgentOf } from "../channels/types.ts";
import { agentDirectory, projectTeam } from "../domain/agent-directory.ts";
import { acknowledgeAgentReview, agentRevision, pendingAgentReviews } from "../domain/agent-review.ts";
import { type AgentRecord, publicAgent, rulesText } from "../domain/agents.ts";
import { attentionGrants } from "../domain/attention-grants.ts";
import { hatOptions } from "../domain/hat-options.ts";
import type { EngineIds } from "../domain/refs.ts";
import type { Store } from "../domain/store.ts";
import { badRequest, CallError, conflict, errorMessage, notFound, unauthorized } from "../errors.ts";
import { refProblem } from "../models/choice.ts";
import { toolCatalog } from "../tools/policy.ts";
import type { Tool } from "../tools/types.ts";
import { cloneAgents } from "./agent-clone.ts";
import { handOver } from "./agent-handover.ts";
import type { Handlers } from "./router.ts";

/** Engines a model ref may name. Harness engines are asked live: ACP agents come from settings. */

export function agentHandlers(
  store: Store,
  apc: ApcSync,
  engines: EngineIds,
  tools: readonly Tool[] = [],
  /** Where an agent the owner deletes is taken off the accounts it answers. */
  channels?: Pick<Channels, "set">,
) {
  /** A choice that names a model nothing can run is refused when it is set, not on every turn after. */
  const checkChoice = (c: ModelChoice | null | undefined) => {
    for (const ref of [c?.model, ...(c?.fallbacks ?? [])]) {
      const why = ref ? refProblem(ref, engines) : undefined;
      if (why) throw badRequest(why);
    }
  };
  /** The folder of a project agent's project, or a clear refusal. */
  const rootOf = (projectId: string): string => {
    const p = store.projects.get(projectId);
    if (!p?.path) throw notFound(`project ${projectId}`);
    if (!p.present) throw badRequest(`the folder of project ${p.name} is not on disk right now`);
    return p.path;
  };
  /** Runs a file operation, turning file errors into a typed refusal. */
  /** Restoring or deleting is only for an archived agent: an active one is archived first. */
  const archivedOne = (id: string): AgentRecord => {
    const cur = store.agents.archived().find((a) => a.id === id);
    if (!cur) throw store.agents.get(id) ? badRequest(`agent ${id} is not archived`) : notFound(`agent ${id}`);
    return cur;
  };
  const onDisk = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof CallError) throw err;
      throw badRequest(errorMessage(err));
    }
  };
  /** Sets what only APX knows about an agent (kept across reindexes). */
  const setLocal = (
    cur: AgentRecord,
    p: { browser_profile?: Agent["browser_profile"] | undefined; model_choice?: ModelChoice | null | undefined },
  ) => {
    const { harness: _h, model_choice: _m, ...rest } = cur;
    const next = p.model_choice === undefined ? cur.model_choice : (p.model_choice ?? undefined);
    store.agents.upsert({
      ...rest,
      ...(p.browser_profile ? { browser_profile: p.browser_profile } : {}),
      ...(next ? { model_choice: next } : {}),
    });
  };
  /** How a parent names an agent: a project agent by its slug, a global one (which has none) by its id. */
  const keyOf = (a: AgentRecord) => (a.project_id ? a.slug : (a.slug ?? a.id));
  const teamOf = (project_id: string | undefined) =>
    store.agents.list().filter((a) => a.project_id === project_id && keyOf(a));
  /**
   * A parent is another agent of the same project (globals: another global, the super-agent included), named by its
   * slug or full id, and never one of the agent's own reports (no loops). The super-agent reports to nobody. Returns
   * the key the file stores (its slug), so both spellings end up the same.
   */
  const parentKey = (cur: AgentRecord, parent: string | undefined): string | undefined => {
    if (!parent) return parent;
    if (cur.kind === "secretary") throw badRequest("the super-agent reports to nobody");
    const team = teamOf(cur.project_id);
    const target = team.find((b) => names(b, parent));
    if (!target || target.id === cur.id) throw badRequest(`${parent} is not another agent of this project`);
    for (let p: AgentRecord | undefined = target, hops = 0; p && hops <= team.length; p = parentIn(team, p), hops++)
      if (p.id === cur.id) throw badRequest(`${parent} already reports to ${cur.name}: that would make a loop`);
    return keyOf(target);
  };
  const teamIn = (projectId: string) => {
    const team = projectTeam(store, projectId);
    if (!team) throw notFound(`project ${projectId}`);
    return team;
  };
  const fresh = (id: string) => {
    const a = store.agents.get(id);
    if (!a) throw notFound(`agent ${id}`);
    return publicAgent(a);
  };

  /** One of the owner's own hats says where it may be put on, so each chat offers its project's. */
  const withPlaces = (former: AgentRecord[]): AgentRecord[] => {
    const places = store.myHats.places();
    const byProject = Map.groupBy(
      former.filter((a) => a.is_hat),
      (a) => a.project_id,
    );
    const offered = new Set<string>();
    const mine = byProject.get(undefined) ?? [];
    for (const [project, local] of byProject) {
      if (!project) continue;
      for (const h of hatOptions(
        store,
        local,
        mine.filter((h) => places.get(h.id)?.includes(project)),
      ))
        offered.add(h.id);
    }
    return former.map((a) => ({
      ...a,
      ...(places.has(a.id) ? { hat_in: places.get(a.id)?.filter((p) => p !== BASE_PROJECT_ID) } : {}),
      ...(places.has(a.id) && !places.get(a.id)?.includes(BASE_PROJECT_ID) ? { hat_base: false as const } : {}),
      // Turned off, only a chat that has it on goes on showing it.
      ...(a.is_hat && store.myHats.isOff(a.id) ? { is_hat: undefined } : {}),
      ...(a.is_hat && a.project_id && !offered.has(a.id) && !store.myHats.isOff(a.id) ? { hat_duplicate: true } : {}),
    }));
  };
  /** One of the owner's own hats is no agent: it is written from its page alone (rpc/my-hats.ts). */
  const notMine = (id: string): void => {
    if (store.agents.isMine(id)) throw badRequest("that is a hat of the owner's own: they change it in Hats");
  };

  const reviewedCurrent = (id: string, revision: string): AgentRecord => {
    const before = store.agents.get(id);
    if (before?.source === "apc" && before.project_id) apc.register(rootOf(before.project_id));
    const cur = store.agents.get(id);
    if (!cur || !store.agents.active(id)) throw notFound(`agent ${id}`);
    if (agentRevision(store, cur) !== revision)
      throw conflict("The agent changed since this review; read it again before applying the proposal");
    return cur;
  };

  return {
    "agents.list": ({ project_id }) => ({
      agents: project_id === undefined ? agentDirectory(store) : teamIn(project_id),
      // A deleted agent's prompt and settings are gone already; what is left is who it was.
      former: withPlaces(store.agents.former()).map(publicAgent),
    }),
    "agents.tools": () => ({ tools: toolCatalog(tools) }),
    "agents.get": ({ agent }) => {
      const a = store.agents.get(agent);
      if (!a) throw notFound(`agent ${agent}`);
      return { agent: publicAgent(a), prompt: a.prompt, revision: agentRevision(store, a) };
    },

    "agents.create": (p) => {
      checkChoice(p.model_choice);
      if (!p.project_id) {
        if (store.agents.get(p.slug)) throw badRequest(`an agent with id ${p.slug} exists`);
        store.agents.upsert({
          id: p.slug,
          name: p.name,
          role: p.role,
          ...(p.description ? { description: p.description } : {}),
          kind: "agent",
          browser_profile: "shared",
          prompt: p.prompt,
          ...(p.blob ? { blob: p.blob } : {}),
          ...(p.model_choice ? { model_choice: p.model_choice } : {}),
          ...(p.area ? { area: p.area } : {}),
          ...(p.personality ? { personality: p.personality } : {}),
          ...(p.orchestrator ? { orchestrator: true } : {}),
        });
        return fresh(p.slug);
      }
      const root = rootOf(p.project_id);
      onDisk(() =>
        writeNewAgent(
          root,
          p.slug,
          {
            name: p.name,
            role: p.role,
            description: p.description,
            parent: (p.parent && teamOf(p.project_id).find((b) => names(b, p.parent))?.slug) || p.parent,
            icon: p.blob,
            area: p.area,
            personality: p.personality,
            orchestrator: p.orchestrator ? "true" : undefined,
          },
          p.prompt,
        ),
      );
      apc.sync(p.project_id);
      const created = store.agents.forFile(p.project_id, p.slug, []);
      if (!created) throw badRequest("the agent file was written but could not be read back");
      if (p.model_choice) setLocal(created, { model_choice: p.model_choice });
      return fresh(created.id);
    },

    "agents.clone": (p) => cloneAgents(store, apc, p),

    "agents.review_queue": ({ project_id }) => ({ agents: pendingAgentReviews(store, project_id) }),
    "agents.review_ack": (p) => {
      const cur = reviewedCurrent(p.agent, p.if_revision);
      acknowledgeAgentReview(store, cur);
      return { ok: true as const };
    },
    "agents.update": (p) => {
      notMine(p.agent);
      const cur = p.if_revision ? reviewedCurrent(p.agent, p.if_revision) : store.agents.get(p.agent);
      if (!cur) throw notFound(`agent ${p.agent}`);
      const model_choice = p.model_choice;
      checkChoice(model_choice);
      const parent = parentKey(cur, p.parent);
      const definition = {
        name: p.name,
        role: p.role,
        description: p.description,
        parent,
        icon: p.blob,
        area: p.area,
        personality: p.personality,
        // null: back to its project's, so the key leaves the file.
        autonomy: p.autonomy === null ? "" : p.autonomy,
        // false is written too: the owner said this agent is not the head, whatever its role suggests.
        orchestrator: p.orchestrator === undefined ? undefined : String(p.orchestrator),
        rules: p.rules === undefined ? undefined : rulesText(p.rules),
        tools: p.tools,
        skills: p.skills,
        prefer_skills: p.prefer_skills === undefined ? undefined : p.prefer_skills ? "true" : "",
      };
      const edits =
        Object.values(definition).some((v) => v !== undefined) || p.prompt !== undefined || p.slug !== undefined;
      if (edits && cur.source === "apc" && cur.project_id && cur.slug) {
        const root = rootOf(cur.project_id);
        const slug = p.slug ?? cur.slug;
        // Its reports name it by slug: a rename moves them along, so the team chart keeps its shape.
        const reports = slug !== cur.slug ? reportsOf(teamOf(cur.project_id), cur) : [];
        onDisk(() => {
          if (slug !== cur.slug) renameAgentFile(root, cur.slug as string, slug);
          const expected = p.if_revision;
          updateAgentFile(
            root,
            slug,
            definition,
            p.prompt,
            expected
              ? () => {
                  reviewedCurrent(cur.id, expected);
                }
              : undefined,
          );
          for (const r of reports) if (r.slug) updateAgentFile(root, r.slug, { parent: slug });
        });
        apc.sync(cur.project_id);
      } else if (edits) {
        if (p.slug !== undefined) throw badRequest("only project agents have a file to rename");
        const { harness: _h, ...rest } = cur;
        store.agents.upsert({
          ...rest,
          ...(p.name ? { name: p.name } : {}),
          ...(p.role !== undefined ? { role: p.role } : {}),
          ...(p.description !== undefined ? { description: p.description } : {}),
          ...(p.area !== undefined ? { area: p.area || undefined } : {}),
          ...(parent !== undefined ? { parent: parent || undefined } : {}),
          ...(p.autonomy !== undefined ? { autonomy: p.autonomy ?? undefined } : {}),
          ...(p.orchestrator !== undefined ? { orchestrator: p.orchestrator } : {}),
          ...(p.rules !== undefined ? { rules: p.rules ?? undefined } : {}),
          ...(p.prompt !== undefined ? { prompt: p.prompt } : {}),
          ...(p.personality !== undefined ? { personality: p.personality || undefined } : {}),
          ...(p.tools !== undefined ? { tools: p.tools.length ? p.tools : undefined } : {}),
          ...(p.skills !== undefined ? { skills: p.skills.length ? p.skills : undefined } : {}),
          ...(p.blob ? { blob: p.blob } : {}),
        });
      }
      const now = store.agents.get(cur.id) ?? cur;
      if (model_choice !== undefined || p.browser_profile)
        setLocal(now, { browser_profile: p.browser_profile, model_choice });
      if (p.if_revision && p.prompt !== undefined) acknowledgeAgentReview(store, store.agents.get(cur.id) ?? now);
      return fresh(cur.id);
    },

    "agents.archive": async ({ agent, hand_over }, ctx) => {
      notMine(agent);
      const cur = store.agents.get(agent);
      if (!cur) throw notFound(`agent ${agent}`);
      if (cur.kind === "secretary") throw badRequest("the secretary cannot be archived");
      if (cur.project_id && store.projects.get(cur.project_id)?.hats === cur.id)
        throw conflict(`${cur.name} is the one agent its project works with: bring back the others first`);
      if (hand_over && channels) {
        if (ctx.agent || ctx.client || ctx.channel || ctx.flowEvent || ctx.extensionEvent)
          throw unauthorized("only the owner hands an agent's work to the super-agent");
        // Its folder is needed below: found out before anything moves.
        if (cur.source === "apc" && cur.project_id && cur.slug) rootOf(cur.project_id);
        await handOver(store, channels, cur.id);
      }
      // A channel it answers would answer as nobody: the owner picks who takes it over first.
      const answered = store.settings
        .read("channels")
        .filter((c) => c.agent_id === cur.id || contactAgentOf(c) === cur.id)
        .map((c) => c.label);
      if (answered.length)
        throw conflict(`${cur.name} answers ${answered.join(", ")}: choose who answers it in Channels first`);
      let moved: string | undefined;
      if (cur.source === "apc" && cur.project_id && cur.slug) {
        const root = rootOf(cur.project_id);
        const slug = cur.slug;
        // Its reports move up to its own parent (or the top), as in v1: nobody points at an archived file.
        const team = teamOf(cur.project_id);
        const reports = reportsOf(team, cur);
        const up = parentIn(team, cur)?.slug ?? "";
        moved = onDisk(() => {
          for (const r of reports) if (r.slug) updateAgentFile(root, r.slug, { parent: up });
          return archiveAgentFile(root, slug);
        });
        apc.sync(cur.project_id);
      }
      store.agents.archive(cur.id);
      return { ok: true as const, ...(moved ? { moved_to: moved } : {}) };
    },
    "agents.archived": ({ project_id }) => ({ agents: store.agents.archived(project_id).map(publicAgent) }),
    "agents.restore": ({ agent }) => {
      const cur = archivedOne(agent);
      if (cur.source === "apc" && cur.project_id && cur.slug) {
        const root = rootOf(cur.project_id);
        const slug = cur.slug;
        onDisk(() => restoreAgentFile(root, slug));
        // The sync finds the file again and lists the agent as active, with what the owner set in APX.
        apc.sync(cur.project_id);
      }
      store.agents.unarchive(cur.id);
      const back = store.agents.get(cur.id);
      if (!back) throw notFound(`agent ${agent}`);
      return publicAgent(back);
    },
    "agents.delete": ({ agent }) => {
      const cur = archivedOne(agent);
      if (cur.source === "apc" && cur.project_id && cur.slug) {
        const root = rootOf(cur.project_id);
        const slug = cur.slug;
        onDisk(() => deleteArchivedAgentFiles(root, slug));
      }
      store.memories.removeAgentNotes(cur.id);
      const { [cur.id]: _guide, ...guides } = store.settings.read("others_guide");
      store.settings.write("others_guide", guides);
      attentionGrants(store).forget(cur.id);
      store.agents.purge(cur.id);
      return { ok: true as const };
    },
  } satisfies Partial<Handlers>;
}
