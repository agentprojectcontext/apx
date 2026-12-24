// Where an app link an agent wrote goes (apx:settings/desktop, apx:tasks…): a place of the panel, or nothing for a
// link it does not know (shown as its label).
import { openMcp } from "../data/mcpPeek.ts";
import {
  CONFIG_SECTIONS,
  type ConfigSection,
  go,
  MARKET_SECTIONS,
  nav,
  RESOURCE_TABS,
  type ResourceTab,
} from "../shell/nav.ts";
import { projectTabFrom } from "../shell/projectTabs.ts";

const isIn = <T extends string>(list: readonly T[], v: string | undefined): v is T =>
  v !== undefined && (list as readonly string[]).includes(v);

/** A place an `apx:` link names: what it is (for its icon and hint) and the move that opens it. */
export type AppPlace =
  | { kind: "settings"; section: ConfigSection; open: () => void }
  | { kind: "superAgent"; open: () => void }
  | { kind: "task"; id: string; open: () => void }
  | { kind: "tasks"; open: () => void }
  | { kind: "flows"; project?: string; flow?: string; open: () => void }
  | { kind: "resources"; tab: ResourceTab; server?: string; source?: string; open: () => void }
  | { kind: "inbox"; open: () => void }
  | { kind: "chat"; id: string; open: () => void }
  | { kind: "project"; id: string; open: () => void }
  | { kind: "computer"; open: () => void }
  | { kind: "channels"; open: () => void }
  | { kind: "marketplace"; open: () => void };

/** The place an `apx:` link names; undefined when it names none. */
export function appPlace(href: string): AppPlace | undefined {
  const m = /^apx:([a-z]+)(?:\/([\w-]+))?(?:\/([\w-]+))?(?:\/([\w-]+))?$/i.exec(href.trim());
  if (!m) return undefined;
  const [, where = "", a, b, c] = m;
  const to = where.toLowerCase();
  if (c !== undefined && !(to === "flows" && c === "edit") && !(to === "resources" && a === "mcp" && b))
    return undefined;
  switch (to) {
    case "settings":
    case "config": {
      // Channels left Settings for a screen of their own; links written before still reach it.
      if (a === "channels") return { kind: "channels", open: () => go.view("channels") };
      // The super-agent's profile left Settings for its editor; links written before open it there.
      if (a === "profile") return { kind: "superAgent", open: () => go.agent("super", "profile") };
      const section: ConfigSection | undefined = a === undefined ? "account" : isIn(CONFIG_SECTIONS, a) ? a : undefined;
      return section ? { kind: "settings", section, open: () => go.config(section) } : undefined;
    }
    case "tasks":
      return a ? { kind: "task", id: a, open: () => go.task(a) } : { kind: "tasks", open: () => go.view("tasks") };
    case "flows":
      return {
        kind: "flows",
        ...(a ? { project: a } : {}),
        ...(b ? { flow: b } : {}),
        open: () => go.flows(a, b, c === "edit"),
      };
    case "resources": {
      if (a === "mcp" && b)
        return {
          kind: "resources",
          tab: "mcp",
          server: b,
          ...(c ? { source: c } : {}),
          open: () => openMcp(b, c),
        };
      if (b) return undefined;
      const tab: ResourceTab | undefined = a === undefined ? "skills" : isIn(RESOURCE_TABS, a) ? a : undefined;
      return tab ? { kind: "resources", tab, open: () => go.resources(tab, true) } : undefined;
    }
    case "inbox":
      return { kind: "inbox", open: () => go.inbox() };
    // The Marketplace, a section of it, or one extension by its id.
    case "marketplace": {
      const section = a === undefined ? "extensions" : isIn(MARKET_SECTIONS, a) ? a : undefined;
      return section ? { kind: "marketplace", open: () => go.marketplace(section, b) } : undefined;
    }
    // The computer's panel beside the chat the link is in (its memory, its screen), or the Computers view.
    case "computer":
    case "computers":
      return {
        kind: "computer",
        open: () => (nav.get().threadId && where === "computer" ? go.panel("computer") : go.view("computers")),
      };
    case "channels":
      return { kind: "channels", open: () => go.view("channels") };
    case "thread":
    case "chat":
      return a ? { kind: "chat", id: a, open: () => go.inboxThread(a) } : undefined;
    case "project": {
      if (!a) return undefined;
      return { kind: "project", id: a, open: () => go.project(a, projectTabFrom(b)) };
    }
    default:
      return undefined;
  }
}
