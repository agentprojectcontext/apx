import "./ReactionChoices.css";
import type { Message, Thread } from "@apx/protocol";
import { ApxError, ErrorCode } from "@apx/protocol/client";
import type { OWNER_REACTIONS } from "@apx/protocol/owner-reactions";
import { Button, Icons } from "@apx/ui";
import { useEffect } from "react";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";
import { addRef } from "../composer/contextRefs.ts";
import { useForkAnswer, useReadAloud } from "../MessageActions.tsx";
import { ReactionStrip, rememberReaction } from "./ReactionStrip.tsx";

function MoreActions({
  thread,
  message,
  plain,
  close,
}: {
  thread: Thread;
  message: Message;
  plain: string;
  close: () => void;
}) {
  const t = useT();
  const fork = useForkAnswer(thread, message);
  const { ready, state, toggle } = useReadAloud(plain, `${message.id}:reply`);
  return (
    <>
      {ready !== undefined && (
        <Button
          variant="ghost"
          leadingIcon={!ready ? <Icons.VolumeOff /> : state ? <Icons.Square /> : <Icons.Volume2 />}
          onClick={() => {
            close();
            toggle();
          }}
        >
          {state ? t("msg.stopReading") : t("msg.readAloud")}
        </Button>
      )}
      {fork && (
        <Button
          variant="ghost"
          leadingIcon={<Icons.GitBranch />}
          onClick={() => {
            close();
            void fork();
          }}
        >
          {t("msg.fork")}
        </Button>
      )}
    </>
  );
}

export default function ReactionChoices({
  thread,
  message,
  close,
  setBusy,
  context,
}: {
  context: { selection: string; turn: Element } | undefined;
  thread: Thread;
  message: Message;
  close: () => void;
  setBusy: (busy: boolean) => void;
}) {
  const t = useT();
  useEffect(() => {
    // Streamed updates and focus restoration scroll the transcript on their own. Only dismiss for
    // gestures outside the menu or scrolling the clicked content, not unrelated layout changes.
    const dismiss = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(".reaction-choices")) return;
      if (e.type === "scroll" && !(e.target instanceof Node && context?.turn.contains(e.target))) return;
      close();
    };
    const events = ["wheel", "scroll", "touchmove", "contextmenu"];
    for (const event of events) window.addEventListener(event, dismiss, true);
    return () => {
      for (const event of events) window.removeEventListener(event, dismiss, true);
    };
  }, [context, close]);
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
  const { selection, turn } = context;
  const plain = Array.from(turn.querySelectorAll<HTMLElement>(".apx-msg__bubble > .apx-md"), (el) =>
    el.innerText.trim(),
  )
    .filter(Boolean)
    .join("\n\n");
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
        <MoreActions thread={thread} message={message} plain={plain} close={close} />
      </div>
    </>
  );
}
