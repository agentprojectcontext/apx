import type { ChannelInfo } from "@apx/protocol";
import { CHANNEL_DEFAULTS, channelKindRules } from "@apx/protocol/client";
import { Select, SettingRow } from "@apx/ui";
import { About } from "../../common/About.tsx";
import { useT } from "../../i18n/index.ts";
import type { PaneProps } from "./types.ts";

type Strangers = ChannelInfo["strangers"];

/**
 * On the owner's own WhatsApp number, or a kind that never sends codes (email), a stranger never gets a code: "pair"
 * only lists them.
 */
const listsOnly = (c: Pick<ChannelInfo, "type" | "self_owner">) =>
  (c.type === "whatsapp" && c.self_owner === true) || channelKindRules(c.type).strangersListed;

/** Who gets an answer when they write for the first time. A code is offered in the full settings only (`codes`). */
export function WhomRow({
  channel,
  draft,
  set,
  codes = false,
}: Pick<PaneProps, "draft" | "set"> & { channel: ChannelInfo; codes?: boolean }) {
  const t = useT();
  const lists = listsOnly({ type: channel.type, self_owner: draft.self_owner });
  // Where "pair" sends nothing, it is the way to wait for the owner's yes.
  const offered: Strangers[] = [
    "answer",
    lists ? "pair" : "ask",
    ...(codes && !lists ? ["pair" as const] : []),
    "ignore",
  ];
  const options = offered.includes(draft.strangers) ? offered : [...offered, draft.strangers];
  const word = (v: Strangers) => (lists && v === "pair" ? "ask" : v);
  const n = (draft.limits ?? CHANNEL_DEFAULTS.limits).per_contact_hour;
  return (
    <SettingRow
      title={t("simple.whom")}
      help={
        <About
          what={t("simple.whom")}
          items={options.map((o) => ({
            term: t(`simple.whom.${word(o)}`),
            text: t(`simple.whom.${word(o)}Hint`, { n }),
          }))}
        />
      }
    >
      <Select
        size="sm"
        label={t("simple.whom")}
        value={draft.strangers}
        onValueChange={(v) => {
          const strangers = options.find((o) => o === v);
          if (strangers) set({ strangers });
        }}
        options={options.map((value) => ({ value, label: t(`simple.whom.${word(value)}`) }))}
      />
    </SettingRow>
  );
}
