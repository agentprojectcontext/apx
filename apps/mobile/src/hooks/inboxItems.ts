import { noticeTarget } from "../../../../packages/protocol/src/notice-target.ts";
import { needsComputerReview } from "../approvalReview.ts";
import { textOrder } from "../format.ts";
import type { Key } from "../i18n/index.ts";
import { personChat } from "../tasks/requests.ts";
import { askedByPerson } from "../tasks/taskStands.ts";
import type { IconName } from "../ui/Icon";
import type { Tone } from "../ui/tone.ts";
import { channelName } from "./chatSelectors.ts";
import type { Notice, Workspace } from "./useWorkspace";

/** What the card's main button does. */
export type InboxAction =
  | { kind: "approve"; input: string; scope?: "session" | "always" }
  | { kind: "open"; thread?: string }
  /** The task's own page: what a contact asked for has no conversation of its own. */
  | { kind: "task"; task: string }
  /** What a person asked goes to an agent: who and where is picked in a sheet. */
  | { kind: "start"; task: string }
  | { kind: "place"; place: "tasks" }
  /** A project with two versions of its agents: its page asks which stays. */
  | { kind: "folder"; project: string }
  /** Someone who wrote on a channel and waits to be let in. */
  | { kind: "pairing"; code: string; decision: "contact" | "deny" }
  | { kind: "rerun"; routine: string }
  /** A delegated session a limit stopped: one more turn. */
  | { kind: "continue"; session: string }
  /** A calendar event's reminders stop, for it and the rest of its series. */
  | { kind: "muteEvent"; series: string; title: string }
  | { kind: "dismiss" };

/** One card in the inbox: something an agent or the office is waiting on the owner for. */
export type InboxItem = {
  id: string;
  label: Key;
  tone: Tone;
  context: string;
  at: string;
  title: string;
  body?: string;
  /** Where a stranger writes from (a number, an address): their name is only what they chose. */
  from?: string;
  reviewOnComputer?: boolean;
  /** Words shown apart, quoted (a question's options, what a confirmation would do). */
  quote?: string;
  agentId?: string;
  /** An outside engine's session: its face instead of the agent that opened it. */
  engine?: string | undefined;
  icon?: IconName;
  primary: { label: Key; action: InboxAction };
  secondary: { label: Key; action: InboxAction };
  /** More than two ways to go on: approvals that last longer than once, or seeing a request before deciding. */
  more?: Array<{ label: Key; action: InboxAction }>;
  /** The notice behind it, marked read when the owner acts on the card. */
  notice?: Notice;
};

type Data = Pick<
  Workspace,
  "notices" | "inputs" | "threads" | "projects" | "routines" | "tasks" | "channels" | "pairings"
>;

const DONE = { label: "done", action: { kind: "dismiss" } } as const;
/** Opens the conversation when there is one; without it the card only has "Done", never a button that opens nothing. */
const viewOr = (thread: string | undefined) =>
  thread ? ({ label: "view", action: { kind: "open", thread } } as const) : DONE;

