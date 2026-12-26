import "../styles/quick-access.css";
import type { Agent, ChannelInfo, Routine } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { AgentAvatar, ContextMenu, Icons, NavItem, ProjectTile } from "@apx/ui";
import { type DragEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { accountName } from "../channels/accountName.ts";
import { KindTile as ChannelTile } from "../channels/KindIcon.tsx";
import { isChannelKind } from "../channels/kinds.ts";
import { HatMark } from "../common/Hats.tsx";
import { useChannels } from "../data/channels.ts";
import { client } from "../data/client.ts";
import { blobOf, projectEntries, projectInitial, projectTone, threadAgent } from "../data/identity.ts";
import { rememberSidebar, setPrefs, usePrefs } from "../data/prefs.ts";
import { loadRoutines, routinesLoaded, useRoutines } from "../data/routines.ts";
import { type DataState, data, useData, useShownAgents } from "../data/state.ts";
import { type T, useT } from "../i18n/index.ts";
import { chatTitle } from "../inbox/chatTitle.ts";
import { onlyFilter } from "../inbox/inboxFilter.ts";
import { openAccount } from "../inbox/openAccount.ts";
import { ThreadAvatar } from "../inbox/ThreadAvatar.tsx";
import { KindTile as AppTile, kindOf } from "../surfaces/artifactKind.tsx";
import { go, type NavState, useNav } from "./nav.ts";
import { type QuickKind, quickItem, toggleQuick } from "./quickItem.tsx";
import { SessionIcon } from "./SessionIcon.tsx";
import { SidebarList } from "./SidebarList.tsx";
import { orderItems } from "./SidebarNavRow.tsx";
import { SidebarReorder } from "./SidebarReorder.tsx";
import { useSidebarShows } from "./sidebarParts.ts";

type Shortcut = {
  label: string;
  icon: ReactNode;
  /** It is there but cannot be used now: its folder is not mounted, its app is not running or signed in. */
  off?: boolean;
  open(): void;
  here(nav: NavState): boolean;
};

/** The rows of the sidebar that can be dropped here, by how each names its drag. */
const DROPS = { project: "project", app: "app", channel: "account", engine: "engine" } as const;

/** What the shortcuts are read from. */
type From = Pick<DataState, "projects" | "surfaces" | "engines" | "threads"> & {
  /** Hats among them: agents that are no longer on a team by themselves. */
  agents: Record<string, Agent>;
  channels: ChannelInfo[];
  routines: Routine[];
  t: T;
};

/** What a shortcut leads to now, or nothing when it is gone, archived or not read yet. */
function shortcutOf(kind: QuickKind, id: string, state: From): Shortcut | undefined {
  const { t } = state;
  if (kind === "project") {
    const p = projectEntries(state.projects).find((x) => x.id === id);
    return (
      p && {
        label: p.name,
        icon: <ProjectTile tone={projectTone(id)} initial={projectInitial(p.name)} />,
        off: state.projects.find((x) => x.id === id)?.present === false,
        open: () => go.project(id),
        here: (n) => n.view === "project" && n.projectId === id,
      }
    );
  }
  if (kind === "app") {
    const a = state.surfaces[id];
    return (
      a && {
        label: a.title,
        icon: <AppTile kind={kindOf(a)} />,
        open: () => go.app(id),
        here: (n) => n.view === "app" && n.appId === id,
      }
    );
  }
  if (kind === "engine") {
    const e = state.engines.find((x) => x.id === id);
    return (
      e && {
        label: e.label,
        icon: <SessionIcon engine={id} />,
        off: !e.installed,
        open: () => {
          rememberSidebar("engineOrder", id);
          onlyFilter("engines", id);
          go.inbox();
        },
        here: (n) => n.view === "engine" && n.engineId === id,
      }
    );
  }
  if (kind === "account") {
    const c = state.channels.find((x) => x.id === id);
    return (
      c && {
        label: accountName(c, t),
        icon: isChannelKind(c.type) ? <ChannelTile kind={c.type} /> : <Icons.Send />,
        off: c.status === "off" || c.status === "error",
        open: () => openAccount(id),
        here: (n) => n.view === "channel" && n.channelId === id,
      }
    );
  }
  if (kind === "chat") {
    const th = state.threads[id];
    if (!th || th.archived) return;
    const agent = threadAgent(th, state.agents);
    return {
      label: chatTitle(th, t),
      icon: <ThreadAvatar thread={th} agent={agent} size={20} />,
      open: () => go.inboxThread(id),
      here: (n) => n.view === "inbox" && n.threadId === id,
    };
  }
  if (kind === "routine") {
    const r = state.routines.find((x) => x.id === id);
    return (
      r && {
        label: r.name,
        icon: <Icons.Clock />,
        off: !r.enabled,
        open: () => go.routine(id),
        here: (n) => n.view === "inbox" && n.routineId === id,
      }
    );
  }
  const a = state.agents[id];
  if (!a || (kind === "agent" && a.is_hat)) return;
  return {
    label: kind === "hat" ? hatName(a) : a.name,
    icon:
      kind === "hat" && a.look ? (
        <HatMark look={a.look} size={20} />
      ) : (
        <AgentAvatar name={a.name} blob={blobOf(a)} size={20} animated={false} />
      ),
    open: () => (kind === "hat" ? go.hats(id) : go.agent(id)),
    here: (n) => kind === "agent" && n.card?.agent === id,
  };
}

/**
 * The owner's shortcuts, last in the sidebar: each opens its thing at once. One whose thing is gone does not show; its
 * id stays, since the same browser may be looking at another APX.
 */
export function QuickAccess({ rail }: { rail: boolean }) {
  const t = useT();
  const saved = usePrefs((s) => s.quick);
  const folded = usePrefs((s) => s.quickFolded);
  const simple = usePrefs((s) => s.panelMode === "simple");
  const shows = useSidebarShows();
  const projects = useData((s) => s.projects);
  const surfaces = useData((s) => s.surfaces);
  const engines = useData((s) => s.engines);
  const threads = useData((s) => s.threads);
  const agents = useShownAgents();
  const channels = useChannels((s) => s.channels);
  const routines = useRoutines((s) => s.routines);
  const here = useNav((s) => s);
  const [over, setOver] = useState(false);
  useReads(saved);

  const list = useMemo(
    () =>
      saved.flatMap((key) => {
        const [kind, id] = [key.slice(0, key.indexOf(":")) as QuickKind, key.slice(key.indexOf(":") + 1)];
        // A simple panel has no place for projects nor for the CLIs' sessions.
        if (simple && (kind === "project" || kind === "engine")) return [];
        const to = shortcutOf(kind, id, { projects, surfaces, engines, threads, agents, channels, routines, t });
        return to ? [{ key, kind, id, ...to }] : [];
      }),
    [saved, simple, projects, surfaces, engines, threads, agents, channels, routines, t],
  );
  if (!shows("quick") || (rail && list.length === 0)) return null;

  const order = list.map((s) => s.key);
  const move = (key: string, index: number) => {
    // Its place among the ones on screen; those not shown now keep theirs after them.
    const ids = order.filter((x) => x !== key);
    ids.splice(Math.max(0, Math.min(index, ids.length)), 0, key);
    setPrefs({ quick: [...ids, ...saved.filter((x) => !order.includes(x))] });
  };
  const rows = list.map((s) => (
    <SidebarReorder key={s.key} id={s.key} kind="quick" order={order} onMove={move}>
      <ContextMenu
        items={[
          { label: t("nav.open"), icon: <Icons.ArrowRight />, onSelect: s.open },
          quickItem(s.kind, s.id),
          { type: "separator" },
          ...orderItems(t, s.key, order, move),
        ]}
      >
        <NavItem
          collapsed={rail}
          className={s.off ? "quick__row is-off" : "quick__row"}
          icon={s.icon}
          label={s.off ? `${s.label} · ${t("shortcuts.off")}` : s.label}
          active={s.here(here)}
          onClick={s.open}
        />
      </ContextMenu>
    </SidebarReorder>
  ));
  const dropped = (e: DragEvent) =>
    Object.entries(DROPS).find(([type]) => e.dataTransfer.types.includes(`application/x-apx-${type}`));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a place to drop a row on; its menu does the same.
    <div
      className={`quick${over ? " is-over" : ""}`}
      onDragOver={(e) => {
        if (!dropped(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        const found = dropped(e);
        setOver(false);
        if (!found) return;
        e.preventDefault();
        toggleQuick(found[1], e.dataTransfer.getData(`application/x-apx-${found[0]}`), true);
      }}
    >
      {rail ? (
        <section aria-label={t("shortcuts.title")}>{rows}</section>
      ) : (
        <SidebarList title={t("shortcuts.title")} folded={folded} onToggle={() => setPrefs({ quickFolded: !folded })}>
          {rows.length ? (
            rows
          ) : (
            <p className="quick__empty">{t(simple ? "shortcuts.emptySimple" : "shortcuts.empty")}</p>
          )}
        </SidebarList>
      )}
    </div>
  );
}

/** Reads what the panel does not have at the start: the routines, and chats older than the ones it lists. */
function useReads(saved: readonly string[]) {
  const ready = useData((s) => s.ready);
  useEffect(() => {
    if (!ready) return;
    if (!routinesLoaded() && saved.some((k) => k.startsWith("routine:"))) void loadRoutines();
    for (const key of saved) {
      const id = key.startsWith("chat:") ? key.slice(5) : "";
      if (!id || data.get().threads[id]) continue;
      client.call("threads.get", { thread: id, limit: 1, trim: true }).then(
        (r) => data.set((s) => (s.threads[id] ? {} : { threads: { ...s.threads, [id]: r.thread } })),
        // Deleted, or a chat of another APX: it does not show.
        () => {},
      );
    }
  }, [saved, ready]);
}
