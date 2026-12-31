// Instagram's stored sign-in: account ID, app secret and verification token, then the access token that lets APX
// publish replies, when the owner added one.
const ACCESS = /^IG[\w-]{20,}$/;

const parts = (raw: string | undefined): string[] => (raw ?? "").trim().split(/\s+/).filter(Boolean);

/** Whether the stored sign-in can publish replies. */
export const canPublish = (raw: string | undefined): boolean => ACCESS.test(parts(raw)[3] ?? "");

/** What is typed later joins what is stored: an access token alone is added, and new keys keep the one there was. */
export function joinedSignIn(stored: string | undefined, typed: string): string {
  const [was, now] = [parts(stored), parts(typed)];
  const only = now.length === 1 ? now[0] : undefined;
  if (only && ACCESS.test(only) && was.length >= 3) return [...was.slice(0, 3), only].join("\n");
  if (now.length === 3 && was[3] && now[0] === was[0]) return [...now, was[3]].join("\n");
  return typed;
}
