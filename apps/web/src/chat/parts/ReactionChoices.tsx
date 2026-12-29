import "./ReactionChoices.css";
import type { Message } from "@apx/protocol";
import { ApxError, ErrorCode } from "@apx/protocol/client";
import { OWNER_REACTIONS } from "@apx/protocol/owner-reactions";
import { Button, IconButton, Icons } from "@apx/ui";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";

export default function ReactionChoices({
  message,
  close,
  setBusy,
  selection,
}: {
  selection: string | undefined;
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
  const copy = async (text: string) => {
    close();
    try {
      await navigator.clipboard.writeText(text);
      notify(t("msg.copied"));
    } catch {
      notify(t("msg.copyFailed"));
    }
  };
  const choices = OWNER_REACTIONS.map((emoji) => (
    <IconButton
      key={emoji}
      active={emoji === mine}
      label={emoji === mine ? `${t("msg.removeReaction")}: ${emoji}` : emoji}
      tooltip={emoji === mine ? t("msg.removeReaction") : false}
      icon={<span aria-hidden="true">{emoji}</span>}
      onClick={() => void choose(emoji)}
    />
  ));
  if (selection === undefined) return choices;
  return (
    <>
      <div className="answer-emojis">{choices}</div>
      <div className="answer-copy">
        {selection && (
          <Button variant="ghost" leadingIcon={<Icons.Copy />} onClick={() => void copy(selection)}>
            {t("msg.copySelection")}
          </Button>
        )}
        <Button
          variant="ghost"
          leadingIcon={<Icons.FileText />}
          onClick={() =>
            void copy(
              message.parts
                .filter((p) => p.type === "text")
                .map((p) => p.text)
                .join("\n\n"),
            )
          }
        >
          {t("msg.copyReply")}
        </Button>
      </div>
    </>
  );
}
