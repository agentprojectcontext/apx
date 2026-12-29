import "../styles/split-chats.css";
import { Button, IconButton, Icons, ResizeHandle, Tooltip } from "@apx/ui";
import { type CSSProperties, type DragEvent, type KeyboardEvent, Suspense } from "react";
import { prefs } from "../data/prefs.ts";
import { useRoutines } from "../data/routines.ts";
import { data, useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { SidePanel } from "../lazy.ts";
import { coverNativeViews } from "../panel/nativeCover.ts";
import { ChatPaneView } from "./ChatPaneView.tsx";
import { activeChatPane, paneNavigation, paneRoutine } from "./chatPaneIdentity.ts";
import { LAYOUT } from "./layout.ts";
import { nav, PANELS, type PanelKind, showsChat } from "./nav.ts";
import { type PaneNav, PaneScope } from "./paneScope.ts";
import {
  CHAT_DRAG_TYPE,
  type ChatLayoutProps,
  NO_SIDE,
  paneExtras,
  SIDE_KEYS,
  type SideState,
  SPLIT_KEY,
  savedSplit,
  splitChats,
} from "./splitChats.ts";
import {
  besideSpot,
  canPlace,
  type Divider,
  type DropSide,
  type DropZone,
  fits,
  insert,
  layout,
  leaves,
  navigate,
  neighbour,
  parseSaved,
  place,
  type Rect,
  remove,
  replace,
  resize,
  type SplitNode,
  zoneAt,
} from "./splitLayout.ts";

const sideOf = (s: SideState): SideState => Object.fromEntries(SIDE_KEYS.map((k) => [k, s[k]])) as SideState;

/** The side state is the same as before, but for the browser the shell closes when the chat changes (nav.ts). */
const carried = (now: SideState, before: SideState) =>
  SIDE_KEYS.every(
    (k) => Object.is(now[k], before[k]) || (k === "panel" && now.panel === null && before.panel === "browser"),
  );

function persist() {
  const { tree, sides } = splitChats.get();
  const ids = leaves(tree);
  try {
    if (ids.length < 2) {
      localStorage.removeItem(SPLIT_KEY);
      return;
    }
    const kept: Record<string, { panel: string; wide: boolean }> = {};
    for (const id of ids) {
      const side = id === focused ? nav.get() : sides[id];
      if (side?.panel) kept[id] = { panel: side.panel, wide: side.panelWide };
    }
    localStorage.setItem(SPLIT_KEY, JSON.stringify({ tree, sides: kept }));
  } catch {
    // Not kept: the windows still work for this visit.
  }
}

function setTree(tree: SplitNode | undefined) {
  const panes = leaves(tree);
  splitChats.set({ tree, panes, ...(panes.length < 2 ? { expanded: false } : {}) });
  persist();
}

let focused = showsChat(nav.get()) ? activeChatPane(nav.get()) : undefined;
let lastSide = sideOf(nav.get());
{
  const saved = parseSaved(savedSplit());
  const sides: Record<string, SideState> = {};
  for (const [id, side] of Object.entries(saved?.sides ?? {}))
    if (id !== focused && (PANELS as readonly string[]).includes(side.panel))
      sides[id] = { ...NO_SIDE, panel: side.panel as PanelKind, panelWide: Boolean(side.wide) };
  const kept = saved && (!focused || leaves(saved.tree).includes(focused)) ? saved.tree : undefined;
  splitChats.set({ sides, render: renderChatPanes });
  setTree(kept ?? (focused ? { id: focused } : undefined));
}

nav.subscribe(() => {
  const s = nav.get();
  const active = showsChat(s) ? activeChatPane(s) : undefined;
  // Away from the chats the windows wait as they were.
  if (!active) return;
  const { tree, sides } = splitChats.get();
  const ids = leaves(tree);
  if (active !== focused) {
    if (ids.length > 1 && ids.includes(active) && focused && ids.includes(focused)) {
      // Focus moves between windows: each keeps its own side panel.
      const now = sideOf(s);
      const { [active]: incoming = NO_SIDE, ...rest } = sides;
      splitChats.set({ sides: { ...rest, [focused]: lastSide } });
      focused = active;
      if (carried(now, lastSide)) {
        lastSide = incoming;
        nav.set(incoming);
      }
    } else {
      const was = focused && ids.includes(focused) ? focused : undefined;
      focused = active;
      setTree(navigate(tree, was, active) ?? { id: active });
    }
  }
  // One browser: it shows in one window at a time.
  if (nav.get().panel === "browser") {
    const others = splitChats.get().sides;
    if (Object.values(others).some((side) => side.panel === "browser"))
      splitChats.set({
        sides: Object.fromEntries(
          Object.entries(others).map(([id, side]) => [id, side.panel === "browser" ? NO_SIDE : side]),
        ),
      });
  }
  lastSide = sideOf(nav.get());
  persist();
});

// A drag over the embedded browser would never reach the panel.
let covering = false;
splitChats.subscribe(() => {
  const on = Boolean(splitChats.get().dragging);
  if (on === covering) return;
  covering = on;
  coverNativeViews(on);
});

function knownPane(id: string) {
  const routineId = paneRoutine(id);
  return routineId
    ? Object.values(data.get().threads).some((thread) => thread.routine_id === routineId)
    : Boolean(data.get().threads[id]);
}

function measuredRoom() {
  const el = document.querySelector<HTMLElement>(".chatpanes");
  return el ? { w: el.clientWidth, h: el.clientHeight } : splitChats.get().room;
}

export function openSplitChat(id: string) {
  const active = activeChatPane(nav.get());
  if (!showsChat(nav.get()) || !active || !knownPane(id)) return;
  const { tree } = splitChats.get();
  if (!leaves(tree).includes(id)) {
    const spot = besideSpot(tree, id, active, measuredRoom());
    if (!spot || !tree) return;
    setTree(insert(tree, spot.target, id, spot.side));
  }
  splitChats.set({ dragging: undefined, drop: undefined });
  focusChat(id);
}

function focusChat(id: string) {
  if (activeChatPane(nav.get()) !== id) nav.set(paneNavigation(id));
}

/** Closes a window and what it had open at its side. */
export function closeSplitChat(id: string) {
  const { tree, sides } = splitChats.get();
  const { [id]: _gone, ...rest } = sides;
  const next = remove(tree, id);
  const ids = leaves(next);
  if (!ids.length) return;
  splitChats.set({ sides: rest });
  setTree(next);
  if (focused === id) {
    const to = ids[0] as string;
    const { [to]: side = NO_SIDE, ...others } = rest;
    focused = to;
    lastSide = side;
    splitChats.set({ sides: others });
    nav.set({ ...paneNavigation(to), ...side });
  }
}

/** Another chat in that window: it keeps the window's place and side panel. */
function replaceSplitChat(before: string, after: string) {
  const { tree, sides } = splitChats.get();
  if (!tree) return;
  const { [before]: side, ...rest } = sides;
  splitChats.set({ sides: side ? { ...rest, [after]: side } : rest });
  setTree(replace(tree, before, after));
  if (focused === before) focused = after;
  focusChat(after);
}

function dropChat(id: string, target: string, zone: DropZone) {
  const { tree } = splitChats.get();
  splitChats.set({ dragging: undefined, drop: undefined });
  if (!tree || !knownPane(id)) return;
  if (zone === "center" && !leaves(tree).includes(id)) replaceSplitChat(target, id);
  else setTree(place(tree, id, target, zone));
  focusChat(id);
}

const ARROWS: Record<string, DropSide> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "top",
  ArrowDown: "bottom",
};

