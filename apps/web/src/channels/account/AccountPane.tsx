import { Button, Icons } from "@apx/ui";
import { useT } from "../../i18n/index.ts";
import type { ChannelKind } from "../kinds.ts";
import { BotAccount, isBotKind } from "./BotAccount.tsx";
import { EmailAccount } from "./EmailAccount.tsx";
import { IMessageAccount } from "./IMessageAccount.tsx";
import { NameRow } from "./NameRow.tsx";
import type { PaneProps } from "./types.ts";
import { WhatsAppAccount } from "./WhatsAppAccount.tsx";

/** An account's connection and its name; disconnecting it removes its sign-in. */
export function AccountPane({ kind, onRemove, ...pane }: PaneProps & { kind: ChannelKind; onRemove(): void }) {
  const t = useT();
  return (
    <>
      <NameRow channel={pane.channel} draft={pane.draft} set={pane.set} />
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
