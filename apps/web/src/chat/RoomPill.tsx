import type { Thread } from "@apx/protocol";
import { Button, IconButton, Icons } from "@apx/ui";
import { roomWord } from "../channels/kinds.ts";
import { useChannels } from "../data/channels.ts";
import { useT } from "../i18n/index.ts";
import { toggleGroupCard, toggleRoomCard, useGroupCard, useRoomCard } from "./roomCard.ts";

export function RoomPill({ thread, compact }: { thread: Thread; compact: boolean }) {
  const t = useT();
  const channel = useChannels((s) => s.channels.find((c) => c.id === thread.channel?.id));
  const roomOpen = useRoomCard();
  const groupOpen = useGroupCard();
  const group = thread.kind === "group";
  if (!group && !channel) return null;
  const open = group ? groupOpen : roomOpen;
  const toggle = group ? toggleGroupCard : toggleRoomCard;
  const label = t(group ? "ch.card.group" : channel ? roomWord(channel) : "ch.card.room");
  const hint = t(open ? "chat.roomCardClose" : group ? "group.cardOpen" : "chat.roomCardOpen");
  return compact ? (
    <IconButton
      size="sm"
      variant="secondary"
      className={open ? "chat__roompill is-on" : "chat__roompill"}
      icon={<Icons.Users size={14} />}
      label={label}
      tooltip={hint}
      active={open}
      onClick={toggle}
    />
  ) : (
    <Button
      size="sm"
      variant="secondary"
      className={open ? "chat__roompill is-on" : "chat__roompill"}
      leadingIcon={<Icons.Users size={14} />}
      aria-pressed={open}
      title={hint}
      onClick={toggle}
    >
      {label}
    </Button>
  );
}