function moveWithKeys(id: string, event: KeyboardEvent) {
  const side = ARROWS[event.key];
  const { tree, room } = splitChats.get();
  if (!side || !tree) return;
  event.preventDefault();
  const other = neighbour(tree, id, side, room.w ? room : undefined);
  if (!other) return;
  setTree(place(tree, id, other, "center"));
  // The window moved in the page: its handle keeps the focus.
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(`[data-chat-pane="${CSS.escape(id)}"] .chatpane__grip`)?.focus(),
  );
}

const paneStores = new Map<string, { get: () => PaneNav; subscribe: typeof splitChats.subscribe }>();
function paneStore(id: string) {
  let store = paneStores.get(id);
  if (!store) {
    store = {
      get: () => ({ ...NO_SIDE, ...splitChats.get().sides[id], ...paneNavigation(id) }) as PaneNav,
      subscribe: splitChats.subscribe,
    };
    paneStores.set(id, store);
  }
  return store;
}

const BAR_H = 31;
/**
 * The active window's outline, drawn on the lines around it so an edge between two windows never shows twice. On the
 * sides where the area ends it says so: there the sheet has rounded corners (styles/split-chats.css).
 */
function ActiveOutline({ r, size }: { r: Rect; size: { w: number; h: number } }) {
  const inset = { left: r.x, top: r.y, right: size.w - r.x - r.w, bottom: size.h - r.y - r.h };
  const sides = ["left", "top", "right", "bottom"] as const;
  return (
    <div
      className={["chatpanes__active", ...sides.filter((s) => inset[s] <= 0).map((s) => `is-${s}`)].join(" ")}
      style={Object.fromEntries(sides.map((s) => [s, Math.max(0, inset[s] - 1)]))}
      aria-hidden="true"
    />
  );
}

