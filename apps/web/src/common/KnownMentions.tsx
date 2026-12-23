import type { Agent } from "@apx/protocol";
import { Mention, MentionProvider, type MentionRenderer } from "@apx/ui";
import { type ReactNode, useMemo } from "react";
import { data, useData } from "../data/state.ts";
import { go } from "../shell/nav.ts";
import { mentionOf } from "./mentionNames.ts";

const names = (agents: Record<string, Agent>) =>
  Object.values(agents)
    .map((a) => `${a.id} ${a.slug} ${a.name} ${a.hat_name ?? ""}`)
    .join("\n");

/** In every text inside, an "@name" that is one of the owner's agents opens it; any other stays plain text. */
export function KnownMentions({ children }: { children: ReactNode }) {
  // Told again only when who there is changes, not each time an agent starts or ends its work.
  const known = useData((s) => `${names(s.agents)}\n\n${names(s.former)}`);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `known` says when the agents read here changed
  const mention = useMemo<MentionRenderer>(
    () => (name) => {
      const { agents, former } = data.get();
      const found = mentionOf(name, agents, former);
      if (!found) return undefined;
      const { agent, label } = found;
      return <Mention name={label} onOpen={agent ? () => go.agent(agent) : undefined} />;
    },
    [known],
  );
  return <MentionProvider value={mention}>{children}</MentionProvider>;
}
