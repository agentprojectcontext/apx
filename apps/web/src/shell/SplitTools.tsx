import "../styles/split-chats.css";
import { IconButton, Icons } from "@apx/ui";
import { useState } from "react";
import { ChatView } from "../chat/ChatView.tsx";
import { useSlice } from "../data/createStore.ts";
import { data, useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { nav, showsChat } from "./nav.ts";
import { CHAT_DRAG_TYPE, type ChatLayoutProps, splitChats } from "./splitChats.ts";
import { addPane, MAX_CHAT_PANES, navigatePanes, removePane } from "./splitLayout.ts";

let previous = nav.get().threadId;
splitChats.set({ panes: previous ? [previous] : [], render: renderChatPanes });
nav.subscribe(() => {
  const s = nav.get();
  const panes = splitChats.get().panes;
  if (!showsChat(s) || !s.threadId) {
    if (panes.length) splitChats.set({ panes: [] });
  } else if (s.threadId !== previous || !panes.length) {
    splitChats.set({ panes: navigatePanes(panes, previous, s.threadId) });
  }
  previous = s.threadId;
});

export function openSplitChat(id: string) {
  if (!showsChat(nav.get()) || !nav.get().threadId || !data.get().threads[id]) return;
  const panes = addPane(splitChats.get().panes, id);
  splitChats.set({ panes, dragging: undefined });
  if (panes.includes(id)) focusChat(id);
}

function focusChat(id: string) {
  if (nav.get().threadId !== id) nav.set({ threadId: id, routineId: undefined, contactId: undefined });
}

function closeSplitChat(id: string) {
  const panes = removePane(splitChats.get().panes, id);
  splitChats.set({ panes });
  const next = panes[0];
  if (nav.get().threadId === id && next) focusChat(next);
}

function replaceSplitChat(before: string, after: string) {
  splitChats.set({ panes: splitChats.get().panes.map((id) => (id === before ? after : id)) });
  if (nav.get().threadId === before) nav.set({ threadId: after });
}

function renderChatPanes({ active, wideHeader, compact }: ChatLayoutProps) {
  const { panes, dragging } = splitChats.get();
  const split = panes.length > 1;
  return (
    <fieldset
      className={`chatpanes${split && !compact ? " is-split" : ""}`}
      onDragOver={(event) => {
        if (!compact && event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) event.preventDefault();
      }}
      onDrop={(event) => {
        if (compact || !event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
        event.preventDefault();
        openSplitChat(event.dataTransfer.getData(CHAT_DRAG_TYPE));
      }}
    >
      {panes.map((id) => (
        <div
          className={`chatpane${id === active ? " is-active" : ""}`}
          key={id}
          data-chat-pane={id}
          hidden={compact && id !== active}
          onPointerDownCapture={() => focusChat(id)}
          onFocusCapture={() => focusChat(id)}
        >
          {split && !compact && <SplitTools threadId={id} />}
          <div className="chatpane__body" key="body">
            <ChatView
              threadId={id}
              wideHeader={wideHeader && !split}
              compact={compact}
              onNew={(next) => replaceSplitChat(id, next)}
            />
          </div>
        </div>
      ))}
      {dragging && !compact && <SplitTools />}
    </fieldset>
  );
}

function SplitTools({ threadId }: { threadId?: string }) {
  const t = useT();
  const panes = useSlice(splitChats, (s) => s.panes);
  const dragging = useSlice(splitChats, (s) => s.dragging);
  const title = useData((s) => (threadId ? s.threads[threadId]?.title : undefined));
  const [over, setOver] = useState(false);
  if (threadId)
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
  const full = panes.length >= MAX_CHAT_PANES && !panes.includes(dragging ?? "");
  return (
    <fieldset
      aria-label={t("chat.split.drop")}
      className={`chatpanes__dropzone${over ? " is-over" : ""}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = full ? "none" : "copy";
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
        event.preventDefault();
        event.stopPropagation();
        openSplitChat(event.dataTransfer.getData(CHAT_DRAG_TYPE));
        splitChats.set({ dragging: undefined });
        setOver(false);
      }}
    >
      <div className={`chatpanes__drop${full ? " is-full" : ""}`} aria-live="polite">
        <Icons.Columns2 size={24} />
        <span>{t(full ? "chat.split.full" : "chat.split.drop")}</span>
      </div>
    </fieldset>
  );
}
