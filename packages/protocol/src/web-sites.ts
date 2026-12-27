// Which sites an account may look at for other people: a site is a domain ("github.com", its subdomains with it) or a
// part of one ("github.com/acme/notes"). See DECISIONS.md#d-353
import type { ChannelSites } from "./domain-accounts.ts";

const bare = (host: string) => host.toLowerCase().replace(/\.$/, "");

/** A site as it is kept, from what someone typed or pasted (a whole address too); undefined when it is not one. */
export function siteOf(typed: string): string | undefined {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return undefined;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    const host = bare(url.hostname).replace(/^www\./, "");
    if (url.username || url.password || url.port || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return undefined;
    const path = pathOf(url);
    return path === undefined ? undefined : `${host}${path}`;
  } catch {
    return undefined;
  }
}

/** A path as sites compare it; undefined when it hides where it goes. */
function pathOf(url: URL): string | undefined {
  try {
    const path = decodeURIComponent(url.pathname).toLowerCase().replaceAll("\\", "/").replace(/\/+/g, "/");
    if (path.split("/").some((part) => part === ".." || part === ".") || path.includes("%")) return undefined;
    return path.replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

function within(site: string, url: URL): boolean | undefined {
  const at = site.indexOf("/");
  const domain = at < 0 ? site : site.slice(0, at);
  const host = bare(url.hostname);
  if (host !== domain && !host.endsWith(`.${domain}`)) return false;
  if (at < 0) return true;
  const path = pathOf(url);
  if (path === undefined) return undefined;
  const parts = path.split("/");
  return site
    .slice(at)
    .split("/")
    .every((part, i) => parts[i] === part);
}

/** Whether these sites let that address be read. What cannot be told apart is left out, on either list. */
export function siteAllowed(sites: ChannelSites | undefined, url: URL): boolean {
  if (sites?.never.some((s) => within(siteOf(s) ?? "", url) !== false)) return false;
  return !sites?.only.length || sites.only.some((s) => within(siteOf(s) ?? "", url) === true);
}
