// A message the agent has not taken yet: that it waits, "Send now" and "Remove" (loaded once one waits).
import type { Message as Msg } from "@apx/protocol";
import { isInMessageQueue } from "@apx/protocol/message-queue";
import { Button, IconButton, Icons } from "@apx/ui";
import { useState } from "react";
import { useData } from "../data/state.ts";
import { sendNow, unsend } from "../data/waiting.ts";
import { useT } from "../i18n/index.ts";

/** Under a message the agent reads at its next step: that it waits, and how to have it read now or take it back. */
export function WaitingMarks({ message, sending }: { message: Msg; sending: boolean }) {
  const t = useT();
  const moving = useData(
    (s) =>
      s.dispatching[message.id] !== undefined &&
      (s.messages[message.thread_id] ?? []).some((m) => m.id === message.id && isInMessageQueue(m)),
  );
  return (
    <span className="waiting__marks">
      <span className="waiting__taken">
        <Icons.Clock size={12} />
        {t("waiting.pending")}
      </span>
      <SendNowButton message={message} disabled={sending || moving} />
      {!sending && !moving && <UnsendButton message={message} />}
    </span>
  );
}

/** The agent takes this message at once: the step it is on stops. */
function SendNowButton({ message, disabled }: { message: Msg; disabled: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    await sendNow(message);
    setBusy(false);
  };
  return (
    <Button
      size="sm"
      variant="ghost"
      className="waiting__now"
      leadingIcon={<Icons.Zap size={12} />}
      disabled={disabled}
      loading={busy}
      onClick={() => void go()}
    >
      {t("waiting.sendNow")}
    </Button>
  );
}

/** Takes the message back before the agent reads it. */
function UnsendButton({ message }: { message: Msg }) {
  const t = useT();
  return (
    <IconButton
      size="sm"
      className="waiting__act"
      label={t("waiting.remove")}
      icon={<Icons.Trash2 size={13} />}
      onClick={() => void unsend(message)}
    />
  );
}
