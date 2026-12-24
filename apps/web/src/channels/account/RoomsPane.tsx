import type { ChannelInfo, ChannelRooms } from "@apx/protocol";
import { Input, SettingRow, Switch, Textarea } from "@apx/ui";
import { SubHead } from "../../config/SectionHead.tsx";
import { useShownAgents } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { type RoomsKind, roomsWord } from "../kinds.ts";
import { Limit } from "./parts.tsx";
import { NO_ROOMS, ROOM_TEXTS, RoomList, usePlaces } from "./RoomList.tsx";

/**
 * The server rooms a Discord bot (or the groups a Telegram bot) reads and may speak in, each with its mode; the words
 * that call it, the owner's notes for that community, its rules and limits. A room not listed does not exist for APX.
 * Rooms are picked from the bot's servers (each says whether the bot may write there), or from the groups a Telegram
 * bot was seen in; typing an id is the fallback.
 */
export function RoomsSection({
  channel,
  kind,
  ownLine = false,
  accountOwnerOnly = false,
  save,
}: {
  channel: ChannelInfo;
  kind: RoomsKind;
  /** The line is the owner's own phone: the agent speaks in its groups only once the owner allows it. */
  ownLine?: boolean;
  /** The whole account answers only the owner (Behavior): the rooms' own switch would say nothing more. */
  accountOwnerOnly?: boolean;
  save(rooms: ChannelRooms): Promise<unknown>;
}) {
  const t = useT();
  const places = usePlaces(kind);
  const cur = channel.rooms ?? NO_ROOMS;
  const set = (patch: Partial<ChannelRooms>) => void save({ ...cur, ...patch });
  const agentName = useShownAgents()[channel.agent_id]?.name;
  // On the owner's own phone, until they allow it, every group is only read whatever its mode.
  const readOnly = ownLine && cur.as_owner !== true;
  const text = (key: "knowledge" | "rules" | "reply_when", max: number, rows: number, label: string) => (
    <Textarea
      key={`${key}:${cur[key]}`}
      aria-label={label}
      rows={rows}
      maxLength={max}
      defaultValue={cur[key]}
      onBlur={(e) => e.currentTarget.value !== cur[key] && set({ [key]: e.currentTarget.value })}
    />
  );
  const toggle = (
    <SettingRow title={t(`rooms.on.${roomsWord(kind)}`)} description={t("rooms.onHint")}>
      <Switch
        size="sm"
        checked={cur.off !== true}
        onCheckedChange={(on) => set({ off: !on })}
        aria-label={t(`rooms.on.${roomsWord(kind)}`)}
      />
    </SettingRow>
  );
  if (cur.off) return toggle;
  return (
    <>
      {toggle}
      {/* The pane's own title already names the platform's groups; only Discord's channels belong to a server. */}
      {kind === "discord" && <SubHead>{t("rooms.title")}</SubHead>}
      <p className="pform__hint">{t(ROOM_TEXTS[kind].lead, places)}</p>
      {kind === "telegram" && <p className="pform__hint">{t("rooms.tg.privacy")}</p>}
      {ownLine && (
        <SettingRow title={t("rooms.wa.asOwner")} description={t("rooms.wa.asOwnerHint")}>
          <Switch
            size="sm"
            checked={cur.as_owner === true}
            onCheckedChange={(on) => set({ as_owner: on })}
            aria-label={t("rooms.wa.asOwner")}
          />
        </SettingRow>
      )}
      {readOnly && cur.rooms.length > 0 && <p className="pform__hint">{t("rooms.wa.readOnly")}</p>}
      <RoomList channel={channel} kind={kind} readOnly={readOnly} save={(rooms) => void save(rooms)} />

      <SettingRow title={t("rooms.names")} description={t(ownLine ? "rooms.wa.namesHint" : "rooms.namesHint")}>
        <Input
          key={cur.names.join(",")}
          aria-label={t("rooms.names")}
          className="rooms__names"
          placeholder={agentName?.toLowerCase()}
          defaultValue={cur.names.join(", ")}
          onBlur={(e) => {
            const names = e.currentTarget.value
              .split(",")
              .map((n) => n.trim().toLowerCase())
              .filter(Boolean)
              .slice(0, 10);
            if (names.join(",") !== cur.names.join(",")) set({ names });
          }}
        />
      </SettingRow>
      {!accountOwnerOnly && (
        <SettingRow title={t(`rooms.ownerOnly.${roomsWord(kind)}`)} description={t("rooms.ownerOnlyHint")}>
          <Switch
            size="sm"
            checked={cur.owner_only}
            onCheckedChange={(on) => set({ owner_only: on })}
            aria-label={t(`rooms.ownerOnly.${roomsWord(kind)}`)}
          />
        </SettingRow>
      )}
      <div className="pform__field">
        <span className="pform__label">{t("rooms.knowledge")}</span>
        {text("knowledge", 12_000, 6, t("rooms.knowledge"))}
        <span className="pform__hint">{t("rooms.knowledgeHint")}</span>
      </div>
      <div className="pform__field">
        <span className="pform__label">{t("rooms.rules")}</span>
        {text("rules", 2000, 3, t("rooms.rules"))}
        <span className="pform__hint">{t("rooms.rulesHint")}</span>
      </div>
      {cur.rooms.some((r) => r.mode === "useful") && (
        <div className="pform__field">
          <span className="pform__label">{t("rooms.replyWhen")}</span>
          {text("reply_when", 2000, 3, t("rooms.replyWhen"))}
          <span className="pform__hint">{t("rooms.replyWhenHint")}</span>
        </div>
      )}
      <SettingRow title={t("rooms.limits")} description={t("rooms.limitsHint")}>
        <span className="rooms__limits">
          <Limit
            label={t("rooms.cooldown")}
            value={cur.limits.user_cooldown_s}
            max={3600}
            onSave={(v) => set({ limits: { ...cur.limits, user_cooldown_s: v } })}
          />
          <Limit
            label={t(`rooms.perHour.${roomsWord(kind)}`)}
            value={cur.limits.room_replies_per_hour}
            min={1}
            max={600}
            onSave={(v) => set({ limits: { ...cur.limits, room_replies_per_hour: v } })}
          />
        </span>
      </SettingRow>
    </>
  );
}
