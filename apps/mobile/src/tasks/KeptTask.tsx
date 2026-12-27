import { useState } from "react";
import { Text, View } from "react-native";
import { untilDay } from "../format";
import { taskChat } from "../hooks/taskChat";
import { useTaskDetail } from "../hooks/useTaskDetail";
import type { Task, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { Button, Card, Page, Screen, Spinner, TopBar, useType } from "../ui/kit";
import { Markdown } from "../ui/Markdown";
import { makeStyles, useTheme } from "../ui/theme";
import { KeptMenu } from "./KeptMenu";
import { TaskAsked, TaskContactUpdates } from "./TaskAsked";
import { failAlert, stopWaiting, type TaskActions } from "./TaskMenu";
import { TaskProgress } from "./TaskProgress";
import { TaskTalk, talkOf } from "./TaskTalk";
import { TaskTile } from "./TaskTile";
import { TellAgent } from "./TellAgent";
import { takesWords } from "./takesWords";
import { activeNow, standing, viewWord, waitingAsk } from "./taskWords";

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
  talk,
  openWork,
}: {
  task: Task;
  data: Workspace;
  back: () => void;
  actions: TaskActions;
  openThread: (id: string, message?: string) => void;
  /** Opens their chat about it, ready to write. */
  talk: (chat: Thread) => void;
  openWork?: (() => void) | undefined;
}) {
  const type = useType();
  const s = useStyles();
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const { detail, reload } = useTaskDetail(task.id, task.activity_at, actions.detail);
  const open = task.state === "open";
  const inReview = open && task.status === "review" && !task.reviewer;
  // Waiting and being active have their own card below; the word would say it twice.
  const active = activeNow(task);
  const word = task.view === "waiting" || active ? undefined : viewWord(task);
  const line = standing(task);
  const chat = taskChat(task, data.threads);
  const [ask, ...others] = detail?.waiting ?? [];
  // An approval or a sign-in has its own card, and several waits one each: those are answered in its chat.
  // So is the question of a task that is not to go on now: from Home the words would only be kept.
  const later = Boolean(task.start_at && Date.parse(task.start_at) > Date.now());
  const held = !task.assignee || Boolean(task.paused_at) || task.status === "review" || later;
  const toCard = !detail?.waiting || others.length > 0 || Boolean(ask?.input) || (ask?.kind === "question" && held);
  // Asked from a chat that is not the task's, as a routine's: its cards are answered there.
  const from = detail?.waiting?.find((w) => w.thread)?.thread;
  // The agent at work waits: what the owner writes here goes to its chat, without leaving the task.
  const waits = toCard || !takesWords(task) ? undefined : detail?.waiting?.find((w) => w.agent && w.thread);
  const waiter = waits && (data.agents.find((agent) => agent.id === waits.agent)?.name ?? t("theAgent"));
  // Left from another chat, as a routine's: what helps the owner is the chat of who works the task.
  const work = detail?.primary_session;
  const worker = work && data.agents.find((agent) => agent.id === work.agent_ids[0])?.name;
  const releases = Boolean(detail) && !detail?.waiting?.some((w) => w.kind === "question");
  const roby = data.agents.find((agent) => agent.kind === "secretary")?.name ?? "APX";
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
        {active ? <ActiveUntil until={task.active_until} /> : null}
        {task.paused_at && open ? (
          <Card style={s.notice}>
            <Text style={type.body}>{t(chat ? "tkStoppedChat" : "tkStoppedHelp")}</Text>
            <View style={s.acts}>
              <Button
                label={t("tkGoOn")}
                icon="Play"
                size="sm"
                busy={busy}
                onPress={() => run(() => actions.pause(task.id, false))}
              />
              {chat ? (
                <Button label={t("tkOpenChat")} size="sm" variant="secondary" onPress={() => openThread(chat.id)} />
              ) : null}
            </View>
          </Card>
        ) : null}
        {open && task.awaits_owner ? (
          <Card style={s.notice}>
            <Text style={s.ask}>{t("tkNeedsAnswer")}</Text>
            {detail ? (
              <Text style={type.body}>
                {(detail.waiting ?? []).flatMap((w) => w.text || []).join("\n") ||
                  waitingAsk(detail.events) ||
                  t("tkNeedsAnswerWhere")}
              </Text>
            ) : null}
            {!others.length && ask?.options ? <Text style={type.meta}>{ask.options.join(" · ")}</Text> : null}
            {waits?.thread && waiter ? (
              <TellAgent name={waiter} tell={(text) => actions.tell(waits.thread ?? "", text).then(reload)} />
            ) : null}
            <View style={s.acts}>
              {toCard || waits ? (
                <Button
                  label={t("tkOpenItsChat")}
                  size="sm"
                  variant={waits ? "secondary" : "primary"}
                  onPress={() => openThread(from ?? detail?.primary_session?.id ?? task.thread_id)}
                />
              ) : (
                <Button
                  label={t("tkAnswer", { name: roby })}
                  icon="MessageCircle"
                  size="sm"
                  onPress={() => {
                    const about = talkOf(task, data);
                    if (about) talk(about);
                  }}
                />
              )}
              {from && !toCard && !waits ? (
                <Button
                  label={work && worker ? t("tkOpenChatWith", { name: worker }) : t("tkSeeWhere")}
                  size="sm"
                  variant="secondary"
                  onPress={() => openThread(work && worker ? work.id : from)}
                />
              ) : null}
              {releases ? (
                <Button
                  label={t("tkNotWaiting")}
                  size="sm"
                  variant="secondary"
                  busy={busy}
                  onPress={() => run(() => stopWaiting(actions, task))}
                />
              ) : null}
            </View>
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
        {detail?.stages ? (
          <TaskProgress
            task={task}
            stages={detail.stages}
            waits={task.view === "waiting" ? ask?.at : undefined}
            onWork={detail.primary_session && openWork}
          />
        ) : detail ? null : (
          <Spinner size={18} />
        )}
        <TaskContactUpdates updates={detail?.contact_updates ?? []} />
        <TaskAsked
          asked={task.asked ?? []}
          openThread={openThread}
          agentName={(id) => data.agents.find((agent) => agent.id === id)?.name ?? ""}
        />
      </Screen>
      <TaskTalk task={task} data={data} talk={talk} session={detail?.primary_session} openThread={openThread} />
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

/** A task that follows something: until when, and what happens that day. */
function ActiveUntil({ until }: { until: string }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const { day, left } = untilDay(until);
  return (
    <View style={s.active}>
      <Icon name="Clock" size={18} color={theme.brandSoftFg} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.activeTitle}>{t("tkActiveUntil", { day })}</Text>
        <Text style={type.body}>
          {left === 0 ? t("tkActiveToday") : left === 1 ? t("tkActiveOne") : t("tkActiveLeft", { n: left })}
        </Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { flex: 1, color: theme.fg, fontSize: 20, fontWeight: "600", lineHeight: 26 },
  standing: { color: theme.fgMuted, fontSize: 15, lineHeight: 21 },
  word: { color: theme.fg, fontWeight: "600" },
  active: { flexDirection: "row", gap: 12, padding: 14, borderRadius: 16, backgroundColor: theme.brandSoft },
  activeTitle: { color: theme.brandSoftFg, fontSize: 15, fontWeight: "600", lineHeight: 20 },
  notice: { gap: 10 },
  acts: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  ask: { color: theme.warningSoftFg, fontSize: 13, fontWeight: "600" },
}));
