import { useState } from "react";
import { Text, View } from "react-native";
import { useTaskDetail } from "../hooks/useTaskDetail";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Button, Card, Page, Screen, Spinner, TopBar, useType } from "../ui/kit";
import { Markdown } from "../ui/Markdown";
import { makeStyles } from "../ui/theme";
import { KeptMenu } from "./KeptMenu";
import { TaskAsked, TaskContactUpdates } from "./TaskAsked";
import { failAlert, type TaskActions } from "./TaskMenu";
import { TaskProgress } from "./TaskProgress";
import { TaskReply } from "./TaskReply";
import { TaskTile } from "./TaskTile";
import { standing, viewWord, waitingAsk } from "./taskWords";

/**
 * A task an agent keeps: where it stands, what waits for the owner, its stages, and a box to write about it. Nothing
 * here is edited by hand: the owner asks (DECISIONS.md#d-326).
 */
export function KeptTask({
  task,
  data,
  back,
  actions,
  openThread,
  openWork,
}: {
  task: Task;
  data: Workspace;
  back: () => void;
  actions: TaskActions;
  openThread: (id: string, message?: string) => void;
  openWork?: (() => void) | undefined;
}) {
  const type = useType();
  const s = useStyles();
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const { detail, reload } = useTaskDetail(task.id, task.activity_at, actions.detail);
  const open = task.state === "open";
  const inReview = open && task.status === "review" && !task.reviewer;
  // Waiting has its own card below; the word would say it twice.
  const word = task.view === "waiting" ? undefined : viewWord(task);
  const line = standing(task);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    work()
      .then(reload)
      .catch(failAlert(task.title))
      .finally(() => setBusy(false));
  };
  return (
    <Page composer>
      <TopBar
        title={t("tkTypeTask")}
        back={back}
        actions={[{ icon: "MoreHorizontal", label: t("tkMore"), onPress: () => setMenu(true) }]}
      />
      <Screen gap={18}>
        <View style={s.head}>
          <TaskTile task={task} size={44} />
          <Text accessibilityRole="header" style={s.title}>
            {task.title}
          </Text>
        </View>
        {word || line ? (
          <Text style={s.standing}>
            {word ? <Text style={s.word}>{`${word}  `}</Text> : null}
            {line}
          </Text>
        ) : null}
        {task.paused_at && open ? (
          <Card style={s.notice}>
            <Text style={type.body}>{t("tkStoppedHelp")}</Text>
            <Button
              label={t("tkGoOn")}
              icon="Play"
              size="sm"
              busy={busy}
              onPress={() => run(() => actions.pause(task.id, false))}
            />
          </Card>
        ) : null}
        {open && task.awaits_owner ? (
          <Card style={s.notice}>
            <Text style={s.ask}>{t("tkNeedsAnswer")}</Text>
            <Text style={type.body}>{waitingAsk(detail?.events) || t("tkNeedsAnswerWhere")}</Text>
            <Button
              label={t("tkAnswer")}
              icon="MessageCircle"
              size="sm"
              onPress={() => openThread(detail?.primary_session?.id ?? task.thread_id)}
            />
          </Card>
        ) : null}
        {(!open || inReview) && detail?.result ? (
          <Card>
            <Text style={type.meta}>{t("tkResult")}</Text>
            <Markdown text={detail.result.text} />
          </Card>
        ) : null}
        {inReview ? (
          <Button
            label={t("tkApprove")}
            icon="Check"
            busy={busy}
            onPress={() => run(() => actions.close(task, "done"))}
          />
        ) : null}
        {detail?.stages ? <TaskProgress task={task} stages={detail.stages} /> : detail ? null : <Spinner size={18} />}
        <TaskContactUpdates updates={detail?.contact_updates ?? []} />
        <TaskAsked
          asked={task.asked ?? []}
          openThread={openThread}
          agentName={(id) => data.agents.find((agent) => agent.id === id)?.name ?? ""}
        />
      </Screen>
      <TaskReply task={task} data={data} say={actions.say} sent={() => openThread("home")} />
      {menu ? (
        <KeptMenu
          task={task}
          actions={actions}
          onClose={() => setMenu(false)}
          {...(openWork ? { onWork: openWork } : {})}
          onDeleted={back}
        />
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { flex: 1, color: theme.fg, fontSize: 20, fontWeight: "600", lineHeight: 26 },
  standing: { color: theme.fgMuted, fontSize: 15, lineHeight: 21 },
  word: { color: theme.fg, fontWeight: "600" },
  notice: { gap: 10 },
  ask: { color: theme.warningSoftFg, fontSize: 13, fontWeight: "600" },
}));
