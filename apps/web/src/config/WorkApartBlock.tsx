import type { WorkOfferChoice, WorkOfferPrefs } from "@apx/protocol";
import { SegmentedControl, SettingRow } from "@apx/ui";
import { useEffect, useState } from "react";
import { loadOfferPrefs, saveOfferPrefs } from "../data/offers.ts";
import { usePack, useT } from "../i18n/index.ts";
import { SubHead } from "./SectionHead.tsx";

const CHOICES: WorkOfferChoice[] = ["ask", "start", "here"];

/**
 * Work apart from Home the owner did not ask for, per kind: asked on a card, always started, or done in the chat
 * (DECISIONS.md#d-322). The card's "Don't ask again" lands here, and is undone here.
 */
export function WorkApartBlock() {
  return usePack("cards") ? <WorkApartRows /> : null;
}

function WorkApartRows() {
  const t = useT();
  const [prefs, setPrefs] = useState<WorkOfferPrefs>();
  useEffect(() => {
    void loadOfferPrefs()
      .then(setPrefs)
      .catch(() => setPrefs(undefined));
  }, []);
  if (!prefs) return null;
  const save = (kind: keyof WorkOfferPrefs, value: WorkOfferChoice) => {
    const before = prefs;
    setPrefs({ ...prefs, [kind]: value });
    void saveOfferPrefs({ [kind]: value })
      .then(setPrefs)
      .catch(() => setPrefs(before));
  };
  const row = (kind: keyof WorkOfferPrefs) => {
    const title = t(kind === "session" ? "workOffer.settings.session" : "workOffer.settings.task");
    return (
      <SettingRow
        title={title}
        description={t(kind === "session" ? "workOffer.settings.sessionHint" : "workOffer.settings.taskHint")}
      >
        <SegmentedControl
          size="sm"
          label={title}
          value={prefs[kind]}
          onValueChange={(v) => save(kind, v as WorkOfferChoice)}
          options={CHOICES.map((c) => ({ value: c, label: t(`workOffer.pref.${c}`) }))}
        />
      </SettingRow>
    );
  };
  return (
    <>
      <SubHead>{t("workOffer.settings.title")}</SubHead>
      <p className="config__lead">{t("workOffer.settings.lead")}</p>
      {row("session")}
      {row("task")}
    </>
  );
}
