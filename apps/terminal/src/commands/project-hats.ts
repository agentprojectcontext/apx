// apx projects hats / threads hat: one agent in a project, and what its agents were as hats it puts on.
import type { Hat, HatsBlocker, HatsLimit, HatsPreview } from "@apx/protocol";
import type { ApxClient } from "@apx/protocol/client";

type Options = { agent?: string; apply?: boolean; id?: string; revision?: string; json?: boolean };
const usage =
  "usage: apx projects hats <project> [--agent <agent>] [--json] [--apply --agent <agent> --id <preview-id> --revision <revision>] | apx projects hats undo <project>";

const WHY: Record<HatsBlocker, string> = {
  no_agents: "it has no agents of its own",
  folder_missing: "its folder is not on this computer now",
  active_work: "work is going on there; wait for it or stop it",
  kept_work: "tasks stopped or waiting for you keep work to go on with; let them go on or delete them",
  agent_move: "an agent is being moved; finish or recover that move first",
  answers_channel: "one of its agents answers people on a channel; choose who answers there first",
  flow_binding: "a Flow uses one of its agents; change the Flow first",
};

const LOST: Record<HatsLimit, string> = {
  reads: "it only read",
  asks: "it asked you more",
  tools: "its tool list",
  rules: "its permission rules",
};

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const hatLine = (h: Hat): string =>
  [
    `  ${h.slug.padEnd(20)} ${h.name}${h.role ? ` · ${h.role}` : ""}`,
    ...(h.model ? [`${h.model}${h.model_used ? "" : " (not one of your models: left out)"}`] : []),
  ].join(" · ");

function previewText(p: HatsPreview): string {
  const more = p.routines.filter((r) => r.asks_more);
  const kept = p.routines.filter((r) => r.keeps);
  const others = p.agents.filter((a) => a.id !== p.agent?.id);
  const hat = (id: string) => p.hats.find((h) => h.id === id)?.name ?? id;
  return [
    `${p.project_name}: ${p.agent?.name ?? "one agent"} would work alone there, with its own memory and permissions, and these hats:`,
    ...p.hats.map(hatLine),
    ...(others.length
      ? ["To keep another one instead (--agent <id>):", ...others.map((a) => `  ${a.id}  ${a.name}`)]
      : []),
    ...(p.limits.length
      ? [
          `As hats these no longer hold anyone back; ${p.agent?.name ?? "the agent"} works with its own permissions:`,
          ...p.limits.map((l) => `  - ${hat(l.hat)}: ${l.lost.map((x) => LOST[x]).join(", ")}`),
        ]
      : []),
    `Notes that become the project's: ${p.notes}${p.notes_apart ? ` · ${p.notes_apart} of agents shared by all projects stay apart` : ""}`,
    `Tasks: ${p.tasks} · chats: ${p.chats}${p.chats_read_only ? ` · ${count(p.chats_read_only, "chat")} kept only to read` : ""}`,
    `Routines: ${p.routines.length}, each run with its hat on${more.length ? ` · now ask more: ${more.map((r) => r.name).join(", ")}` : ""}${kept.length ? ` · keep their stricter mode: ${kept.map((r) => `${r.name} (${r.keeps})`).join(", ")}` : ""}`,
    ...(p.blockers.length
      ? [
          "Not possible yet:",
          ...p.blockers.map((b) => `  - ${WHY[b.code]}${b.names.length ? `: ${b.names.join(", ")}` : ""}`),
        ]
      : [
          "Nothing has changed. To switch:",
          `  apx projects hats ${p.project} --apply --agent ${p.agent?.id} --id ${p.id} --revision ${p.revision}`,
        ]),
  ].join("\n");
}

/** Shows what a project's switch would change (or its hats, once switched); applies only what was read. */
export async function projectHats(client: ApxClient, args: string[], o: Options = {}): Promise<void> {
  if (args[0] === "undo") {
    if (args.length !== 2 || !args[1] || o.apply || o.agent || o.id || o.revision) throw new Error(usage);
    const r = await client.call("projects.hats_restore", { project: args[1] });
    console.log(
      o.json
        ? JSON.stringify(r, null, 2)
        : `Undone: ${count(r.hats, "agent is", "agents are")} back${r.kept ? ` · ${count(r.kept, "change made since stays", "changes made since stay")}` : ""}`,
    );
    return;
  }
  const [project, ...rest] = args;
  if (!project || rest.length) throw new Error(usage);
  if (o.apply ? !o.agent || !o.id || !o.revision : o.id || o.revision) throw new Error(usage);
  if (o.apply && o.agent && o.id && o.revision) {
    const r = await client.call("projects.hats_apply", { project, agent: o.agent, id: o.id, revision: o.revision });
    console.log(
      o.json
        ? JSON.stringify(r, null, 2)
        : `Done: ${count(r.hats, "hat")}, ${count(r.notes, "note")}, ${count(r.tasks, "task")}, ${count(r.chats, "chat")}. Undo: apx projects hats undo ${project}`,
    );
    return;
  }
  const now = await client.call("projects.hats", { project });
  if (now.on) {
    console.log(
      o.json
        ? JSON.stringify(now, null, 2)
        : [
            `It works with one agent${now.agent ? `, ${now.agent.name}` : ""}. Its hats:`,
            ...now.hats.map(hatLine),
            `Undo: apx projects hats undo ${project}`,
          ].join("\n"),
    );
    return;
  }
  const seen = await client.call("projects.hats_preview", { project, ...(o.agent ? { agent: o.agent } : {}) });
  console.log(o.json ? JSON.stringify(seen, null, 2) : previewText(seen));
}

/** Puts a hat on in a chat, or takes it off. */
export async function threadHat(client: ApxClient, [thread, hat, ...rest]: string[]): Promise<void> {
  if (!thread || !hat || rest.length) throw new Error("usage: apx threads hat <thread> <hat>|off");
  const r = await client.call("threads.hat", { thread, hat: hat === "off" ? null : hat });
  console.log(r.hat ? `Hat on: ${r.hat.name}` : "No hat on");
}
