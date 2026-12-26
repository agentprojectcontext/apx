import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert } from "react-native";
import { t } from "../i18n";
import type { ApxClient } from "../protocol";
import { type CommandId, commandOf, type SlashItem, slashItems } from "./slash";

/** What "/" offers here: the panel's usage and skills pages have no place on the phone, and effort is in the model's. */
const COMMANDS = ["new", "compact", "model", "stop"] as const satisfies readonly CommandId[];
export type PhoneCommand = (typeof COMMANDS)[number];
export type SlashRow = { kind: "command"; id: PhoneCommand } | Extract<SlashItem, { kind: "skill" }>;
type Skills = ReadonlyArray<{ name: string; description: string }>;

const isPhone = (id: CommandId): id is PhoneCommand => (COMMANDS as readonly CommandId[]).includes(id);

/**
 * The composer's "/" menu: commands on this chat, then the skills its agent can load. A tapped command runs at once; a
 * skill goes in the field, for the words that follow it.
 */
export function useSlash(o: {
  client: ApxClient;
  thread: string;
  project: string | undefined;
  /** An engine's own session: it keeps its own skills and context. */
  direct: boolean;
  /** Not made yet: there is nothing to summarize. */
  fresh: boolean;
  busy: boolean;
  text: string;
  setText: (text: string) => void;
  onNew: () => void;
  onModel: () => void;
  onStop: () => void;
}) {
  const { client, project, direct, fresh, busy, text } = o;
  const [skills, setSkills] = useState<Skills>();
  const open = text.startsWith("/") && !text.includes("\n");
  useEffect(() => {
    if (!open || direct) return;
    let live = true;
    client.call("skills.list", project ? { project } : {}).then(
      (r) => live && setSkills(r.skills.filter((skill) => skill.on !== false)),
      // The commands still show; the skills are read again the next time it opens.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [open, direct, client, project]);

  const offered = useCallback(
    (id: CommandId): id is PhoneCommand => isPhone(id) && !(id === "compact" && (direct || fresh)),
    [direct, fresh],
  );
  const rows = useMemo((): SlashRow[] => {
    if (!open) return [];
    return slashItems(text, {
      busy,
      skills: direct ? [] : (skills ?? []),
      models: [],
      currentModel: undefined,
      efforts: [],
      currentEffort: undefined,
    }).flatMap((item): SlashRow[] =>
      item.kind === "skill"
        ? [item]
        : item.kind === "command" && offered(item.id)
          ? [{ kind: "command", id: item.id }]
          : [],
    );
  }, [open, text, busy, direct, skills, offered]);

  const run = (id: PhoneCommand) => {
    o.setText("");
    if (id === "new") return o.onNew();
    if (id === "model") return o.onModel();
    if (id === "stop") return o.onStop();
    client.call("threads.compact", { thread: o.thread }).then(
      (r) => r.compacted || Alert.alert(t("slashNotSummarized"), t("slashNotSummarizedWhy")),
      (error: unknown) => Alert.alert(t("slashNotSummarized"), error instanceof Error ? error.message : String(error)),
    );
  };
  return {
    rows,
    pick: (row: SlashRow) => (row.kind === "command" ? run(row.id) : o.setText(`/${row.name} `)),
    /** Runs the command the field holds instead of sending it; false when it is a message. */
    runTyped: (): boolean => {
      const id = commandOf(text);
      if (!id || !offered(id)) return false;
      run(id);
      return true;
    },
  };
}
