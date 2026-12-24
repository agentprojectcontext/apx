import type { Agent } from "@apx/protocol";
import { Button, ConfirmDialog, HatIcon } from "@apx/ui";
import { useState } from "react";
import { notify } from "../data/notices.ts";
import { agentGuide, saveAgentGuide, updateAgent } from "../data/team.ts";
import { saveForm, setHatIn, useHats } from "../hats/store.ts";
import { useT } from "../i18n/index.ts";
import { OwnWordsPage } from "../project/team/editor/IdentityPages.tsx";
import type { AgentDraft } from "./useAgentDraft.ts";

/** The text an agent has from before hats: it counts until its owner makes a hat of it, here or never. */
export function OwnWords({
  agent,
  d,
  channel,
  onDone,
}: {
  agent: Agent;
  d: AgentDraft;
  channel: boolean;
  onDone(): void;
}) {
  const t = useT();
  const { projects } = useHats();
  const [asking, setAsking] = useState(false);
  const { draft } = d;
  if (!draft) return null;
  const place = projects.find((p) => p.id === agent.project_id);
  // Its role names it best; without a short one, whose way of working it was.
  const role = agent.role.trim();
  const name = role && role.length <= 40 ? role : t("card.own.name", { agent: agent.name }).slice(0, 60);
  const turn = async () => {
    // What it does with people is said in one place, and nothing it had there is lost nor cut.
    const now = channel ? await agentGuide(agent.id) : "";
    if (now === undefined) return;
    const words = [now.trim(), draft.prompt.trim()].filter(Boolean).join("\n\n");
    if (channel && words.length > 12_000) return notify(t("card.own.long", { agent: agent.name }));
    const hat = await saveForm({
      name,
      description: (agent.description ?? agent.role).slice(0, 200),
      instructions: draft.prompt,
      skills: [],
    });
    if (!hat) return;
    // Its new place first: the text leaves the agent only once it works from there.
    if (channel) {
      if (!(await saveAgentGuide(agent.id, words))) return;
    } else if (place && place.uses !== "all" && !(await setHatIn(place, hat, true))) return;
    if (!(await updateAgent(agent.id, { prompt: "" }))) return;
    await d.read();
    notify(t("card.own.done", { name }), "info");
    onDone();
  };
  return (
    <>
      <OwnWordsPage agent={agent} draft={draft} edit={d.edit} />
      {(channel || place) && draft.prompt.trim() && (
        <Button variant="secondary" leadingIcon={<HatIcon size={15} />} onClick={() => setAsking(true)}>
          {t("card.own.toHat")}
        </Button>
      )}
      {asking && (
        <ConfirmDialog
          title={t("card.own.hatTitle", { name })}
          description={t(channel ? "card.own.hatBodyChannel" : "card.own.hatBody", { agent: agent.name })}
          confirmLabel={t("card.own.hatDo")}
          cancelLabel={t("common.cancel")}
          danger={false}
          onConfirm={turn}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
