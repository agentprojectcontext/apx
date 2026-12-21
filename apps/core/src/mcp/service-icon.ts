// The mark of the service a server belongs to, for the page that says it is connected: the icon its own site serves,
// fetched here (the panel loads nothing from outside) and handed over as a small data: URL.

const PATHS = ["/apple-touch-icon.png", "/favicon.svg", "/favicon.png", "/favicon.ico"];
const MAX_BYTES = 64 * 1024;
const TYPES = /^image\/(png|svg\+xml|x-icon|vnd\.microsoft\.icon|jpeg|webp|gif)$/;

async function one(url: URL, f: typeof fetch): Promise<string | undefined> {
  const res = await f(url, { redirect: "follow", signal: AbortSignal.timeout(3_000) });
  const type = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!res.ok || !TYPES.test(type)) {
    await res.body?.cancel();
    return undefined;
  }
  const body = Buffer.from(await res.arrayBuffer());
  if (!body.length || body.length > MAX_BYTES) return undefined;
  return `data:${type};base64,${body.toString("base64")}`;
}

/** The first icon the server's site has, in order of how well it shows at tile size; undefined when none. */
export async function serviceIcon(serverUrl: string, f: typeof fetch = fetch): Promise<string | undefined> {
  const origin = new URL(serverUrl).origin;
  const found = await Promise.all(PATHS.map((p) => one(new URL(p, origin), f).catch(() => undefined)));
  return found.find(Boolean);
}
