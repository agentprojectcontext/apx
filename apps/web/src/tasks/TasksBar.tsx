import { Button, IconButton, Icons, PickRow, Popover, SearchField, Tabs } from "@apx/ui";
import { useRef } from "react";
import { ProjectSelect } from "../common/ProjectSelect.tsx";
import { AgentSelect } from "../common/pickers/AgentSelect.tsx";
import { projectEntries } from "../data/identity.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { NO_FILTER, TASK_LISTS, TASK_STANDS, type TaskFilter, type TaskListId } from "./taskLists.ts";

export const LIST_NAME: Record<TaskListId, MessageKey> = {
  tasks: "tasks.kind.tasks",
  errands: "tasks.kind.errands",
  ideas: "taskPanel.list.ideas",
  commitments: "tasks.kind.commitments",
};
/** Whose turn it is, for the filter and over each part of the list. */
export const STAND_NAME = {
  open: "taskPanel.stand.open",
  pending: "taskPanel.stand.pending",
  working: "taskPanel.stand.working",
  paused: "taskPanel.stand.paused",
  closed: "taskPanel.finished",
} as const satisfies Record<TaskFilter["stand"], MessageKey>;

type Narrow = { filter: TaskFilter; onFilter(next: TaskFilter): void };

/**
 * Over the lists: the four of them, and at the right the search, the filter and a new entry. While the owner searches
 * the field takes the tabs' place: it looks in the four at once.
 */
export function TasksBar({
  list,
  onList,
  totals,
  words,
  onWords,
  onAdd,
  ...narrow
}: Narrow & {
  list: TaskListId;
  onList(list: TaskListId): void;
  /** How many each list shows. */
  totals: Record<TaskListId, number>;
  /** What is searched for; undefined while the search is closed. */
  words: string | undefined;
  onWords(words: string | undefined): void;
  onAdd(): void;
  counts: Record<TaskFilter["stand"], number>;
  /** Where the lists are every project's, the filter picks one. */
  global: boolean;
}) {
  const t = useT();
  const search = useRef<HTMLButtonElement>(null);
  return (
    <div className="tasks__bar">
      {words === undefined ? (
        <Tabs
          variant="pill"
          className="tasks__lists"
          value={list}
          onValueChange={(v) => onList(v as TaskListId)}
          items={TASK_LISTS.map((l) => ({ value: l, label: t(LIST_NAME[l]), count: totals[l] }))}
        />
      ) : (
        <SearchField
          autoFocus
          size="sm"
          className="tasks__search"
          aria-label={t("taskPanel.search")}
          placeholder={t("taskPanel.search")}
          value={words}
          onChange={(e) => onWords(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            onWords(undefined);
            // The field goes: the keyboard stays on the button that opened it.
            search.current?.focus();
          }}
        />
      )}
      <span className="tasks__tools">
        <IconButton
          ref={search}
          shape="circle"
          variant="secondary"
          label={t(words === undefined ? "taskPanel.search" : "taskPanel.search.close")}
          icon={words === undefined ? <Icons.Search size={16} /> : <Icons.X size={16} />}
          onClick={() => onWords(words === undefined ? "" : undefined)}
        />
        <FilterMenu {...narrow} />
        <IconButton
          shape="circle"
          variant="primary"
          label={t("taskPanel.add")}
          icon={<Icons.Plus size={16} />}
          onClick={onAdd}
        />
      </span>
    </div>
  );
}

/** Where they stand, whose project and who does them: one filter for the four lists and the search. */
function FilterMenu({
  filter,
  onFilter,
  counts,
  global,
}: Narrow & { counts: Record<TaskFilter["stand"], number>; global: boolean }) {
  const t = useT();
  const projects = useData((s) => s.projects);
  const on = narrowed(filter);
  return (
    <Popover
      align="end"
      width={260}
      label={t("taskPanel.filter")}
      className="tasksfilter"
      trigger={
        <IconButton
          shape="circle"
          variant="secondary"
          {...(on ? { mark: "brand" as const } : {})}
          label={t(on ? "taskPanel.filter.on" : "taskPanel.filter")}
          icon={<Icons.Filter size={16} />}
        />
      }
    >
      <h3 className="tasksfilter__head">{t("taskPanel.filter.stand")}</h3>
      {(["open", ...TASK_STANDS] as const).map((stand) => (
        <PickRow
          key={stand}
          title={t(STAND_NAME[stand])}
          selected={filter.stand === stand}
          // Finished says no number: only the latest of them are read until the owner looks for them.
          trailing={filter.stand === stand ? <Icons.Check size={14} /> : stand === "closed" ? undefined : counts[stand]}
          onClick={() => onFilter({ ...filter, stand })}
        />
      ))}
      {global && (
        <>
          <h3 className="tasksfilter__head">{t("pickers.project")}</h3>
          <ProjectSelect
            label={t("pickers.project")}
            className="tasksfilter__pick"
            value={filter.project ?? "all"}
            onChange={(id) => onFilter({ ...filter, project: id === "all" ? undefined : id })}
            options={[
              { id: "all", label: t("tasks.allProjects") },
              ...projectEntries(projects).map((p) => ({ id: p.id, label: p.name })),
            ]}
          />
        </>
      )}
      <h3 className="tasksfilter__head">{t("taskPanel.filter.who")}</h3>
      <AgentSelect
        all
        size="sm"
        className="tasksfilter__pick"
        label={t("taskPanel.filter.who")}
        none={t("taskPanel.filter.anyone")}
        value={filter.agent}
        onChange={(agent) => onFilter({ ...filter, agent })}
      />
    </Popover>
  );
}

const narrowed = (f: TaskFilter) => f.stand !== NO_FILTER.stand || Boolean(f.project || f.agent);

/** What the lists are narrowed to, each with its × to take it out. */
export function TasksFilterChips({ filter, onFilter }: Narrow) {
  const t = useT();
  const agents = useShownAgents();
  const projects = useData((s) => s.projects);
  if (!narrowed(filter)) return null;
  const chips = [
    filter.stand !== "open" && { label: t(STAND_NAME[filter.stand]), less: { stand: "open" as const } },
    filter.project && {
      label: projectEntries(projects).find((p) => p.id === filter.project)?.name ?? filter.project,
      less: { project: undefined },
    },
    filter.agent && { label: agents[filter.agent]?.name ?? filter.agent, less: { agent: undefined } },
  ].filter((c) => typeof c === "object");
  return (
    <div className="tasksfilter__chips">
      {chips.map(({ label, less }) => (
        <Button
          key={label}
          size="sm"
          variant="secondary"
          title={t("inbox.filter.remove", { name: label })}
          trailingIcon={<Icons.X size={12} />}
          onClick={() => onFilter({ ...filter, ...less })}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
