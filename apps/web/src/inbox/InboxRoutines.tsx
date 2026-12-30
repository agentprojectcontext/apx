import type { Thread } from "@apx/protocol";
import { ContextMenu, ConversationRow, Icons, Spinner } from "@apx/ui";
import { useEffect, useMemo } from "react";
import { shortWhen } from "../common/format.ts";
import { useSlice } from "../data/createStore.ts";
import { DEFAULT_PID, isWorking, projectName, routineName, threadAgent } from "../data/identity.ts";
import { loadRoutines, useRoutines } from "../data/routines.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { scheduleText } from "../routines/scheduleText.ts";
import { activeChatPane, routinePane } from "../shell/chatPaneIdentity.ts";
import { go, useNav } from "../shell/nav.ts";
import { splitChats } from "../shell/splitChats.ts";
import { chatDrag } from "./chatDrag.ts";
import type { ListEntry } from "./groupThreads.ts";
import { ProjectBadge } from "./ProjectBadge.tsx";
import { ROUTINE_FACE } from "./rowFace.ts";
import { splitMenuItems } from "./splitMenu.tsx";
import { ThreadAvatar } from "./ThreadAvatar.tsx";
import { useBeside } from "./useBeside.ts";

export function InboxRoutines({ entries }: { entries: Extract<ListEntry, { kind: "routine" }>[] }) {
  useEffect(() => {
    void loadRoutines();
  }, []);
  return (
    <>
      {entries.map((e) => (
        <RoutineChatRow key={e.routineId} routineId={e.routineId} runs={e.threads} />
      ))}
    </>
  );
}

function RoutineChatRow({ routineId, runs }: { routineId: string; runs: Thread[] }) {
  const t = useT();
  const agents = useShownAgents();
  const current = useNav((s) => s.routineId);
  const openThread = useNav((s) => s.threadId);
  const routine = useRoutines((s) => s.routines.find((r) => r.id === routineId));
  const projects = useData((s) => s.projects);
  const latest = useMemo(() => runs.reduce((a, b) => (a.updated_at >= b.updated_at ? a : b)), [runs]);
  const unread = runs.reduce((n, th) => n + th.unread, 0);
  const working = runs.some((th) => isWorking(th.state));
  const failed = latest.state === "failed";
  // What its runs did, not whether it is on: the latest run's outcome, or running now.
  const state = working ? "is-running" : failed ? "is-failed" : "";
  const pane = routinePane(routineId);
  const beside = useBeside(pane);
  // Read when the row renders: these change what the menu offers.
  useSlice(splitChats, (s) => s.panes);
  useSlice(splitChats, (s) => s.expanded);
  useNav(activeChatPane);
  const splitItems = splitMenuItems(pane, t);
  return (
    <div {...chatDrag(pane)}>
      <ContextMenu items={splitItems} disabled={!splitItems.length}>
        <ConversationRow
          className="threadrow routinerow"
          selected={current === routineId || runs.some((th) => th.id === openThread)}
          beside={beside}
          onClick={() => go.routine(routineId)}
          avatar={<ThreadAvatar thread={latest} agent={threadAgent(latest, agents)} {...ROUTINE_FACE} />}
          title={routine?.name ?? routineName(latest)}
          time={shortWhen(latest.updated_at)}
          unread={unread}
          preview={
            <span className="threadrow__line">
              <span className="threadrow__who">
                <span className={`routinerow__state ${state}`}>
                  <span className="routinerow__dot" />
                  {working
                    ? t("routines.state.running")
                    : failed
                      ? t("routines.state.failed")
                      : t("routines.state.done")}
                </span>
                {" · "}
                <Icons.RefreshCw size={12} className="routinerow__runs" /> {runs.length}
                {routine && ` · ${scheduleText(routine.schedule, t)}`}
              </span>
              <ProjectBadge id={latest.project_id ?? DEFAULT_PID} name={projectName(projects, latest.project_id)} />
            </span>
          }
          titleTag={working && <Spinner size={12} className="threadrow__spin" />}
        />
      </ContextMenu>
    </div>
  );
}
