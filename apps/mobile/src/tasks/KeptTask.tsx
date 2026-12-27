import { useState } from "react";
import { Text, View } from "react-native";
import { taskTalk } from "../hooks/taskTalk";
import { useTaskDetail } from "../hooks/useTaskDetail";
import type { Task, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { restOf } from "../protocol";
import { Card, Page, Screen, Spinner, TopBar, useType } from "../ui/kit";
import { Markdown } from "../ui/Markdown";
import { makeStyles } from "../ui/theme";
import { TaskAsked, TaskContactUpdates } from "./TaskAsked";
import { TaskFoot } from "./TaskFoot";
import type { TaskActions } from "./TaskMenu";
import { TaskMore } from "./TaskMore";
import { ActiveUntil, NeedsCard, RestCard } from "./TaskNote";
import { TaskProgress } from "./TaskProgress";
import { TaskStateBar } from "./TaskState";
import { TaskTile } from "./TaskTile";
import { chatOfStage, taskChats } from "./talkOf";
import { activeNow, standing, toApprove } from "./taskStands";

export type TaskPageProps = {
  task: Task;
  data: Workspace;
  back: () => void;
  actions: TaskActions;
  /** `at`: a message of it, or a moment, to show it from there. */
  openThread: (id: string, at?: string | { at: string }) => void;
  /** Opens its chat, ready to write. */
  talk: (chat: Thread) => void;
};

/**
 * A task an agent keeps: how it stands and what changes it, what it needs from the owner, its stages, and its box, which
 * opens the chat of who works it (DECISIONS.md#d-355).
 */
export function KeptTask({ task, data, back, actions, openThread, talk }: TaskPageProps) {
  const type = useType();
  const s = useStyles();
  const [menu, setMenu] = useState(false);
  const { detail, reload } = useTaskDetail(task.id, task.activity_at, actions.detail);
  const open = task.state === "open";
  // With nothing said yet its line is the request, already here in full.
  const said = standing(task);
  const line = task.asked?.some((a) => a.text.replace(/\s+/g, " ").trim() === said) ? "" : said;
  const chat = taskTalk(task, data, detail);
  const chats = taskChats({ sessions: detail?.sessions ?? [], primary_session: detail?.primary_session });
  const nameOf = (id: string) => data.agents.find((agent) => agent.id === id)?.name ?? "";
  return (
    <Page composer>
      <TopBar
        title={t("tkTypeTask")}
        back={back}
        actions={[{ icon: "MoreHorizontal", label: t("tkMore"), onPress: () => setMenu(true) }]}
      />
      <Screen gap={18}>
        <View style={s.top}>
          <View style={s.head}>
            <TaskTile task={task} size={44} />
            <Text accessibilityRole="header" style={s.title}>
              {task.title}
            </Text>
          </View>
          <TaskStateBar task={task} actions={actions} onStart={() => undefined} onDone={reload} />
        </View>
        <NeedsCard
          task={task}
          detail={detail}
          actions={actions}
          reload={reload}
          openThread={openThread}
          answer={() => chat && talk(chat.thread)}
        />
        <RestCard task={task} data={data} openThread={openThread} />
        {line ? <Text style={s.standing}>{line}</Text> : null}
        {activeNow(task) && !restOf(task) ? <ActiveUntil until={task.active_until} /> : null}
        {(!open || toApprove(task)) && detail?.result ? (
          <Card>
            <Text style={type.meta}>{t("tkResult")}</Text>
            <Markdown text={detail.result.text} />
          </Card>
        ) : null}
        {detail?.stages ? (
          <TaskProgress
            task={task}
            stages={detail.stages}
            waits={task.view === "waiting" ? detail.waiting?.[0]?.at : undefined}
            onStage={
              chats.length
                ? (stage) => {
                    const at = chatOfStage(stage, chats);
                    if (at) openThread(at.id, stage.done_at ? { at: stage.done_at } : undefined);
                  }
                : undefined
            }
          />
        ) : detail ? null : (
          <Spinner size={18} />
        )}
        <TaskContactUpdates updates={detail?.contact_updates ?? []} />
        <TaskAsked asked={task.asked ?? []} openThread={openThread} agentName={nameOf} />
      </Screen>
      <TaskFoot task={task} talk={chat} onOpen={({ thread }) => talk(thread)} />
      {menu ? (
        <TaskMore
          task={task}
          data={data}
          actions={actions}
          chats={chats}
          openThread={openThread}
          onClose={() => setMenu(false)}
          onDeleted={back}
        />
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  top: { gap: 14 },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { flex: 1, color: theme.fg, fontSize: 20, fontWeight: "600", lineHeight: 26 },
  standing: { color: theme.fgMuted, fontSize: 15, lineHeight: 21 },
}));
