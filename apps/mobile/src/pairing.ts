// What the panel's QR carries (apx://pair?c=<code>&u=<url>…), and finding which of the core's addresses this phone
// can reach. Pure: no React Native here, so it runs under node:test.

/** `thread`: the chat to open once paired (the panel's "Open on your phone"). */
export type PairingLink = { code: string; urls: string[]; thread?: string };

export function parsePairingLink(text: string): PairingLink | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "apx:" || url.hostname !== "pair") return undefined;
  const code = url.searchParams.get("c")?.trim() ?? "";
  const urls = url.searchParams.getAll("u").filter((u) => /^https?:\/\/[^\s]+$/.test(u));
  const thread = url.searchParams.get("t")?.trim();
  if (!code) return undefined;
  return thread ? { code, urls, thread } : { code, urls };
}

/** What a tapped notice says it is about; one from an earlier core only names its chat. */
export type NoticeRef = { thread_id?: string; kind?: string; ref?: string };

/** A link that only opens the app, on what a notice is about: `apx://open?t=<thread>&k=<kind>&r=<ref>`. */
export function parseOpenLink(text: string): NoticeRef | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "apx:" || url.hostname !== "open") return undefined;
  return noticeRef({
    thread_id: url.searchParams.get("t"),
    kind: url.searchParams.get("k"),
    ref: url.searchParams.get("r"),
  });
}

/** The same, from what a notification carries. */
export function noticeRef(data: Record<string, unknown>): NoticeRef {
  const said = (["thread_id", "kind", "ref"] as const).flatMap((key) => {
    const value = data[key];
    return typeof value === "string" && value.trim() ? [[key, value.trim()]] : [];
  });
  return Object.fromEntries(said);
}

/** Whether a link comes from the core this phone is already paired with: then it only opens its chat. */
export function fromPairedCore(link: PairingLink, pairedUrl: string): boolean {
  const origin = (u: string) => {
    try {
      return new URL(u).origin;
    } catch {
      return u;
    }
  };
  return link.urls.some((u) => origin(u) === origin(pairedUrl));
}

/** The first address that answers /health, tried in the order the core gave them; none when none answers. */
export async function firstReachable(
  urls: readonly string[],
  probe: (url: string) => Promise<boolean> = health,
): Promise<string | undefined> {
  const tries = urls.map(async (u) => ((await probe(u)) ? u : Promise.reject(new Error("unreachable"))));
  try {
    return await Promise.any(tries);
  } catch {
    return undefined;
  }
}

async function health(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(4000) });
    return res.ok;
  } catch {
    return false;
  }
}
