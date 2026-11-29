// What an extension's settings dialog would save: its options, its keys and its notices, kept apart from what is
// saved until the one Save button sends them together.

export type Value = string | number | boolean;

export type NoticeConfig = {
  enabled: boolean;
  thread: string;
  quiet_start: number;
  quiet_end: number;
  time_zone: string;
};

export type NoticeDraft = {
  enabled: boolean;
  thread: string;
  quiet: boolean;
  start: string;
  end: string;
  zone: string;
};

const clock = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;

const minutes = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** The form's view of saved notices; quiet hours start at 22:00–08:00 until the owner picks theirs. */
export function noticeDraft(config: NoticeConfig | null | undefined, zone: string): NoticeDraft {
  const quiet = Boolean(config && config.quiet_start !== config.quiet_end);
  return {
    enabled: config?.enabled ?? false,
    thread: config?.thread ?? "home",
    quiet,
    start: clock(quiet && config ? config.quiet_start : 1320),
    end: clock(quiet && config ? config.quiet_end : 480),
    zone: config?.time_zone ?? zone,
  };
}

export function noticeConfig(d: NoticeDraft): NoticeConfig {
  return {
    enabled: d.enabled,
    thread: d.thread,
    quiet_start: d.quiet ? minutes(d.start) : 0,
    quiet_end: d.quiet ? minutes(d.end) : 0,
    time_zone: d.zone,
  };
}

/** Quiet hours need both ends and a zone; everything else always has a value. */
export const noticeValid = (d: NoticeDraft) => !(d.enabled && d.quiet && (!d.start || !d.end || !d.zone.trim()));

export function noticesChanged(draft: NoticeDraft | undefined, saved: NoticeDraft | undefined): boolean {
  if (!draft || !saved) return false;
  const a = noticeConfig(draft);
  const b = noticeConfig(saved);
  return (Object.keys(a) as (keyof NoticeConfig)[]).some((k) => a[k] !== b[k]);
}

/** A key typed in is written, `null` clears a saved one; an empty field leaves the key as it is. */
export function secretWrites(draft: Record<string, string | null>): [string, string | null][] {
  return Object.entries(draft).filter(([, v]) => v === null || v !== "");
}

/** Options whose typed value differs from what is saved. */
export function settingChanges(settings: { name: string; value?: unknown }[], values: Record<string, Value>) {
  return new Set(settings.filter((s) => values[s.name] !== undefined && values[s.name] !== s.value).map((s) => s.name));
}