const px = (r: Rect): CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h });

/** Where a window's side panel goes in its box: beside the chat, or over its right edge when the box is narrow. */
function sideBox(r: Rect, side: SideState | undefined, panelW: number, compact: boolean, barH: number) {
  if (!side?.panel) return undefined;
  // Full: over its whole window but the window's own bar.
  const content = { ...r, y: r.y + barH, h: Math.max(0, r.h - barH) };
  if (compact || side.panelWide) return { chat: r, side: content, max: r.w, float: false, full: true };
  const want = panelW || LAYOUT.panelWNarrow;
  const max = r.w - LAYOUT.chatMinW;
  if (max >= LAYOUT.panelMinW) {
    const w = Math.min(max, Math.max(LAYOUT.panelMinW, want));
    return { chat: { ...r, w: r.w - w }, side: { ...r, x: r.x + r.w - w, w }, max, float: false, full: false };
  }
  // Floating, it leaves the window's bar uncovered so the window can still be moved and closed.
  const w = Math.max(0, Math.min(want, r.w - 48));
  return { chat: r, side: { ...content, x: r.x + r.w - w, w }, max: w, float: true, full: false };
}

function renderChatPanes({ active, wideHeader, compact, room }: ChatLayoutProps) {
  const { tree, panes, sides, dragging, drop, expanded } = splitChats.get();
  const size = { w: room.w, h: room.h };
  const split = panes.length > 1;
  const showBar = split && (!compact || expanded);
  const sideFor = (id: string) => (id === active ? sideOf(nav.get()) : sides[id]);
  // A window with its side panel open needs room for both; without it the panel lies over the chat.
  const wanted = paneExtras(panes, sideFor);
  // When not every open panel fits beside its window, the first ones in order do; focus never moves the windows.
  const extra: Record<string, number> = {};
  for (const id of tree && size.w ? leaves(tree) : [])
    if (wanted[id] && fits(tree as SplitNode, size, { ...extra, [id]: wanted[id] })) extra[id] = wanted[id];
  const fit = Boolean(tree && (!size.w || fits(tree, size, extra)));
  const shown: SplitNode = !expanded && !compact && fit && tree ? tree : { id: active };
  const { boxes, dividers } = layout(shown, size, extra);
  const absolute = split && size.w > 0;
  const activeBox = boxes.get(active);
  const panelW = prefs.get().panelW;
  const titled = expanded || fit;

  const targetAt = (event: DragEvent<HTMLElement>) => {
    const frame = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - frame.left;
    const y = event.clientY - frame.top;
    for (const [pane, r] of boxes)
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return { pane, r, x, y };
    return undefined;
  };

  return (
    <fieldset
      ref={room.container}
      className={`chatpanes${split ? " is-split" : ""}${absolute ? " is-placed" : ""}`}
      onDragOver={(event) => {
        const id = splitChats.get().dragging;
        if (compact || !id || !event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
        const hit = targetAt(event);
        let next: typeof drop;
        if (hit) {
          let zone = zoneAt(hit.r, hit.x, hit.y);
          // With one chat open, its middle opens the other beside it, as it always did.
          if (
            zone === "center" &&
            panes.length === 1 &&
            hit.pane !== id &&
            canPlace(tree, id, hit.pane, "right", size, extra)
          )
            zone = "right";
          const free = fit && canPlace(tree, id, hit.pane, zone, size, extra);
          if (free) next = { pane: hit.pane, zone, room: true };
          else if (hit.pane !== id) next = { pane: hit.pane, zone: "center", room: zone === "center" };
        }
        if (next) event.preventDefault();
        event.dataTransfer.dropEffect = next ? "copy" : "none";
        const now = splitChats.get().drop;
        if (now?.pane !== next?.pane || now?.zone !== next?.zone || now?.room !== next?.room)
          splitChats.set({ drop: next });
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && splitChats.get().drop)
          splitChats.set({ drop: undefined });
      }}
      onDrop={(event) => {
        const id = event.dataTransfer.getData(CHAT_DRAG_TYPE) || splitChats.get().dragging;
        const at = splitChats.get().drop;
        if (compact || !id) return;
        event.preventDefault();
        if (at) dropChat(id, at.pane, at.zone);
        // Accepted before this code had loaded (the page's first drag): it opens beside, as it would have then.
        else openSplitChat(id);
      }}
    >
      {panes.flatMap((id) => {
        const r = boxes.get(id);
        const visible = Boolean(r);
        // Hidden tools stay mounted just like their chats: restoring is not a reopen.
        const side = absolute
          ? sideBox(r ?? { x: 0, y: 0, ...size }, sideFor(id), panelW, compact, showBar ? BAR_H : 0)
          : undefined;
        const store = id === active ? nav : paneStore(id);
        return [
          <div
            key={id}
            className={`chatpane${split && id === active ? " is-active" : ""}${side?.full ? " is-covered" : ""}`}
            data-chat-pane={id}
            hidden={!visible}
            style={absolute && r ? px(side?.chat ?? r) : undefined}
            onPointerDownCapture={() => focusChat(id)}
            onFocusCapture={() => focusChat(id)}
          >
            {showBar && visible ? (
              <PaneBar threadId={id} titled={titled} hiddenCount={expanded ? panes.length - 1 : 0} />
            ) : (
              false
            )}
            <div className="chatpane__body" key="body">
              <PaneScope.Provider value={id === active && !split ? null : { store }}>
                <ChatPaneView
                  id={id}
                  wideHeader={wideHeader && !split}
                  compact={compact}
                  onNew={(next) => replaceSplitChat(id, next)}
                />
              </PaneScope.Provider>
            </div>
          </div>,
          side && (
            <div
              key={`side:${id}`}
              className={`chatpane__side${side.float ? " is-float" : ""}`}
              data-pane-side={id}
              hidden={!visible}
              style={{ ...px(side.side), ["--shell-panel-w" as string]: `${side.side.w}px` }}
              onPointerDownCapture={() => focusChat(id)}
              onFocusCapture={() => focusChat(id)}
            >
              <PaneScope.Provider value={{ store, size: { w: side.side.w, max: side.max } }}>
                <Suspense fallback={<aside className="sidepanel" aria-busy="true" />}>
                  <SidePanel />
                </Suspense>
              </PaneScope.Provider>
            </div>
          ),
        ];
      })}
      {absolute &&
        fit &&
        dividers.map((d) => <PaneDivider key={`divider-${d.path.join(".")}-${d.index}`} divider={d} tree={shown} />)}
      {absolute && boxes.size > 1 && activeBox && <ActiveOutline r={activeBox} size={size} />}
      {dragging && !compact && size.w > 0 && (
        <DropTargets
          boxes={boxes}
          dragging={dragging}
          drop={drop}
          tree={fit ? tree : undefined}
          room={size}
          extra={extra}
        />
      )}
    </fieldset>
  );
}

