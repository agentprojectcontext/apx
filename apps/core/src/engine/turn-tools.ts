// The tools a turn may use: the agent's, narrowed by its callers' modes and rules, its chat (a contact's, the computer,
// a phone chat) and what is turned on; MCP's join behind the bridge on first use; in a
// contact's turn, only those the owner allowed one by one.
import { BROWSER_CAP, CHROME_CAP } from "@apx/protocol";
import { isConsult } from "../domain/contact-consult.ts";
import { memorySettings } from "../domain/memory-settings.ts";
import { worksForOwner } from "../domain/owner-work.ts";
import { asksSessionPeer, projectSession } from "../domain/project-followup.ts";
import { harnessOf } from "../domain/refs.ts";
import type { RunRecord } from "../domain/runs.ts";
import { answersChecked, chromeReach, type Origin, reachIn, taskOrigin } from "../domain/runs.ts";
import { setupOf } from "../domain/serving-agents.ts";
import type { Store } from "../domain/store.ts";
import { ownerSaid } from "../domain/task-asked.ts";
import { CHANNEL_SETUP_TOOLS } from "../tools/channel-setup.ts";
import { CONTACT_TOOLS, contactHolder, contactToolNames } from "../tools/contact.ts";
import { STICKER_TOOL, stickersFor } from "../tools/directory.ts";
import { IMESSAGE_TOOLS } from "../tools/imessage.ts";
import { appOf, foundLater, mcpBridge, TOOL_RUN, TOOL_SEARCH } from "../tools/mcp-bridge.ts";
import { inherit } from "../tools/policy.ts";
import type { Tool } from "../tools/types.ts";
import { COMPUTER_TOOL } from "../tools/vm.ts";
import { WEB_TOOLS } from "../tools/web.ts";
import { callersOf } from "./ancestry.ts";
import { attentionHatTools } from "./attention-hats.ts";
import { attentionTools } from "./attention-tools.ts";
import { consultTools } from "./contact-consult.ts";
import { directTools } from "./direct-session.ts";
import { MAX_DEPTH } from "./limits.ts";
import { SERVING_KEEPS, servingTurn } from "./serving.ts";
import type { Turn, TurnDeps } from "./turn.ts";

/** What only a caller may use: a delegate asks no one (DECISIONS.md#d-074). */
const SESSION_TOOLS = new Set([
  "delegate",
  "workflow",
  "list_sessions",
  "stop_session",
  "start_session",
  "continue_session",
]);
const MEMORY_TOOLS = new Set(["remember", "recall", "forget", "search_owner_notes"]);
/**
 * The owner's turns on WhatsApp keep notes, write to people and rooms, and hand the rest off: a phone chat is no place
 * for tool cards, so other tool work goes to an agent of its own (delegate). A send stays here, since what the owner
 * asked to send cannot be relayed to another agent; its confirmation comes as numbered options.
 */
const HANDOFF_ONLY = new Set(["whatsapp"]);
const HANDOFF_TOOLS = new Set([
  ...MEMORY_TOOLS,
  "delegate",
  "list_agents",
  "read_output",
  "load_skill",
  "message_contact",
  "channel_post",
  "channel_list",
  "contact_list",
  STICKER_TOOL,
  "apx_settings",
  "chat_followup",
  "alarm",
  "apx_flow",
  "read_chat",
]);

/**
 * What a Flow's AI model step leaves out unless it may delegate: handing work to other agents, their sessions and tasks
 * (a task or its comment wakes its assignee) (DECISIONS.md#d-172).
 */
const TEAM_TOOLS = new Set([
  ...SESSION_TOOLS,
  "list_agents",
  "grant_tool",
  "agent_set",
  "hat_write",
  "task_create",
  "task_update",
  "task_close",
]);
/**
 * A bot of a Flow speaks through the super-agent, who can read all the owner's chats, mail and calendar: it keeps only
 * tools that work on the task itself (the web, files and commands where it works, its own browser), never the owner's
 * data, memory, team or accounts (DECISIONS.md#d-172).
 */
const BOT_KEEPS = new Set([
  "web_search",
  "web_read",
  "video_transcript",
  "file_read",
  "file_write",
  "file_edit",
  "file_parallel",
  "shell",
  "shell_output",
  "shell_kill",
  "read_output",
  "load_skill",
  "make_image",
  "browser_open",
  "browser_snapshot",
  "browser_text",
  "browser_click",
  "browser_type",
  "browser_do",
  "task_get",
  "task_list",
]);

/** The kind of channel a message came on ("telegram"), for how the answer should look; none for the app. */
export function channelKindOf(store: Store, o: Origin, replyChannel?: string | null) {
  const channel = channelIdOf(o, replyChannel);
  if (!channel) return undefined;
  return store.settings.read("channels").find((c) => c.id === channel)?.type ?? channel;
}

/** The owner turned emoji reactions off on the channel this turn answers on. */
export function reactionsOff(store: Store, o: Origin, replyChannel?: string | null): boolean {
  const channel = channelIdOf(o, replyChannel);
  return Boolean(channel) && store.settings.read("channels").find((c) => c.id === channel)?.reactions === false;
}

