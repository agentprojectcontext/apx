import type { Agent } from "@apx/protocol";
import { Button, Field, Textarea } from "@apx/ui";
import { useT } from "../i18n/index.ts";
import type { Draft } from "../project/team/editor/draft.ts";
import { ServingHats } from "../project/team/others/OthersPage.tsx";
import { go } from "../shell/nav.ts";

/**
 * How it talks, in a few words. An agent made for a channel may take one hat for it instead, read by its owner first
 * (DECISIONS.md#d-339).
 */
export function PersonalityPage({
  agent,
  draft,
  edit,
  channel,
}: {
  agent: Agent;
  draft: Draft;
  edit(patch: Partial<Draft>): void;
  channel: boolean;
}) {
  const t = useT();
  return (
    <>
      <Field
        label={channel ? t("card.personality.words") : t("card.page.personality")}
        hint={t(channel ? "card.personality.wordsHintChannel" : "card.personality.wordsHint")}
      >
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
      {channel && (
        <ServingHats
          agent={agent.id}
          title={t("card.personality.hat")}
          hint={t("card.personality.hatHint")}
          none={
            <section className="others__section">
              <h3 className="others__sectiontitle">{t("card.personality.hat")}</h3>
              <p className="config__hint">{t("card.personality.hatNone")}</p>
              <Button size="sm" variant="secondary" onClick={() => go.hats("")}>
                {t("card.personality.hatMake")}
              </Button>
            </section>
          }
        />
      )}
    </>
  );
}
