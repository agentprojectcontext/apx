import { useMemo, useState } from "react";
import { Pressable, type StyleProp, Text, TextInput, type TextStyle, View } from "react-native";
import { ago, dueWhen } from "../format";
import { type TaskDetail, useTaskDetail } from "../hooks/useTaskDetail";
import type { Task, Thread, Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import { planSteps, type TaskEvent } from "../protocol";
import { ErrandPlaceEditor } from "../tasks/ErrandPlaceFields";
import { columnName, KIND_KEY, PRIORITY_KEY, type TaskPatch, type TaskPriority, taskValues } from "../tasks/fields";
import { type HistoryLine, historyLines } from "../tasks/history";
import { KeptTask } from "../tasks/KeptTask";
import { RequestCard } from "../tasks/RequestCard";
import { askedByPerson } from "../tasks/requests";
import { TaskAsked, TaskContactUpdates } from "../tasks/TaskAsked";
import { Comments } from "../tasks/TaskComments";
import { TaskFields } from "../tasks/TaskFields";
import { type CloseState, closeChoices, confirmClose, failAlert, type TaskActions, TaskMenu } from "../tasks/TaskMenu";
import { TaskSessionSummary } from "../tasks/TaskSessionSummary";
import { TaskTalk } from "../tasks/TaskTalk";
import { WorkSheet } from "../tasks/TaskWork";
import { PlanCard } from "../ui/chat/PlanCard";
import { Icon } from "../ui/Icon";
import {
  AgentAvatar,
  Button,
  Card,
  EmptyState,
  IconButton,
  ListGroup,
  ListRow,
  OwnerAvatar,
  Page,
  Screen,
  Segmented,
  Spinner,
  Tag,
  Toggle,
  TopBar,
  useType,
} from "../ui/kit";
import { Markdown } from "../ui/Markdown";
import { makeStyles, useTheme } from "../ui/theme";

const EVENT_KEY: Record<HistoryLine["key"], Key> = {
  create: "tkEvCreate",
  move: "tkEvMove",
  assign: "tkEvAssign",
  unassign: "tkEvUnassign",
  comment: "tkEvComment",
  done: "tkEvDone",
  drop: "tkEvDrop",
  reopen: "tkEvReopen",
  kept: "tkEvKept",
  missed: "tkEvMissed",
  expired: "tkEvExpired",
  renegotiate: "tkEvRenegotiate",
  priority: "tkEvPriority",
  due: "tkEvDue",
  undue: "tkEvUndue",
  project: "tkEvProject",
  edit: "tkEvEdit",
  note: "tkEvNote",
  asked: "tkEvAsked",
  planStep: "tkEvPlanStep",
  plan: "tkEvPlan",
};
const OUTCOME_KEY: Record<NonNullable<Task["outcome"]>, Key> = {
  kept: "tkOutcomeKept",
  missed: "tkOutcomeMissed",
  dropped: "tkOutcomeDropped",
  expired: "tkOutcomeExpired",
};

type DetailProps = {
  task?: Task;
  data: Workspace;
  back: () => void;
  actions: TaskActions;
  openThread: (id: string, message?: string) => void;
  talk: (chat: Thread) => void;
};

/** A task an agent keeps is read as its progress; the owner's own entries (and an older core's tasks) by their fields. */
export function TaskDetailPage({ openWork, ...props }: DetailProps & { openWork?: () => void }) {
  const { task } = props;
  if (task?.list === "tasks") return <KeptTask key={task.id} {...props} task={task} openWork={openWork} />;
  return <EntryPage {...props} />;
}

/** The original request stays separate from the editable summary and session result. */
function EntryPage({ task, data, back, actions, openThread, talk }: DetailProps) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [work, setWork] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [menu, setMenu] = useState(false);
  const { detail, reload } = useTaskDetail(task?.id, task?.activity_at, actions.detail);
  if (!task)
    return (
      <Page>
        <TopBar title={t("navTasks")} back={back} />
        <EmptyState title={t("tkGone")} body="" icon="ListChecks" />
      </Page>
    );
  const open = task.state === "open";
  const fail = failAlert(task.title);
  const run = (label: string, work: () => Promise<unknown>) => {
    setBusy(label);
    work()
      .then(reload)
      .catch(fail)
      .finally(() => setBusy(undefined));
  };
  const update = (patch: TaskPatch) => run("update", () => actions.update(task.id, patch));
  const closedLabel = task.outcome
    ? t(OUTCOME_KEY[task.outcome])
    : t(task.state === "done" ? "tkStateDone" : "tkStateDropped");
  const sessions = detail?.sessions.filter((session) => session.id !== detail.primary_session?.id);
  const hasRelated = Boolean(sessions?.length || detail?.usage?.some((u) => u.input + u.output > 0));
  return (
    <Page composer>
      <TopBar
        title={t(KIND_KEY[task.kind])}
        back={back}
        right={
          busy === "update" ? (
            <Spinner size={16} />
          ) : open ? null : (
            <Tag tone={task.state === "done" ? "brand" : "neutral"}>{closedLabel}</Tag>
          )
        }
        actions={[{ icon: "MoreHorizontal", label: t("tkMore"), onPress: () => setMenu(true) }]}
      />
      <Screen>
        <EditableText
          key={`title-${task.id}`}
          value={task.title}
          label={t("tkTitle")}
          placeholder={t("tkTitleHint")}
          maxLength={200}
          textStyle={[s.title, !open && s.closedTitle]}
          save={(title) => {
            const next = title.trim();
            if (next && next !== task.title) update({ title: next });
          }}
        />
        {task.kind === "commitment" && task.person_name ? (
          <Text style={[type.muted, s.inset]}>
            {t("tkPerson")}: {task.person_name}
            {task.due_at ? ` · ${dueWhen(task.due_at)}` : ""}
          </Text>
        ) : null}
        {askedByPerson(task) ? (
          <RequestCard task={task} data={data} start={actions.start} openThread={openThread} />
        ) : null}
        <TaskActionsBar task={task} busy={busy} close={(state) => run(state, () => actions.close(task, state))} />
        <TaskFields
          data={data}
          value={taskValues(task)}
          onChange={update}
          closed={open ? undefined : task.state}
          fields={["status", "assignee"]}
        />
        <TaskSessionSummary task={task} detail={detail} openThread={openThread} />
        <TaskAsked
          key={`asked-${task.id}`}
          asked={task.asked ?? []}
          openThread={openThread}
          agentName={(id) => data.agents.find((agent) => agent.id === id)?.name ?? ""}
        />
        <TaskContactUpdates key={`contact-updates-${task.id}`} updates={detail?.contact_updates ?? []} />
        <Description key={`description-${task.id}`} task={task} save={(description) => update({ description })} />
        <TaskProperties task={task} data={data} update={update} />
        {hasRelated && (
          <ListGroup>
            <ListRow
              label={t("tkRelatedSessions")}
              leading={<Icon name="MessageCircle" size={18} color={theme.fgMuted} />}
              detail={
                sessions?.length
                  ? sessions.length === 1
                    ? t("tkWorkChat")
                    : t("tkWorkChats", { n: sessions.length })
                  : t(task.assignee ? "tkWorkNotYetShort" : "tkWorkNoneShort")
              }
              onPress={() => setWork(true)}
            />
          </ListGroup>
        )}
        <ListGroup>
          <View style={s.toggleRow}>
            <Text style={[type.rowTitle, { flex: 1 }]}>{t("tkWaits")}</Text>
            <Toggle
              label={t("tkWaits")}
              value={task.awaits_owner}
              disabled={Boolean(busy)}
              onChange={(awaits_owner) => update({ awaits_owner })}
            />
          </View>
        </ListGroup>
        <TaskHistory key={task.id} detail={detail} data={data} />
      </Screen>
      <TaskTalk task={task} data={data} talk={talk} session={detail?.primary_session} openThread={openThread} />
      {work ? (
        <WorkSheet
          task={task}
          data={data}
          sessions={sessions}
          emptyText={t("tkNoOtherSessions")}
          {...(detail?.usage ? { usage: detail.usage } : {})}
          load={actions.detail}
          openThread={openThread}
          onClose={() => setWork(false)}
        />
      ) : null}
      {menu ? (
        <TaskMenu
          task={task}
          data={data}
          actions={actions}
          onClose={() => setMenu(false)}
          openThread={openThread}
          onDeleted={back}
        />
      ) : null}
    </Page>
  );
}

