// The mark of the service a server belongs to, for the page that says it is connected: the icon its own site serves,
// fetched here (the panel loads nothing from outside) and handed over as a small data: URL.

const PATHS = ["/apple-touch-icon.png", "/favicon.svg", "/favicon.png", "/favicon.ico"];
const MAX_BYTES = 64 * 1024;
/** An SVG is safe only because the panel draws it in an `<img>`, where it runs nothing. */
const TYPES = /^image\/(png|svg\+xml|x-icon|vnd\.microsoft\.icon|jpeg|webp|gif)$/;

const MAX_REDIRECTS = 3;

/** A response's body, or undefined once it passes `max`: the rest is not read. */
async function capped(res: Response, max: number): Promise<Buffer | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (Number(res.headers.get("content-length") ?? 0) > max) size = max + 1;
  else
    for await (const chunk of res.body ?? []) {
      chunks.push(chunk);
      size += chunk.length;
      if (size > max) break;
    }
  if (size <= max) return Buffer.concat(chunks);
  await res.body?.cancel().catch(() => {});
  return undefined;
}

/** Follows redirects only inside the site it asked. */
async function get(url: URL, f: typeof fetch, signal: AbortSignal): Promise<Response | undefined> {
  let at = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await f(at, { redirect: "manual", signal });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) return res;
    await res.body?.cancel();
    at = new URL(location, at);
    if (at.origin !== url.origin) return undefined;
  }
  return undefined;
}

async function one(url: URL, f: typeof fetch): Promise<string | undefined> {
  const res = await get(url, f, AbortSignal.timeout(3_000));
  if (!res) return undefined;
  const type = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!res.ok || !TYPES.test(type)) {
    await res.body?.cancel();
    return undefined;
  }
  const body = await capped(res, MAX_BYTES);
  if (!body?.length) return undefined;
  return `data:${type};base64,${body.toString("base64")}`;
}

/** The first icon the server's site has, in order of how well it shows at tile size; undefined when none. */
export async function serviceIcon(serverUrl: string, f: typeof fetch): Promise<string | undefined> {
  const origin = new URL(serverUrl).origin;
  const found = await Promise.all(PATHS.map((p) => one(new URL(p, origin), f).catch(() => undefined)));
  return found.find(Boolean);
}
