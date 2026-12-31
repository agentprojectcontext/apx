// How an Instagram account answers its public comments, as its settings keep it: one choice, read and written the same
// way by the core, the panel and the agent that proposes it. See DECISIONS.md#d-363
import type { ChannelRooms } from "./domain-channels.ts";

export const COMMENTS_ROOM = "comments";
/** `ask` drafts each reply for the owner to publish, `alone` publishes it, `keep` answers none. */
export type CommentMode = "ask" | "alone" | "keep";

/** How the account answers its comments; undefined where it has none. */
export function commentsOf(rooms: ChannelRooms | undefined): CommentMode | undefined {
  const room = rooms?.rooms.find((r) => r.id === COMMENTS_ROOM);
  if (!rooms || !room) return undefined;
  if (rooms.off || room.mode === "read") return "keep";
  return rooms.comments_alone ? "alone" : "ask";
}

/** The settings with the comments answered that way. */
export function withComments(rooms: ChannelRooms, how: CommentMode): ChannelRooms {
  const { comments_alone: _was, off: _off, ...rest } = rooms;
  const mode = how === "keep" ? ("read" as const) : ("always" as const);
  const listed = rooms.rooms.some((r) => r.id === COMMENTS_ROOM);
  return {
    ...rest,
    ...(how === "alone" ? { comments_alone: true } : {}),
    rooms: listed
      ? rooms.rooms.map((r) => (r.id === COMMENTS_ROOM ? { ...r, mode } : r))
      : [{ id: COMMENTS_ROOM, name: "", mode }, ...rooms.rooms],
  };
}
