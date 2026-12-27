import "../styles/panel-parts.css";
import type { Thread } from "@apx/protocol";
import { AgentAvatar, Button, EmptyState, EngineIcon, IconButton, Icons, Skeleton, Spinner } from "@apx/ui";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Transcript } from "../chat/Transcript.tsx";
import { shortWhen } from "../common/format.ts";
import { ASKED, namedTitle } from "../common/mentionNames.ts";
import { useEngineLabels } from "../common/useEngineLabel.ts";
import { usePageVisible } from "../common/useInView.ts";
import { useNow } from "../common/useNow.ts";
import { loadThread, markRead } from "../data/actions.ts";
import { client } from "../data/client.ts";
import { blobOf, isWorking, threadAgent } from "../data/identity.ts";
import { queuedTurnsOf } from "../data/jobs.ts";
import { watchEvents } from "../data/live.ts";
import { data, useData } from "../data/state.ts";
import { type T, useT } from "../i18n/index.ts";
import { DelegationActions } from "../lazy.ts";
import { go } from "../shell/nav.ts";
import { usePaneNav } from "../shell/paneScope.ts";
import { QueuedTurns } from "../shell/QueuedTurns.tsx";
import { closeTab, useOpenTabs } from "./openTabs.ts";
import { LIST_TAB, PanelGroup, PanelList, PanelRow, PanelTabs } from "./PanelTabs.tsx";
import { chatDescendants } from "./process-scope.ts";
import { PanelHeader } from "./SidePanel.tsx";

/** Not over yet: working, waiting on the owner, or waiting for a free delegation slot. */
const going = (state: Thread["state"]) => isWorking(state) || state === "input-required" || state === "queued";

const statusOf = (t: T, state: Thread["state"]) =>
  state === "input-required"
    ? t("run.waiting")
    : state === "queued"
      ? t("run.queued")
      : isWorking(state)
        ? t("agentsPanel.going")
        : state === "failed"
          ? t("run.failed")
          : t("run.done");

/**
 * The agents this chat called: its own turn and those queued behind it (one a teammate sent opens their
 * conversation), then each conversation it (or an agent it called) handed to another agent or asked a teammate on its
 * task, opened as a tab beside the chat's transcript.
 */
