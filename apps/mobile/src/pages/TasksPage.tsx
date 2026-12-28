import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { type AccessibilityActionEvent, Pressable, Text, View } from "react-native";
import { CATEGORY_KEY } from "../car/model";
import { TripBanner } from "../car/TripBanner";
import { dueWhen, madeDay } from "../format";
import { taskTalk } from "../hooks/taskTalk";
import type { Task, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { personChat } from "../tasks/requests";
import { ScheduleSheet } from "../tasks/ScheduleSheet";
import { onlyKeeps, StartSheet } from "../tasks/StartSheet";
import { FilterChips, LIST_KEY, narrowed, STAND_KEY, TaskFilterSheet } from "../tasks/TaskFilterSheet";
import { type CloseChoice, confirmClose, failAlert, type TaskActions, TaskMenu } from "../tasks/TaskMenu";
import { TaskRowMenu } from "../tasks/TaskMore";
import { TaskTile } from "../tasks/TaskTile";
import {
  agentKeeps,
  byStand,
  listOf,
  NO_FILTER,
  sortLists,
  TASK_LISTS,
  type TaskFilter,
  type TaskListId,
} from "../tasks/taskLists";
import { askedByPerson, standing } from "../tasks/taskStands";
import { stateOf } from "../tasks/taskWords";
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
  SwipeRow,
  Tag,
  TopBar,
  UndoBar,
  useType,
} from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

const DONE: CloseChoice = { state: "done", label: "tkMarkDone", icon: "CircleCheck" };

/** What a new entry starts as: an idea is a task nobody works on yet, written as a title and a line. */
export type NewEntry = Task["kind"] | "idea";
const NEW_KIND: Record<TaskListId, NewEntry> = {
  tasks: "task",
  errands: "errand",
  ideas: "idea",
  commitments: "commitment",
};
const EMPTY = {
  errands: ["tkNoErrands", "tkNoErrandsBody"],
  ideas: ["tkNoIdeas", "tkNoIdeasBody"],
  commitments: ["tkNoCommitments", "tkNoCommitmentsBody"],
} as const;

const inProject = (task: Task, project: string) => (task.project_id ?? "default") === project;

/**
 * Four lists: the tasks agents keep, and the owner's errands, ideas and commitments, with one filter and one search for
 * all of them. A row opens its page, a long press its options; the owner's own ones slide to the left for the quick ones.
 */
