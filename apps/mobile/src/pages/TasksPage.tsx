import { useDeferredValue, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { CATEGORY_KEY } from "../car/model";
import { TripBanner } from "../car/TripBanner";
import { dueWhen } from "../format";
import { closedTasks, runningThreads, type TaskFilter, type TaskGroup, taskGroups } from "../hooks/taskGroups";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { type TaskActions, TaskMenu } from "../tasks/TaskMenu";
import { Icon } from "../ui/Icon";
import { AgentAvatar, EmptyState, GroupLabel, PillTabs, Screen, Tag, TopBar, useType } from "../ui/kit";
import { type ColorKey, makeStyles, useTheme } from "../ui/theme";

const COLORS: Record<TaskGroup["id"], ColorKey> = {
  proposed: "info",
  doing: "brand",
  pending: "fgSubtle",
  review: "info",
  blocked: "warning",
};

/**
 * Open tasks by group, then the latest closed ones folded; a task opens its page, a long press its options, the
 * top bar searches and makes a new one.
 */
export function TasksPage({
  data,
  actions,
  open,
  create,
  openThread,
  trip,
}: {
  data: Workspace;
  actions: TaskActions;
  open: (task: Task) => void;
  create: () => void;
  openThread: (id: string) => void;
  /** A trip in course: its banner, with how many errands wait for an answer. */
  trip?: { waiting: number; open: () => void };
}) {
  const theme = useTheme();
  const s = useStyles();
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [menu, setMenu] = useState<string>();
  const menuTask = data.tasks.find((item) => item.id === menu);
  const [showClosed, setShowClosed] = useState(false);
  const [query, setQuery] = useState<string>();
  const words = useDeferredValue(query)?.trim().toLocaleLowerCase();
  const tasks = useMemo(
    () => (words ? data.tasks.filter((task) => task.title.toLocaleLowerCase().includes(words)) : data.tasks),
    [data.tasks, words],
  );
  const groups = useMemo(
    () => taskGroups(tasks, filter, runningThreads(data.threads, data.tasks)),
    [tasks, data.tasks, data.threads, filter],
  );
  const closed = useMemo(() => closedTasks(tasks, filter), [tasks, filter]);
  return (
    <View style={s.root}>
      <TopBar
        title={t("navTasks")}
        search={{ value: query, set: setQuery, label: t("searchTasks") }}
        actions={[{ icon: "Plus", label: t("tkNew"), onPress: create }]}
        below={
          <PillTabs
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t("tasksAll") },
              { value: "task", label: t("tasksTasks") },
              { value: "commitment", label: t("tasksCommitments") },
            ]}
          />
        }
      />
      <Screen inset={false} gap={8}>
        {trip ? <TripBanner waiting={trip.waiting} onPress={trip.open} /> : null}
        {groups.length ? (
          groups.map((group) => (
            <View key={group.id}>
              <GroupLabel label={`${t(group.label)} · ${group.tasks.length}`} color={theme[COLORS[group.id]]} />
              {group.tasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  data={data}
                  onPress={() => open(task)}
                  onMenu={() => setMenu(task.id)}
                />
              ))}
            </View>
          ))
        ) : words ? (
          <EmptyState title={t("filterNone")} icon="Search" />
        ) : (
          <EmptyState title={t("noTasks")} body={t("noTasksBody")} icon="ListChecks" />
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
            {showClosed
              ? closed.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    data={data}
                    onPress={() => open(task)}
                    onMenu={() => setMenu(task.id)}
                  />
                ))
              : null}
          </View>
        ) : null}
      </Screen>
      {menuTask ? (
        <TaskMenu
          task={menuTask}
          data={data}
          actions={actions}
          onClose={() => setMenu(undefined)}
          onOpen={() => open(menuTask)}
          openThread={openThread}
        />
      ) : null}
    </View>
  );
}

function TaskRow({
  task,
  data,
  onPress,
  onMenu,
}: {
  task: Task;
  data: Workspace;
  onPress: () => void;
  onMenu: () => void;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const agent = data.agents.find((item) => item.id === task.assignee);
  const project = data.projects.find((item) => item.id === task.project_id)?.name ?? t("defaultProject");
  const who = agent?.name ?? task.assignee ?? "APX";
  // An errand's best kind of shop, and how many more it has.
  const [first, ...rest] = task.place?.categories ?? [];
  const more = rest.length;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityActions={[{ name: "longpress", label: t("tkMore") }]}
      onAccessibilityAction={(event) => event.nativeEvent.actionName === "longpress" && onMenu()}
      onPress={onPress}
      onLongPress={onMenu}
      delayLongPress={350}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fill }]}
    >
      <AgentAvatar name={who} blob={agent?.blob} id={agent?.id ?? task.assignee} size={36} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[type.rowTitle, task.state !== "open" && s.closedTitle]}>{task.title}</Text>
        <Text numberOfLines={1} style={type.meta}>
          {[who, project, task.due_at && dueWhen(task.due_at)].filter(Boolean).join(" · ")}
        </Text>
        {task.awaits_owner ? <Text style={s.note}>{t("waitsForYourAnswer")}</Text> : null}
      </View>
      {task.kind === "commitment" ? <Tag tone="violet">{t("commitment")}</Tag> : null}
      {task.kind === "errand" && first ? (
        <Tag tone="info">{more ? `${t(CATEGORY_KEY[first])} +${more}` : t(CATEGORY_KEY[first])}</Tag>
      ) : null}
    </Pressable>
  );
}

const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  closedLabel: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 20, paddingBottom: 12 },
  closedTitle: { color: theme.fgMuted, textDecorationLine: "line-through" },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 10, paddingHorizontal: 20 },
  note: { color: theme.warning, fontSize: 12 },
}));
