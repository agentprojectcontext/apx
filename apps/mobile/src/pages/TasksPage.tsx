import { useDeferredValue, useMemo, useState } from "react";
import { type AccessibilityActionEvent, Pressable, Text, View } from "react-native";
import { CATEGORY_KEY } from "../car/model";
import { TripBanner } from "../car/TripBanner";
import { dueWhen } from "../format";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import { KeptMenu } from "../tasks/KeptMenu";
import { onlyKeeps, StartSheet } from "../tasks/StartSheet";
import { type CloseChoice, confirmClose, failAlert, type TaskActions, TaskMenu } from "../tasks/TaskMenu";
import { TaskTile } from "../tasks/TaskTile";
import { agentKeeps, PENDING_LISTS, type PendingList, splitLists } from "../tasks/taskLists";
import { standing, viewWord } from "../tasks/taskWords";
import { Icon } from "../ui/Icon";
import {
  Button,
  EmptyState,
  GroupLabel,
  IconButton,
  Page,
  PageHead,
  PillTabs,
  Screen,
  Tag,
  TopBar,
  useType,
} from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

const DONE: CloseChoice = { state: "done", label: "tkMarkDone", icon: "CircleCheck" };

type Half = "tasks" | "pending";
const LIST_KEY: Record<PendingList, Key> = {
  ideas: "tkIdeas",
  errands: "tkErrands",
  commitments: "tasksCommitments",
};

/**
 * Two halves: the tasks agents keep, what waits for the owner first; and what the owner has pending, as ideas, errands
 * and commitments. A row opens its page, a long press its options; the top bar searches and makes a new one.
 */
export function TasksPage({
  data,
  actions,
  open,
  create,
  openThread,
  openWork,
  openDeleted,
  trip,
}: {
  data: Workspace;
  actions: TaskActions;
  open: (task: Task) => void;
  create: () => void;
  openThread: (id: string) => void;
  openWork?: (task: Task) => void;
  openDeleted: () => void;
  /** A trip in course: its banner, with how many errands wait for an answer. */
  trip?: { waiting: number; open: () => void };
}) {
  const theme = useTheme();
  const s = useStyles();
  const [half, setHalf] = useState<Half>("tasks");
  const [only, setOnly] = useState<PendingList | "all">("all");
  const [menu, setMenu] = useState<string>();
  const [starting, setStarting] = useState<Task>();
  const menuTask = data.tasks.find((item) => item.id === menu);
  const [showClosed, setShowClosed] = useState(false);
  const [query, setQuery] = useState<string>();
  const words = useDeferredValue(query)?.trim().toLocaleLowerCase();
  const lists = useMemo(
    () => splitLists(words ? data.tasks.filter((task) => task.title.toLocaleLowerCase().includes(words)) : data.tasks),
    [data.tasks, words],
  );
  const sections = PENDING_LISTS.filter((id) => (only === "all" || only === id) && lists.pending[id].length);
  const closed = lists.closed[half];
  const row = (task: Task) => {
    const props = { task, data, onPress: () => open(task), onMenu: () => setMenu(task.id) };
    return agentKeeps(task) ? (
      <KeptRow key={task.id} {...props} />
    ) : (
      <PendingRow
        key={task.id}
        {...props}
        onStart={() => setStarting(task)}
        onDone={() => confirmClose(task, DONE, () => void actions.close(task, "done").catch(failAlert(task.title)))}
      />
    );
  };
  return (
    <Page>
      <TopBar
        title={t("navTasks")}
        search={{ value: query, set: setQuery, label: t("searchTasks") }}
        actions={[{ icon: "Plus", label: t("tkNew"), onPress: create }]}
      />
      <PageHead>
        <PillTabs
          value={half}
          onChange={setHalf}
          options={[
            { value: "tasks", label: `${t("tasksTasks")} · ${lists.tasks.length}` },
            { value: "pending", label: `${t("tkPending")} · ${lists.pendingCount}` },
          ]}
        />
        {half === "pending" && lists.pendingCount ? (
          <PillTabs
            value={only}
            onChange={setOnly}
            options={[
              { value: "all", label: t("tkAll") },
              ...PENDING_LISTS.map((id) => ({ value: id, label: t(LIST_KEY[id]) })),
            ]}
          />
        ) : null}
      </PageHead>
      <Screen inset={false} gap={8}>
        {trip ? <TripBanner waiting={trip.waiting} onPress={trip.open} /> : null}
        {half === "tasks"
          ? lists.tasks.map(row)
          : sections.map((id) => (
              <View key={id}>
                <GroupLabel label={t(LIST_KEY[id])} />
                {lists.pending[id].map(row)}
              </View>
            ))}
        {(half === "tasks" ? lists.tasks : sections).length ? null : words ? (
          <EmptyState title={t("filterNone")} icon="Search" />
        ) : half === "tasks" ? (
          <EmptyState title={t("noTasks")} body={t("noTasksBody")} icon="ListChecks">
            <Button label={t("tkAskFor")} size="sm" onPress={() => openThread("home")} />
          </EmptyState>
        ) : (
          <EmptyState title={t("tkNoPending")} body={t("tkNoPendingBody")} icon="Check" />
        )}
        {closed.length ? (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showClosed }}
              onPress={() => setShowClosed(!showClosed)}
              style={s.closedLabel}
            >
              <GroupLabel label={`${t("tkClosed")} · ${closed.length}`} color={theme.fgSubtle} inset={0} />
              <Icon name={showClosed ? "ChevronDown" : "ChevronRight"} size={14} color={theme.fgSubtle} />
            </Pressable>
            {showClosed ? closed.map(row) : null}
          </View>
        ) : null}
        <Pressable accessibilityRole="button" onPress={openDeleted} style={s.closedLabel}>
          <GroupLabel label={t("tkDeleted")} color={theme.fgSubtle} inset={0} />
          <Icon name="ChevronRight" size={14} color={theme.fgSubtle} />
        </Pressable>
      </Screen>
      {menuTask && agentKeeps(menuTask) ? (
        <KeptMenu
          task={menuTask}
          actions={actions}
          onClose={() => setMenu(undefined)}
          onOpen={() => open(menuTask)}
          {...(openWork && menuTask.list ? { onWork: () => openWork(menuTask) } : {})}
        />
      ) : menuTask ? (
        <TaskMenu
          task={menuTask}
          data={data}
          actions={actions}
          onClose={() => setMenu(undefined)}
          onOpen={() => open(menuTask)}
          openThread={openThread}
        />
      ) : null}
      {starting ? (
        <StartSheet task={starting} data={data} start={actions.start} onClose={() => setStarting(undefined)} />
      ) : null}
    </Page>
  );
}

