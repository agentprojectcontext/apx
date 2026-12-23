// The owner's words their agent has not taken yet, in the chat: a message sent while it works says it waits, with
// "Send now" and "Remove" in one short line (WaitingMarks.tsx); once taken, two ticks and "Now". Those in line for its
// next turn sit above the composer instead (composer/QueueTray.tsx).
import type { Message as Msg } from "@apx/protocol";
import { Icons } from "@apx/ui";
import { useT } from "../i18n/index.ts";

const seenWaiting = new Set<string>();

/** Whether the agent has taken a message the owner saw waiting: it carries a mark saying so, "Now". */
export function useTaken(message: Msg): boolean {
  if (message.waiting) seenWaiting.add(message.id);
  return !message.waiting && seenWaiting.has(message.id);
}

/** Under a message the agent has taken while it worked: two ticks and "Now", as a chat app marks a delivered one. */
export function TakenMark() {
  const t = useT();
  return (
    <span className="waiting__taken">
      <Icons.CheckCheck size={12} />
      {t("waiting.taken")}
    </span>
  );
}
