import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { ahead, untilDay } from "../format";
import { taskChat } from "../hooks/taskChat";
import type { TaskDetail } from "../hooks/useTaskDetail";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import { restOf, type TaskRest } from "../protocol";
import { Icon } from "../ui/Icon";
import { Button, Card, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { failAlert, stopWaiting, type TaskActions } from "./TaskMenu";
import { toApprove } from "./taskStands";
import { waitingAsk } from "./taskWords";

/** First on a task when it is the owner's turn: what it needs, and the way to answer it, in its chat. */
export function NeedsCard({
  task,
  detail,
  actions,
  reload,
  openThread,
  answer,
}: {
  task: Task;
  detail: TaskDetail | undefined;
  actions: TaskActions;
  reload: () => void;
  openThread: (id: string) => void;
  /** Opens the task's chat, ready to write. */
  answer: () => void;
}) {
  const type = useType();
  const s = useStyles();
  if (task.state !== "open" || !task.awaits_owner || !detail) return null;
  const waiting = detail.waiting ?? [];
  if (toApprove(task) && !waiting.length) return null;
  // An approval or a question with options is answered on its card, in the chat that has it.
  const card = waiting.find((w) => w.input && w.thread)?.thread;
  // Left from a chat that is not the task's, as a routine's: what was said there is only there.
  const from = waiting.find((w) => w.kind === "hold")?.thread;
  const elsewhere = from && from !== detail.primary_session?.id ? from : undefined;
  const options = waiting.length === 1 ? waiting[0]?.options : undefined;
  return (
    <Card style={s.card}>
      <Text style={s.ask}>{t("tkNeedsAnswer")}</Text>
      <Text style={type.body}>
        {waiting.flatMap((w) => w.text || []).join("\n") || waitingAsk(detail.events) || t("tkNeedsAnswerWhere")}
      </Text>
      {options ? <Text style={type.meta}>{options.join(" · ")}</Text> : null}
      <View style={s.acts}>
        <Button
          label={t("tkAnswer")}
          icon="MessageCircle"
          size="sm"
          onPress={() => (card ? openThread(card) : answer())}
        />
        {elsewhere ? (
          <Button label={t("tkSeeWhere")} size="sm" variant="secondary" onPress={() => openThread(elsewhere)} />
        ) : null}
        {waiting.some((w) => w.kind === "question") ? null : (
          <Button
            label={t("tkNotWaiting")}
            size="sm"
            variant="ghost"
            onPress={() => void stopWaiting(actions, task).then(reload, failAlert(task.title))}
          />
        )}
      </View>
    </Card>
  );
}

const REST: Record<TaskRest, [Key, Key]> = {
  stopped: ["tkRestStopped", "tkRestStoppedHelp"],
  left: ["tkRestLeft", "tkRestLeftHelp"],
  later: ["tkStarts", "tkRestLaterHelp"],
  unbegun: ["tkRestUnbegun", "tkRestUnbegunHelp"],
};

/** Nobody is on it: why, and what makes it go on. Taken to a chat of the owner's, the way to that chat. */
export function RestCard({
  task,
  data,
  openThread,
}: {
  task: Task;
  data: Workspace;
  openThread: (id: string) => void;
}) {
  const rest = restOf(task);
  if (!rest) return null;
  const loose = rest === "stopped" ? taskChat(task, data.threads) : undefined;
  const [title, help]: [Key, Key] = loose ? ["tkRestLoose", "tkRestLooseHelp"] : REST[rest];
  return (
    <SaidCard title={t(title, { when: ahead(task.start_at) })} text={t(help)}>
      {loose ? (
        <Button label={t("tkOpenLoose")} size="sm" variant="secondary" onPress={() => openThread(loose.id)} />
      ) : null}
    </SaidCard>
  );
}

/** Something about how it stands, in a line and what it means. */
export function SaidCard({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  const type = useType();
  const s = useStyles();
  return (
    <Card style={s.card}>
      <Text style={type.rowTitle}>{title}</Text>
      <Text style={type.body}>{text}</Text>
      {children ? <View style={s.acts}>{children}</View> : null}
    </Card>
  );
}

/** A task that follows something: until when, and what happens that day. */
export function ActiveUntil({ until }: { until: string }) {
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
  card: { gap: 8 },
  acts: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 2 },
  ask: { color: theme.warningSoftFg, fontSize: 13, fontWeight: "600" },
  active: { flexDirection: "row", gap: 12, padding: 14, borderRadius: 16, backgroundColor: theme.brandSoft },
  activeTitle: { color: theme.brandSoftFg, fontSize: 15, fontWeight: "600", lineHeight: 20 },
}));
