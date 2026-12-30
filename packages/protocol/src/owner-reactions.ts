export { canReact } from "./can-react.ts";

export const OWNER_REACTIONS = [
  "👍",
  "👎",
  "❤️",
  "😂",
  "🔥",
  "🤔",
  "😢",
  "😮",
  "😡",
  "😬",
  "🥹",
  "🙏",
  "👏",
  "🎉",
] as const;

/** Show the current choice, then this device's most recent choices, ignoring stale preferences. */
export function reactionOrder(saved: string | null, current?: string) {
  const preferred = [current, ...(saved ?? "").split(",")];
  return [
    ...new Set([...preferred.flatMap((item) => OWNER_REACTIONS.filter((emoji) => emoji === item)), ...OWNER_REACTIONS]),
  ];
}
