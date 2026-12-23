import type { MenuEntry } from "@apx/ui";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { SIMPLE_GONE, SIMPLE_OFF } from "./panelMode.ts";

/** The sidebar's views and its sections (rows whose items open beside them): the owner may hide them and change their order. */
export const SIDEBAR_VIEWS = [
  { id: "inbox", label: "nav.inbox" },
  { id: "tasks", label: "nav.tasks" },
  { id: "flows", label: "nav.flows" },
  { id: "routines", label: "nav.routines" },
  { id: "resources", label: "nav.resources" },
  { id: "files", label: "nav.files" },
  { id: "computers", label: "nav.computers" },
  { id: "marketplace", label: "nav.marketplace" },
  { id: "memory", label: "nav.memory" },
] as const satisfies readonly { id: string; label: MessageKey }[];

export const SIDEBAR_SECTIONS = [
  { id: "sessions", label: "nav.externalSessions" },
  { id: "channels", label: "nav.channels" },
  { id: "apps", label: "nav.apps" },
] as const satisfies readonly { id: string; label: MessageKey }[];

/** The lists in sight under the menu, in this order. */
const SIDEBAR_LISTS = [
  { id: "chats", label: "nav.recentChats" },
  { id: "projects", label: "nav.projects" },
] as const satisfies readonly { id: string; label: MessageKey }[];

export type ViewId = (typeof SIDEBAR_VIEWS)[number]["id"];
export type SectionId = (typeof SIDEBAR_SECTIONS)[number]["id"];
type Part = (typeof SIDEBAR_VIEWS)[number] | (typeof SIDEBAR_SECTIONS)[number] | (typeof SIDEBAR_LISTS)[number];
type PartId = Part["id"];

/** Whether a sidebar view or section shows: all do until the owner hides one; a simple panel leaves projects and sessions out. */
export function useSidebarShows(): (id: PartId) => boolean {
  const hidden = usePrefs((s) => s.navHidden);
  const simple = usePrefs((s) => s.panelMode === "simple");
  const on = usePrefs((s) => s.simpleOn);
  return (id) =>
    simple
      ? !SIMPLE_GONE.has(id) && (SIMPLE_OFF.has(id) ? on.includes(id) : !hidden.includes(id))
      : !hidden.includes(id);
}

/** Ids in the owner's order: the ones they placed first, then the rest as they come. */
export function inOrder<T extends string>(ids: readonly T[], order: readonly string[]): T[] {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length + ids.indexOf(id as T) : i;
  };
  return [...ids].sort((a, b) => rank(a) - rank(b));
}

/** Puts `id` at `index` of the current order and keeps it. */
export function moveSidebarPart(
  kind: "navOrder" | "sectionOrder",
  order: readonly string[],
  id: string,
  index: number,
) {
  const ids = order.filter((x) => x !== id);
  ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
  setPrefs({ [kind]: ids });
}

/**
 * The sidebar's own menu (right click on it, and the account menu): which of its rows and lists show.
 */
export function useSidebarMenu(): MenuEntry[] {
  const t = useT();
  const hidden = usePrefs((s) => s.navHidden);
  const simple = usePrefs((s) => s.panelMode === "simple");
  const on = usePrefs((s) => s.simpleOn);
  const offered = (p: Part) => !simple || !SIMPLE_GONE.has(p.id);
  const part = (p: Part): MenuEntry =>
    simple && SIMPLE_OFF.has(p.id)
      ? {
          label: t(p.label),
          checked: on.includes(p.id),
          keepOpen: true,
          onSelect: () => setPrefs({ simpleOn: on.includes(p.id) ? on.filter((x) => x !== p.id) : [...on, p.id] }),
        }
      : {
          label: t(p.label),
          checked: !hidden.includes(p.id),
          keepOpen: true,
          onSelect: () =>
            setPrefs({ navHidden: hidden.includes(p.id) ? hidden.filter((x) => x !== p.id) : [...hidden, p.id] }),
        };
  return [
    { type: "label", label: t("nav.showViews") },
    ...[...SIDEBAR_VIEWS, ...SIDEBAR_SECTIONS].filter(offered).map(part),
    { type: "separator" },
    { type: "label", label: t("nav.showSections") },
    ...SIDEBAR_LISTS.filter(offered).map(part),
  ];
}