function TaskActionsBar({ task, busy, close }: { task: Task; busy?: string; close: (state: CloseState) => void }) {
  const s = useStyles();
  return (
    <View style={s.bar}>
      {closeChoices(task).map((choice, i) => (
        <Button
          key={choice.state}
          label={t(choice.label)}
          icon={choice.icon}
          size="sm"
          variant={i === 0 ? "primary" : "secondary"}
          busy={busy === choice.state}
          disabled={Boolean(busy)}
          style={s.barButton}
          onPress={() => confirmClose(task, choice, () => close(choice.state))}
        />
      ))}
    </View>
  );
}

function TaskProperties({ task, data, update }: { task: Task; data: Workspace; update: (patch: TaskPatch) => void }) {
  return (
    <>
      <Goal key={`goal-${task.id}`} task={task} save={(goal) => update({ goal: goal || null })} />
      {task.plan?.trim() ? <Plan plan={task.plan} /> : null}
      <TaskFields
        data={data}
        value={taskValues(task)}
        onChange={update}
        fields={["priority", "kind", "project", "due"]}
      />
      {task.kind === "errand" ? (
        <ErrandPlaceEditor
          key={`place-${task.id}-${JSON.stringify(task.place ?? null)}`}
          place={task.place}
          save={(place) => update({ place })}
        />
      ) : null}
    </>
  );
}

