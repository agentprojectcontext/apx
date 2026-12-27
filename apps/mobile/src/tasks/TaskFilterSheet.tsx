import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import type { Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import { Icon } from "../ui/Icon";
import { AgentAvatar, BottomSheet, ListRow, ProjectAvatar } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { NO_FILTER, TASK_STANDS, type TaskFilter, type TaskListId } from "./taskLists";

export const LIST_KEY: Record<TaskListId, Key> = {
  tasks: "tasksTasks",
  errands: "tkErrands",
  ideas: "tkIdeas",
  commitments: "tasksCommitments",
};
export const STAND_KEY: Record<TaskFilter["stand"], Key> = {
  open: "tkStandOpen",
  pending: "tkStandPending",
  working: "tkStandWorking",
  paused: "tkStandPaused",
  closed: "tkStandClosed",
};

export const narrowed = (f: TaskFilter): boolean =>
  f.stand !== NO_FILTER.stand || Boolean(f.project) || Boolean(f.agent);

const projectsOf = (data: Workspace) => [
  { id: "default", name: t("defaultProject") },
  ...data.projects.filter((item) => item.registered !== false && item.id !== "default"),
];

type Pick = "project" | "agent";

/** Where they stand, whose project and who does them: one filter for the four lists and the search. */
export function TaskFilterSheet({
  filter,
  counts,
  data,
  onChange,
  onClose,
}: {
  filter: TaskFilter;
  /** How many each state would show. */
  counts: Record<TaskFilter["stand"], number>;
  data: Workspace;
  onChange: (next: TaskFilter) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  /** The one whose options are open, in place of the rest. */
  const [pick, setPick] = useState<Pick>();
  const project = projectsOf(data).find((item) => item.id === filter.project);
  const agent = data.agents.find((item) => item.id === filter.agent);
  const check = <Icon name="Check" size={18} color={theme.brand} />;
  if (pick) {
    const choose = (id: string | undefined) => {
      onChange({ ...filter, [pick]: id });
      setPick(undefined);
    };
    const option = (id: string | undefined, label: string, leading: ReactNode) => (
      <ListRow
        key={id ?? "any"}
        label={label}
        leading={leading}
        chevron={false}
        selected={filter[pick] === id}
        {...(filter[pick] === id ? { trailing: check } : {})}
        onPress={() => choose(id)}
      />
    );
    return (
      <BottomSheet title={t(pick === "project" ? "tkFilterProject" : "tkFilterWho")} onClose={onClose}>
        {pick === "project"
          ? [
              option(undefined, t("filterAllProjects"), <Icon name="Folder" size={18} color={theme.fgMuted} />),
              ...projectsOf(data).map((item) =>
                option(item.id, item.name, <ProjectAvatar name={item.name} size={22} />),
              ),
            ]
          : [
              option(undefined, t("tkFilterAnyone"), <Icon name="Users" size={18} color={theme.fgMuted} />),
              ...data.agents.map((item) =>
                option(item.id, item.name, <AgentAvatar name={item.name} blob={item.blob} id={item.id} size={24} />),
              ),
            ]}
      </BottomSheet>
    );
  }
  return (
    <BottomSheet title={t("tkFilter")} onClose={onClose}>
      {(dismiss) => (
        <>
          <Text style={s.section}>{t("tkFilterStand")}</Text>
          {(["open", ...TASK_STANDS] as const).map((stand) => (
            <ListRow
              key={stand}
              label={t(STAND_KEY[stand])}
              selected={filter.stand === stand}
              chevron={false}
              // Finished says no number: only the latest of them are read until the owner looks for them.
              {...(filter.stand === stand
                ? { trailing: check }
                : stand === "closed"
                  ? {}
                  : { detail: String(counts[stand]) })}
              onPress={() => dismiss(() => onChange({ ...filter, stand }))}
            />
          ))}
          <Text style={s.section}>{t("tkFilterProject")}</Text>
          <ListRow label={project?.name ?? t("filterAllProjects")} onPress={() => setPick("project")} />
          <Text style={s.section}>{t("tkFilterWho")}</Text>
          <ListRow label={agent?.name ?? t("tkFilterAnyone")} onPress={() => setPick("agent")} />
        </>
      )}
    </BottomSheet>
  );
}

/** What the lists are narrowed to, each with its × to take it out. */
export function FilterChips({
  filter,
  data,
  onChange,
}: {
  filter: TaskFilter;
  data: Workspace;
  onChange: (next: TaskFilter) => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  if (!narrowed(filter)) return null;
  const chip = (label: string, next: TaskFilter) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={t("tkFilterRemove", { name: label })}
      hitSlop={6}
      onPress={() => onChange(next)}
      style={({ pressed }) => [s.chip, pressed && { backgroundColor: theme.fillStrong }]}
    >
      <Text numberOfLines={1} style={s.chipText}>
        {label}
      </Text>
      <Icon name="X" size={14} color={theme.fgMuted} />
    </Pressable>
  );
  const project = projectsOf(data).find((item) => item.id === filter.project);
  const agent = data.agents.find((item) => item.id === filter.agent);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.scroll} contentContainerStyle={s.chips}>
      {filter.stand === "open" ? null : chip(t(STAND_KEY[filter.stand]), { ...filter, stand: "open" })}
      {filter.project ? chip(project?.name ?? filter.project, { ...filter, project: undefined }) : null}
      {filter.agent ? chip(agent?.name ?? filter.agent, { ...filter, agent: undefined }) : null}
    </ScrollView>
  );
}

const useStyles = makeStyles((theme) => ({
  section: {
    color: theme.fgSubtle,
    fontSize: 12,
    fontWeight: "600",
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 4,
  },
  scroll: { flexGrow: 0 },
  chips: { gap: 6, paddingHorizontal: 14, paddingBottom: 10 },
  chip: {
    minHeight: 32,
    maxWidth: 220,
    paddingHorizontal: 12,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: theme.fill,
  },
  chipText: { flexShrink: 1, color: theme.fg, fontSize: 13, fontWeight: "500" },
}));