function usePaneTitle(id: string) {
  const routineId = paneRoutine(id);
  const name = useRoutines((s) => s.routines.find((r) => r.id === routineId)?.name);
  const title = useData((s) => s.threads[id]?.title);
  return routineId ? name : title;
}

function PaneDivider({ divider, tree }: { divider: Divider; tree: SplitNode }) {
  const t = useT();
  const row = divider.dir === "row";
  const pair = row ? divider.before.w + divider.after.w : divider.before.h + divider.after.h;
  // The handle measures the window before a column line, and the one below a row line.
  const [own, other] = row ? divider.min : [divider.min[1], divider.min[0]];
  const current = row ? divider.before.w : divider.after.h;
  const set = (value: number) => {
    if (pair <= 0) return;
    const before = row ? value : pair - value;
    setTree(resize(tree, divider.path, divider.index, before / pair, divider.shares));
  };
  return (
    <div className={`chatpanes__divider is-${divider.dir}`} style={px(divider.rect)}>
      <ResizeHandle
        edge={row ? "right" : "top"}
        label={t("chat.split.resize")}
        width={current}
        min={Math.min(own, current)}
        max={Math.max(current, pair - other)}
        onResize={set}
        onReset={() => setTree(resize(tree, divider.path, divider.index, 0.5, divider.shares))}
        onDragChange={coverNativeViews}
      />
    </div>
  );
}