type RowProps = { task: Task; data: Workspace; onPress: () => void; onMenu: () => void };

/** What every row answers to: a tap, a long press, and its options for a screen reader. */
const pressable = ({ onPress, onMenu }: RowProps) => ({
  accessibilityRole: "button" as const,
  accessibilityActions: [{ name: "longpress", label: t("tkMore") }],
  onAccessibilityAction: (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === "longpress") onMenu();
  },
  onPress,
  onLongPress: onMenu,
  delayLongPress: 350,
});

const projectOf = (task: Task, data: Workspace) => data.projects.find((item) => item.id === task.project_id)?.name;

/** A task an agent keeps: what it is about, and where it stands. */
function KeptRow(props: RowProps) {
  const { task, data } = props;
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const word = viewWord(task);
  const line = standing(task);
  const project = projectOf(task, data);
  return (
    <Pressable {...pressable(props)} style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fill }]}>
      <TaskTile task={task} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={[type.rowTitle, task.state !== "open" && s.closedTitle]}>
          {task.title}
        </Text>
        {word || line ? (
          <Text numberOfLines={2} style={type.muted}>
            {word ? <Text style={[s.word, task.view === "waiting" && s.waiting]}>{`${word}  `}</Text> : null}
            {line}
          </Text>
        ) : null}
        {project ? (
          <Text numberOfLines={1} style={type.meta}>
            {project}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** An idea, an errand or a commitment, with its one action. */
function PendingRow({ onStart, onDone, ...props }: RowProps & { onStart: () => void; onDone: () => void }) {
  const { task, data } = props;
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const from = data.agents.find((item) => item.id === task.proposed_by)?.name;
  const when = task.due_at ?? task.remind_at;
  const meta = [
    task.proposed && (from ? t("tkProposedBy", { name: from }) : t("tkProposed")),
    task.person_name,
    when && dueWhen(when),
    projectOf(task, data),
  ].filter(Boolean);
  // An errand's best kind of shop, and how many more it has.
  const [first, ...rest] = task.place?.categories ?? [];
  const more = rest.length;
  const idea = Boolean(task.proposed || task.list === "ideas");
  return (
    <View style={s.pending}>
      <Pressable
        {...pressable(props)}
        style={({ pressed }) => [s.row, s.pendingRow, pressed && { backgroundColor: theme.fill }]}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={[type.rowTitle, task.state !== "open" && s.closedTitle]}>{task.title}</Text>
          {meta.length ? (
            <Text numberOfLines={1} style={type.meta}>
              {meta.join(" · ")}
            </Text>
          ) : null}
          {task.kind === "errand" && first ? (
            <Tag tone="info">{more ? `${t(CATEGORY_KEY[first])} +${more}` : t(CATEGORY_KEY[first])}</Tag>
          ) : null}
        </View>
      </Pressable>
      {task.state !== "open" ? null : idea ? (
        <Button
          label={t(onlyKeeps(task) ? "tkKeep" : "tkConvert")}
          size="sm"
          variant="secondary"
          onPress={onStart}
          style={s.action}
        />
      ) : (
        <IconButton icon="Check" label={t("tkDoneNamed", { title: task.title })} onPress={onDone} />
      )}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  closedLabel: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 20, paddingBottom: 12 },
  closedTitle: { color: theme.fgMuted, textDecorationLine: "line-through" },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 10, paddingHorizontal: 20 },
  pending: { flexDirection: "row", alignItems: "center", paddingRight: 12 },
  pendingRow: { flex: 1, paddingRight: 8 },
  action: { alignSelf: "center" },
  word: { color: theme.fg, fontWeight: "600" },
  waiting: { color: theme.warningSoftFg },
}));
