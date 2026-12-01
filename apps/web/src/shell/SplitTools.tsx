import "../styles/split-chats.css";
import { IconButton, Icons, ResizeHandle } from "@apx/ui";
import { useRoutines } from "../data/routines.ts";
import { data, useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { ChatPaneView } from "./ChatPaneView.tsx";
import { activeChatPane, paneNavigation, paneRoutine } from "./chatPaneIdentity.ts";
import { nav, showsChat } from "./nav.ts";
import { CHAT_DRAG_TYPE, type ChatLayoutProps, splitChats } from "./splitChats.ts";
import { addPane, MAX_CHAT_PANES, navigatePanes, removePane } from "./splitLayout.ts";

let previous = activeChatPane(nav.get());
splitChats.set({ panes: previous ? [previous] : [], render: renderChatPanes });
nav.subscribe(() => {
  const s = nav.get();
  const panes = splitChats.get().panes;
  const active = activeChatPane(s);
  if (!showsChat(s) || !active) {
    if (panes.length) splitChats.set({ panes: [] });
  } else if (active !== previous || !panes.length) {
    splitChats.set({ panes: navigatePanes(panes, previous, active) });
  }
  previous = active;
});

function knownPane(id: string) {
  const routineId = paneRoutine(id);
  return routineId
    ? Object.values(data.get().threads).some((thread) => thread.routine_id === routineId)
    : Boolean(data.get().threads[id]);
}

export function openSplitChat(id: string) {
  if (!showsChat(nav.get()) || !activeChatPane(nav.get()) || !knownPane(id)) return;
  const panes = addPane(splitChats.get().panes, id);
  splitChats.set({ panes, dragging: undefined, replaceTarget: undefined });
  if (panes.includes(id)) focusChat(id);
}

function focusChat(id: string) {
  if (activeChatPane(nav.get()) !== id) nav.set(paneNavigation(id));
}

function closeSplitChat(id: string) {
  const panes = removePane(splitChats.get().panes, id);
  splitChats.set({ panes });
  const next = panes[0];
  if (activeChatPane(nav.get()) === id && next) focusChat(next);
}

function replaceSplitChat(before: string, after: string) {
  splitChats.set({ panes: splitChats.get().panes.map((id) => (id === before ? after : id)) });
  if (activeChatPane(nav.get()) === before) focusChat(after);
}

function paneAt(target: EventTarget) {
  return target instanceof Element ? target.closest<HTMLElement>("[data-chat-pane]")?.dataset.chatPane : undefined;
}

function renderChatPanes({ active, wideHeader, compact, widths }: ChatLayoutProps) {
  const { panes, dragging, replaceTarget } = splitChats.get();
  const split = panes.length > 1;
  const enabled = split && !compact;
  const full = panes.length >= MAX_CHAT_PANES;
  return (
    <fieldset
      ref={widths.container}
      className={`chatpanes${enabled ? " is-split" : ""}`}
      onDragOver={(event) => {
        if (compact || !event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
        event.preventDefault();
        const target = paneAt(event.target);
        event.dataTransfer.dropEffect = !full || target ? "copy" : "none";
        if (splitChats.get().replaceTarget !== target) splitChats.set({ replaceTarget: target });
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && splitChats.get().replaceTarget)
          splitChats.set({ replaceTarget: undefined });
      }}
      onDrop={(event) => {
        if (compact || !event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
        event.preventDefault();
        const next = event.dataTransfer.getData(CHAT_DRAG_TYPE);
        if (!full) {
          openSplitChat(next);
          return;
        }
        const target = paneAt(event.target);
        const current = splitChats.get().panes;
        if (target && current.includes(target) && knownPane(next)) {
          if (!current.includes(next)) replaceSplitChat(target, next);
          focusChat(next);
        }
        splitChats.set({ dragging: undefined, replaceTarget: undefined });
      }}
    >
      {panes.flatMap((id, index) => [
        <div
          key={id}
          className={`chatpane${id === active ? " is-active" : ""}`}
          data-chat-pane={id}
          hidden={compact && id !== active}
          style={enabled ? { flexGrow: widths.shares[index] } : undefined}
          onPointerDownCapture={() => focusChat(id)}
          onFocusCapture={() => focusChat(id)}
        >
          {enabled && <SplitTools threadId={id} />}
          <div className="chatpane__body" key="body">
            <ChatPaneView
              id={id}
              wideHeader={wideHeader && !split}
              compact={compact}
              onNew={(next) => replaceSplitChat(id, next)}
            />
          </div>
          {enabled && full && dragging && replaceTarget === id && !panes.includes(dragging) && <ReplacementHint />}
        </div>,
        enabled && index < panes.length - 1 && (
          <ChatPaneDivider key={`divider-${id}`} threadId={id} resize={widths.divider(index)} />
        ),
      ])}
      {dragging && !compact && !full && <DropHint over={Boolean(replaceTarget)} />}
    </fieldset>
  );
}

function usePaneTitle(id: string) {
  const routineId = paneRoutine(id);
  const name = useRoutines((s) => s.routines.find((r) => r.id === routineId)?.name);
  const title = useData((s) => s.threads[id]?.title);
  return routineId ? name : title;
}

function ChatPaneDivider({
  threadId,
  resize,
}: {
  threadId: string;
  resize: ReturnType<ChatLayoutProps["widths"]["divider"]>;
}) {
  const title = usePaneTitle(threadId);
  const t = useT();
  return (
    <div className="chatpanes__divider">
      <ResizeHandle label={t("chat.split.resize", { name: title ?? t("thread.chat") })} {...resize} />
    </div>
  );
}

function ReplacementHint() {
  const t = useT();
  return (
    <div className="chatpanes__drop chatpanes__drop--replace">
      <Icons.Columns2 size={24} />
      <span>{t("chat.split.replace")}</span>
    </div>
  );
}

function SplitTools({ threadId }: { threadId: string }) {
  const t = useT();
  const title = usePaneTitle(threadId);
  return (
    <div className="chatpane__bar">
      <IconButton
        size="sm"
        label={t("chat.split.close", { name: title ?? t("thread.chat") })}
        icon={<Icons.X size={14} />}
        onClick={() => closeSplitChat(threadId)}
      />
    </div>
  );
}

function DropHint({ over }: { over: boolean }) {
  const t = useT();
  return (
    <div className={`chatpanes__dropzone${over ? " is-over" : ""}`}>
      <div className="chatpanes__drop" aria-live="polite">
        <Icons.Columns2 size={24} />
        <span>{t("chat.split.drop")}</span>
      </div>
    </div>
  );
}
