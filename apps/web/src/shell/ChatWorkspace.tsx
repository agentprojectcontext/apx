import { Skeleton } from "@apx/ui";
import { type ReactNode, Suspense } from "react";
import { useSlice } from "../data/createStore.ts";
import { InboxList } from "../inbox/InboxList.tsx";
import { soleFilter, useInboxFilter } from "../inbox/inboxFilter.ts";
import { ContactPick, InboxTask, SidePanel } from "../lazy.ts";
import { ChatPanes } from "./ChatPanes.tsx";
import { ListColumn } from "./ListColumn.tsx";
import type { Layout } from "./layout.ts";
import { useNav } from "./nav.ts";
import { isSplit, splitChats } from "./splitChats.ts";

/** Chat list · chat · side panel. The Inbox, a project's Chats tab and an engine's sessions share it. */
export function ChatWorkspace({ layout, list = <InboxList /> }: { layout: Layout; list?: ReactNode }) {
  const panel = useNav((s) => s.panel);
  // With windows side by side each window's side panel opens beside it (shell/SplitTools.tsx).
  const split = useSlice(splitChats, isSplit);
  const listInFront = useNav((s) => s.listInFront);
  const threadId = useNav((s) => s.threadId);
  // A routine's runs open as one chat in the Inbox, in place of a thread.
  const routineId = useNav((s) => (s.view === "inbox" && !s.threadId ? s.routineId : undefined));
  // A contact with no chat yet, picked in the list of the account the Inbox is narrowed to.
  const contactId = useNav((s) => (s.view === "inbox" && !s.threadId && !s.routineId ? s.contactId : undefined));
  // A task picked in the Inbox, in place of a chat too.
  const taskId = useNav((s) => (s.view === "inbox" && !s.threadId && !s.routineId ? s.inboxTaskId : undefined));
  const accountId = useInboxFilter((f) => {
    const sole = soleFilter(f);
    return sole?.kind === "accounts" ? sole.id : undefined;
  });
  const contact = contactId && accountId ? { personId: contactId, channelId: accountId } : undefined;
  const chat = (wideHeader: boolean, compact: boolean) =>
    taskId ? (
      <Suspense fallback={<ChatLoading />}>
        <InboxTask id={taskId} compact={compact} />
      </Suspense>
    ) : contact ? (
      <Suspense fallback={<ChatLoading />}>
        <ContactPick personId={contact.personId} channelId={contact.channelId} />
      </Suspense>
    ) : (
      <ChatPanes wideHeader={wideHeader} compact={compact} />
    );
  const listOnly = layout.compact && (listInFront || !(threadId || routineId || contact || taskId));
  const workspaceHasSplit = split && !taskId && !contact;
  const hasSeparatePanel = panel != null && !workspaceHasSplit && !listOnly;
  return (
    <div className={!layout.compact && layout.panelFloat ? "workspace is-panelfloat" : "workspace"}>
      {listOnly ? list : !layout.compact && layout.listW > 0 && <ListColumn width={layout.listW}>{list}</ListColumn>}
      {!listOnly && !(layout.compact && hasSeparatePanel) && chat(!layout.compact && layout.wideHeader, layout.compact)}
      {hasSeparatePanel && <PanelColumn />}
    </div>
  );
}

/** The side panel loads when it first opens; its column is there meanwhile. */
function PanelColumn() {
  return (
    <Suspense fallback={<aside className="sidepanel" aria-busy="true" />}>
      <SidePanel />
    </Suspense>
  );
}

function ChatLoading() {
  return (
    <section className="chat" aria-busy="true">
      <div className="chat__header">
        <Skeleton shape="circle" width={32} />
        <Skeleton width={180} />
      </div>
    </section>
  );
}
