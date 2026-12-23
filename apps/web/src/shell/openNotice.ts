// Opens what a notice is about, from the bell's list or from the system's own notification.
import type { Notification } from "@apx/protocol";
import { noticeTarget } from "@apx/protocol/notice-target";
import { pairingChannel } from "../data/channels.ts";
import { readNotifications } from "../data/notifications.ts";
import { go, nav } from "./nav.ts";

/** A question stays in the tray until it is answered. */
export function openNotice(n: Notification): void {
  if (n.kind !== "input") void readNotifications([n.id]);
  const to = noticeTarget(n);
  if (to.open === "nothing") return;
  // What covers the screen would hide where this leads.
  nav.set({ config: null, superEdit: null });
  if (to.open === "task") go.task(to.task);
  else if (to.open === "thread") {
    go.inboxThread(to.thread);
    if (n.ref?.startsWith("unanswered:")) go.focus(n.ref);
  } else if (to.open === "folder") {
    go.project(to.project, "overview");
    if (n.ref) go.focus(n.ref);
  } else if (to.open === "phone") {
    go.config("devices");
    go.focus(to.ref);
  } else if (to.open === "pairing") {
    // Someone waits to be let in: their row, lit, in the channel's own list, where it can be answered.
    go.channel(pairingChannel(to.code) ?? "telegram", undefined);
    go.focus(`pairing:${to.code}`);
  } else go.view(to.place);
}
