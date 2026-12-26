// Who is blocked on a channel account, read when its list opens or someone is blocked: never with the first screen.
import type { Result } from "@apx/protocol";
import { loadChannels } from "../data/channels.ts";
import { client } from "../data/client.ts";
import { createStore, useSlice } from "../data/createStore.ts";
import { notify } from "../data/notices.ts";
import { t } from "../i18n/index.ts";

const failed = (e: unknown) => notify(t("error.channels", { error: e instanceof Error ? e.message : String(e) }));

/** An account's list, and which block each contact's address falls under. */
export type Blocked = Pick<Result<"channels.blocks">, "blocks" | "covers">;
const store = createStore<{ blocks: Record<string, Blocked> }>({ blocks: {} });

/** The account's blocked list; undefined until it was read. */
export const useBlocks = (channel: string): Blocked | undefined => useSlice(store, (s) => s.blocks[channel]);

export async function loadBlocks(channel: string): Promise<void> {
  try {
    const read = await client.call("channels.blocks", { channel });
    store.set((s) => ({ blocks: { ...s.blocks, [channel]: read } }));
  } catch (e) {
    failed(e);
  }
}

/** Blocks someone who wrote, by the id the app knows them by; false when they could not be, said on screen. */
export async function blockSeen(channel: string, id: string): Promise<boolean> {
  const refused = await blockAddresses(channel, [id], true);
  if (refused?.length) failed(refused.join(", "));
  return refused?.length === 0;
}

/** Several addresses blocked at once; returns the ones that could not be, or undefined when nothing went through. */
export async function blockAddresses(channel: string, addresses: string[], ids = false): Promise<string[] | undefined> {
  try {
    const { refused } = await client.call("channels.block", { channel, addresses, ...(ids ? { ids } : {}) });
    await Promise.all([loadBlocks(channel), loadChannels()]);
    return refused.map((r) => r.address);
  } catch (e) {
    failed(e);
    return undefined;
  }
}

export async function unblock(channel: string, id: string): Promise<void> {
  try {
    await client.call("channels.unblock", { id });
  } catch (e) {
    failed(e);
  }
  await Promise.all([loadBlocks(channel), loadChannels()]);
}

/** A pasted list, one per line or separated by commas or semicolons, without the blanks. */
export const splitAddresses = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\n,;]+/)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];