const channelIdOf = (o: Origin, replyChannel?: string | null) =>
  replyChannel === null ? undefined : (replyChannel ?? (o.kind === "channel" ? o.channel : undefined));

// browser_do stays out: its recipes are files of the owner's project, on the host (DECISIONS.md#d-265).
const VM_BROWSER_TOOLS = new Set(["browser_open", "browser_snapshot", "browser_text", "browser_click", "browser_type"]);
/**
 * Host tools a chat on the computer keeps: they read nothing of the Mac's files or screen. APX's own work (tasks,
 * delegation, memory) and web look-ups run in the core as they do elsewhere (DECISIONS.md#d-154).
 */
const VM_HOST_TOOLS = new Set([
  "make_image",
  ...MEMORY_TOOLS,
  ...SESSION_TOOLS,
  "list_agents",
  "read_output",
  "task_create",
  "task_get",
  "task_list",
  "task_update",
  "task_close",
  "web_search",
  "web_read",
]);

/** The tools this turn may use: the agent's, under its callers' rules up the chain; a contact's, by their flags. */
export async function turnTools(deps: TurnDeps, turn: Turn, run: RunRecord) {
  const inVm = deps.vm?.hasThread(turn.thread.id);
  // Browser tools are offered with no other browser in a turn from APX's panel in Chrome, and in the owner's own work
  // (their turn, routine or task, and what their agents do for it) while their Chrome is connected: those browse there.
  const reach = chromeReach(
    turn.input.origin,
    taskOrigin(deps.store.tasks, turn.thread.task_id ?? undefined),
    reachIn(deps.store),
  );
  const chrome = reach === "all" || (reach === "asked" && Boolean(deps.hasCap?.(CHROME_CAP)));
  // Offered only to an agent the owner allowed: one without it never asks to use it (DECISIONS.md#d-154).
  const computerOn = Boolean(deps.vm?.serves(turn.thread.id) && deps.vm.permitted(turn.agent.id, turn.thread.id));
  const sealed = turn.audience.kind === "contact";
  // The super-agent answering a contact's agent reads that project and asks the owner, nothing more (DECISIONS.md#d-269).
  const consult = isConsult(turn.thread);
  // One made to answer other people keeps to a closed list here too (DECISIONS.md#d-338).
  const serving = servingTurn(turn);
  const callers = callersOf(deps.store, turn.thread.id);
  const step = deps.store.threads.context(turn.thread.id).flow_step;
  // MCP tools are reached through tool_search and tool_run; their servers start only when one is first used.
  const servers =
    !sealed && !consult && !serving && !inVm && deps.mcpTools ? (deps.mcpServers?.(turn.thread) ?? []) : [];
  let loading: Promise<Tool[]> | undefined;
  // A contact's turn reaches no MCP tool here, not even one it names: those allowed for them are offered directly.
  const mcpLate = () => {
    if (inVm || sealed || consult || serving || step?.bot) return Promise.resolve([]);
    loading ??= (deps.mcpTools?.(turn.thread) ?? Promise.resolve([]))
      .catch(() => [])
      .then((all) => all.filter((t) => policy.allows(t.name) && (!only || only.has(t.name) || only.has(TOOL_RUN))));
    return loading;
  };
  const bridge = servers.length ? mcpBridge(servers, mcpLate, [], [], deps.toolMeaning) : [];
  // With memory off, the tools that read or write it are not offered; iMessage's only once the owner turned it on; a
  // tool with `when` (an account's) only where it says.
  const memoryOn = memorySettings(deps.store).mode !== "off";
  const imessageOn = deps.store.settings.read("imessage").on;
  // Offered only on a turn from a channel with stickers to send; the tool reads that channel itself.
  const stickersHere = stickersFor(deps.store, turn.input.origin, 1).length > 0;
  const offered = deps.tools.filter(
    (t) =>
      (t.name === COMPUTER_TOOL
        ? computerOn
        : t.name === STICKER_TOOL
          ? stickersHere
          : !inVm || t.name === "shell" || VM_BROWSER_TOOLS.has(t.name) || VM_HOST_TOOLS.has(t.name)) &&
      (memoryOn || !MEMORY_TOOLS.has(t.name)) &&
      (imessageOn || !IMESSAGE_TOOLS.has(t.name)) &&
      (!t.needsCap || ((inVm || chrome) && t.needsCap === BROWSER_CAP) || Boolean(deps.hasCap?.(t.needsCap))) &&
      (!t.when || t.when(turn.thread)),
  );
  // A contact's turn gets only what the owner allowed for that person (nothing by default); the owner's turns never
  // see the contact-only tools.
  const forContact =
    turn.audience.kind === "contact"
      ? new Set([...contactToolNames(contactHolder(turn.audience)), ...(turn.web ? WEB_TOOLS : []), STICKER_TOOL])
      : new Set<string>();
  // Working for the owner, its `tools:` list is focus; for anyone else it stays a wall (DECISIONS.md#d-271).
  const walled = sealed || consult || Boolean(step?.bot) || !worksForOwner(deps.store, turn.thread);
  const narrowed = inherit(
    turn.agent,
    callers,
    sealed
      ? offered.filter((t) => forContact.has(t.name))
      : [...offered.filter((t) => !CONTACT_TOOLS.has(t.name)), ...bridge],
    walled,
  );
  // The mode it acts in comes from the one place every permission question asks; its callers' rules narrow its tools.
  const policy = { ...narrowed, agent: deps.permissions.agentIn(turn.agent, turn.thread.id) };
  // A worker asks no one, and keeps to the tools its caller named for it (when it named any).
  const named = turn.worker?.tools?.length ? new Set(turn.worker.tools) : undefined;
  const o = turn.input.origin;
  // The answer to the owner's words the super-agent checked is still their turn on that chat (DECISIONS.md#d-144).
  const ownerOnChannel = (o.kind === "channel" && o.role === "owner") || answersChecked(o);
  const replyChannel = turn.input.reply_to === null ? null : turn.input.reply_to?.channel;
  const handoff = ownerOnChannel && HANDOFF_ONLY.has(channelKindOf(deps.store, o, replyChannel) ?? "");
  const only = handoff ? new Set([...HANDOFF_TOOLS].filter((n) => !named || named.has(n))) : named;
  const out = step && !step.delegate ? TEAM_TOOLS : undefined;
  const kept = policy.tools.filter(
    (t) =>
      (!step?.bot || BOT_KEEPS.has(t.name)) &&
      !out?.has(t.name) &&
      ((callers.length < MAX_DEPTH &&
        !turn.worker &&
        !(o.kind === "agent" && (o.session_followup || o.session_reply))) ||
        !SESSION_TOOLS.has(t.name)) &&
      (!only || only.has(t.name) || (t.name === TOOL_SEARCH && only.has(TOOL_RUN))),
  );
  if (o.kind === "mail" && o.source === "email") return { policy, tools: [], mcpLate: async () => [] };
  if (serving) return { policy, tools: kept.filter((t) => SERVING_KEEPS.has(t.name)), mcpLate };
  if (consult) return { policy, tools: consultTools(deps.store, turn.thread.id, kept), mcpLate };
  // Allowed one by one by the owner for other people: its file's `tools:` list does not decide over them.
  const serves = sealed && !step && !turn.worker;
  const services = serves
    ? [
        ...(deps.grantedService
          ? attentionTools(deps.store, deps.grantedService, turn.thread, turn.agent.id, run)
          : []),
        ...attentionHatTools(deps.store, turn.thread),
      ]
    : [];
  const tools = services.length ? [...kept, ...services] : kept;
  // An engine's own session brings its own tools: APX adds only what it has none of (DECISIONS.md#d-313).
  const session = turn.thread.engine
    ? directTools(
        harnessOf(turn.thread.engine),
        tools,
        turn.thread.engine === "claude" &&
          projectSession(deps.store, turn.thread) &&
          ownerSaid(deps.store, run.id) &&
          asksSessionPeer(deps.store, turn.input.text),
      )
    : undefined;
  if (session) return { policy, ...session, mcpLate: async () => [] };
  // A connected app's tools, APX's rarely used ones and those outside the agent's focus are found and run through the
  // bridge, unless the turn's tools were named one by one. A turn with no bridge (on the computer, a contact's, a
  // Flow's bot) keeps APX's own direct.
  const bridgeable = !inVm && !sealed && !step?.bot;
  const choice = deps.store.threads.context(turn.thread.id).model_choice ?? turn.agent.model_choice;
  const compact =
    bridgeable &&
    !only &&
    !turn.thread.engine &&
    choice?.model &&
    !choice.router &&
    !(choice.fallbacks ?? turn.agent.model_choice?.fallbacks)?.length &&
    deps.compactLocal?.(choice.model);
  const setsUpHere = setupOf(deps.store, turn.thread.id) !== undefined;
  const apps = only
    ? []
    : tools.filter((t) => {
        if (!bridgeable) return appOf(t.name);
        if (compact) return ![TOOL_SEARCH, TOOL_RUN, "ask_owner", "make_image", "video_transcript"].includes(t.name);
        // The chat that sets up an account is for that: its two tools are at hand.
        if (setsUpHere && (CHANNEL_SETUP_TOOLS as readonly string[]).includes(t.name)) return false;
        return foundLater(t.name) || !policy.focus(t.name);
      });
  if (!apps.length) return { policy, tools, mcpLate };
  const late = async () => [...apps, ...(await mcpLate())];
  const found = new Set(apps);
  const direct = tools.filter((t) => !found.has(t) && t.name !== TOOL_SEARCH && t.name !== TOOL_RUN);
  const appNames = [...new Set(apps.flatMap((t) => appOf(t.name) ?? []))];
  const own = apps.filter((t) => !appOf(t.name)).map((t) => t.name);
  const mcp = tools.some((t) => t.name === TOOL_SEARCH) ? servers : [];
  return { policy, tools: [...direct, ...mcpBridge(mcp, late, appNames, own, deps.toolMeaning)], mcpLate: late };
}
