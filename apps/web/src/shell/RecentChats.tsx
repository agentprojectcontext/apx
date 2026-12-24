import type { Agent, Thread } from "@apx/protocol";
import { ContextMenu, NavItem, Spinner } from "@apx/ui";
import { useMemo } from "react";
import { isListed, isWorking, threadAgent } from "../data/identity.ts";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { useTaskHomes } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { chatTitle } from "../inbox/chatTitle.ts";
import { ofTask } from "../inbox/groupThreads.ts";
import { ThreadAvatar } from "../inbox/ThreadAvatar.tsx";
import { usePrefetch } from "../inbox/usePrefetch.ts";
import { useThreadMenu } from "../inbox/useThreadMenu.ts";
import { go, useNav } from "./nav.ts";
import { QuickMark } from "./quickItem.tsx";
import { chatsBeside, recentChats } from "./recentChats.ts";
import { SidebarList } from "./SidebarList.tsx";

/** The last chats the owner had, external sessions among them. */
export function useRecentChats(): Thread[] {
  const threads = useData((s) => s.threads);
  const homes = useTaskHomes();
  const most = usePrefs((s) => chatsBeside(s.quickFolded || s.navHidden.includes("quick") ? 0 : s.quick.length));
  return useMemo(
    () =>
      recentChats(
        Object.values(threads).filter((t) => isListed(t) && !ofTask(t, threads, homes)),
        most,
      ),
    [threads, homes, most],
  );
}

/** The last chats, one click away from any screen; a channel's are in the Inbox and under Channels. */
export function RecentChats({ chats }: { chats: Thread[] }) {
  const t = useT();
  const agents = useShownAgents();
  const folded = usePrefs((s) => s.chatsFolded);
  const open = useNav((s) => (s.view === "inbox" ? s.threadId : undefined));
  if (chats.length === 0) return null;
  return (
    <SidebarList title={t("nav.recentChats")} folded={folded} onToggle={() => setPrefs({ chatsFolded: !folded })}>
      {chats.map((chat) => (
        <RecentChat key={chat.id} chat={chat} agent={threadAgent(chat, agents)} active={chat.id === open} />
      ))}
    </SidebarList>
  );
}

function RecentChat({ chat, agent, active }: { chat: Thread; agent: Agent | undefined; active: boolean }) {
  const t = useT();
  const actions = useThreadMenu(chat, { t, agent });
  const prefetch = usePrefetch(chat.id);
  const waiting = chat.state === "input-required";
  return (
    <div {...prefetch} onContextMenuCapture={actions.load} data-recent-chat={chat.id}>
      <ContextMenu items={actions.items}>
        <NavItem
          icon={<ThreadAvatar thread={chat} agent={agent} size={20} />}
          label={chatTitle(chat, t)}
          trailing={
            <>
              <QuickMark kind="chat" id={chat.id} />
              {isWorking(chat.state) ? (
                <Spinner size={12} />
              ) : waiting ? (
                <span className="sidebar__waiting" role="img" aria-label={t("thread.waiting")} />
              ) : (
                chat.unread > 0 && <span className="sidebar__unread" role="img" aria-label={t("inbox.unread")} />
              )}
            </>
          }
          active={active}
          onClick={() => go.inboxThread(chat.id)}
        />
      </ContextMenu>
    </div>
  );
}
