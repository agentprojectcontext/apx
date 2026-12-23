// Where the requests made for a remote MCP server may go. Its address is the owner's choice; everything else (the
// authorization server, its endpoints, a redirect) is the server's word, and must not turn into requests to this
// computer or its network.
import net from "node:net";
import { signInAddress } from "@apx/protocol/browser-urls";
import { blockedAddress, egress } from "../tools/web.ts";

/** How far a server is: on this computer, on the owner's network, or outside. */
type Reach = "loopback" | "private" | "public";

const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK.addAddress("::1", "ipv6");
/** The addresses of a home, an office or a tailnet: never link-local (cloud metadata), multicast or this computer. */
const NETWORK = new net.BlockList();
for (const [base, bits] of [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["100.64.0.0", 10],
] as const)
  NETWORK.addSubnet(base, bits, "ipv4");
NETWORK.addSubnet("fc00::", 7, "ipv6");
const within = (list: net.BlockList, ip: string) =>
  net.isIP(ip) !== 0 && list.check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4");

const reachOf = (addresses: readonly string[]): Reach =>
  addresses.some((ip) => !blockedAddress(ip))
    ? "public"
    : addresses.every((ip) => within(LOOPBACK, ip))
      ? "loopback"
      : "private";

/** Whether a server this far may name `ip` as somewhere else to go. */
const reachable = (ip: string, from: Reach): boolean =>
  !blockedAddress(ip) || (from !== "public" && within(NETWORK, ip)) || (from === "loopback" && within(LOOPBACK, ip));

/** Same scheme, host and port; or its https form, both on the default ports (the redirect the MCP client follows). */
function sameServer(server: URL, url: URL): boolean {
  if (server.origin === url.origin) return true;
  return (
    server.protocol === "http:" &&
    url.protocol === "https:" &&
    server.hostname === url.hostname &&
    !server.port &&
    !url.port
  );
}

/** A sign-in request with no stop of its own: discovery, registration, tokens. */
const REQUEST_MS = 30_000;

/**
 * `fetch` for one server's requests and its sign-in. `headers` (the owner's, credentials included) go only to the
 * server itself. The addresses checked are the ones connected to, and a redirect is returned, never followed.
 */
export function serverFetch(serverUrl: string, headers: Record<string, string> = {}): typeof fetch {
  const server = new URL(serverUrl);
  // The farthest it was ever seen: a name that answers from outside once is not of this network, whatever it says next.
  let reach: Reach | undefined;
  const resolve = async (url: URL) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host)) return [host];
    const addresses = await egress.resolve(host).catch((cause: unknown) => {
      throw new TypeError("fetch failed", { cause });
    });
    if (!addresses.length) throw new TypeError("fetch failed", { cause: new Error("no address for that name") });
    return addresses;
  };
  const own = async (url: URL) => {
    const addresses = await resolve(url);
    if (reach !== "public") reach = reachOf(addresses);
    const usable = reach === "public" ? addresses.filter((ip) => !blockedAddress(ip)) : addresses;
    if (!usable.length) throw new Error("The server's name now points to a private address: check it and try again");
    return usable;
  };
  const elsewhere = async (url: URL) => {
    if (reach === undefined) await own(server);
    const from = reach ?? "public";
    const refused = () => new Error("The server sends its sign-in to an address that is not a public https one");
    if (url.protocol !== "https:" && !(from === "loopback" && signInAddress(url))) throw refused();
    const addresses = await resolve(url);
    if (addresses.some((ip) => !reachable(ip, from))) throw refused();
    return addresses;
  };
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const mine = sameServer(server, url);
    const addresses = await (mine ? own(url) : elsewhere(url));
    const all = new Headers(mine ? headers : undefined);
    new Headers(init?.headers).forEach((value, name) => {
      all.set(name, value);
    });
    return egress.fetch(url, addresses, {
      ...init,
      headers: all,
      // The MCP client stops its own requests; the sign-in ones carry no signal.
      signal: init?.signal ?? AbortSignal.timeout(REQUEST_MS),
    });
  };
}
