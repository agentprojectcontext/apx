import "../channels/account/AccountDialog.css";
import type { Agent } from "@apx/protocol";
import { Field, Textarea } from "@apx/ui";
import { AgentPersonality } from "../channels/account/Personality.tsx";
import { useT } from "../i18n/index.ts";
import type { Draft } from "../project/team/editor/draft.ts";

/**
 * How it talks, in a few words. An agent made for a channel has the one its accounts show, which may start from one of
 * the owner's hats (DECISIONS.md#d-339).
 */
export function PersonalityPage({
  agent,
  draft,
  edit,
  channel,
  onKept,
}: {
  agent: Agent;
  draft: Draft;
  edit(patch: Partial<Draft>): void;
  channel: boolean;
  /** The words an agent made for a channel has now. */
  onKept(words: string): void;
}) {
  const t = useT();
  if (channel) return <AgentPersonality agent={agent.id} opened onKept={onKept} />;
  return (
    <Field label={t("card.page.personality")} hint={t("card.personality.wordsHint")}>
      {(id) => (
        <Textarea
          id={id}
          rows={4}
          maxLength={1000}
          value={draft.personality}
          placeholder={t("agent.edit.personalityPlaceholder")}
          onChange={(e) => edit({ personality: e.currentTarget.value })}
        />
      )}
    </Field>
  );
}