/** Waiting inputs first (newest first), then unread notices; a notice about an input that no longer waits is gone. */
export function inboxItems(data: Data): InboxItem[] {
  const projectOf = (threadId?: string) => {
    const thread = data.threads.find((item) => item.id === threadId);
    const project = data.projects.find((item) => item.id === thread?.project_id);
    // A task's session is named after its stage: what the owner knows it by is the task.
    const task = thread?.task_id ? data.tasks.find((item) => item.id === thread.task_id) : undefined;
    return { thread, name: project?.name, about: task?.title ?? thread?.title };
  };
  const ctx = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" · ");
  const inputs = data.inputs
    .filter((input) => input.state === "pending")
    .map((input): InboxItem => {
      const { thread, name, about } = projectOf(input.thread_id);
      const notice = data.notices.find((item) => item.kind === "input" && item.ref === input.id);
      const confirm = input.kind === "confirm";
      const reviewOnComputer = needsComputerReview(input);
      // Browser code must be reviewed in full in the chat, not approved from a truncated preview.
      const reviewInChat =
        reviewOnComputer ||
        input.tool === "browser_evaluate" ||
        input.approval_scopes?.some((s) => s === "tab" || s === "turn");
      const scopes = confirm && !reviewInChat ? (input.approval_scopes ?? []) : [];
      const more = [
        ...(scopes.includes("session")
          ? [
              {
                label: "approveSession" as const,
                action: { kind: "approve" as const, input: input.id, scope: "session" as const },
              },
            ]
          : []),
        ...(scopes.includes("always")
          ? [
              {
                label: "approveAlways" as const,
                action: { kind: "approve" as const, input: input.id, scope: "always" as const },
              },
            ]
          : []),
      ];
      return {
        id: `input:${input.id}`,
        label: confirm ? "inboxApproval" : "inboxQuestion",
        tone: confirm ? "violet" : "info",
        context: ctx(name, about),
        at: notice?.created_at ?? "",
        title: input.prompt,
        body: input.deletion ? input.deletion.items.join("\n") : input.detail,
        reviewOnComputer,
        quote: input.options?.length ? input.options.join(" · ") : undefined,
        agentId: input.agent_id,
        engine: thread?.engine,
        primary: reviewInChat
          ? { label: "view", action: { kind: "open", thread: input.thread_id } }
          : confirm
            ? { label: more.length ? "approveOnce" : "approve", action: { kind: "approve", input: input.id } }
            : { label: "reply", action: { kind: "open", thread: input.thread_id } },
        secondary: { label: "view", action: { kind: "open", thread: input.thread_id } },
        ...(more.length ? { more } : {}),
        notice,
      };
    });
  const notices = data.notices
    .filter((notice) => !notice.read_at && notice.kind !== "input")
    .map((notice) => noticeItem(notice, data, projectOf, ctx));
  const byNewest = (a: InboxItem, b: InboxItem) => textOrder(b.at, a.at);
  return [...inputs.sort(byNewest), ...notices.sort(byNewest)];
}

/** A WhatsApp number as people write it; any other address as it is. */
function addressOf(address: string): string {
  const digits = /^(\d{6,})@s\.whatsapp\.net$/.exec(address)?.[1];
  return digits ? `+${digits}` : address;
}

