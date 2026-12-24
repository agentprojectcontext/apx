import type { MenuEntry } from "@apx/ui";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { SIMPLE_GONE, SIMPLE_OFF } from "./panelMode.ts";

/** The sidebar's views and its sections (rows whose items open beside them): the owner may hide them and change their order. */
const SIDEBAR_VIEWS = [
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

const SIDEBAR_SECTIONS = [
  { id: "projects", label: "nav.projects" },
  { id: "agents", label: "nav.agents" },
  { id: "hats", label: "nav.hats" },
  { id: "sessions", label: "nav.externalSessions" },
  { id: "channels", label: "nav.channels" },
  { id: "apps", label: "nav.apps" },
] as const satisfies readonly { id: string; label: MessageKey }[];

/** The lists in sight under the menu. */
const SIDEBAR_LISTS = [
  { id: "chats", label: "nav.recentChats" },
  { id: "quick", label: "shortcuts.title" },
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

/** Rows the menu got later, each with the one it goes after in an order saved before it existed. */
const LATER: Readonly<Record<string, string>> = { agents: "projects", hats: "agents" };

/** Ids in the owner's order: the ones they placed first, then the rest as they come; a later row beside its own. */
function inOrder<T extends string>(ids: readonly T[], order: readonly string[], later: typeof LATER): T[] {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length + ids.indexOf(id as T) : i;
  };
  const fresh = (id: string) => id in later && order.length > 0 && !order.includes(id);
  const out = ids.filter((id) => !fresh(id)).sort((a, b) => rank(a) - rank(b));
  for (const id of ids.filter(fresh)) {
    const at = (out as string[]).indexOf(later[id] ?? "");
    out.splice(at < 0 ? out.length : at + 1, 0, id);
  }
  return out;
}

const VIEW_IDS = SIDEBAR_VIEWS.map((v) => v.id);
const SECTION_IDS = SIDEBAR_SECTIONS.map((v) => v.id);
export type MenuId = ViewId | SectionId;

/** The "More" row's place in the order: the rows before it are always in sight, the rest unfold under it. */
export const MORE = "more";
/** Rows in sight until the owner moves one across "More". */
const IN_SIGHT = 6;

/**
 * Every row of the menu in the owner's order. Until a row crosses between views and sections, each keeps the order it
 * had on its own (`sectionOrder`), views first.
 */
export function menuOrder(
  navOrder: readonly string[],
  sectionOrder: readonly string[],
  later: typeof LATER = LATER,
): MenuId[] {
  if (navOrder.some((id) => (SECTION_IDS as string[]).includes(id)))
    return inOrder<MenuId>([...VIEW_IDS, ...SECTION_IDS], navOrder, later);
  return [...inOrder(VIEW_IDS, navOrder, later), ...inOrder(SECTION_IDS, sectionOrder, later)];
}

/** The whole menu in order with "More" in its place, hidden rows (`shows` says which are not) included. */
export function menuRows(
  navOrder: readonly string[],
  sectionOrder: readonly string[],
  shows: (id: MenuId) => boolean,
): (MenuId | typeof MORE)[] {
  const ids = menuOrder(navOrder, sectionOrder);
  const saved = navOrder.indexOf(MORE);
  const above =
    saved < 0
      ? ids.filter(shows).slice(0, IN_SIGHT)
      : ids.filter((id) => navOrder.includes(id) && navOrder.indexOf(id) < saved);
  const last = above.at(-1);
  const at = last ? ids.indexOf(last) + 1 : 0;
  return [...ids.slice(0, at), MORE, ...ids.slice(at)];
}

/** Puts `id` at `index` of the menu's other rows and keeps the whole order, "More" among them. */
export function moveSidebarPart(order: readonly string[], id: string, index: number) {
  const ids = order.filter((x) => x !== id);
  ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
  setPrefs({ navOrder: ids });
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
