import "./ReactionChoices.css";
import type { Message } from "@apx/protocol";
import { ApxError, ErrorCode } from "@apx/protocol/client";
import { OWNER_REACTIONS } from "@apx/protocol/owner-reactions";
import { IconButton } from "@apx/ui";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";

export default function ReactionChoices({
  message,
  close,
  setBusy,
}: {
  message: Message;
  close: () => void;
  setBusy: (busy: boolean) => void;
}) {
  const t = useT();
  const mine = message.reactions?.find((r) => r.by === "owner")?.emoji;
  const choose = async (emoji: (typeof OWNER_REACTIONS)[number]) => {
    close();
    setBusy(true);
    try {
      await client.call("threads.react", {
        thread: message.thread_id,
        message: message.id,
        emoji: mine === emoji ? null : emoji,
      });
    } catch (e) {
      if (e instanceof ApxError && e.code === ErrorCode.UnknownMethod) notify(t("msg.reactionUnavailable"));
      else notify(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return OWNER_REACTIONS.map((emoji) => (
    <IconButton
      key={emoji}
      active={emoji === mine}
      label={emoji === mine ? `${t("msg.removeReaction")}: ${emoji}` : emoji}
      tooltip={emoji === mine ? t("msg.removeReaction") : false}
      icon={<span aria-hidden="true">{emoji}</span>}
      onClick={() => void choose(emoji)}
    />
  ));
}
