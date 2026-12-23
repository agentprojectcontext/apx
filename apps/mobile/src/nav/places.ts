// Where the app can be: the chats, the inbox and the sections, all in the menu. Every one but the settings keeps the bar at the bottom.
import type { Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import type { IconName } from "../ui/Icon";
import type { Tone } from "../ui/tone";

export type SectionId =
  | "tasks"
  | "routines"
  | "apps"
  | "projects"
  | "agents"
  | "channels"
  | "memory"
  | "files"
  | "shared";
export type Place = "chats" | "inbox" | SectionId | "settings" | "about";
export type Section = { id: SectionId; label: Key; icon: IconName; tone: Tone };

export const SECTIONS: readonly Section[] = [
  { id: "tasks", label: "navTasks", icon: "ListChecks", tone: "brand" },
  { id: "routines", label: "routines", icon: "RefreshCw", tone: "info" },
  { id: "apps", label: "placeApps", icon: "AppWindow", tone: "violet" },
  { id: "projects", label: "projects", icon: "Folder", tone: "violet" },
  { id: "agents", label: "agents", icon: "Bot", tone: "brand" },
  { id: "channels", label: "channels", icon: "Send", tone: "info" },
  { id: "memory", label: "memory", icon: "Brain", tone: "info" },
  { id: "files", label: "files", icon: "FileText", tone: "neutral" },
  { id: "shared", label: "placeShared", icon: "Paperclip", tone: "neutral" },
];

/** Left to right, as the bar and the menu have them: a place slides in from its side. */
const ORDER: readonly Place[] = ["chats", "inbox", ...SECTIONS.map((section) => section.id), "settings", "about"];
export const sideOf = (next: Place, now: Place): -1 | 0 | 1 =>
  Math.sign(ORDER.indexOf(next) - ORDER.indexOf(now)) as -1 | 0 | 1;

export const sectionOf = (place: string | null | undefined): Section | undefined =>
  SECTIONS.find((section) => section.id === place);

/** What a section's row says at its end, and whether it reads as a problem. */
export function sectionDetail(id: SectionId, data: Workspace): { text?: string; bad?: boolean } {
  switch (id) {
    case "routines": {
      const on = data.routines.filter((routine) => routine.enabled);
      const failed = on.filter((routine) => routine.last?.state === "failed").length;
      if (failed)
        return { text: failed === 1 ? t("routinesFailedOne") : t("routinesFailed", { n: failed }), bad: true };
      return count(on.length);
    }
    case "tasks":
      return count(data.tasks.filter((task) => task.state === "open").length);
    case "agents":
      return count(data.agents.length);
    case "projects":
      return count(data.projects.filter((project) => project.registered !== false).length);
    case "channels":
      return count(data.channels.filter((channel) => channel.enabled).length);
    case "memory":
      return count(data.memories ?? 0);
    default:
      return {};
  }
}

const count = (n: number) => (n ? { text: String(n) } : {});
