import "./ReactionChoices.css";
import type { Message, Thread } from "@apx/protocol";
import { ApxError, ErrorCode } from "@apx/protocol/client";
import type { OWNER_REACTIONS } from "@apx/protocol/owner-reactions";
import { Button, Icons } from "@apx/ui";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";
import { addRef } from "../composer/contextRefs.ts";
import { ForkAnswer, ReadAloud } from "../MessageActions.tsx";
import { ReactionStrip, rememberReaction } from "./ReactionStrip.tsx";

export default function ReactionChoices({
  thread,
  message,
  close,
  setBusy,
  context,
}: {
  context: { selection: string; plain: string } | undefined;
  thread: Thread;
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
  const choices = <ReactionStrip mine={mine} choose={choose} />;
  if (!context) return choices;
  const { selection, plain } = context;
  const markdown = message.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("\n\n");
  const copy = async (text: string) => {
    close();
    try {
      await navigator.clipboard.writeText(text);
      notify(t("msg.copied"));
    } catch {
      notify(t("msg.copyFailed"));
    }
  };
  const attach = () => {
    close();
    addRef(thread.id, {
      kind: "message",
      id: message.id,
      label: plain.replace(/\s+/g, " ").slice(0, 90),
      text: markdown,
    });
  };
  return (
    <>
      {choices}
      <div className="answer-copy">
        {selection && (
          <Button variant="ghost" leadingIcon={<Icons.Copy />} onClick={() => void copy(selection)}>
            {t("msg.copySelection")}
          </Button>
        )}
        <Button variant="ghost" leadingIcon={<Icons.FileText />} onClick={() => void copy(plain)}>
          {t("msg.copyReply")}
        </Button>
        <Button variant="ghost" leadingIcon={<Icons.Code />} onClick={() => void copy(markdown)}>
          {t("msg.copyMarkdown")}
        </Button>
        <div className="answer-divider" />
        <Button variant="ghost" leadingIcon={<Icons.Paperclip />} onClick={attach}>
          {t("msg.attachContext")}
        </Button>
        <ReadAloud speechKey={`${message.id}:reply`} text={plain} close={close} />
        <ForkAnswer thread={thread} message={message} close={close} />
      </div>
    </>
  );
}
