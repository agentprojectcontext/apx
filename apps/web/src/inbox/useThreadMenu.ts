import type { Agent, Thread } from "@apx/protocol";
import type { MenuEntry } from "@apx/ui";
import { useState } from "react";
import type { T } from "../i18n/index.ts";
import { loadThreadMenu } from "../lazy.ts";

export type ThreadMenuOptions = {
  t: T;
  agent: Agent | undefined;
  extra?: MenuEntry[];
  header?: { folder: boolean; tools: boolean };
};
type Builder = (thread: Thread, options: ThreadMenuOptions) => MenuEntry[];

/** Chat actions are needed on interaction, not for every row's first paint. */
export function useThreadMenu(thread: Thread, options: Parameters<Builder>[1]) {
  const [build, setBuild] = useState<Builder>();
  return {
    items: build ? build(thread, options) : [{ label: options.t("composer.loading"), disabled: true }],
    load: () => {
      if (!build) void loadThreadMenu().then((builder) => setBuild(() => builder));
    },
  };
}
