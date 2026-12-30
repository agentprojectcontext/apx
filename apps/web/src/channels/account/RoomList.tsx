import type { ChannelInfo, ChannelRooms, RoomMode } from "@apx/protocol";
import { Button, Icons, Input, Select, Tag, Tooltip } from "@apx/ui";
import { useEffect, useState } from "react";
import { client } from "../../data/client.ts";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { type RoomsKind, roomsWord } from "../kinds.ts";

const MODES: RoomMode[] = ["mention", "useful", "always", "read"];
/** What an account starts with: no groups or channels, and limits for busy ones. */
export const NO_ROOMS: ChannelRooms = {
  rooms: [],
  names: [],
  owner_only: false,
  knowledge: "",
  rules: "",
  reply_when: "",
  limits: { user_cooldown_s: 20, room_replies_per_hour: 30, checks_per_hour: 120 },
};

type ServerRoom = { id: string; name: string; server: string; writable: boolean };

/**
 * A Discord channel id; a Telegram group's id (negative, -100… for a supergroup); a WhatsApp group's address
 * (…@g.us, an older one with its creator's number in front); a Google Chat space; a Nextcloud
 * Talk conversation's token; an IRC channel; a Twitch chat (the streamer's #login); a Teams channel or group chat; a
 * LINE group (C…) or multi-person chat (R…).
 */
