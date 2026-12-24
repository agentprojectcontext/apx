// What a channel's screen and settings change about the people on it: whose an address is, who is let in or blocked.
import type { Person } from "@apx/protocol";
import { ApxError } from "@apx/protocol/client";
import { errText, loadChannels } from "../data/channels.ts";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { type MessageKey, t } from "../i18n/index.ts";

/** What to tell the owner when a code was used already or ran out (the core says which in the error's detail). */
const PAIRING_WAS: Record<string, MessageKey> = {
  approved: "ch.code.approved",
  denied: "ch.code.denied",
  expired: "ch.code.expired",
};

export async function respondPairing(code: string, decision: "owner" | "contact" | "deny"): Promise<void> {
  try {
    await client.call("pairing.respond", { code, decision });
  } catch (e) {
    const was = e instanceof ApxError ? (e.detail as { pairing?: string } | undefined)?.pairing : undefined;
    const key = was ? PAIRING_WAS[was] : undefined;
    notify(key ? t(key, { code }) : t("error.channels", { error: errText(e) }));
  }
  await loadChannels();
}

/** The owner's own address on a channel, typed by hand (their phone number on WhatsApp). */
export async function addOwnerAddress(channel: string, address: string): Promise<boolean> {
  try {
    await client.call("contacts.address", { channel, address });
    notify(t("ch.claimed"), "info");
    await loadChannels();
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

/** "This account is mine": an address approved as a contact's becomes the owner's. */
export async function claimAddress(address: string): Promise<boolean> {
  try {
    await client.call("contacts.claim", { address });
    notify(t("ch.claimed"), "info");
    await loadChannels();
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

export async function setPersonRole(p: Person, role: "contact" | "blocked"): Promise<void> {
  try {
    await client.call("contacts.set", { id: p.id, name: p.name, role });
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
  }
  await loadChannels();
}

/** An email account stops reading this sender, or their whole domain (blocked, card kept); `undo` reads them again. */
export async function neverRead(
  person: string,
  channel: string,
  scope: "address" | "domain",
  undo = false,
): Promise<boolean> {
  try {
    const { blocked } = await client.call("contacts.never_read", { person, channel, scope, undo });
    notify(t(undo ? "ch.readAgainDone" : "ch.neverReadDone", { who: blocked }), "info");
    await loadChannels();
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

export async function removePerson(id: string): Promise<void> {
  try {
    await client.call("contacts.remove", { id });
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
  }
  await loadChannels();
}

export async function unlinkAddress(address: string): Promise<void> {
  try {
    await client.call("contacts.remove", { address });
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
  }
  await loadChannels();
}
