import type { Agent, Thread } from "@apx/protocol";
import type { MenuEntry } from "@apx/ui";
import { useState } from "react";
import { useSlice } from "../data/createStore.ts";
import type { T } from "../i18n/index.ts";
import { loadThreadMenu } from "../lazy.ts";
import { activeChatPane } from "../shell/chatPaneIdentity.ts";
import { useNav } from "../shell/nav.ts";
import { splitChats } from "../shell/splitChats.ts";

export type ThreadMenuOptions = {
  t: T;
  agent: Agent | undefined;
  extra?: MenuEntry[];
  header?: { folder: boolean; tools: boolean; hatAgents?: Record<string, Agent> | undefined };
};
type Builder = (thread: Thread, options: ThreadMenuOptions) => MenuEntry[];

/** Chat actions are needed on interaction, not for every row's first paint. */
export function useThreadMenu(thread: Thread, options: Parameters<Builder>[1]) {
  const [build, setBuild] = useState<Builder>();
  // Once the menu was opened, what it offers about split view follows the windows open.
  useSlice(splitChats, (s) => (build ? s.panes : undefined));
  useSlice(splitChats, (s) => (build ? s.expanded : undefined));
  useNav((s) => (build ? activeChatPane(s) : undefined));
  return {
    items: build ? build(thread, options) : [{ label: options.t("composer.loading"), disabled: true }],
    load: () => {
      if (!build) void loadThreadMenu().then((builder) => setBuild(() => builder));
    },
  };
}
