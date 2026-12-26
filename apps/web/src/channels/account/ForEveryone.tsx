// What an account does for everyone who writes, beyond answering: leaving the owner what it could not solve, and the
// ways of working from before each agent had tools of its own, shown only where they are on (DECISIONS.md#d-341-contacts).
import { Select, SettingRow, Switch } from "@apx/ui";
import { useEffect, useState } from "react";
import { About } from "../../common/About.tsx";
import type { ChannelDraft } from "../../data/channels.ts";
import { client } from "../../data/client.ts";
import { useT } from "../../i18n/index.ts";
import type { PaneProps } from "./types.ts";

const MINUTES = [15, 30, 45, 60] as const;

export function ForEveryone({ draft, set }: Pick<PaneProps, "draft" | "set">) {
  const t = useT();
  const on = draft.contacts ?? {};
  const change = (patch: NonNullable<ChannelDraft["contacts"]>) => set({ contacts: { ...on, ...patch } });
  // One turned off here stays in sight until the settings are closed, to be turned on again.
  const [had] = useState({
    appointments: (on.appointments ?? "off") !== "off" ? on.appointments : undefined,
    notes: on.notes,
  });
  const title = t("every.requests");
  const booking = had.appointments === "book" ? t("every.books") : t("every.appointments");
  return (
    <>
      <SettingRow title={title} help={<About what={title}>{t("every.requests.help")}</About>}>
        <Switch
          size="sm"
          aria-label={title}
          checked={on.requests === true}
          onCheckedChange={(requests) => change({ requests })}
        />
      </SettingRow>
      {had.appointments && (
        <>
          <SettingRow
            title={booking}
            help={
              <About what={booking}>
                {t(had.appointments === "book" ? "every.books.help" : "every.appointments.help")}
              </About>
            }
          >
            <Switch
              size="sm"
              aria-label={booking}
              checked={(on.appointments ?? "off") !== "off"}
              onCheckedChange={(yes) => change({ appointments: yes ? had.appointments : "off" })}
            />
          </SettingRow>
          {on.appointments === "book" && <Booking draft={draft} set={set} />}
        </>
      )}
      {had.notes && (
        <SettingRow title={t("every.notes")} help={<About what={t("every.notes")}>{t("every.notes.help")}</About>}>
          <Switch
            size="sm"
            aria-label={t("every.notes")}
            checked={on.notes === true}
            onCheckedChange={(notes) => change({ notes })}
          />
        </SettingRow>
      )}
    </>
  );
}

/** How long each appointment is, and what is missing for them to reach the calendar. */
function Booking({ draft, set }: Pick<PaneProps, "draft" | "set">) {
  const t = useT();
  const calendar = useCalendarConnected();
  const missing =
    calendar === false && !draft.hours
      ? "every.books.needBoth"
      : calendar === false
        ? "every.books.needCalendar"
        : !draft.hours
          ? "every.books.needHours"
          : undefined;
  return (
    <>
      {missing && <p className="acct__note">{t(missing)}</p>}
      <SettingRow title={t("acct.appointmentMinutes")}>
        <Select
          size="sm"
          label={t("acct.appointmentMinutes")}
          value={String(draft.appointment_minutes ?? 30)}
          onValueChange={(v) => set({ appointment_minutes: MINUTES.find((m) => String(m) === v) ?? 30 })}
          options={MINUTES.map((m) => ({ value: String(m), label: t("acct.minutes", { n: m }) }))}
        />
      </SettingRow>
    </>
  );
}

/** Whether Google Calendar is connected: undefined while it is being asked. */
function useCalendarConnected(): boolean | undefined {
  const [connected, setConnected] = useState<boolean>();
  useEffect(() => {
    let live = true;
    client
      .call("integrations.list", {})
      .then((r) => live && setConnected(r.integrations.some((i) => i.id === "google-calendar" && i.connected)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return connected;
}
