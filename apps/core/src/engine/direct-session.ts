// An engine's own session (Claude Code, Codex, an ACP agent) works as that engine does on its own: its prompt, its
// tools, its subagents and checklist. APX adds who and where, and only the tools the engine has none of.
// See DECISIONS.md#d-313
import type { HarnessId } from "@apx/protocol";
import { ownerIdentity } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import { IMESSAGE_TOOLS } from "../tools/imessage.ts";
import type { Tool } from "../tools/types.ts";
import { languageName } from "./context.ts";

/** Reaching the owner when they are not looking at this chat, and showing them a file in it. */
const OWNER = ["ask_owner", "notify_owner", "send_file"];
/** Writing to people and rooms on the owner's channels. */
const CHANNELS = ["message_contact", "channel_post", "channel_list", "contact_list", ...IMESSAGE_TOOLS];
/** What the owner's devices lend: the phone's camera and place, the desktop app's browser with their logins. */
const DEVICES = [
  "phone_photo",
  "phone_location",
  "browser_open",
  "browser_snapshot",
  "browser_text",
  "browser_click",
  "browser_type",
];
/** Messages between the owner's sessions, only in a chat of the owner's own (DECISIONS.md#d-362). */
const PEERS = new Set(["list_sessions", "continue_session"]);
/** Notes shared with the owner's other agents. */
const MEMORY = ["remember", "recall"];

/**
 * APX's tools each engine's session is offered, the one place this is decided. Files, commands, the web, a checklist,
 * subagents and skills are the engine's own. Claude Code makes no images; Codex has its own image tool.
 */
const DIRECT_TOOLS: Partial<Record<HarnessId, ReadonlySet<string>>> = {
  claude: new Set([...OWNER, ...CHANNELS, ...DEVICES, ...MEMORY, "make_image"]),
  codex: new Set([...OWNER, ...CHANNELS, ...DEVICES, ...MEMORY]),
  acp: new Set([...OWNER, ...CHANNELS, ...DEVICES, ...MEMORY]),
};

/**
 * An engine session's tools, from those its turn may use: the ones it is offered, and `plan` apart, which the core runs
 * to show the engine's own checklist (Codex's, an ACP agent's) but the model is not offered. Undefined for an engine
 * without a list (a one-shot CLI), which keeps the turn's tools.
 */
export function directTools(
  harness: HarnessId,
  allowed: Tool[],
  peer: boolean,
): { tools: Tool[]; mirror?: Tool } | undefined {
  const offered = DIRECT_TOOLS[harness];
  if (!offered) return undefined;
  const plan = harness === "claude" ? undefined : allowed.find((t) => t.name === "plan");
  return {
    tools: allowed.filter((t) => offered.has(t.name) || (peer && PEERS.has(t.name))),
    ...(plan ? { mirror: plan } : {}),
  };
}

/**
 * All an engine session adds to the engine's own prompt: who the owner is, the project, their language and what APX's
 * tools are for. Byte-stable per chat.
 */
export function directPrompt(store: Store, projectId: string | null | undefined): string {
  const owner = ownerIdentity(store);
  const name = owner.call_me || owner.name;
  const project = projectId ? store.projects.get(projectId) : undefined;
  return [
    `You are running inside APX, the owner's local assistant app${name ? `; the owner is ${name}` : ""}. They talk to you directly in this chat: work as you always do, with your own tools.`,
    project ? `This chat is in their project ${project.name}.` : "",
    `Answer in ${languageName(owner.language)} unless they write in another.`,
    "APX's tools (apx) are only for what yours cannot do: reach the owner when they are not watching this chat, their channels and devices, their other sessions and agents, and the notes they share.",
  ]
    .filter(Boolean)
    .join("\n");
}
