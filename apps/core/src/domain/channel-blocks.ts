// Who the owner blocked on each channel account, with every way their address may be written (keys, made by
// channels/block-keys.ts). Only how many of their messages were dropped is kept. See DECISIONS.md#d-323
import type { ChannelBlock } from "@apx/protocol";
import type { Selectable } from "kysely";
import type { ChannelBlocksTable } from "../db/schema.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";

const toBlock = (r: Selectable<ChannelBlocksTable>): ChannelBlock => ({
  id: r.id,
  channel: r.channel,
  address: r.address,
  ...opt("name", r.name),
  dropped: r.dropped,
  ...opt("last_dropped_at", r.last_dropped_at),
  created_at: r.created_at,
});

export function channelBlocksRepo({ one, all, run, tx }: Sql) {
  const row = (id: string) => one(qb.selectFrom("channel_blocks").selectAll().where("id", "=", id));
  const repo = {
    list(channel?: string): ChannelBlock[] {
      let q = qb.selectFrom("channel_blocks").selectAll();
      if (channel) q = q.where("channel", "=", channel);
      return all(q.orderBy("created_at", "desc").orderBy("id")).map(toBlock);
    },
    get(id: string): ChannelBlock | undefined {
      const r = row(id);
      return r ? toBlock(r) : undefined;
    },
    /** The block any of these keys belongs to. */
    match(channel: string, keys: string[]): ChannelBlock | undefined {
      if (!keys.length) return undefined;
      const r = one(
        qb
          .selectFrom("channel_block_keys")
          .innerJoin("channel_blocks", "channel_blocks.id", "channel_block_keys.block_id")
          .selectAll("channel_blocks")
          .where("channel_block_keys.channel", "=", channel)
          .where("channel_block_keys.key", "in", keys)
          .limit(1),
      );
      return r ? toBlock(r) : undefined;
    },
    /** A new block; one that already has any of these keys takes the rest instead. */
    add(b: { channel: string; address: string; name?: string | undefined; keys: string[] }): ChannelBlock {
      return tx(() => {
        const known = repo.match(b.channel, b.keys);
        const id = known?.id ?? newId("blk");
        if (!known)
          run(
            qb
              .insertInto("channel_blocks")
              .values({ id, channel: b.channel, address: b.address, name: b.name ?? null, created_at: now() }),
          );
        else if (b.name && !known.name)
          run(qb.updateTable("channel_blocks").set({ name: b.name }).where("id", "=", id));
        repo.learn(b.channel, id, b.keys);
        return repo.get(id) as ChannelBlock;
      });
    },
    /** More ways the same person is written: they stay blocked under each. */
    learn(channel: string, id: string, keys: string[]): void {
      for (const key of keys)
        run(
          qb
            .insertInto("channel_block_keys")
            .values({ channel, key, block_id: id })
            .onConflict((c) => c.doNothing()),
        );
    },
    dropped(id: string): void {
      run(
        qb
          .updateTable("channel_blocks")
          .set((eb) => ({ dropped: eb("dropped", "+", 1), last_dropped_at: now() }))
          .where("id", "=", id),
      );
    },
    /** The chats this block archived, to bring back when it is lifted. */
    archived(id: string): string[] {
      return JSON.parse(row(id)?.archived ?? "[]") as string[];
    },
    keepArchived(id: string, threads: string[]): void {
      const all = [...new Set([...repo.archived(id), ...threads])];
      run(
        qb
          .updateTable("channel_blocks")
          .set({ archived: JSON.stringify(all) })
          .where("id", "=", id),
      );
    },
    remove(id: string): boolean {
      return tx(() => {
        run(qb.deleteFrom("channel_block_keys").where("block_id", "=", id));
        return run(qb.deleteFrom("channel_blocks").where("id", "=", id)) > 0;
      });
    },
  };
  return repo;
}