function PaneBar({ threadId, titled, hiddenCount }: { threadId: string; titled: boolean; hiddenCount: number }) {
  const t = useT();
  const title = usePaneTitle(threadId) ?? t("thread.chat");
  if (!titled)
    return (
      <div className="chatpane__bar is-note">
        <Icons.Columns2 size={14} />
        <span>{t("chat.split.hidden")}</span>
      </div>
    );
  const restore = hiddenCount > 0;
  const toggleLabel = restore
    ? t(hiddenCount === 1 ? "chat.split.restoreOne" : "chat.split.restoreMany", { count: hiddenCount })
    : t("chat.split.expand");
  return (
    <div className="chatpane__bar">
      <IconButton
        size="sm"
        className="chatpane__grip"
        label={t("chat.split.move", { name: title })}
        tooltip={t("chat.split.moveHint")}
        icon={<Icons.GripVertical size={14} />}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(CHAT_DRAG_TYPE, threadId);
          event.dataTransfer.effectAllowed = "copy";
          splitChats.set({ dragging: threadId, drop: undefined });
        }}
        onDragEnd={() => splitChats.set({ dragging: undefined, drop: undefined })}
        onKeyDown={(event) => moveWithKeys(threadId, event)}
      />
      <div className="chatpane__title">
        <span className="chatpane__name">{title}</span>
        <Tooltip content={toggleLabel} side="bottom">
          <Button
            size="sm"
            variant="ghost"
            className={`chatpane__toggle${restore ? " is-restore" : ""}`}
            aria-label={toggleLabel}
            leadingIcon={restore ? <Icons.LayoutGrid size={14} /> : <Icons.Maximize2 size={14} />}
            onClick={() => {
              focusChat(threadId);
              splitChats.set({ expanded: !restore });
            }}
          >
            {restore ? toggleLabel : undefined}
          </Button>
        </Tooltip>
      </div>
      <IconButton
        size="sm"
        label={t("chat.split.close", { name: title })}
        icon={<Icons.X size={14} />}
        onClick={() => closeSplitChat(threadId)}
      />
    </div>
  );
}

/** Where a dragged chat can go: a mark on each free edge, and what dropping here would do. */
function DropTargets({
  boxes,
  dragging,
  drop,
  tree,
  room,
  extra,
}: {
  extra: Readonly<Record<string, number>>;
  boxes: Map<string, Rect>;
  dragging: string;
  drop: { pane: string; zone: DropZone; room: boolean } | undefined;
  tree: SplitNode | undefined;
  room: { w: number; h: number };
}) {
  const t = useT();
  const moving = leaves(tree).includes(dragging);
  const edges: { key: string; rect: Rect }[] = [];
  for (const [pane, r] of boxes)
    for (const side of ["left", "right", "top", "bottom"] as const)
      if (tree && canPlace(tree, dragging, pane, side, room, extra))
        edges.push({ key: `${pane}:${side}`, rect: edgeRect(r, side) });
  const target = drop && boxes.get(drop.pane);
  const label = !drop
    ? undefined
    : !drop.room
      ? t("chat.split.full")
      : t(`${moving ? "chat.split.moveTo" : "chat.split.zone"}.${drop.zone}`);
  return (
    <div className="chatpanes__targets" aria-hidden="true">
      {edges.map((e) => (
        <div key={e.key} className="chatpanes__edge" style={px(e.rect)} />
      ))}
      {target && drop && (
        <div
          className={`chatpanes__drop${drop.room ? "" : " is-full"}`}
          style={px(inset(drop.zone === "center" ? target : halfRect(target, drop.zone), 4))}
        >
          {drop.room ? <Icons.Columns2 size={24} /> : <Icons.X size={24} />}
          <span>{label}</span>
        </div>
      )}
      <div className="chatpanes__live" aria-live="polite">
        {label}
      </div>
    </div>
  );
}

const inset = (r: Rect, by: number): Rect => ({ x: r.x + by, y: r.y + by, w: r.w - 2 * by, h: r.h - 2 * by });

/** A thin strip along one edge of a window: a place a chat may be dropped. */
function edgeRect(r: Rect, side: DropSide, thick = 6): Rect {
  if (side === "left") return { ...r, w: thick };
  if (side === "right") return { ...r, x: r.x + r.w - thick, w: thick };
  if (side === "top") return { ...r, h: thick };
  return { ...r, y: r.y + r.h - thick, h: thick };
}

/** The half of a window the new one would take. */
function halfRect(r: Rect, side: DropSide): Rect {
  if (side === "left") return { ...r, w: r.w / 2 };
  if (side === "right") return { ...r, x: r.x + r.w / 2, w: r.w / 2 };
  if (side === "top") return { ...r, h: r.h / 2 };
  return { ...r, y: r.y + r.h / 2, h: r.h / 2 };
}
