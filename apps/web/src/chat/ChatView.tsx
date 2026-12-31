import type { Thread } from "@apx/protocol";
import { Button, EmptyState, Icons, Skeleton } from "@apx/ui";
import { Suspense, useEffect } from "react";
import { useContactChat } from "../channels/useContactChat.ts";
import { useEngineLabel } from "../common/useEngineLabel.ts";
import { usePageVisible } from "../common/useInView.ts";
import { loadThread, markRead } from "../data/actions.ts";
import { useChannels } from "../data/channels.ts";
import { isPutAway, threadAgent } from "../data/identity.ts";
import { retryNow } from "../data/live.ts";
import { isNewChat, useNewChat } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import { useConversationTask } from "../data/tasks.ts";
import { updateThread } from "../data/threadAdmin.ts";
import { useT } from "../i18n/index.ts";
import {
  ComputerProgress,
  ContactChat,
  DelegationActions,
  FailedAnswer,
  GroupPart,
  OpenElsewhere,
  PostChat,
  RoomPanel,
  ScreenLive,
  TaskChat,
} from "../lazy.ts";
import { go, nav, useNav } from "../shell/nav.ts";
import { ChatHeader } from "./ChatHeader.tsx";
import { ChatComposer } from "./composer/ChatComposer.tsx";
import { closeRoomCard, useGroupCard, useRoomCard } from "./roomCard.ts";
import { Transcript } from "./Transcript.tsx";

const COMPUTER = Boolean(window.apxDesktop?.onComputerActivity);

