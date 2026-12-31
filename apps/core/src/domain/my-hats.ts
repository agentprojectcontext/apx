// The owner's own hats (DECISIONS.md#d-322): written in APX, of no project, for the one agent of each project they let
// use them, and for every agent of the base project (BASE_PROJECT_ID) while it uses them. One is a row beside the hats projects have (`agents.archived` = AGENT_HAT) with no project, so chats, tasks
// and routines name either the same way.
import { randomBytes } from "node:crypto";
import { BASE_PROJECT_ID } from "@apx/protocol";
import { sql as raw } from "kysely";
import { conflict, notFound } from "../errors.ts";
import { AGENT_HAT, type AgentRecord, type agentsRepo } from "./agents.ts";
import { projectHatsRepo } from "./project-hats-move.ts";
import type { settingsRepo } from "./settings.ts";
import { now, qb, type Sql } from "./sql.ts";

/** Which of the owner's hats a project uses: all, the ones written later too, or the ones picked. */
export type HatPick = "all" | string[];
export type MyHat = {
  name: string;
  description: string;
  prompt: string;
  skills: string[];
  prefer_skills?: boolean | undefined;
  model: string | undefined;
  /** Its drawing; without one, the one that goes with its name. */
  shape: string | undefined;
};

const slugOf = (name: string): string =>
  name
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 40) || "hat";

