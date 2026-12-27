import type { ChannelResearch } from "@apx/protocol";
import { CHANNEL_DEFAULTS, channelKindRules } from "@apx/protocol/client";
import { Field, SegmentedControl, SettingRow, Textarea } from "@apx/ui";
import { About } from "../../common/About.tsx";
import type { ChannelDraft } from "../../data/channels.ts";
import { useT } from "../../i18n/index.ts";
import { AnswerPane } from "./AnswerPane.tsx";
import { ForEveryone } from "./ForEveryone.tsx";
import { Limit } from "./parts.tsx";
import type { PaneProps } from "./types.ts";
import { WebSites } from "./WebSites.tsx";
import { WhenRow } from "./WhenRow.tsx";
import { WhomRow } from "./WhomRow.tsx";

/** Who answers (the owner, and everyone else), whom and when, and how: while it works, the web, how much, its notes. */
export function BehaviorPane({ channel, draft, set, leave }: Omit<PaneProps, "saveNow">) {
  const t = useT();
  const fixed = channelKindRules(channel.type).concurrency;
  const limits = draft.limits ?? CHANNEL_DEFAULTS.limits;
  const attends = draft.owner_only !== true;
  const words = (key: "knowledge" | "rules", max: number, rows: number) => (
    <Field label={t(`acct.${key}`)} help={<About what={t(`acct.${key}`)}>{t(`acct.${key}Hint`)}</About>}>
      {(id) => (
        <Textarea
          id={id}
          rows={rows}
          maxLength={max}
          value={draft[key] ?? ""}
          onChange={(e) => set({ [key]: e.currentTarget.value })}
        />
      )}
    </Field>
  );
  return (
    <>
      <AnswerPane channel={channel} draft={draft} set={set} leave={leave} />
      {attends && <WhomRow codes channel={channel} draft={draft} set={set} />}
      <WhenRow channel={channel} draft={draft} set={set} />
      {!fixed && (
        <SettingRow
          title={t("tg.concurrency")}
          help={
            <About
              what={t("tg.concurrency")}
              items={(["queue", "interrupt", "steer"] as const).map((k) => ({
                term: t(`tg.concurrency.${k}`),
                text: t(`ch.concurrencyHint.${k}`),
              }))}
            />
          }
        >
          <SegmentedControl
            size="sm"
            label={t("tg.concurrency")}
            value={draft.concurrency}
            onValueChange={(v) => set({ concurrency: v as ChannelDraft["concurrency"] })}
            options={(["queue", "interrupt", "steer"] as const).map((value) => ({
              value,
              label: t(`tg.concurrency.${value}`),
            }))}
          />
        </SettingRow>
      )}
      <SettingRow
        title={t("ch.research")}
        help={
          <About
            what={t("ch.research")}
            items={(["off", "owner", "everyone"] as const).map((k) => ({
              term: t(`ch.research.${k}`),
              text: t(`ch.researchHint.${k}`),
            }))}
          />
        }
      >
        <SegmentedControl
          size="sm"
          label={t("ch.research")}
          value={draft.research ?? CHANNEL_DEFAULTS.research}
          onValueChange={(v) => set({ research: v as ChannelResearch })}
          options={(["off", "owner", "everyone"] as const).map((value) => ({
            value,
            label: t(`ch.research.${value}`),
          }))}
        />
      </SettingRow>
      <WebSites draft={draft} set={set} />
      <SettingRow title={t("acct.limits")} help={<About what={t("acct.limits")}>{t("acct.limitsHint")}</About>}>
        <span className="rooms__limits">
          <Limit
            label={t("acct.perContact")}
            value={limits.per_contact_hour}
            min={1}
            max={600}
            onSave={(v) => set({ limits: { ...limits, per_contact_hour: v } })}
          />
          <Limit
            label={t("acct.perAccount")}
            value={limits.per_account_hour}
            max={5000}
            onSave={(v) => set({ limits: { ...limits, per_account_hour: v } })}
          />
        </span>
      </SettingRow>
      {words("knowledge", 12_000, 5)}
      {words("rules", 2000, 3)}
      <ForEveryone draft={draft} set={set} />
    </>
  );
}
