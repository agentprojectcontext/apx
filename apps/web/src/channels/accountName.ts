import type { ChannelInfo } from "@apx/protocol";
import type { T } from "../i18n/index.ts";
import { CHANNEL_KINDS, isChannelKind } from "./kinds.ts";

/** The app an account runs on, in words ("WhatsApp"). */
export const appName = (c: ChannelInfo, t: T): string =>
  isChannelKind(c.type) ? t(CHANNEL_KINDS[c.type].name) : c.type;

/** The name the owner gave it; none when it only repeats the app, as a new account's does. */
export function ownLabel(c: ChannelInfo, t: T): string {
  const own = c.label.trim();
  return [appName(c, t), c.type].some((w) => w.toLowerCase() === own.toLowerCase()) ? "" : own;
}

/**
 * What an account is called on screen: the owner's own name for it, else the name its app gives it (a WhatsApp
 * profile, a bot's name), else its number, address or bot. A name that only repeats the app says what its icon does.
 */
export function accountName(c: ChannelInfo, t: T): string {
  return ownLabel(c, t) || (c.account_name ?? c.account ?? c.email?.address ?? (c.label.trim() || appName(c, t)));
}

/** Which account it is, under its name: its number, address or bot, unless the name is already that. */
export function accountWhere(c: ChannelInfo, shownName: string): string | undefined {
  const where = c.account ?? c.email?.address;
  return where && where !== shownName ? where : undefined;
}