export function AgentsPanel() {
  const t = useT();
  const engineLabel = useEngineLabels();
  const root = usePaneNav((s) => s.threadId);
  const selected = usePaneNav((s) => (s.panelParent === root ? s.panelThread : undefined));
  const thread = useData((s) => (selected ? s.threads[selected] : undefined));
  const loadState = useData((s) => (selected ? s.threadLoad[selected] : undefined));
  const agents = useData((s) => s.agents);
  const threads = useData((s) => s.threads);
  const connection = useData((s) => s.connection);
  const rootThread = useData((s) => (root ? s.threads[root] : undefined));
  const allJobs = useData((s) => s.jobs.running);
  const queued = useMemo(() => (root ? queuedTurnsOf(allJobs, root) : []), [allJobs, root]);
  const [children, setChildren] = useState<Thread[]>();
  const [error, setError] = useState(false);
  const now = useNow(true);
  const refresh = useCallback(async () => {
    if (!root) return;
    try {
      const all = await client.call("threads.list", {
        root_thread: root,
        include_subthreads: true,
        include_archived: true,
      });
      const scoped = chatDescendants(all.threads, root, all.asked);
      setChildren(scoped);
      setError(false);
      data.set((s) => ({ threads: { ...s.threads, ...Object.fromEntries(scoped.map((th) => [th.id, th])) } }));
    } catch {
      setError(true);
    }
  }, [root]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (connection === "online") void refresh();
    const stop = watchEvents((ev) => {
      if (!["thread.updated", "thread.deleted", "run.updated"].includes(ev.type) || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 400);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [refresh, connection]);
  useEffect(() => {
    if (selected && loadState == null) void loadThread(selected);
  }, [selected, loadState]);
  // Seen beside the chat is seen: its row in the Inbox stops showing it unread, as when it is opened as the chat.
  const visible = usePageVisible();
  const unread = thread?.unread ?? 0;
  useEffect(() => {
    if (selected && unread > 0 && visible && loadState === "ready") void markRead(selected);
  }, [selected, unread, visible, loadState]);
  const current = (children ?? []).map((th) => threads[th.id] ?? th);
  const active = current.filter((th) => going(th.state));
  const done = current.filter((th) => !going(th.state));
  const own = rootThread && going(rootThread.state) ? rootThread : undefined;
  const ownAgent = own && threadAgent(own, agents);
  const activeCount = (own ? 1 : 0) + queued.length + active.length;
  const key = root && `agents:${root}`;
  const open = useOpenTabs(key, selected);
  const tabs = open.flatMap((id) => {
    const th = threads[id] ?? children?.find((x) => x.id === id);
    return th
      ? [
          {
            id,
            label: titleOf(th) || t("thread.delegated"),
            dot: going(th.state) ? ("busy" as const) : ("idle" as const),
          },
        ]
      : [];
  });
  /**
   * "Roby → Fausto: task": who asked, who works on it and what (delegated chats are titled so already). In an engine's
   * session the engine works on it, not the agent that opened it.
   */
  function titleOf(th: Thread) {
    const callee = threadAgent(th, agents);
    const title = namedTitle(th.title, agents, callee?.id);
    if (ASKED.test(th.title)) return title;
    const parent = th.parent_id ? threads[th.parent_id] : undefined;
    const caller = parent && threadAgent(parent, agents);
    const worker = th.engine ? engineLabel(th.engine) : callee?.name;
    const pair = caller && worker && (th.engine || caller.id !== callee?.id) ? `${caller.name} → ${worker}` : worker;
    return pair ? `${pair}: ${title}` : title;
  }
  const row = (th: Thread) => {
    const agent = threadAgent(th, agents);
    return (
      <PanelRow
        key={th.id}
        className="agents__row"
        leading={
          th.engine ? (
            <EngineIcon engine={th.engine} tile size={20} />
          ) : (
            <AgentAvatar name={agent?.name ?? th.title} blob={blobOf(agent)} size={20} animated={isWorking(th.state)} />
          )
        }
        title={titleOf(th)}
        description={
          <span className={th.state === "failed" ? "agents__state is-failed" : "agents__state"}>
            {statusOf(t, th.state)}
          </span>
        }
        trailing={
          <span className="agents__when">
            {isWorking(th.state) && <Spinner size={12} />}
            {shortWhen(th.updated_at)}
          </span>
        }
        onClick={() => go.subthread(th.id)}
      />
    );
  };
  return (
    <>
      <PanelHeader
        kind="agents"
        actions={
          selected && (
            <IconButton
              size="sm"
              label={t("processes.maximize")}
              icon={<Icons.ExternalLink size={14} />}
              onClick={() => {
                go.thread(selected);
                go.panel(null);
              }}
            />
          )
        }
      >
        <PanelTabs
          label={t("panel.agents")}
          list={t("panelTabs.all", { n: activeCount + done.length })}
          tabs={tabs}
          value={selected ?? LIST_TAB}
          onSelect={(id) => (id === LIST_TAB ? go.agents() : go.subthread(id))}
          onClose={(id) => {
            if (key) closeTab(key, id);
            if (id === selected) go.agents();
          }}
        />
      </PanelHeader>
      {selected ? (
        loadState === "error" || (loadState === "ready" && !thread) ? (
          <EmptyState icon={<Icons.TriangleAlert />} title={t("chat.notFound.title")} />
        ) : thread && loadState === "ready" ? (
          <>
            <Transcript key={selected} thread={thread} />
            {/* An engine's session is the owner's to talk to: its own chat, not a read-only exchange. */}
            {thread.engine ? (
              <div className="chat__readonly">
                <Button size="sm" variant="secondary" onClick={() => go.thread(thread.id)}>
                  {t("subthread.open", { name: engineLabel(thread.engine) })}
                </Button>
              </div>
            ) : (
              <div className="chat__readonly">
                {t("chat.readOnly")}
                {thread.parent_id && (
                  <Suspense fallback={null}>
                    <DelegationActions session={thread.id} move="promote" />
                  </Suspense>
                )}
              </div>
            )}
          </>
        ) : (
          <Skeleton className="term__loading" />
        )
      ) : error ? (
        <div className="sidepanel__body">
          <EmptyState
            icon={<Icons.TriangleAlert />}
            title={t("agentsPanel.failed")}
            action={
              <Button size="sm" variant="secondary" onClick={() => void refresh()}>
                {t("common.retry")}
              </Button>
            }
          />
        </div>
      ) : !children ? (
        <Skeleton className="term__loading" />
      ) : (
        <PanelList label={t("panel.agents")}>
          <PanelGroup title={t("processes.active", { n: activeCount })} />
          {own && (
            <div className="apx-pickrow agents__row is-own">
              <span className="apx-pickrow__lead">
                <AgentAvatar
                  name={ownAgent?.name ?? own.title}
                  blob={blobOf(ownAgent)}
                  size={20}
                  animated={isWorking(own.state)}
                />
              </span>
              <span className="apx-pickrow__main">
                <span className="apx-pickrow__title">{ownAgent?.name ?? own.title}</span>
                <span className="apx-pickrow__desc">{statusOf(t, own.state)}</span>
              </span>
              {isWorking(own.state) && (
                <span className="apx-pickrow__trail">
                  <Spinner size={12} />
                </span>
              )}
            </div>
          )}
          <QueuedTurns
            turns={queued}
            now={now}
            canOpen={(j) => current.some((th) => th.id === j.from?.thread)}
            onOpen={(j) => j.from?.thread && go.subthread(j.from.thread)}
          />
          {active.map(row)}
          {!activeCount && <p className="plist__empty">{t("running.empty")}</p>}
          <PanelGroup title={t("processes.done", { n: done.length })} />
          {done.map(row)}
          {!current.length && <p className="plist__empty">{t("agentsPanel.empty")}</p>}
        </PanelList>
      )}
    </>
  );
}
