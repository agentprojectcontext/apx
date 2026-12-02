import type { Thread } from "@apx/protocol";
import { ConversationRow, Icons } from "@apx/ui";
import { memo, type ReactNode, Suspense, useMemo } from "react";
import { threadAgent } from "../data/identity.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { CallBundle, ChannelBundle, InboxRoutines, InboxTasks } from "../lazy.ts";
import { go, useNav } from "../shell/nav.ts";
import { ListedChat } from "./Delegated.tsx";
import { bundleChats, type ListEntry } from "./groupThreads.ts";
import { TasksSkeleton } from "./InboxSkeleton.tsx";
import { selectionPath } from "./selectionPath.ts";
import { ThreadRow } from "./ThreadRow.tsx";
import { useOpenRow } from "./useOpenRow.ts";

type Routines = Extract<ListEntry, { kind: "routine" }>;
type Tasks = Extract<ListEntry, { kind: "task" }>;

/** A labelled part of the Inbox; with `foldKey` it folds, closed until the owner opens it (remembered). */
function InboxSection({
  label,
  count,
  foldKey,
  reveal = false,
  children,
}: {
  label: string;
  count?: number;
  foldKey?: string;
  /** The chat on screen is inside: it opens. */
  reveal?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useOpenRow(foldKey ?? "", reveal);
  if (!foldKey)
    return (
      <div className="inboxsec">
        <div className="inboxsec__head">{label}</div>
        {children}
      </div>
    );
  return (
    <div className="inboxsec">
      <ConversationRow
        className="inboxsec__toggle"
        avatar={open ? <Icons.ChevronDown size={12} /> : <Icons.ChevronRight size={12} />}
        title={label}
        time={count}
        onClick={() => setOpen(!open)}
      />
      {open && children}
    </div>
  );
}

/**
 * Chats: pinned ones, then the rest by their last message; archived ones under a fold. The calls go under one Calls
 * row; with `byChannel`, the rest's chats on each channel account go under one row too.
 */
export function ChatsTab({
  entries,
  archived,
  byChannel = false,
  account = false,
  tail,
}: {
  entries: Thread[];
  archived: Thread[];
  byChannel?: boolean;
  /** The list is one channel account's: its rows say what was written and who answers, not where. */
  account?: boolean;
  /** Rows after the recent chats (an account's contacts with no chat yet). */
  tail?: ReactNode;
}) {
  const t = useT();
  const selected = useNav((s) => s.threadId);
  const loaded = useData((s) => s.threads);
  // The chat on screen, or one it delegated, opens the Archived fold it sits in.
  const archivedOpen = useMemo(() => {
    const path = selectionPath(loaded, selected);
    return archived.some((th) => path.has(th.id));
  }, [loaded, selected, archived]);
  const pinned = entries.filter((th) => th.pinned);
  const rest = entries.filter((th) => !th.pinned);
  const row = (th: Thread) => <ChatRow key={th.id} thread={th} selected={th.id === selected} account={account} />;
  const recent = bundleChats(rest, byChannel).map((e) =>
    e.kind === "thread" ? (
      row(e.thread)
    ) : e.kind === "calls" ? (
      <Suspense key="calls" fallback={null}>
        <CallBundle threads={e.threads} selected={selected} />
      </Suspense>
    ) : (
      <Suspense key={`channel:${e.account}`} fallback={null}>
        <ChannelBundle account={e.account} threads={e.threads} selected={selected} />
      </Suspense>
    ),
  );
  return (
    <>
      {pinned.length > 0 && <InboxSection label={t("inbox.pinned")}>{pinned.map(row)}</InboxSection>}
      {pinned.length > 0 ? (
        <InboxSection label={t("inbox.recent")}>
          {recent}
          {tail}
        </InboxSection>
      ) : (
        <>
          {recent}
          {tail}
        </>
      )}
      {archived.length > 0 && (
        <InboxSection
          label={t("inbox.archived")}
          count={archived.length}
          foldKey="section:archived"
          reveal={archivedOpen}
        >
          {archived.map(row)}
        </InboxSection>
      )}
    </>
  );
}

/** A chat's row in a list; it renders again only when its chat, or whether it is the one open, changes. */
export const ChatRow = memo(function ChatRow({
  thread,
  selected,
  account = false,
  bundled = false,
}: {
  thread: Thread;
  /** This chat is the one open. */
  selected: boolean;
  account?: boolean;
  bundled?: boolean;
}) {
  const agents = useShownAgents();
  return (
    <ListedChat thread={thread} inline>
      <ThreadRow
        thread={thread}
        agent={threadAgent(thread, agents)}
        selected={selected}
        account={account}
        bundled={bundled}
        onOpen={() => go.thread(thread.id)}
      />
    </ListedChat>
  );
});

/** Tasks in their status sections, in the owner's order; sketched while they load, never an empty list. */
export function TasksTab({ entries }: { entries: Tasks[] }) {
  return (
    <Suspense fallback={<TasksSkeleton />}>
      <InboxTasks entries={entries} />
    </Suspense>
  );
}

/** Routines: one row each; it opens the routine's runs as one chat. */
export function RoutinesTab({ entries }: { entries: Routines[] }) {
  return (
    <Suspense fallback={null}>
      <InboxRoutines entries={entries} />
    </Suspense>
  );
}
