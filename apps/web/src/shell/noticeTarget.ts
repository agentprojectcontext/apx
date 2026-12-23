import type { Notification } from "@apx/protocol";

/** The appointment a contact booked that a channel notice is about, which the owner can cancel from it. */
export function noticeBooking(n: Pick<Notification, "kind" | "ref">): string | undefined {
  return n.kind === "channel" && n.ref?.startsWith("booking:") ? n.ref.slice(8) || undefined : undefined;
}