const ROOM_ID: Record<RoomsKind, RegExp> = {
  discord: /^\d{15,21}$/,
  telegram: /^-\d{5,16}$/,
  whatsapp: /^\d{6,30}(-\d{6,12})?@g\.us$/,
  googlechat: /^spaces\/[\w-]+$/,
  nextcloud: /^[a-z0-9]{4,32}$/,
  irc: /^[#&][^\s,]{1,39}$/,
  twitch: /^#\w{3,25}$/,
  teams: /^19:\S{8,116}$/,
  instagram: /^(comments|messages|live_comments)$/,
  line: /^[CR][0-9a-f]{32}$/,
};
/** The platforms that list every room the account is in: typing an id is only the fallback there. */
const LISTS = new Set<RoomsKind>(["discord", "whatsapp"]);
/** What an empty list of groups says, where the platform has its own words. */
const NONE: Partial<Record<RoomsKind, MessageKey>> = { telegram: "rooms.tg.none", whatsapp: "rooms.wa.none" };
/** The rooms of the platforms that report them as the bot sees them, like Telegram's groups. */
const SEEN = {
  lead: "rooms.any.lead",
  pick: "rooms.any.pick",
  allListed: "rooms.any.allListed",
  namePlaceholder: "rooms.tg.namePlaceholder",
  idPlaceholder: "rooms.any.idPlaceholder",
  idHint: "rooms.any.idHint",
} as const;
/** The texts that name the platform's rooms: Discord's server rooms, Telegram's groups. */
export const ROOM_TEXTS = {
  discord: {
    lead: "rooms.lead",
    pick: "rooms.pick",
    allListed: "rooms.allListed",
    namePlaceholder: "rooms.namePlaceholder",
    idPlaceholder: "rooms.idPlaceholder",
    idHint: "rooms.idHint",
  },
  telegram: {
    lead: "rooms.tg.lead",
    pick: "rooms.tg.pick",
    allListed: "rooms.tg.allListed",
    namePlaceholder: "rooms.tg.namePlaceholder",
    idPlaceholder: "rooms.tg.idPlaceholder",
    idHint: "rooms.tg.idHint",
  },
  whatsapp: {
    lead: "rooms.wa.lead",
    pick: "rooms.wa.pick",
    allListed: "rooms.wa.allListed",
    namePlaceholder: "rooms.tg.namePlaceholder",
    idPlaceholder: "rooms.wa.idPlaceholder",
    idHint: "rooms.wa.idHint",
  },
  googlechat: SEEN,
  nextcloud: SEEN,
  irc: SEEN,
  twitch: SEEN,
  teams: SEEN,
  instagram: SEEN,
  line: SEEN,
} as const satisfies Record<RoomsKind, Record<string, MessageKey>>;

/** The rooms of the bot's servers while it runs; none (and the id form) when they cannot be read. */
function useServerRooms(channel: ChannelInfo): ServerRoom[] | undefined {
  const [rooms, setRooms] = useState<ServerRoom[]>();
  const running = channel.status === "running";
  useEffect(() => {
    if (!running) return setRooms(undefined);
    let live = true;
    client.call("channels.rooms", { channel: channel.id }).then(
      (r) => live && setRooms(r.rooms),
      () => live && setRooms(undefined),
    );
    return () => {
      live = false;
    };
  }, [channel.id, running]);
  return rooms;
}

/** The words of an app's texts about its groups, spaces or channels. */
export function usePlaces(kind: RoomsKind): { one: string; many: string } {
  const t = useT();
  const word = roomsWord(kind);
  return { one: t(`place.${word}.one`), many: t(`place.${word}.many`) };
}

/** How one reads in a list: only Discord's channels carry a "#". */
export const roomName = (kind: RoomsKind, r: { id: string; name: string }) =>
  kind === "discord" ? `#${r.name || r.id}` : r.name || r.id;

/**
 * The groups, spaces or channels the account reads and may speak in, each with when it speaks. They are picked from
 * those the bot is in (each says whether it may write there); typing an id is the fallback.
 */
export function RoomList({
  channel,
  kind,
  readOnly = false,
  save,
}: {
  channel: ChannelInfo;
  kind: RoomsKind;
  /** On the owner's own phone, until they allow it, every group is only read whatever its mode. */
  readOnly?: boolean;
  save(rooms: ChannelRooms): void;
}) {
  const t = useT();
  const words = ROOM_TEXTS[kind];
  const places = usePlaces(kind);
  const shown = (r: { id: string; name: string }) => roomName(kind, r);
  const cur = channel.rooms ?? NO_ROOMS;
  const set = (patch: Partial<ChannelRooms>) => save({ ...cur, ...patch });
  const [adding, setAdding] = useState({ id: "", name: "" });
  const [byId, setById] = useState(false);
  const server = useServerRooms(channel);
  const writable = new Map((server ?? []).map((r) => [r.id, r.writable]));
  const cannotWriteHint = t(kind === "whatsapp" ? "rooms.wa.cannotWriteHint" : "rooms.cannotWriteHint");
  const unlisted = (server ?? []).filter((r) => !cur.rooms.some((x) => x.id === r.id));
  const validId = ROOM_ID[kind].test(adding.id.trim());
  const add = () => {
    if (!validId || cur.rooms.some((r) => r.id === adding.id.trim())) return;
    set({
      rooms: [...cur.rooms, { id: adding.id.trim(), name: adding.name.trim().replace(/^#/, ""), mode: "mention" }],
    });
    setAdding({ id: "", name: "" });
  };
  return (
    <div className="rooms">
      {cur.rooms.map((r) => (
        <div key={r.id} className="rooms__row">
          <span className="rooms__name">{shown(r)}</span>
          {writable.get(r.id) === false ? (
            <Tooltip content={cannotWriteHint}>
              <Tag className="rooms__mute">{t("rooms.cannotWrite")}</Tag>
            </Tooltip>
          ) : kind === "whatsapp" ? null : (
            // A WhatsApp group's address says nothing to the owner; other platforms' ids are what they look up.
            <code className="rooms__id">{r.id}</code>
          )}
          <Select
            label={t("rooms.mode", { room: shown(r) })}
            value={readOnly || (kind === "instagram" && r.id !== "comments") ? "read" : r.mode}
            disabled={readOnly || (kind === "instagram" && r.id !== "comments")}
            onValueChange={(v) =>
              v && set({ rooms: cur.rooms.map((x) => (x.id === r.id ? { ...x, mode: v as RoomMode } : x)) })
            }
            options={MODES.map((m) => ({
              value: m,
              label: t(`rooms.mode.${m}`),
              description: t(`rooms.modeHint.${m}`),
            }))}
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("rooms.remove", { room: shown(r) })}
            leadingIcon={<Icons.Trash2 size={14} />}
            onClick={() => set({ rooms: cur.rooms.filter((x) => x.id !== r.id) })}
          />
        </div>
      ))}
      {server && (
        <div className="rooms__row rooms__add">
          <Select
            label={t(words.pick, places)}
            className="rooms__pick"
            value={null}
            placeholder={
              unlisted.length
                ? t(words.pick, places)
                : kind !== "discord" && !server.length
                  ? t(NONE[kind] ?? "rooms.any.none", places)
                  : t(words.allListed, places)
            }
            disabled={!unlisted.length}
            onValueChange={(id) => {
              const r = unlisted.find((x) => x.id === id);
              if (r) set({ rooms: [...cur.rooms, { id: r.id, name: r.name, mode: "mention" }] });
            }}
            options={unlisted.map((r) => ({
              value: r.id,
              label: shown(r),
              ...(r.server ? { group: r.server } : {}),
              ...(r.writable ? {} : { description: cannotWriteHint }),
            }))}
          />
          {!byId && (
            <Button size="sm" variant="ghost" onClick={() => setById(true)}>
              {t("rooms.byId")}
            </Button>
          )}
        </div>
      )}
      {(!server || byId) && (
        <div className="rooms__row rooms__add">
          <Input
            aria-label={t("rooms.name")}
            className="rooms__addname"
            placeholder={t(words.namePlaceholder)}
            value={adding.name}
            onChange={(e) => setAdding({ ...adding, name: e.currentTarget.value })}
          />
          <Input
            aria-label={t("rooms.id")}
            className="rooms__addid"
            placeholder={t(words.idPlaceholder, places)}
            value={adding.id}
            onChange={(e) => setAdding({ ...adding, id: e.currentTarget.value })}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Icons.Plus size={14} />}
            disabled={!validId}
            onClick={add}
          >
            {t(`rooms.add.${roomsWord(kind)}`)}
          </Button>
        </div>
      )}
      {(!server || byId || !LISTS.has(kind)) && <p className="pform__hint">{t(words.idHint, places)}</p>}
    </div>
  );
}
