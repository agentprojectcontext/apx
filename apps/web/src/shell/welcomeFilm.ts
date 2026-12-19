/** What's new, newest first: stable feature keys with the first release that carries them. */
export const WELCOME_SLIDES = [
  { key: "gemini-helium", since: "2.20.4" },
  { key: "gpt-6-3-astra", since: "2.20.0" },
  { key: "phone-calls", since: "2.18.1" },
  { key: "errands-on-the-way", since: "2.18.1" },
  { key: "wake-by-voice", since: "2.18.1" },
  { key: "free-agents", since: "2.17.0" },
  { key: "workflows", since: "2.17.0" },
  { key: "engine-sessions", since: "2.17.0" },
  { key: "agent-folder", since: "2.17.0" },
  { key: "marketplace", since: "2.16.0" },
  { key: "contact-booking", since: "2.16.0" },
  { key: "apx-account", since: "2.16.0" },
  { key: "public-link", since: "2.16.0" },
  { key: "voice", since: "2.15.0" },
  { key: "calls", since: "2.15.0" },
  { key: "call-work", since: "2.15.0" },
  { key: "call-chats", since: "2.15.0" },
  { key: "groups", since: "2.15.0" },
  { key: "group-answers", since: "2.15.0" },
  { key: "group-card", since: "2.15.0" },
  { key: "sidebar", since: "2.14.0" },
  { key: "projects", since: "2.14.0" },
  { key: "routines", since: "2.14.0" },
  { key: "inbox", since: "2.14.0" },
  { key: "channels", since: "2.14.0" },
  { key: "signin", since: "2.14.0" },
  { key: "apps", since: "2.14.0" },
  { key: "flows", since: "2.14.0" },
  { key: "gauges", since: "2.14.0" },
  { key: "review", since: "2.14.0" },
] as const;

export type WelcomeSlide = (typeof WELCOME_SLIDES)[number];
export type SlideKey = WelcomeSlide["key"];

/** Every slide's key: what a device that has seen them all keeps (the e2e kits start from it). */
export const ALL_SLIDES: readonly string[] = WELCOME_SLIDES.map((s) => s.key);

/** A slide is news for this many minor releases: one from 2.14.x stops showing at 2.16.0. */
const MINORS_KEPT = 2;

/**
 * A release only shows shipped, unseen slides still new in its minor. Development builds also preview unshipped slides.
 */
export function slidesToShow(version: string, seen: readonly string[]): WelcomeSlide[] {
  const now = releaseParts(version);
  const preview = version.includes("-dev.");
  return WELCOME_SLIDES.filter((s) => {
    if (seen.includes(s.key)) return false;
    const since = releaseParts(s.since);
    if (!now || !since) return true;
    const age = now[0] - since[0] || now[1] - since[1] || now[2] - since[2];
    if (age < 0) return preview;
    return now[0] === since[0] && now[1] - since[1] < MINORS_KEPT;
  });
}

function releaseParts(v: string): [number, number, number] | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  if (!m || v.startsWith("0.0.0")) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * What a device that closed the single-id welcome had seen. Goes with the 2.14.0 slides when they expire (2.16.0).
 * See HISTORY.md#welcome-slides-seen.
 */
export function seenBefore(film: unknown): string[] {
  return film === "whats-new-2.14.3" ? WELCOME_SLIDES.filter((s) => s.since === "2.14.0").map((s) => s.key) : [];
}