/** `via`: a channel's part of the chat (Home seen from that channel), read there; the whole chat is written in. */
export function ChatView({
  wideHeader,
  compact = false,
  paneTitled = false,
  via,
  threadId: shownThread,
  onNew,
}: {
  /** The chat to show, where the nav's is not the one (a side chat beside another view). */
  threadId?: string;
  onNew?: ((id: string) => void) | undefined;
  wideHeader: boolean;
  compact?: boolean;
  paneTitled?: boolean;
  via?: { channel: string; label: string };
}) {
  const t = useT();
  const navThread = useNav((s) => s.threadId);
  const threadId = shownThread ?? navThread;
  const ready = useData((s) => s.ready);
  const stored = useData((s) => (threadId ? s.threads[threadId] : undefined));
  // A new chat is shown from here alone until its first message makes it in the core.
  const fresh = useNewChat(threadId);
  const thread = stored ?? fresh;
  const load = useData((s) => (threadId ? s.threadLoad[threadId] : undefined));
  const agents = useData((s) => s.agents);
  const computerStage = useData((s) => (threadId ? s.computerProgress[threadId] : undefined));
  const former = useData((s) => s.former);
  const visible = usePageVisible();
  const offline = useData((s) => s.connection === "offline");
  const contact = useContactChat(thread);
  const engineLabel = useEngineLabel(thread?.engine);
  const task = useConversationTask(thread);
  // A room's card docked beside the chat leaves its header the room of a narrow one: the panels go in a menu.
  const roomCard = useRoomCard();
  const groupCard = useGroupCard();
  const docked =
    (thread?.kind === "group" ? groupCard : Boolean(thread?.channel && !thread.channel.person_id) && roomCard) &&
    window.innerWidth >= 1280;

  useEffect(() => {
    if (threadId && ready && load == null && !isNewChat(threadId)) void loadThread(threadId);
  }, [threadId, ready, load]);

  const unread = thread?.unread ?? 0;
  useEffect(() => {
    if (threadId && unread > 0 && visible && load === "ready") void markRead(threadId);
  }, [threadId, unread, visible, load]);

  if (!threadId) {
    return (
      <section className="chat chat--empty">
        <EmptyState size="lg" icon={<Icons.MessageCircle />} title={t("chat.pick.title")}>
          {t("chat.pick.body")}
        </EmptyState>
      </section>
    );
  }
  if (!ready && offline) {
    return (
      <section className="chat chat--empty">
        <EmptyState
          size="lg"
          icon={<Icons.WifiOff />}
          title={t("chat.offline.title")}
          action={
            <Button size="sm" variant="secondary" onClick={retryNow}>
              {t("common.retry")}
            </Button>
          }
        >
          {t("chat.offline.body")}
        </EmptyState>
      </section>
    );
  }
  // Known from the list, the chat shows its header and composer at once; only its words wait for the read.
  const reading = !isNewChat(threadId) && load !== "ready" && load !== "error";
  if (!ready || (reading && !stored)) return <ChatSkeleton />;
  if (!thread) {
    return (
      <section className="chat chat--empty">
        <EmptyState
          size="lg"
          icon={<Icons.TriangleAlert />}
          title={t("chat.notFound.title")}
          {...(compact
            ? {
                action: (
                  <Button size="sm" variant="secondary" onClick={go.showList}>
                    {t("chat.toList")}
                  </Button>
                ),
              }
            : {})}
        >
          {t("chat.notFound.body")}
        </EmptyState>
      </section>
    );
  }
  // A contact's chat reads as it does in its channel, wherever it is opened.
  if (thread.channel?.post)
    return (
      <Suspense fallback={<ChatSkeleton />}>
        <PostChat
          thread={thread}
          onBack={() => (nav.get().view === "channels" ? go.channel(nav.get().channelId ?? "", null) : go.showList())}
        />
      </Suspense>
    );
  if (contact === undefined) return <ChatSkeleton />;
  if (contact)
    return (
      <Suspense fallback={<ChatSkeleton />}>
        <ContactChat thread={thread} />
      </Suspense>
    );
  // A task's conversation is its agent's: the one it was created with may no longer work it.
  const agent = (task?.assignee ? agents[task.assignee] : undefined) ?? threadAgent(thread, agents);
  // An archived or deleted agent's old chat still shows who it was.
  const shown = agent ?? threadAgent(thread, former);
  const words = reading ? (
    <TranscriptSkeleton />
  ) : (
    <Transcript thread={thread} {...(via ? { via: via.channel } : {})} />
  );
  const header = (
    <ChatHeader thread={thread} agent={shown} wide={wideHeader && !docked} compact={compact} paneTitled={paneTitled} />
  );
  const computer = computerStage && computerStage !== "failed" && (
    <Suspense fallback={null}>
      <ComputerProgress stage={computerStage} thread={thread.id} />
    </Suspense>
  );
  const screen = COMPUTER && (
    <Suspense fallback={null}>
      <ScreenLive />
    </Suspense>
  );
  // A task's chat is the task, on its Chat view (DECISIONS.md#d-355); one a teammate or an engine helped in is its own.
  const taskId = thread.task_id ?? thread.about_task ?? task?.id;
  if (taskId && !thread.parent_id && !thread.engine)
    return (
      <section className="chat" aria-label={task?.title ?? thread.title}>
        <Suspense fallback={<TranscriptSkeleton />}>
          <TaskChat
            taskId={taskId}
            thread={thread}
            agent={agent}
            wide={wideHeader}
            compact={compact}
            otherwise={header}
          >
            {words}
            {computer}
          </TaskChat>
        </Suspense>
        {screen}
      </section>
    );
  // The core decides where the owner writes (DECISIONS.md#d-311).
  const readOnly = thread.owner_writes === false;
  return (
    <>
      <section className="chat" aria-label={thread.title}>
        {header}
        {words}
        {stored?.engine && !isPutAway(stored) && (
          <Suspense fallback={null}>
            <OpenElsewhere key={stored.id} thread={stored.id} />
          </Suspense>
        )}
        {via ? (
          <div className="chat__readonly">
            <Icons.Filter size={14} />
            {t("ch.homePart", { agent: shown?.name ?? thread.title, channel: via.label })}
            <Button size="sm" variant="secondary" onClick={() => go.thread(thread.id)}>
              {t("ch.openHome")}
            </Button>
          </div>
        ) : readOnly ? (
          <div className="chat__readonly">
            {!thread.former && (
              <>
                <Icons.Users size={14} />
                {thread.engine && shown
                  ? t("chat.readOnlyEngine", { engine: engineLabel ?? thread.engine, name: shown.name })
                  : t("chat.readOnly")}
              </>
            )}
            {/* A delegated session's "Make it my session", or where it goes on (nothing for any other). */}
            <Suspense fallback={null}>
              <DelegationActions session={thread.id} move="promote" />
            </Suspense>
          </div>
        ) : isPutAway(thread) ? (
          <div className="chat__composer">
            <div className="chat__archived">
              <Icons.Archive size={16} />
              <span>{t("chat.archived")}</span>
              <Button size="sm" variant="secondary" onClick={() => void updateThread(thread.id, { archived: false })}>
                {t("thread.menu.unarchive")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {computer}
            {/* A room whose answer failed: its notice leads here. */}
            {thread.channel && !thread.channel.person_id && agent && (
              <Suspense fallback={null}>
                <FailedAnswer thread={thread} agentId={agent.id} name={thread.title} told />
              </Suspense>
            )}
            <ChatComposer key={thread.id} thread={thread} agent={agent} {...(onNew ? { onNew, onMade: onNew } : {})} />
          </>
        )}
        {screen}
      </section>
      <RoomCard thread={thread} />
    </>
  );
}

function ChatSkeleton() {
  return (
    <section className="chat" aria-busy="true">
      <div className="chat__header">
        <Skeleton shape="circle" width={32} />
        <Skeleton width={180} />
      </div>
      <TranscriptSkeleton />
    </section>
  );
}

function TranscriptSkeleton() {
  return (
    <div className="chat__scroll" aria-busy="true">
      <div className="transcript">
        <Skeleton width="40%" height={36} shape="block" style={{ alignSelf: "flex-end" }} />
        <Skeleton width="70%" height={64} shape="block" />
        <Skeleton width="55%" height={44} shape="block" />
      </div>
    </div>
  );
}

/**
 * A group's or room's card beside its chat, as a contact's is beside theirs; the header's "Group"/"Room" pill shows
 * and hides it.
 */
function RoomCard({ thread }: { thread: Thread }) {
  const open = useRoomCard();
  const groupOpen = useGroupCard();
  const channel = useChannels((s) => s.channels.find((c) => c.id === thread.channel?.id));
  if (thread.kind === "group")
    return groupOpen ? (
      <Suspense fallback={null}>
        <GroupPart part="card" thread={thread} onClose={closeRoomCard} />
      </Suspense>
    ) : null;
  if (!open || !channel || !thread.channel || thread.channel.person_id) return null;
  return (
    <Suspense fallback={null}>
      <RoomPanel key={thread.id} thread={thread} channel={channel} onClose={closeRoomCard} />
    </Suspense>
  );
}
