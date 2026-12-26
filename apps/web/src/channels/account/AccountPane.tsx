import { Button, Icons, Input, SettingRow } from "@apx/ui";
import { About } from "../../common/About.tsx";
import type { ChannelDraft } from "../../data/channels.ts";
import { useT } from "../../i18n/index.ts";
import type { ChannelKind } from "../kinds.ts";
import { BotAccount, isBotKind } from "./BotAccount.tsx";
import { EmailAccount } from "./EmailAccount.tsx";
import { IMessageAccount } from "./IMessageAccount.tsx";
import type { PaneProps } from "./types.ts";
import { WhatsAppAccount } from "./WhatsAppAccount.tsx";

/** The account's name in the sidebar and the lists. */
function NameRow({ value, set }: { value: string; set(patch: Partial<ChannelDraft>): void }) {
  const t = useT();
  return (
    <SettingRow title={t("ch.accountName")} help={<About what={t("ch.accountName")}>{t("ch.accountNameHint")}</About>}>
      <Input
        size="sm"
        aria-label={t("ch.accountName")}
        placeholder={t("acct.namePlaceholder")}
        value={value}
        maxLength={60}
        onChange={(e) => set({ label: e.currentTarget.value })}
      />
    </SettingRow>
  );
}

/** An account's connection and its name; disconnecting it removes its sign-in. */
export function AccountPane({ kind, onRemove, ...pane }: PaneProps & { kind: ChannelKind; onRemove(): void }) {
  const t = useT();
  return (
    <>
      <NameRow value={pane.draft.label ?? ""} set={pane.set} />
      {kind === "whatsapp" ? (
        <WhatsAppAccount {...pane} />
      ) : kind === "email" ? (
        <EmailAccount {...pane} />
      ) : kind === "imessage" ? (
        <IMessageAccount {...pane} />
      ) : isBotKind(kind) ? (
        <BotAccount kind={kind} {...pane} />
      ) : null}
      <div className="tgremove">
        <Button
          size="sm"
          variant="ghost"
          className="acct__danger"
          leadingIcon={<Icons.Trash2 size={14} />}
          onClick={onRemove}
        >
          {t("acct.disconnect")}
        </Button>
      </div>
    </>
  );
}
