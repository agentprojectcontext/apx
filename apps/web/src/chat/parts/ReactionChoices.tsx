import "./ReactionChoices.css";
import type { Message } from "@apx/protocol";
import { ApxError, ErrorCode } from "@apx/protocol/client";
import type { OWNER_REACTIONS } from "@apx/protocol/owner-reactions";
import { Button, Icons } from "@apx/ui";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";
import { ReactionStrip, rememberReaction } from "./ReactionStrip.tsx";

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
      if (mine !== emoji) rememberReaction(emoji);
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
  const choices = <ReactionStrip mine={mine} choose={choose} />;
  if (selection === undefined) return choices;
  return (
    <>
      {choices}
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
