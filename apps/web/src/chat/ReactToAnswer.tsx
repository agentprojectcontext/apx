import type { Message } from "@apx/protocol";
import { OWNER_REACTIONS } from "@apx/protocol/owner-reactions";
import { IconButton, Menu } from "@apx/ui";
import { useState } from "react";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useT } from "../i18n/index.ts";

export function ReactToAnswer({ message }: { message: Message }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const mine = message.reactions?.find((r) => r.by === "owner")?.emoji;
  return (
    <Menu
      trigger={
        <IconButton
          size="sm"
          disabled={busy}
          label={t("msg.react")}
          icon={<span aria-hidden="true">{mine ?? "☺"}</span>}
        />
      }
      items={OWNER_REACTIONS.map((emoji) => ({
        label: emoji === mine ? `${emoji} ${t("msg.removeReaction")}` : emoji,
        onSelect: () => {
          setBusy(true);
          void client
            .call("threads.react", {
              thread: message.thread_id,
              message: message.id,
              emoji: mine === emoji ? null : emoji,
            })
            .catch((e) => notify(e instanceof Error ? e.message : String(e)))
            .finally(() => setBusy(false));
        },
      }))}
    />
  );
}
