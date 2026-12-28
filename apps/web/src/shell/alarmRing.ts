// An alarm ringing on this computer: its sound again and again until the owner stops it, here or on another device, or
// for a minute. The words are the system's notification and the tray's.
import type { Notification } from "@apx/protocol";

const EVERY_MS = 2_000;
const FOR_MS = 60_000;
const ringing = new Map<string, () => void>();

export const ringsHere = (n: Pick<Notification, "rings">): boolean => n.rings === "all" || n.rings === "computer";

export function ring(id: string, play: () => void): void {
  if (ringing.has(id)) return;
  play();
  const again = setInterval(play, EVERY_MS);
  const end = setTimeout(() => hush(id), FOR_MS);
  ringing.set(id, () => {
    clearInterval(again);
    clearTimeout(end);
  });
}

/** Stopped, here or anywhere: its notice was read. */
export function hush(id: string): void {
  ringing.get(id)?.();
  ringing.delete(id);
}