function noticeItem(
  notice: Notice,
  data: Data,
  projectOf: (threadId?: string) => { thread?: Workspace["threads"][number]; name?: string; about?: string },
  ctx: (...parts: Array<string | undefined>) => string,
): InboxItem {
  const { thread, name, about } = projectOf(notice.thread_id);
  const base = {
    id: `notice:${notice.id}`,
    at: notice.created_at,
    title: notice.title,
    body: notice.body || undefined,
    agentId: thread?.agent_ids[0],
    engine: thread?.engine,
    notice,
  };
  if (notice.kind === "routine") {
    // The notice points at the run; the name only helps when that run is no longer the routine's last.
    const routine =
      data.routines.find((item) => item.last?.run_id === notice.ref) ??
      data.routines.find((item) => item.name === notice.title);
    const failed = notice.level === "error";
    return {
      ...base,
      label: failed ? "inboxFailed" : "inboxRoutine",
      tone: failed ? "danger" : "info",
      context: ctx(name),
      icon: "RefreshCw",
      agentId: undefined,
      primary:
        failed && routine
          ? { label: "runAgain", action: { kind: "rerun", routine: routine.id } }
          : viewOr(notice.thread_id),
      secondary: failed && routine ? viewOr(notice.thread_id) : DONE,
    };
  }
  // A calendar event's reminder names its series: it can be told never to come again.
  if (notice.kind === "due" && notice.ref?.startsWith("event:"))
    return {
      ...base,
      label: "inboxEvent",
      tone: "info",
      context: ctx(name),
      icon: "Calendar",
      primary: DONE,
      secondary: {
        label: "muteEvent",
        action: { kind: "muteEvent", series: notice.ref.slice("event:".length), title: notice.title },
      },
    };
  if (notice.kind === "task" || notice.kind === "due") {
    // Only one waiting for an answer names its task alone; an agent's proposals name no task.
    const to = noticeTarget(notice);
    const id = to.open === "task" ? to.task : notice.ref;
    const task = data.tasks.find((item) => item.id === id);
    const blocked = notice.kind === "task";
    if (blocked && task && askedByPerson(task)) {
      const chat = personChat(data.threads, task.person_id);
      const view = { label: "view", action: { kind: "task", task: task.id } } as const;
      const write = chat && ({ label: "writeThem", action: { kind: "open", thread: chat.id } } as const);
      return {
        ...base,
        label: "inboxRequest",
        tone: "info",
        context: ctx(name, task.person_name),
        icon: "MessageCircle",
        primary: { label: "tkStart", action: { kind: "start", task: task.id } },
        secondary: write ?? view,
        ...(write ? { more: [view] } : {}),
      };
    }
    // Answered on the task's page, which has the question and the box: its own chat only shows the work.
    const reply = blocked && id && id === notice.ref && notice.thread_id;
    return {
      ...base,
      label: blocked ? "inboxBlocked" : "inboxDue",
      tone: "warning",
      context: ctx(name, task?.title ?? about),
      agentId: task?.assignee ?? base.agentId,
      icon: blocked ? undefined : "Clock",
      primary: reply
        ? { label: "reply", action: { kind: "task", task: id } }
        : {
            label: "view",
            action: to.open === "task" ? { kind: "task", task: to.task } : { kind: "place", place: "tasks" },
          },
      secondary: DONE,
    };
  }
  if (notice.kind === "run") {
    // A turn that ended while the owner was away: a session (Claude Code, Codex) shows its terminal, a chat its agent.
    const failed = notice.level === "error";
    const session = thread?.kind === "code";
    // A task's work that stopped is settled on the task.
    const to = noticeTarget(notice);
    return {
      ...base,
      label: failed ? "inboxFailed" : "inboxFinished",
      tone: failed ? "danger" : "brand",
      context: ctx(name, about),
      icon: failed ? "TriangleAlert" : session ? "Terminal" : base.agentId ? undefined : "CircleCheck",
      primary:
        to.open === "task" ? { label: "view", action: { kind: "task", task: to.task } } : viewOr(notice.thread_id),
      secondary: DONE,
    };
  }
  if (notice.kind === "channel" && notice.ref?.startsWith("pairing:")) {
    const code = notice.ref.slice("pairing:".length);
    const request = data.pairings.find((item) => item.code === code);
    const channel = data.channels.find((item) => item.id === request?.channel);
    const ignore = { label: "ignore", action: { kind: "pairing", code, decision: "deny" } } as const;
    const known = request && {
      title: request.name,
      body: undefined,
      from: addressOf(request.external_id),
      quote: request.text || undefined,
      context: channel ? [...new Set([channelName(channel.type), channel.label])].join(" · ") : "",
    };
    return {
      ...base,
      label: "inboxAccess",
      tone: "warning",
      context: ctx(name),
      icon: "MessageCircle",
      ...known,
      // Without their address nobody can tell who it is: only ignoring is offered.
      primary: known ? { label: "approveContact", action: { kind: "pairing", code, decision: "contact" } } : ignore,
      secondary: ignore,
    };
  }
  const target = noticeTarget(notice);
  if (target.open === "folder" && notice.level !== "info")
    return {
      ...base,
      label: "inboxNotice",
      tone: "warning",
      context: data.projects.find((item) => item.id === target.project)?.name ?? "",
      icon: "Folder",
      primary: { label: "view", action: { kind: "folder", project: target.project } },
      secondary: DONE,
    };
  // A delegated session a limit stopped (its notice points at the session): Continue, with nothing to write.
  if (notice.kind === "agent" && notice.ref?.startsWith("th_") && notice.level === "warn")
    return {
      ...base,
      label: "inboxStopped",
      tone: "warning",
      context: ctx(name, about),
      primary: { label: "delegationContinue", action: { kind: "continue", session: notice.ref } },
      secondary: { label: "view", action: { kind: "open", thread: notice.ref } },
    };
  const channel = notice.kind === "channel";
  // A kind this app does not know yet still shows, as a plain notice.
  const known = channel || notice.kind === "agent";
  return {
    ...base,
    label: notice.level === "error" ? "inboxFailed" : channel ? "inboxMessage" : "inboxNotice",
    tone: notice.level === "error" ? "danger" : channel ? "brand" : notice.level === "warn" ? "warning" : "neutral",
    context: ctx(name, about),
    icon: channel ? "MessageCircle" : known && base.agentId ? undefined : "Bell",
    primary: viewOr(notice.thread_id),
    secondary: DONE,
  };
}
