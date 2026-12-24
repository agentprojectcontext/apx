// What only the channels' dialogs change: a new account, its last step, iMessage, a contact added by hand and stickers.
import type { ChannelInfo, ChannelLine, Params, Sticker } from "@apx/protocol";
import { errText, loadChannels, setChannels } from "../../data/channels.ts";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { t } from "../../i18n/index.ts";

/** What a new account is made with: the core names it and gives it the rest (the super-agent answers it). */
export type NewAccount = Partial<Pick<ChannelInfo, "label" | "self_owner" | "email">>;

/** Makes a new account of `type` with its sign-in, when there is one; its id, or undefined (and a notice). */
export async function addChannel(
  type: ChannelInfo["type"],
  account: NewAccount,
  token?: string,
): Promise<string | undefined> {
  try {
    const r = await client.call("channels.add", { type, ...account, ...(token ? { token } : {}) });
    setChannels({ channels: r.channels });
    return r.id;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}

/** Ends a new account: whose it is and who answers people there. The chat opened with them, or undefined (and a notice). */
export async function finishChannel(
  id: string,
  line: ChannelLine,
  answers: Params<"channels.finish">["answers"],
): Promise<{ thread?: string | undefined } | undefined> {
  try {
    const r = await client.call("channels.finish", { id, line, answers });
    setChannels({ channels: r.channels });
    return { thread: r.thread };
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}

/** Leaves an account in use to a new agent made to answer people; its id, or undefined (and a notice). */
export async function newAnswerer(id: string): Promise<string | undefined> {
  try {
    const r = await client.call("channels.answerer", { id });
    setChannels({ channels: r.channels });
    return r.agent;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}
/** Lets agents read and send iMessages on this Mac (or stops them). */
export async function setIMessage(on: boolean): Promise<void> {
  try {
    setChannels({ imessage: await client.call("imessage.set", { on }) });
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
  }
}

/** A new contact on an account: their name and their address there (a number, a user); none is made if it is wrong. */
export async function addContact(channel: string, name: string, address: string): Promise<boolean> {
  try {
    await client.call("contacts.add", { channel, name, address });
    await loadChannels();
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

/** The stickers kept from a channel type, and whether new ones are the agent's to use as they come. */
export async function loadStickers(platform: string): Promise<{ stickers: Sticker[]; auto: boolean } | undefined> {
  try {
    return await client.call("stickers.list", { platform });
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}

export async function setStickersAuto(on: boolean): Promise<boolean | undefined> {
  try {
    return (await client.call("stickers.auto", { on })).on;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}

/** The owner's words for a sticker, or whether the agent may send it; the sticker as it is now. */
export async function setSticker(
  id: string,
  patch: { meaning?: string; blocked?: boolean },
): Promise<Sticker | undefined> {
  try {
    return await client.call("stickers.set", { id, ...patch });
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}

export async function removeSticker(id: string): Promise<boolean> {
  try {
    return (await client.call("stickers.remove", { id })).removed;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}