export function TasksPage({
  data,
  actions,
  open,
  create,
  openThread,
  talk,
  openDeleted,
  loadEnded,
  trip,
}: {
  data: Workspace;
  actions: TaskActions;
  open: (task: Task) => void;
  /** A new entry, of the type the open list holds. */
  create: (kind: NewEntry) => void;
  openThread: (id: string) => void;
  /** The chat with the super-agent about one of them. */
  talk?: (chat: Thread) => void;
  openDeleted: () => void;
  /** Reads older ended ones, once the owner looks for them. */
  loadEnded?: () => Promise<void>;
  /** A trip in course: its banner, with how many errands wait for an answer. */
  trip?: { waiting: number; open: () => void };
}) {
  const theme = useTheme();
  const s = useStyles();
  const [list, setList] = useState<TaskListId>("tasks");
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);
  const [filtering, setFiltering] = useState(false);
  const [menu, setMenu] = useState<string>();
  const [starting, setStarting] = useState<{ task: Task; later?: boolean }>();
  const [planning, setPlanning] = useState<Task>();
  /** The row slid open, one at a time. */
  const [slid, setSlid] = useState<string>();
  const [dropped, setDropped] = useState<Task>();
  const forget = useCallback(() => setDropped(undefined), []);
  const menuTask = data.tasks.find((item) => item.id === menu);
  const [showEnded, setShowEnded] = useState(false);
  const [query, setQuery] = useState<string>();
  const words = useDeferredValue(query)?.trim() ?? "";
  const looking = query !== undefined || filter.stand === "closed" || showEnded;
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    if (looking) void loadEnded?.().then(() => setLooked(true));
  }, [looking, loadEnded]);
  const { shown, folded, counts } = useMemo(
    () => sortLists(data.tasks, filter, words, inProject),
    [data.tasks, filter, words],
  );
  // A search looks in the four lists at once, each under its name.
  const found = words ? TASK_LISTS.filter((id) => shown[id].length) : [list];
  const ended = words ? TASK_LISTS.flatMap((id) => folded[id]) : folded[list];
  const hides = narrowed(filter);
  // Until older ones are read, this list may have ended ones that are not among the latest of all.
  const folds =
    ended.length > 0 || (filter.stand === "open" && !words && (showEnded || (!looked && counts.closed > 0)));
  const onlyEnded = Boolean(words) && ended.length > 0 && !found.length;
  const unfolded = showEnded || onlyEnded;
  const row = (task: Task) => {
    const props = { task, data, onPress: () => open(task), onMenu: () => setMenu(task.id) };
    return agentKeeps(task) ? (
      <KeptRow key={task.id} {...props} />
    ) : (
      <PendingRow
        key={task.id}
        {...props}
        onStart={() => setStarting({ task })}
        onPlan={() => setPlanning(task)}
        onTalk={() => {
          const person = askedByPerson(task) && personChat(data.threads, task.person_id);
          if (person) return openThread(person.id);
          const chat = taskTalk(task, data);
          if (chat) talk?.(chat.thread);
        }}
        onDrop={() => void actions.close(task, "dropped").then(() => setDropped(task), failAlert(task.title))}
        slid={slid === task.id}
        onSlide={(on) => setSlid(on ? task.id : undefined)}
        onDone={() => confirmClose(task, DONE, () => void actions.close(task, "done").catch(failAlert(task.title)))}
      />
    );
  };
  return (
    <Page>
      <TopBar
        title={t("navTasks")}
        search={{ value: query, set: setQuery, label: t("searchTasks") }}
        actions={[
          {
            icon: "ListFilter",
            label: t(hides ? "tkFilterOn" : "tkFilter"),
            dot: hides,
            keep: true,
            onPress: () => setFiltering(true),
          },
          { icon: "Plus", label: t("tkAdd"), onPress: () => create(NEW_KIND[list]) },
        ]}
      />
      <PageHead>
        {words ? null : (
          <PillTabs
            value={list}
            onChange={setList}
            options={TASK_LISTS.map((id) => ({ value: id, label: `${t(LIST_KEY[id])} ${shown[id].length}` }))}
          />
        )}
        <FilterChips filter={filter} data={data} onChange={setFilter} />
      </PageHead>
      <Screen inset={false} gap={8}>
        {trip ? <TripBanner waiting={trip.waiting} onPress={trip.open} /> : null}
        {found.map((id) => (
          <View key={id}>
            {words ? <GroupLabel label={t(LIST_KEY[id])} /> : null}
            {id === "tasks" && !words
              ? byStand(shown.tasks).map(({ stand, tasks }) => (
                  <View key={stand}>
                    <GroupLabel label={t(STAND_KEY[stand])} />
                    {tasks.map(row)}
                  </View>
                ))
              : shown[id].map(row)}
          </View>
        ))}
        {onlyEnded || found.some((id) => shown[id].length) ? null : words || hides ? (
          <EmptyState title={t("filterNone")} icon="Search" />
        ) : list === "tasks" ? (
          <EmptyState title={t("noTasks")} body={t("noTasksBody")} icon="ListChecks">
            <Button label={t("tkAskFor")} size="sm" onPress={() => openThread("home")} />
          </EmptyState>
        ) : (
          <EmptyState title={t(EMPTY[list][0])} body={t(EMPTY[list][1])} icon="Check" />
        )}
        {folds ? (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: unfolded }}
              onPress={() => setShowEnded(!unfolded)}
              style={s.closedLabel}
            >
              <GroupLabel
                label={looked ? `${t("tkClosed")} · ${ended.length}` : t("tkClosed")}
                color={theme.fgSubtle}
                inset={0}
              />
              <Icon name={unfolded ? "ChevronDown" : "ChevronRight"} size={14} color={theme.fgSubtle} />
            </Pressable>
            {unfolded ? ended.map(row) : null}
            {unfolded && looked && !ended.length ? <Text style={s.noEnded}>{t("tkNoneClosed")}</Text> : null}
          </View>
        ) : null}
        <Pressable accessibilityRole="button" onPress={openDeleted} style={s.closedLabel}>
          <GroupLabel label={t("tkDeleted")} color={theme.fgSubtle} inset={0} />
          <Icon name="ChevronRight" size={14} color={theme.fgSubtle} />
        </Pressable>
      </Screen>
      {filtering ? (
        <TaskFilterSheet
          filter={filter}
          counts={counts}
          data={data}
          onChange={setFilter}
          onClose={() => setFiltering(false)}
        />
      ) : null}
      {menuTask && (agentKeeps(menuTask) || listOf(menuTask) === "ideas") ? (
        <TaskRowMenu
          task={menuTask}
          actions={actions}
          onClose={() => setMenu(undefined)}
          onOpen={() => open(menuTask)}
          onStart={() => setStarting({ task: menuTask })}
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
        <StartSheet {...starting} data={data} start={actions.start} onClose={() => setStarting(undefined)} />
      ) : null}
      {planning ? (
        <ScheduleSheet
          task={planning}
          actions={actions}
          onStart={() => setStarting({ task: planning, later: true })}
          onClose={() => setPlanning(undefined)}
        />
      ) : null}
      {dropped ? (
        <UndoBar
          key={dropped.id}
          text={t("tkDropped", { title: dropped.title })}
          onUndo={() => {
            forget();
            void actions.close(dropped, "open").catch(failAlert(dropped.title));
          }}
          onGone={forget}
        />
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
export function KeptRow(props: RowProps) {
  const { task, data } = props;
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const { word, tone } = stateOf(task);
  const line = standing(task);
  const project = projectOf(task, data);
  return (
    <Pressable {...pressable(props)} style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fill }]}>
      <TaskTile task={task} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={[type.rowTitle, task.state !== "open" && s.closedTitle]}>
          {task.title}
        </Text>
        <Text numberOfLines={2} style={type.muted}>
          <Text style={[s.word, tone !== "neutral" && { color: theme.tones[tone].fg }]}>{`${word}  `}</Text>
          {line}
        </Text>
        {project ? (
          <Text numberOfLines={1} style={type.meta}>
            {project}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

type PendingProps = RowProps & {
  onStart: () => void;
  onDone: () => void;
  onPlan: () => void;
  onTalk: () => void;
  onDrop: () => void;
  slid: boolean;
  onSlide: (open: boolean) => void;
};

/** An idea, an errand or a commitment: its quick actions at hand, and the rest under it, sliding it to the left. */
function PendingRow(props: PendingProps) {
  const { task, onPlan, onDrop, slid, onSlide } = props;
  const row =
    task.proposed || task.list === "ideas" || askedByPerson(task) ? <IdeaRow {...props} /> : <DateRow {...props} />;
  if (task.state !== "open") return row;
  return (
    <SwipeRow
      open={slid}
      onOpen={onSlide}
      actions={[
        { icon: "Calendar", label: t("tkSchedule"), onPress: onPlan },
        {
          icon: "Archive",
          label: t(task.kind === "commitment" ? "tkRelease" : "tkDrop"),
          onPress: onDrop,
          danger: true,
        },
      ]}
    >
      {row}
    </SwipeRow>
  );
}

/** Slid open, a tap only puts the row back. */
const tapOf = ({ slid, onSlide, onPress }: PendingProps) => (slid ? () => onSlide(false) : onPress);

/** An idea, a proposal or what a person asked: what it is about, whose project, since when, and what to do with it. */
function IdeaRow(props: PendingProps) {
  const { task, data, onStart, onPlan, onTalk } = props;
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const from = data.agents.find((item) => item.id === task.proposed_by)?.name;
  const asked = askedByPerson(task);
  const who = asked
    ? t("tkAskedBy", { name: task.person_name ?? "" })
    : task.proposed && (from ? t("tkProposedBy", { name: from }) : t("tkProposed"));
  return (
    <View>
      <Pressable
        {...pressable({ ...props, onPress: tapOf(props) })}
        style={({ pressed }) => [s.row, s.ideaRow, pressed && { backgroundColor: theme.fill }]}
      >
        <TaskTile task={task} />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={[type.rowTitle, task.state !== "open" && s.closedTitle]}>{task.title}</Text>
          {standing(task) ? (
            <Text numberOfLines={2} style={type.muted}>
              {standing(task)}
            </Text>
          ) : null}
          <View style={s.about}>
            <Icon name="Folder" size={13} color={theme.fgSubtle} />
            <Text numberOfLines={1} style={[type.meta, s.project]}>
              {projectOf(task, data) ?? t("defaultProject")}
            </Text>
            {task.created_at ? (
              <Text style={type.meta}>{`· ${t("tkCreatedOn", { when: madeDay(task.created_at) })}`}</Text>
            ) : null}
          </View>
          {who ? <Text style={type.meta}>{who}</Text> : null}
        </View>
      </Pressable>
      {task.state === "open" ? (
        <View style={s.quick}>
          <Button
            label={t(onlyKeeps(task) ? "tkKeep" : task.proposed ? "tkAccept" : "tkStart")}
            icon={task.proposed ? "Check" : "Play"}
            size="sm"
            variant="secondary"
            onPress={onStart}
          />
          <IconButton
            icon="Calendar"
            size={16}
            label={t("tkScheduleNamed", { title: task.title })}
            onPress={onPlan}
            style={s.quickIcon}
          />
          <IconButton
            icon="MessageCircle"
            size={16}
            label={asked ? t("tkWriteTo", { name: task.person_name ?? "" }) : t("tkTalkNamed", { title: task.title })}
            onPress={onTalk}
            style={s.quickIcon}
          />
        </View>
      ) : null}
    </View>
  );
}

/** An errand or a commitment: with whom, when and where, and its check. */
function DateRow(props: PendingProps) {
  const { task, data, onDone } = props;
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const when = task.due_at ?? task.remind_at;
  const meta = [task.person_name, when && dueWhen(when), projectOf(task, data)].filter(Boolean);
  // An errand's best kind of shop, and how many more it has.
  const [first, ...rest] = task.place?.categories ?? [];
  const more = rest.length;
  return (
    <View style={s.pending}>
      <Pressable
        {...pressable({ ...props, onPress: tapOf(props) })}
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
      {task.state === "open" ? (
        <IconButton icon="Check" label={t("tkDoneNamed", { title: task.title })} onPress={onDone} />
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  noEnded: { color: theme.fgSubtle, fontSize: 14, paddingHorizontal: 14, paddingVertical: 8 },
  closedLabel: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 20, paddingBottom: 12 },
  closedTitle: { color: theme.fgMuted, textDecorationLine: "line-through" },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 10, paddingHorizontal: 20 },
  pending: { flexDirection: "row", alignItems: "center", paddingRight: 12 },
  pendingRow: { flex: 1, paddingRight: 8 },
  ideaRow: { alignItems: "flex-start", paddingBottom: 6 },
  about: { flexDirection: "row", alignItems: "center", gap: 5 },
  project: { flexShrink: 1 },
  // Under the title: past the tile and the gap after it.
  quick: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 74, paddingRight: 20, paddingBottom: 12 },
  quickIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: theme.fill },
  word: { color: theme.fg, fontWeight: "600" },
}));
