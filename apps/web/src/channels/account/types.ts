import type { ChannelInfo } from "@apx/protocol";
import type { ChannelDraft } from "../../data/channels.ts";
import type { NewAccount } from "./writes.ts";

/** What each part of an account's settings gets: the account, its settings with unsaved edits, and how to edit them. */
export type PaneProps = {
  channel: ChannelInfo;
  draft: ChannelDraft;
  set(patch: Partial<ChannelDraft>): void;
  /** Saves the settings now, with a new secret (a token, a password) when given: the account starts again. */
  saveNow(secret?: string): Promise<boolean>;
  /** Goes somewhere else, asking first when something here is not saved. */
  leave(then: () => void): void;
};

/** A contact's card open inside the settings with something not saved. */
export type CardDraft = { save(): Promise<boolean>; discard(): void };

/** A new account not made yet: connecting makes it, with these settings and its secret (who answers: the super-agent). */
export type Create = (account: NewAccount, secret?: string) => Promise<boolean>;
