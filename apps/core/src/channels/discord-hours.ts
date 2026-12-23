import type { Inbound, OutboxRow, Presentation } from "../domain/channels.ts";
import { nextOpening, withinHours } from "../domain/hours.ts";
import { answersOthers } from "../domain/others.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import type { Log } from "../log.ts";
import { roomAnswerer } from "./agent-project.ts";
import type { Delivery } from "./delivery.ts";
import { calledByName, roomsReadOnly } from "./rooms.ts";
import { channelTexts } from "./texts.ts";
import { type ChannelAdapter, type ChannelConfig, SendError } from "./types.ts";

const CHECKS_PER_TICK = 6;

function discordRoomEligible(store: Store, cfg: ChannelConfig, m: Inbound): boolean {
  const settings = cfg.rooms;
  const room = settings?.rooms.find((r) => r.id === m.conversation);
  if (
    cfg.type !== "discord" ||
    !cfg.enabled ||
    !cfg.hours ||
    !settings ||
    !room ||
    settings.off ||
    !answersOthers(store, cfg.owner_only || settings.owner_only, room.agent_id) ||
    room.mode === "read" ||
    roomsReadOnly(cfg) ||
    m.private ||
    !m.room ||
    !m.text.trim()
  )
    return false;
  const role = store.persons.byAddress(cfg.id, m.sender.id)?.role;
  return (
    role !== "owner" &&
    role !== "blocked" &&
    (m.room.called || calledByName(m.text.replace(/@(here|everyone)\b/gi, ""), settings.names))
  );
}

export function createDiscordHours(deps: {
  store: Store;
  log: Log;
  now(): Date;
  config(id: string): ChannelConfig | undefined;
  running(id: string): ChannelAdapter | undefined;
  delivery: Pick<Delivery, "enqueue">;
}) {
  const { store } = deps;
  const inbox = store.channels.inbox;
  const outbox = store.channels.outbox;
  const isOpen = (cfg: ChannelConfig) => Boolean(cfg.hours && withinHours(cfg.hours, deps.now(), ownerTimeZone(store)));
  const openings = new Map<string, { key: string; checked: number; at: number | undefined }>();
  function opening(cfg: ChannelConfig): number | undefined {
    if (!cfg.hours) return undefined;
    const { days, from, to } = cfg.hours;
    const zone = ownerTimeZone(store);
    const key = JSON.stringify([days, from, to, zone]);
    const now = deps.now();
    const previous = openings.get(cfg.id);
    if (
      previous?.key === key &&
      previous.at !== undefined &&
      now.getTime() >= previous.checked &&
      now.getTime() < previous.at
    )
      return previous.at;
    const at = nextOpening(cfg.hours, now, zone)?.getTime();
    openings.set(cfg.id, { key, checked: now.getTime(), at });
    return at;
  }
  const check = (adapter: ChannelAdapter, channel: string, m: Inbound) =>
    adapter.roomRequestOpen?.(m, (id) => outbox.isRoomNotice(channel, id));
  let ticking = false;

  return {
    capture(cfg: ChannelConfig, m: Inbound, rowId: string, threadId: string): boolean {
      if (!discordRoomEligible(store, cfg, m) || isOpen(cfg)) return false;
      const wait = cfg.hours?.discord_reopen === true;
      const at = cfg.hours?.discord_notice ? opening(cfg) : undefined;
      if (!wait && at === undefined) return false;
      store.tx(() => {
        if (at !== undefined && !outbox.roomNotice(cfg.id, m.conversation, at)) {
          deps.delivery.enqueue({
            channel: cfg.id,
            conversation: m.conversation,
            thread_id: threadId,
            kind: "notice",
            body: {
              text: channelTexts(store).roomClosed(Math.floor(at / 1000)),
              reply_to: m.external_id,
              room_hours: { source: m.external_id, opening: at },
            },
          });
        }
        inbox.done(rowId, wait ? "room_waiting" : "done");
      });
      return wait;
    },

    async tick(answer: (cfg: ChannelConfig, m: Inbound, rowId: string, take: () => boolean) => Promise<void>) {
      if (ticking) return;
      ticking = true;
      try {
        let checked = 0;
        for (const row of inbox.roomWaiting()) {
          const cfg = deps.config(row.channel);
          if (!cfg?.hours?.discord_reopen || !discordRoomEligible(store, cfg, row.payload)) {
            inbox.roomRelease(row.id, false);
            continue;
          }
          const adapter = deps.running(row.channel);
          if (!adapter?.roomRequestOpen || !isOpen(cfg)) continue;
          if (checked++ >= CHECKS_PER_TICK) break;
          try {
            if (!(await check(adapter, row.channel, row.payload))) {
              inbox.roomRelease(row.id, false);
              continue;
            }
            const current = deps.config(row.channel);
            if (
              !current?.hours?.discord_reopen ||
              !discordRoomEligible(store, current, row.payload) ||
              !isOpen(current) ||
              deps.running(row.channel) !== adapter
            )
              continue;
            // Claim before admitting the turn: after an interrupted admission we never generate a second answer.
            await answer(current, row.payload, row.id, () => inbox.roomRelease(row.id, true));
          } catch (err) {
            deps.log.warn(
              { channel: row.channel, inbox: row.id, err: String(err).slice(0, 200) },
              "Discord room reopening check failed",
            );
          }
        }
      } finally {
        ticking = false;
      }
    },

    reply(channel: string, source: string | undefined): Pick<Presentation, "room_hours"> {
      const state = source && inbox.get(channel, source)?.state;
      return source && (state === "room_released" || state === "room_canceled") ? { room_hours: { source } } : {};
    },

    async authorize(o: OutboxRow, adapter: ChannelAdapter): Promise<() => void> {
      const info = o.body.room_hours;
      if (!info) throw new SendError("fatal", "Missing Discord room request");
      const allowed = () => {
        const cfg = deps.config(o.channel);
        const row = inbox.get(o.channel, info.source);
        if (
          !cfg?.hours ||
          !row ||
          row.payload.conversation !== o.conversation ||
          !discordRoomEligible(store, cfg, row.payload) ||
          deps.running(o.channel) !== adapter ||
          o.body.reply_to !== row.payload.external_id
        )
          return undefined;
        if (info.opening !== undefined) {
          return cfg.hours.discord_notice && opening(cfg) === info.opening ? row.payload : undefined;
        }
        const msg = o.message_id ? store.messages.get(o.message_id) : undefined;
        const run = msg?.run_id && store.runs.get(msg.run_id);
        const room = cfg.rooms?.rooms.find((r) => r.id === o.conversation);
        return cfg.hours.discord_reopen &&
          row.state === "room_released" &&
          isOpen(cfg) &&
          run &&
          run.agent_id === roomAnswerer(store, cfg, room)
          ? row.payload
          : undefined;
      };
      const source = allowed();
      if (!source || !(await check(adapter, o.channel, source))) {
        throw new SendError("fatal", "Discord room request no longer eligible");
      }
      return () => {
        if (!allowed()) throw new SendError("fatal", "Discord room request no longer eligible");
      };
    },
  };
}
