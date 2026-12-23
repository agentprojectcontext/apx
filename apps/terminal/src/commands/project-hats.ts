// apx projects hats / threads hat: one agent in a project, and what its agents were as hats it puts on.
import type { Hat, HatsBlocker, HatsPreview } from "@apx/protocol";
import type { ApxClient } from "@apx/protocol/client";

type Options = { apply?: boolean; id?: string; revision?: string; json?: boolean };
const usage =
  "usage: apx projects hats <project> [--json] [--apply --id <preview-id> --revision <revision>] | apx projects hats undo <project>";

const WHY: Record<HatsBlocker, string> = {
  no_agents: "it has no agents of its own",
  no_super_agent: "there is no super-agent to work there",
  folder_missing: "its folder is not on this computer now",
  active_work: "work is going on there; wait for it or stop it",
  agent_move: "an agent is being moved; finish or recover that move first",
  answers_channel: "one of its agents answers people on a channel; choose who answers there first",
  flow_binding: "a Flow uses one of its agents; change the Flow first",
};

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const hatLine = (h: Hat): string =>
  [
    `  ${h.slug.padEnd(20)} ${h.name}${h.role ? ` · ${h.role}` : ""}`,
    ...(h.mode ? [`mode ${h.mode}`] : []),
    ...(h.model ? [`${h.model}${h.model_used ? "" : " (not one of your models: left out)"}`] : []),
  ].join(" · ");

function previewText(p: HatsPreview): string {
  const more = p.routines.filter((r) => r.asks_more);
  return [
    `${p.project_name}: ${p.agent?.name ?? "one agent"} would work alone there, with these hats:`,
    ...p.hats.map(hatLine),
    `Notes that become the project's: ${p.notes}${p.notes_apart ? ` · ${p.notes_apart} of agents shared by all projects stay apart` : ""}`,
    `Tasks: ${p.tasks} · chats: ${p.chats}${p.chats_read_only ? ` · ${count(p.chats_read_only, "chat")} kept only to read` : ""}`,
    `Routines: ${p.routines.length}, each run with its hat on${more.length ? ` · now ask more: ${more.map((r) => r.name).join(", ")}` : ""}`,
    ...(p.blockers.length
      ? [
          "Not possible yet:",
          ...p.blockers.map((b) => `  - ${WHY[b.code]}${b.names.length ? `: ${b.names.join(", ")}` : ""}`),
        ]
      : [
          "Nothing has changed. To switch:",
          `  apx projects hats ${p.project} --apply --id ${p.id} --revision ${p.revision}`,
        ]),
  ].join("\n");
}

/** Shows what a project's switch would change (or its hats, once switched); applies only what was read. */
export async function projectHats(client: ApxClient, args: string[], o: Options = {}): Promise<void> {
  if (args[0] === "undo") {
    if (args.length !== 2 || !args[1] || o.apply || o.id || o.revision) throw new Error(usage);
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
  if (o.apply ? !o.id || !o.revision : o.id || o.revision) throw new Error(usage);
  if (o.apply && o.id && o.revision) {
    const r = await client.call("projects.hats_apply", { project, id: o.id, revision: o.revision });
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
            "It works with one agent. Its hats:",
            ...now.hats.map(hatLine),
            `Undo: apx projects hats undo ${project}`,
          ].join("\n"),
    );
    return;
  }
  const seen = await client.call("projects.hats_preview", { project });
  console.log(o.json ? JSON.stringify(seen, null, 2) : previewText(seen));
}

/** Puts a hat on in a chat, or takes it off. */
export async function threadHat(client: ApxClient, [thread, hat, ...rest]: string[]): Promise<void> {
  if (!thread || !hat || rest.length) throw new Error("usage: apx threads hat <thread> <hat>|off");
  const r = await client.call("threads.hat", { thread, hat: hat === "off" ? null : hat });
  console.log(r.hat ? `Hat on: ${r.hat.name}` : "No hat on");
}
