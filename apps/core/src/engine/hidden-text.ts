// Characters an owner cannot see in what they are asked to approve (DECISIONS.md#d-336).

/** They show nothing, or show the text in another order than it is sent in. */
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\u2800]/gu;
/** The ones an emoji, or a word in a script that joins its letters, is written with. */
const JOINS =
  /(?<=\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F)\u200D(?=\p{Extended_Pictographic})|(?<=[\p{Emoji}\p{Extended_Pictographic}])\uFE0F|(?<=[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}])[\u200C\u200D](?=[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}])/gu;

export const showsNothing = (text: string): boolean => text.replace(JOINS, "").search(HIDDEN) >= 0;

/** The text without them. */
export function onlyVisible(text: string): string {
  const joined = new Set([...text.matchAll(JOINS)].map((m) => m.index));
  return text.replace(HIDDEN, (c, at: number) => (joined.has(at) ? c : ""));
}
