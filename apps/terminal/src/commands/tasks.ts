// apx tasks: the office board from the terminal.
import fs from "node:fs";
import { stripVTControlCharacters } from "node:util";
import type { ApxClient } from "@apx/protocol/client";
import { planSteps } from "@apx/protocol/task-plan";
import { authorOf, messageText, planText } from "./threads.ts";

function print(text: string): void {
  const plain = stripVTControlCharacters(text);
  console.log(
    [...plain]
      .filter((char) => {
        const code = char.codePointAt(0) ?? 0;
        return char === "\n" || char === "\t" || (code >= 32 && (code < 127 || code > 159));
      })
      .join(""),
  );
}

const USAGE = `apx tasks [--project p]                 Open tasks by column
apx tasks add <title…> [--project p] [--agent a] [--person name --owed me|them] [--due 2026-10-05]
                         [--start 2026-10-05T09:00]   Its agent starts then, not at once
apx tasks show <id>                      Its request, summary, main session and result
apx tasks edit <id> [--title t] [--desc d | --desc-file f|-] [--agent a] [--due d] [--start d] [--tags a,b]
                    [--reviewer owner|<agent>] [--parent <id>]   Change only what is given; --parent "" detaches
                                         --agent "", --due "", --start "" clear them
apx tasks commitments                    What you owe and what you are owed
apx tasks settle <id> kept|missed|dropped [note…]
apx tasks settle <id> renegotiated --due <date> [note…]
                                         How a commitment went; renegotiated keeps it open with the new date
apx tasks move <id> <column>
apx tasks done|drop|reopen <id>
apx tasks say <id> <text…>               Send to the responsible agent's main session`;

type Opts = {
  project?: string | undefined;
  parent?: string | undefined;
  agent?: string | undefined;
  person?: string | undefined;
  owed?: string | undefined;
  due?: string | undefined;
  start?: string | undefined;
  reviewer?: string | undefined;
  title?: string | undefined;
  desc?: string | undefined;
  descFile?: string | undefined;
  tags?: string | undefined;
};

const when = (iso: string) => new Date(iso).toLocaleString();

