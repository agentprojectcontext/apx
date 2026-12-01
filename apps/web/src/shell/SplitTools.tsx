import "../styles/split-chats.css";
import { IconButton, Icons, ResizeHandle } from "@apx/ui";
import { ChatView } from "../chat/ChatView.tsx";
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
  splitChats.set({ panes, dragging: undefined, replaceTarget: undefined });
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
        if (target && current.includes(target) && data.get().threads[next]) {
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
            <ChatView
              threadId={id}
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

function ChatPaneDivider({
  threadId,
  resize,
}: {
  threadId: string;
  resize: ReturnType<ChatLayoutProps["widths"]["divider"]>;
}) {
  const title = useData((s) => s.threads[threadId]?.title);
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
  const title = useData((s) => s.threads[threadId]?.title);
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
