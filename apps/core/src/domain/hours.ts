// Weekly hours in the owner's time zone: when a channel answers its contacts. See DECISIONS.md#d-136
import type { ChannelHours } from "@apx/protocol";

/** "HH:MM" as minutes since midnight. */
export const minutesOf = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The weekday (0 = Sunday) and minutes since midnight of `at` on the clocks of `timeZone` (none: this machine's). */
export function localTime(at: Date, timeZone?: string): { day: number; minutes: number } {
  return readLocal(clockIn(timeZone), at);
}

function clockIn(timeZone?: string) {
  return new Intl.DateTimeFormat("en-US", {
    ...(timeZone ? { timeZone } : {}),
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function readLocal(clock: Intl.DateTimeFormat, at: Date) {
  const parts = clock.formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { day: WEEKDAYS.indexOf(part("weekday")), minutes: Number(part("hour")) * 60 + Number(part("minute")) };
}

/** Midnight of `at`'s day on the clocks of `timeZone` (none: this machine's). */
export function dayStart(at: Date, timeZone?: string): Date {
  return new Date(at.getTime() - localTime(at, timeZone).minutes * 60_000 - (at.getTime() % 60_000));
}

/**
 * Whether `at` falls in the hours. Hours past midnight belong to the day they start on: Friday 20:00–02:00 covers the
 * first two hours of Saturday, not of Friday.
 */
export function withinHours(hours: ChannelHours, at: Date, timeZone?: string): boolean {
  return isOpen(hours, localTime(at, timeZone));
}

function isOpen(hours: ChannelHours, { day, minutes }: ReturnType<typeof localTime>): boolean {
  const from = minutesOf(hours.from);
  const to = minutesOf(hours.to);
  const opens = (d: number) => hours.days.includes(d);
  if (from === to) return opens(day);
  if (from < to) return opens(day) && minutes >= from && minutes < to;
  return (opens(day) && minutes >= from) || (opens((day + 6) % 7) && minutes < to);
}

/** Scan real clock minutes so skipped and repeated local times follow the live rule. */
export function nextOpening(hours: ChannelHours, at: Date, timeZone?: string): Date | undefined {
  const clock = clockIn(timeZone);
  if (isOpen(hours, readLocal(clock, at))) return undefined;
  const start = Math.floor(at.getTime() / 60_000);
  for (let minute = start + 1; minute <= start + 8 * 24 * 60; minute++) {
    const time = new Date(minute * 60_000);
    if (isOpen(hours, readLocal(clock, time))) return time;
  }
  return undefined;
}