export function myHatsRepo(
  q: Sql,
  agents: ReturnType<typeof agentsRepo>,
  settings: ReturnType<typeof settingsRepo>,
  changed: () => void,
) {
  const switched = projectHatsRepo(q, changed);
  /** The project's one agent, when it works with one. */
  const agentOf = (project: string): string | undefined =>
    q.one(qb.selectFrom("projects").select("hats").where("id", "=", project))?.hats ?? undefined;
  /** Until the owner says: all of them, but none in a project whose own agents became its hats. */
  const pick = (project: string): HatPick => {
    const said = settings.read("hat_picks")[project];
    return said ?? (switched.receipt(project)?.state === "on" ? [] : "all");
  };
  const uses = (project: string, hat: string): boolean => {
    const picked = pick(project);
    return picked === "all" || picked.includes(hat);
  };
  const setLook = (id: string, shape: string | undefined): void => {
    const { [id]: _was, ...rest } = settings.read("hat_looks");
    settings.write("hat_looks", shape ? { ...rest, [id]: shape } : rest);
  };
  const setOff = (id: string, off: boolean): void => {
    const rest = settings.read("hats_off").filter((x) => x !== id);
    settings.write("hats_off", off ? [...rest, id] : rest);
  };
  const one = (id: string): AgentRecord => {
    const hat = agents.mine().find((h) => h.id === id);
    if (!hat) throw notFound(`hat ${id}`);
    return hat;
  };

  return {
    pick,
    /** The owner's hats this project's agent may put on; none where it has no one agent. */
    usedIn: (project: string): AgentRecord[] =>
      project === BASE_PROJECT_ID || agentOf(project) ? agents.mine().filter((h) => uses(project, h.id)) : [],
    /** Where each of the owner's hats may be put on, by hat. */
    places(): Map<string, string[]> {
      const mine = agents.mine();
      const out = new Map(mine.map((h) => [h.id, [] as string[]]));
      const theirs = q.all(qb.selectFrom("projects").select("id").where("hats", "is not", null));
      for (const { id } of [{ id: BASE_PROJECT_ID }, ...theirs])
        for (const h of mine) if (uses(id, h.id)) out.get(h.id)?.push(id);
      return out;
    },
    /** What goes on without it if it is deleted: chats with it on, open tasks and routines given to it. */
    inUse(id: string): { chats: number; tasks: number; routines: number } {
      const n = (row: { n: number } | undefined) => Number(row?.n ?? 0);
      const count = raw<number>`count(*)`.as("n");
      return {
        chats: n(
          q.one(
            qb
              .selectFrom("threads")
              .select(count)
              .where(raw<string>`json_extract(context, '$.hat')`, "=", id)
              .where("archived", "=", 0),
          ),
        ),
        tasks: n(q.one(qb.selectFrom("tasks").select(count).where("hat", "=", id).where("state", "=", "open"))),
        routines: n(q.one(qb.selectFrom("routines").select(count).where("agent_id", "=", id))),
      };
    },
    /** `agents`: the team of a project that never had to choose who stays. */
    setPick(project: string, picked: HatPick, team: readonly string[]): void {
      if (project !== BASE_PROJECT_ID && !agentOf(project)) {
        const [only, ...more] = team;
        if (!only || more.length) throw conflict("only a project that works with one agent has hats");
        switched.single(project, only);
        // One the owner undid keeps its agents apart until they switch it again.
        if (!agentOf(project)) throw conflict("only a project that works with one agent has hats");
      }
      const known = new Set(agents.mine().map((h) => h.id));
      const kept = picked === "all" ? picked : [...new Set(picked)].filter((id) => known.has(id));
      settings.write("hat_picks", { ...settings.read("hat_picks"), [project]: kept });
      changed();
    },
    isOff: (id: string): boolean => settings.read("hats_off").includes(id),
    /** Any hat, the owner's or a project's: off, nothing offers it, and a chat that has it on keeps it. */
    setOff(id: string, off: boolean): void {
      if (!agents.isHat(id)) throw notFound(`hat ${id}`);
      setOff(id, off);
      changed();
    },
    /** The drawing of any hat, the owner's or a project's. */
    setLook(id: string, shape: string): void {
      if (!agents.isHat(id)) throw notFound(`hat ${id}`);
      setLook(id, shape);
      changed();
    },
    save(id: string | undefined, hat: MyHat): AgentRecord {
      const saved = q.tx(() => {
        const taken = new Set(agents.mine().flatMap((h) => (h.id === id ? [] : [h.slug])));
        const base = slugOf(hat.name);
        let slug = id ? (one(id).slug ?? base) : base;
        for (let n = 2; !id && taken.has(slug); n++) slug = `${base}-${n}`;
        const key = id ?? `hat_${randomBytes(8).toString("hex")}`;
        const row = {
          name: hat.name,
          description: hat.description || null,
          prompt: hat.prompt,
          extra: JSON.stringify(
            hat.skills.length
              ? {
                  skills: hat.skills,
                  prefer_skills: hat.prefer_skills ?? (id ? (one(id).prefer_skills ?? !one(id).skills?.length) : true),
                }
              : {},
          ),
          model_choice: hat.model ? JSON.stringify({ model: hat.model, router: true }) : null,
          slug,
        };
        if (id) q.run(qb.updateTable("agents").set(row).where("id", "=", id));
        else
          q.run(
            qb.insertInto("agents").values({
              ...row,
              id: key,
              role: "",
              kind: "agent",
              browser_profile: "isolated",
              created_at: now(),
              source: "local",
              archived: AGENT_HAT,
            }),
          );
        setLook(key, hat.shape);
        return key;
      });
      changed();
      return one(saved);
    },
    /** Gone everywhere: chats and tasks go on without it, and a routine runs as its project's agent. */
    remove(id: string): void {
      one(id);
      q.tx(() => {
        q.run(
          qb
            .updateTable("threads")
            .set({
              context: raw<string>`json_set(json_remove(context, '$.hat', '$.hat_said'), '$.hat_off', json('true'))`,
            })
            .where(raw<string>`json_extract(context, '$.hat')`, "=", id),
        );
        q.run(qb.updateTable("tasks").set({ hat: null }).where("hat", "=", id));
        q.run(qb.updateTable("memories").set({ hat: null }).where("hat", "=", id));
        for (const r of q.all(qb.selectFrom("routines").select(["id", "project_id"]).where("agent_id", "=", id))) {
          const agent = r.project_id ? agentOf(r.project_id) : undefined;
          // With nobody to run it, it waits for the owner instead of failing each time.
          q.run(
            qb
              .updateTable("routines")
              .set(agent ? { agent_id: agent } : { enabled: 0 })
              .where("id", "=", r.id),
          );
        }
        q.run(qb.deleteFrom("agents").where("id", "=", id));
        setLook(id, undefined);
        setOff(id, false);
        const picks = Object.entries(settings.read("hat_picks"));
        settings.write(
          "hat_picks",
          Object.fromEntries(picks.map(([p, ids]) => [p, ids === "all" ? ids : ids.filter((x) => x !== id)])),
        );
      });
      changed();
    },
  };
}
