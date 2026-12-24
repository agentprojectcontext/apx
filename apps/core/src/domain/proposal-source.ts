// What outside content the turn that proposes a task had read, for its card (DECISIONS.md#d-322). Narrow on purpose:
// the agent's own commands, files and chats are its work, not outside content.
import type { ProposalFrom } from "@apx/protocol";
import { type Origin, outsideAgent } from "./runs.ts";
import type { Store } from "./store.ts";
import { MAX_STAGES_BACK } from "./task-active.ts";

/** Each untrusted envelope that counts, by its tag; any other (command output, files, chats…) does not. */
const KINDS: Record<string, ProposalFrom> = {
  web_page: "web",
  web_search: "web",
  web_snapshot: "web",
  web_text: "web",
  web_javascript: "web",
  video: "web",
  email: "mail",
  emails: "mail",
  channel_message: "contact",
  channel_question: "contact",
  contact_question: "contact",
  contact_request: "contact",
  contact_requests: "contact",
  room_message: "contact",
  room_messages: "contact",
  imessages: "contact",
  widget_message: "contact",
  mcp_result: "app",
  own_result: "app",
  extension_context: "app",
  asana: "app",
  calendar: "app",
  spreadsheet: "app",
  files: "app",
  flow_event: "app",
};
const ORDER: readonly ProposalFrom[] = ["contact", "mail", "web", "app"];
const ENVELOPE = /<([a-z_]+)\b[^>]*trust=\\*"untrusted\\*"/g;
/** Earlier turns of the chat still in the proposing turn's context. */
const EARLIER_RUNS = 10;

const fromOrigin = (o: Origin | undefined): ProposalFrom | undefined => {
  if (!o) return undefined;
  if (o.kind === "mail") return "mail";
  if ((o.kind === "channel" && o.role === "contact") || o.kind === "hours_began") return "contact";
  if (o.kind === "agent" && outsideAgent(o.id)) return "app";
  return undefined;
};

/** Whether something outside started this turn (mail, a contact, an outside app), or the turn it carries on for. */
export function fromOutside(store: Store, runId: string, depth = 0): boolean {
  const origin = store.runs.get(runId)?.input?.origin;
  if (fromOrigin(origin)) return true;
  const above =
    origin?.kind === "agent" ? origin.run_id : origin?.kind === "plan_continue" ? origin.from_run : undefined;
  return Boolean(above && depth < 8 && fromOutside(store, above, depth + 1));
}

/**
 * The kind of outside content the run `runId` (and the `earlier` turns before it in its chat) read, or undefined for
 * none.
 */
export function proposalFrom(store: Store, runId: string, earlier = EARLIER_RUNS): ProposalFrom | undefined {
  const found = new Set<ProposalFrom>();
  // Nearest first, and each turn once: a month of looks in a few chats leads back to the same ones many times.
  const from = [{ id: runId, depth: 0 }];
  const seen = new Set([runId]);
  const read = new Set<string>();
  const follow = (id: string, depth: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    from.push({ id, depth });
  };
  for (const { id, depth } of from) {
    const run = store.runs.get(id);
    if (!run) continue;
    // Newest first: this run and the ones before it, never a later one.
    const recent = store.runs.list(run.thread_id, EARLIER_RUNS * 2);
    const at = recent.findIndex((r) => r.id === run.id);
    for (const r of at < 0 ? [run] : recent.slice(at, at + earlier)) {
      if (read.has(r.id)) continue;
      read.add(r.id);
      const origin = r.input?.origin;
      const kind = fromOrigin(origin);
      if (kind) found.add(kind);
      // A brief from a turn that read outside content: what that turn read.
      if (origin?.kind === "agent" && origin.outside && depth < 3) follow(origin.run_id, depth + 1);
      // A stage's chat starts from what the one before it left: what that one read counts here too.
      if (origin?.kind === "task_continue" && origin.stage && origin.from_run && depth < MAX_STAGES_BACK)
        follow(origin.from_run, depth + 1);
      for (const text of [r.input?.text ?? "", ...store.runs.steps(r.id).map((s) => s.result ?? "")])
        for (const [, tag] of text.matchAll(ENVELOPE)) {
          const k = tag ? KINDS[tag] : undefined;
          if (k) found.add(k);
        }
    }
  }
  return ORDER.find((k) => found.has(k));
}

/** The mark that says the most of two: a proposal keeps where its text came from, whoever edits it after. */
export const strongestFrom = (a: ProposalFrom | undefined, b: ProposalFrom | undefined): ProposalFrom | undefined =>
  ORDER.find((k) => k === a || k === b);
