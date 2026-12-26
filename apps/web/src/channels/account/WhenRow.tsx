// "When does it answer?": one question, the same in both views of an account's settings, with its hours beside it.
import type { ChannelHours, ChannelInfo } from "@apx/protocol";
import { Button, Input, Select, SettingRow, Switch } from "@apx/ui";
import { useState } from "react";
import { About } from "../../common/About.tsx";
import { WeekDays } from "../../common/pickers/WeekDays.tsx";
import { useChannels } from "../../data/channels.ts";
import { useOwnerTimeZone } from "../../data/owner.ts";
import { useT } from "../../i18n/index.ts";
import { hoursText } from "../hoursText.ts";
import type { PaneProps } from "./types.ts";

/** Hours a channel starts with when the owner turns them on: every day, a working day's span. */
const FIRST_HOURS: ChannelHours = { days: [1, 2, 3, 4, 5, 6, 0], from: "08:00", to: "22:00" };

export function WhenRow({
  channel,
  draft,
  set,
}: Pick<PaneProps, "draft" | "set"> & { channel: Pick<ChannelInfo, "id" | "type"> }) {
  const t = useT();
  const { hours, contacts } = draft;
  // Appointments are booked inside the hours, so those stay even when people are answered at any time.
  const books = useChannels(
    (s) =>
      contacts?.appointments === "book" ||
      s.persons.some((p) => p.perms.appointments === "book" && p.addresses.some((a) => a.channel === channel.id)),
  );
  const [editing, setEditing] = useState(false);
  const always = !hours || contacts?.any_hour === true;
  const without = () => {
    const { any_hour: _said, ...rest } = contacts ?? {};
    return contacts ? { contacts: rest } : {};
  };
  const pick = (v: string | null) => {
    if (v === "hours") {
      set({ hours: hours ?? FIRST_HOURS, ...without() });
      if (!hours) setEditing(true);
    } else if (hours && books) set({ contacts: { ...contacts, any_hour: true } });
    else set({ hours: undefined, ...without() });
  };
  return (
    <>
      <SettingRow title={t("when.title")} help={<About what={t("when.title")}>{t("when.help")}</About>}>
        <Select
          size="sm"
          label={t("when.title")}
          value={always ? "always" : "hours"}
          onValueChange={pick}
          options={[
            { value: "hours", label: t("when.hours") },
            { value: "always", label: t("when.always") },
          ]}
        />
      </SettingRow>
      {hours && (
        <div className="acct__note">
          <span>{always ? t("when.still", { hours: hoursText(hours, t) }) : hoursText(hours, t)}</span>
          <span className="acct__notedo">
            {always && !books && (
              <Button size="sm" variant="link" onClick={() => pick("always")}>
                {t("when.drop")}
              </Button>
            )}
            <Button size="sm" variant="link" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
              {t(editing ? "simple.fold" : "simple.change")}
            </Button>
          </span>
        </div>
      )}
      {hours && editing && <HoursEditor hours={hours} set={set} discord={channel.type === "discord"} />}
    </>
  );
}

/** The days and the two times, in the owner's time zone; on Discord, also what to say outside them. */
function HoursEditor({ hours, set, discord }: { hours: ChannelHours; set: PaneProps["set"]; discord: boolean }) {
  const t = useT();
  const zone = useOwnerTimeZone();
  const change = (patch: Partial<ChannelHours>) => set({ hours: { ...hours, ...patch } });
  const time = (key: "from" | "to", label: string) => (
    <span className="chhours__endpoint">
      <span className="tgquiet__word">{label}</span>
      <Input
        className="chhours__time"
        aria-label={label}
        type="time"
        value={hours[key]}
        onChange={(e) => e.currentTarget.value && change({ [key]: e.currentTarget.value })}
      />
    </span>
  );
  const option = (key: "discord_notice" | "discord_reopen", title: string, help: string) => (
    <SettingRow title={title} help={<About what={title}>{help}</About>}>
      <Switch
        size="sm"
        checked={hours[key] === true}
        onCheckedChange={(on) => change({ [key]: on })}
        aria-label={title}
      />
    </SettingRow>
  );
  return (
    <div className="acct__fold">
      <div className="chhours">
        <WeekDays days={hours.days} label={t("ch.hoursDays")} onChange={(days) => change({ days })} />
        <span className="chhours__span">
          {time("from", t("tg.quietFrom"))}
          {time("to", t("tg.quietTo"))}
        </span>
      </div>
      <p className="pform__hint">{zone ? t("ch.hoursZone", { zone }) : t("ch.hoursZoneLocal")}</p>
      {discord && (
        <>
          {option("discord_notice", t("ch.hoursDiscord.notice"), t("ch.hoursDiscord.noticeHint"))}
          {option("discord_reopen", t("ch.hoursDiscord.reopen"), t("ch.hoursDiscord.reopenHint"))}
        </>
      )}
    </div>
  );
}