/** tasks.update params for `apx tasks edit`: only the fields given; "" clears the agent and the due date. */
export function taskEditOf(
  task: string,
  o: Opts,
  readFile = (f: string) => fs.readFileSync(f === "-" ? 0 : f, "utf8"),
) {
  if (o.desc !== undefined && o.descFile) throw new Error("give the description as --desc or --desc-file, not both");
  const description = o.descFile ? readFile(o.descFile) : o.desc;
  const patch = {
    ...(o.title !== undefined ? { title: o.title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(o.agent !== undefined ? { assignee: o.agent || null } : {}),
    ...(o.parent !== undefined ? { parent: o.parent || null } : {}),
    ...(o.due !== undefined ? { due_at: o.due || null } : {}),
    ...(o.start !== undefined ? { start_at: o.start || null } : {}),
    ...(o.reviewer !== undefined ? { reviewer: o.reviewer || null } : {}),
    ...(o.tags !== undefined
      ? {
          tags: o.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        }
      : {}),
  };
  if (!Object.keys(patch).length) throw new Error(`nothing to change\n\n${USAGE}`);
  return { task, ...patch };
}

export async function tasks(client: ApxClient, [sub, id, ...rest]: string[], opts: Opts): Promise<void> {
  if (sub === "help") {
    print(USAGE);
    return;
  }
  if (sub === "show" && id) {
    const {
      task: t,
      sessions,
      primary_session,
      result,
      contact_updates,
    } = await client.call("tasks.get", { task: id });
    print(`${t.id}  ${t.title}`);
    const fields: [string, string | undefined][] = [
      [
        "Status",
        `${t.status}${t.state === "open" ? "" : ` (${t.state})`}${t.awaits_owner ? " · waiting for you" : ""}${t.state === "open" && t.proposed ? " · proposed, awaiting acceptance" : ""}`,
      ],
      ["Agent", t.assignee && t.hat ? `${t.assignee} · hat ${t.hat}` : t.assignee],
      ["Project", t.project_id],
      ["Due", t.due_at && when(t.due_at)],
      ["Starts", t.start_at && when(t.start_at)],
      ["Reviewer", t.status === "review" ? (t.reviewer ?? "you") : undefined],
      ["Tags", t.tags.join(", ") || undefined],
      ["Person", t.person_name && `${t.person_name} · ${t.owed_by === "person" ? "owed to you" : "you owe it"}`],
      ["Main session", primary_session?.id],
      ["Worked in", sessions.map((x) => x.id).join(", ") || undefined],
    ];
    for (const [label, value] of fields) if (value) print(`${`${label}:`.padEnd(11)}${value}`);
    for (const source of t.asked ?? [])
      print(
        `\nOriginal request (${when(source.at)}):\n${source.text}${source.thread_id && source.message_id ? `\nSource: ${source.thread_id} / ${source.message_id}` : ""}`,
      );
    for (const update of contact_updates ?? [])
      print(
        `\nContact update (${when(update.at)}):\n${[update.summary, update.when, update.details].filter(Boolean).join("\n")}`,
      );
    if (t.goal) print(`\nGoal: ${t.goal}`);
    if (t.description.trim()) print(`\nWorking summary:\n${t.description.trim()}`);
    if (result) print(`\nResult:\n${result.text}`);
    if (t.plan?.trim()) {
      const steps = planSteps(t.plan);
      print(`\n${steps ? planText("Agent's plan", steps) : `Agent's plan\n${t.plan.trim()}`}`);
    }
    // Comments live in the task's own conversation.
    const { messages } = await client.call("threads.get", { thread: t.thread_id });
    const comments = messages.filter((m) => m.author.kind !== "system" && messageText(m).trim());
    if (comments.length) print("\nEarlier comments (read-only)");
    for (const m of comments) print(`  ${when(m.created_at)}  ${authorOf(m.author)}\n    ${messageText(m)}`);
    return;
  }
  if (sub === "edit" && id) {
    const t = await client.call("tasks.update", taskEditOf(id, opts));
    print(
      `${t.id}  saved · ${t.title}${t.assignee ? `  · ${t.assignee}` : ""}${t.due_at ? `  · due ${when(t.due_at)}` : ""}`,
    );
    return;
  }
  if (sub === "add") {
    const title = [id, ...rest].filter(Boolean).join(" ");
    if (!title) throw new Error(USAGE);
    const t = await client.call("tasks.create", {
      title,
      ...(opts.project ? { project: opts.project } : {}),
      ...(opts.agent ? { assignee: opts.agent } : {}),
      ...(opts.person ? { person: opts.person, owed_by: opts.owed === "them" ? "person" : "owner" } : {}),
      ...(opts.due ? { due_at: opts.due } : {}),
      ...(opts.start ? { start_at: opts.start } : {}),
    });
    print(
      `${t.id}  ${t.status}${t.start_at ? `  starts ${when(t.start_at)}` : ""}${t.due_at ? `  due ${new Date(t.due_at).toLocaleString()}` : ""}`,
    );
    return;
  }
  if (sub === "commitments") {
    const { tasks: list } = await client.call("tasks.list", { commitments: true });
    for (const [label, owed] of [
      ["You owe", "owner"],
      ["Owed to you", "person"],
    ] as const) {
      const rows = list.filter((t) => t.owed_by === owed);
      if (!rows.length) continue;
      print(`\n${label}`);
      for (const t of rows)
        print(
          `  ${t.id}  ${t.title}  · ${t.person_name}${t.due_at ? `  · due ${new Date(t.due_at).toLocaleString()}` : ""}`,
        );
    }
    if (!list.length) print("(no open commitments)");
    return;
  }
  if (sub === "settle" && id && rest[0]) {
    const [outcome, ...note] = rest;
    if (outcome !== "kept" && outcome !== "missed" && outcome !== "dropped" && outcome !== "renegotiated")
      throw new Error(USAGE);
    const t = await client.call("tasks.settle", {
      task: id,
      outcome,
      ...(opts.due ? { due_at: opts.due } : {}),
      ...(note.length ? { note: note.join(" ") } : {}),
    });
    print(`${t.id}  ${outcome}${t.state === "open" && t.due_at ? `  · due ${when(t.due_at)}` : ""}`);
    return;
  }
  if (sub === "move" && id && rest[0]) {
    await client.call("tasks.update", { task: id, status: rest[0] });
    return;
  }
  if ((sub === "done" || sub === "drop" || sub === "reopen") && id) {
    // From an agent's command it would close as the owner, with no note of what was verified (DECISIONS.md#d-162).
    if (process.env.APX_AGENT !== undefined)
      throw new Error(
        `apx tasks ${sub} acts as the owner, so it does not run inside an agent's command: use task_close.`,
      );
    await client.call("tasks.close", {
      task: id,
      state: sub === "done" ? "done" : sub === "drop" ? "dropped" : "open",
    });
    return;
  }
  if (sub === "say" && id && rest.length) {
    if (process.env.APX_AGENT !== undefined)
      throw new Error("apx tasks say speaks as the owner; continue in your task session instead.");
    const detail = await client.call("tasks.get", { task: id });
    if (!detail.primary_session) throw new Error("Assign the task and wait for its main session before sending.");
    await client.call("threads.send", { thread: detail.primary_session.id, text: rest.join(" "), mode: "queue" });
    print("Sent to the task's main session");
    return;
  }
  if (sub) throw new Error(USAGE);
  const { tasks: list, columns } = await client.call("tasks.list", opts.project ? { project: opts.project } : {});
  for (const c of columns) {
    const cards = list.filter((t) => t.status === c.id);
    if (!cards.length) continue;
    print(`\n${c.label}`);
    for (const t of cards)
      print(
        `  ${t.id}  ${t.title}${t.assignee ? `  · ${t.hat ?? t.assignee}` : ""}${t.awaits_owner ? "  · waiting for you" : ""}${t.state === "open" && t.proposed ? "  · proposed, awaiting acceptance" : ""}`,
      );
  }
  if (!list.length) print(`(no open tasks)\n\n${USAGE}`);
}
