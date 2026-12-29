/** What's new, newest first: stable feature keys with the first release that carries them. */
export const WELCOME_SLIDES = [
  { key: "hats", since: "2.21.0" },
  { key: "tasks", since: "2.21.0" },
  { key: "channels-reach", since: "2.21.0" },
  { key: "new-look", since: "2.21.0" },
  { key: "phone-app", since: "2.21.0" },
] as const;

export type WelcomeSlide = (typeof WELCOME_SLIDES)[number];
export type SlideKey = WelcomeSlide["key"];

/** Every slide's key: what a device that has seen them all keeps (the e2e kits start from it). */
export const ALL_SLIDES: readonly string[] = WELCOME_SLIDES.map((s) => s.key);

/** A slide is news for this many minor releases: one from 2.21.x stops showing at 2.23.0. */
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