function TaskHistory({ detail, data }: { detail?: TaskDetail; data: Workspace }) {
  const [tab, setTab] = useState<"comments" | "history">("history");
  const comments = detail?.comments;
  return (
    <>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          ...(comments?.length
            ? [{ value: "comments" as const, label: `${t("tkEarlierComments")} · ${comments.length}` }]
            : []),
          { value: "history", label: t("tkHistory") },
        ]}
      />
      {tab === "comments" ? (
        <Comments comments={comments} data={data} />
      ) : (
        <History events={detail?.events} data={data} />
      )}
    </>
  );
}

/** Text reads normally until edited; Save keeps the change and Cancel restores it. */
function EditableText({
  value,
  label,
  placeholder,
  maxLength,
  textStyle,
  multiline,
  save,
  editing: forced,
  onDone,
  children,
}: {
  value: string;
  label: string;
  placeholder: string;
  maxLength: number;
  textStyle?: StyleProp<TextStyle>;
  multiline?: boolean;
  save: (text: string) => void;
  editing?: boolean;
  onDone?: () => void;
  /** What shows at rest instead of the plain text (the description's markdown). */
  children?: React.ReactNode;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState(value);
  const editing = own || Boolean(forced);
  const stop = () => {
    setOwn(false);
    onDone?.();
  };
  if (!editing)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("tkEdit")}: ${label}`}
        onPress={() => {
          setDraft(value);
          setOwn(true);
        }}
        style={s.inset}
      >
        {children ?? <Text style={[textStyle, !value && s.placeholder]}>{value || placeholder}</Text>}
      </Pressable>
    );
  return (
    <View style={s.editing}>
      <TextInput
        autoFocus
        value={draft}
        onChangeText={setDraft}
        placeholder={placeholder}
        placeholderTextColor={theme.fgSubtle}
        accessibilityLabel={label}
        maxLength={maxLength}
        multiline
        submitBehavior={multiline ? "newline" : "blurAndSubmit"}
        onSubmitEditing={
          multiline
            ? undefined
            : () => {
                save(draft);
                stop();
              }
        }
        style={[textStyle, s.input, multiline && s.inputTall]}
      />
      <View style={s.editActions}>
        <Button label={t("cancel")} variant="secondary" size="sm" onPress={stop} />
        <Button
          label={t("save")}
          size="sm"
          disabled={draft === value}
          onPress={() => {
            save(draft);
            stop();
          }}
        />
      </View>
    </View>
  );
}

/** The description as markdown, with a pencil; empty, a tap adds one. */
function Description({ task, save }: { task: Task; save: (text: string) => void }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [editing, setEditing] = useState(false);
  const text = task.description?.trim() ?? "";
  return (
    <Card style={s.descriptionCard}>
      <View style={s.descriptionHead}>
        <Text style={[type.meta, { flex: 1 }]}>{t("tkSummary")}</Text>
        {editing ? null : (
          <IconButton
            icon="Pencil"
            label={t("tkEdit")}
            size={16}
            color={theme.fgMuted}
            onPress={() => setEditing(true)}
            style={s.pencil}
          />
        )}
      </View>
      <EditableText
        // A fresh draft each time the pencil opens it.
        key={editing ? "editing" : "reading"}
        value={task.description ?? ""}
        label={t("tkSummary")}
        placeholder={t("tkAddDescription")}
        maxLength={10_000}
        textStyle={s.description}
        multiline
        editing={editing}
        onDone={() => setEditing(false)}
        save={(next) => {
          if (next !== (task.description ?? "")) save(next);
        }}
      >
        {text ? <Markdown text={text} /> : <Text style={[s.description, s.placeholder]}>{t("tkAddDescription")}</Text>}
      </EditableText>
    </Card>
  );
}

/** Where the work must arrive, one line the owner can change; empty, a tap sets it. */
function Goal({ task, save }: { task: Task; save: (text: string) => void }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const goal = task.goal?.trim() ?? "";
  return (
    <Card style={s.descriptionCard}>
      <View style={[s.descriptionHead, s.goalHead]}>
        <Icon name="Flag" size={13} color={theme.fgMuted} />
        <Text style={[type.meta, { flex: 1 }]}>{t("tkGoal")}</Text>
      </View>
      <EditableText
        value={goal}
        label={t("tkGoal")}
        placeholder={t("tkGoalHint")}
        maxLength={500}
        textStyle={s.description}
        save={(next) => {
          const clean = next.replace(/\s+/g, " ").trim();
          if (clean !== goal) save(clean);
        }}
      />
    </Card>
  );
}

/** The working agent's plan: a checklist when it is one, otherwise as written. */
function Plan({ plan }: { plan: string }) {
  const steps = planSteps(plan);
  return (
    <PlanCard label={t("tkPlan")} {...(steps ? { steps } : {})}>
      <Markdown text={plan} />
    </PlanCard>
  );
}

function History({ events, data }: { events?: TaskEvent[]; data: Workspace }) {
  const type = useType();
  const s = useStyles();
  const lines = useMemo(
    () =>
      events
        ? historyLines(events, data.columns, {
            column: (id) => {
              const column = data.columns.find((item) => item.id === id);
              return column ? columnName(column, t) : id;
            },
            agent: (id) => data.agents.find((item) => item.id === id)?.name ?? id,
            project: (id) => data.projects.find((item) => item.id === id)?.name ?? t("defaultProject"),
            priority: (p) => (p in PRIORITY_KEY ? t(PRIORITY_KEY[p as TaskPriority]) : p),
            when: (iso) => dueWhen(iso),
          }).reverse()
        : undefined,
    [events, data.columns, data.agents, data.projects],
  );
  if (!lines)
    return (
      <View style={s.loading}>
        <Spinner size={18} />
      </View>
    );
  if (!lines.length) return <Text style={[type.muted, s.inset]}>{t("tkHistoryEmpty")}</Text>;
  return (
    <ListGroup>
      {lines.map((line, i) => {
        const agent = line.by === "owner" ? undefined : data.agents.find((item) => item.id === line.by);
        const name = line.by === "owner" ? t("tkYou") : (agent?.name ?? line.by);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: two events can share a moment; the list only grows.
          <View key={`${line.at}-${i}`} style={s.event}>
            {line.by === "owner" ? (
              <OwnerAvatar name={name} size={24} />
            ) : (
              <AgentAvatar name={name} blob={agent?.blob} id={agent?.id ?? line.by} size={24} />
            )}
            <Text style={[type.body, { flex: 1 }]}>{t(EVENT_KEY[line.key], { name, ...line.vars })}</Text>
            <Text style={type.meta}>{ago(line.at)}</Text>
          </View>
        );
      })}
    </ListGroup>
  );
}

const useStyles = makeStyles((theme) => ({
  inset: { paddingHorizontal: 4 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 2 },
  title: { color: theme.fg, fontSize: 22, fontWeight: "600", lineHeight: 28 },
  closedTitle: { color: theme.fgMuted, textDecorationLine: "line-through" },
  placeholder: { color: theme.fgSubtle },
  bar: { flexDirection: "row", gap: 8 },
  barButton: { flex: 1, alignSelf: "stretch", paddingHorizontal: 8 },
  editing: { gap: 8 },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: theme.fill,
    textAlignVertical: "top",
  },
  inputTall: { minHeight: 120 },
  editActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  descriptionCard: { gap: 2, paddingTop: 4 },
  descriptionHead: { flexDirection: "row", alignItems: "center", paddingLeft: 4 },
  goalHead: { gap: 6, minHeight: 32 },
  pencil: { width: 36, height: 36, marginRight: -8 },
  description: { color: theme.fg, fontSize: 14, lineHeight: 20 },
  toggleRow: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 14 },
  event: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, paddingHorizontal: 14 },
  loading: { padding: 24, alignItems: "center" },
}));
