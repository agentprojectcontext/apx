// The owner's fingers and keyboard on a page of the computer's browser: where a touch falls on the picture, and what
// typing changed, as the steps the page is sent.
import type { LiveInput } from "../protocol";

type Size = { width: number; height: number };

/** Where a point of the box falls on the picture (as wide as the box, from the top), as fractions 0–1. */
export function pointOn(box: Size, page: Size, at: { x: number; y: number }): { x: number; y: number } | undefined {
  if (!box.width || !page.width || !page.height) return undefined;
  const scale = Math.min(box.width / page.width, box.height / page.height);
  const x = (at.x - (box.width - page.width * scale) / 2) / (page.width * scale);
  const y = at.y / (page.height * scale);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : undefined;
}

export const keyPress = (key: string): LiveInput[] =>
  (["down", "up"] as const).map((action) => ({ type: "key", action, key, code: key, modifiers: 0 }));

export const tapAt = (at: { x: number; y: number }): LiveInput[] =>
  (["move", "down", "up"] as const).map((action) => ({
    type: "mouse",
    action,
    ...at,
    button: "left",
    clicks: action === "move" ? 0 : 1,
    modifiers: 0,
  }));

/** From what the field held to what it holds now: the letters taken off, then the ones written. */
export function typed(before: string, after: string): LiveInput[] {
  const a = Array.from(before);
  const b = Array.from(after);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  const text = b.slice(same).join("");
  return [...a.slice(same).flatMap(() => keyPress("Backspace")), ...(text ? [{ type: "text" as const, text }] : [])];
}
