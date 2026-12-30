import type { SelectOption } from "@apx/ui";
import type { ReactNode } from "react";
import { useData } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { type ChannelPick, useAgentOptions } from "./agentOptions.tsx";
import { SearchSelect } from "./SearchSelect.tsx";

const NONE = "~none";

/**
 * Who does something: an agent, with its avatar, grouped by project. `none` adds a "nobody" choice; `all` lists every
 * project's agents (picking one from a project tells the caller that project through `onPick`). `channel` lists who can be on a
 * channel (see ChannelPick).
 */
export function AgentSelect({
  value,
  onChange,
  projectId,
  all,
  globalAgents,
  channel,
  none,
  label,
  size,
  className,
  footer,
  keep,
  exclude,
  emptyLabel,
  extra = [],
}: {
  value: string | undefined;
  onChange: (id: string | undefined, projectId: string | undefined) => void;
  projectId?: string | undefined;
  all?: boolean;
  globalAgents?: "all" | "secretary";
  channel?: ChannelPick;
  /** The label of "nobody"; without it an agent must be picked. */
  none?: string;
  label?: string;
  size?: "sm" | "md";
  className?: string;
  /** Those that stay in the list though not picked now (default: the one picked). */
  exclude?: string | undefined;
  keep?: string | readonly string[] | undefined;
  /** What a search that finds nobody says, when the words tell why. */
  emptyLabel?: (query: string) => string | undefined;
  extra?: readonly SelectOption[];
  /** Under the list: an action beside picking; `close` shuts it. */
  footer?: (close: () => void) => ReactNode;
}) {
  const t = useT();
  const agents = useData((s) => s.agents);
  // One that is no longer an agent (a hat of its project) keeps its name until another is picked.
  const kept = useData((s) => (value ? s.former[value]?.name : undefined));
  const options = useAgentOptions(projectId, all, globalAgents, channel, keep ?? value);
  return (
    <SearchSelect
      label={label ?? t("pickers.agent")}
      searchPlaceholder={t("pickers.searchAgent")}
      emptyLabel={(q) => emptyLabel?.(q) ?? t("pickers.noMatch")}
      size={size ?? "md"}
      {...(className ? { className } : {})}
      {...(footer ? { footer } : {})}
      value={value ?? (none ? NONE : null)}
      placeholder={kept ?? none ?? t("pickers.agent")}
      options={[
        ...(none ? [{ value: NONE, label: none }] : []),
        ...options.filter((o) => o.value !== exclude),
        ...extra,
      ]}
      onValueChange={(v) => {
        const id = v && v !== NONE ? v : undefined;
        onChange(id, id ? agents[id]?.project_id : undefined);
      }}
    />
  );
}
