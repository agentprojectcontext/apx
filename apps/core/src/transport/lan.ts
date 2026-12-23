import { execFile } from "node:child_process";
import type { IncomingMessage, Server } from "node:http";
import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { createSecureContext, type SecureContext } from "node:tls";
import { promisify } from "node:util";
import { networkOf } from "@apx/protocol";
import { findTailscale } from "../access.ts";
import type { CoreConfig } from "../config.ts";
import { lanServer } from "./lan-server.ts";

const PORT = 17443;
/** How often the computer's own network is looked at: it can be carried to another one while the core runs. */
const LOOK_MS = 30_000;
const RENEW_MS = 86_400_000;
/** A certificate that could not be had is not asked for on every look. */
const RETRY_MS = 10 * 60_000;

export function lanHost(config: Pick<CoreConfig, "token" | "publicUrl" | "lanInterface" | "host">) {
  if (!config.token || !config.lanInterface || config.host !== "127.0.0.1") return;
  return /^https:\/\/([a-z0-9-]+\.[a-z0-9-]+\.ts\.net)$/.exec(config.publicUrl ?? "")?.[1];
}
export function permitLan(
  req: Pick<IncomingMessage, "headers" | "method" | "url">,
  host: string,
  upgrade: boolean,
  device: (key: string) => boolean,
) {
  if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `https://${host}`)) return false;
  const key =
    upgrade && req.method === "GET"
      ? /^\/ws\?token=(apxd_[\w-]{43})$/.exec(req.url ?? "")?.[1]
      : !upgrade && req.method === "POST" && /^\/rpc\/[\w.]+$/.test(req.url ?? "")
        ? /^Bearer (apxd_[\w-]{43})$/.exec(req.headers.authorization ?? "")?.[1]
        : undefined;
  return !!key && device(key);
}

type Bound = { address: string; close: () => void };
export type LanDeps = {
  interfaces: typeof networkInterfaces;
  /** The certificate and its key for `host`, as one PEM. */
  certificate: (host: string, signal: AbortSignal) => Promise<string>;
  /** Listens on `address` for peers `near` accepts; `lost` is called when it stops by itself. */
  listen: (address: string, o: ListenOptions, lost: () => void) => Promise<Bound>;
  now: () => number;
  /** Calls back every `ms` until the returned function is called. */
  every: (ms: number, fn: () => void) => () => void;
};
type ListenOptions = Parameters<typeof lanServer>[0];

const real: LanDeps = {
  interfaces: networkInterfaces,
  async certificate(host, signal) {
    const bin = findTailscale();
    if (!bin) throw new Error("Tailscale is not installed");
    const args = ["cert", "--cert-file", "-", "--key-file", "-", host];
    const env = { ...process.env, TAILSCALE_BE_CLI: "1" };
    return (await promisify(execFile)(bin, args, { timeout: 15000, env, signal })).stdout;
  },
  listen: (address, o, lost) =>
    new Promise((resolve, reject) => {
      const tls = lanServer(o);
      const close = () => {
        tls.close();
        tls.closeAllConnections();
      };
      tls.once("error", reject);
      tls.listen(PORT, address, () => {
        tls.off("error", reject);
        tls.on("error", () => {
          close();
          lost();
        });
        resolve({ address, close });
      });
    }),
  now: Date.now,
  every(ms, fn) {
    const t = setInterval(fn, ms);
    t.unref();
    return () => clearInterval(t);
  },
};

/** The peers of `network` (`192.168.1.0/24`), IPv4 only. */
function peersOf(network: string): (peer: string | undefined) => boolean {
  const [base = "", bits] = network.split("/");
  const list = new BlockList();
  list.addSubnet(base, Number(bits));
  return (peer) => peer !== undefined && isIPv4(peer) && list.check(peer);
}

/**
 * Listens for paired phones on the network the owner trusted, and only there: an interface keeps its name on any
 * Wi-Fi, so what is compared is the network it is on, now and while the core runs.
 */
export function serveLan(
  config: CoreConfig,
  server: Server,
  device: (key: string) => boolean,
  warn: () => void,
  deps: LanDeps = real,
) {
  const host = lanHost(config);
  const network = config.lanNetwork;
  const pending = new AbortController();
  let bound: Bound | undefined;
  let context: SecureContext | undefined;
  let askedAt = Number.NEGATIVE_INFINITY;
  let looking = false;
  let closed = false;
  let warned = false;

  const drop = () => {
    bound?.close();
    bound = undefined;
  };
  /** This computer's address on the trusted network, while it is on it. */
  const addressNow = () =>
    deps.interfaces()[config.lanInterface ?? ""]?.find((n) => !n.internal && n.cidr && networkOf(n.cidr) === network)
      ?.address;

  async function certify(name: string) {
    const age = deps.now() - askedAt;
    if (age < (context ? RENEW_MS : RETRY_MS)) return;
    askedAt = deps.now();
    try {
      const pem = await deps.certificate(name, pending.signal);
      context = createSecureContext({ key: pem, cert: pem, minVersion: "TLSv1.2" });
    } catch (err) {
      // The one in use still serves; only a first one is missed.
      if (!context) throw err;
      warn();
    }
  }

  async function look() {
    if (closed || looking || !host || !config.lanInterface) return;
    looking = true;
    try {
      const address = network ? addressNow() : undefined;
      if (bound && bound.address !== address) drop();
      if (!address || !network) throw new Error("not on the trusted network");
      await certify(host);
      if (closed || bound || !context) return;
      const near = peersOf(network);
      const next = await deps.listen(
        address,
        {
          host,
          context: () => context as SecureContext,
          near,
          permitted: (req, upgrade) => near(req.socket.remoteAddress) && permitLan(req, host, upgrade, device),
          core: server,
        },
        () => {
          bound = undefined;
          if (!closed) warn();
        },
      );
      if (closed) next.close();
      else bound = next;
      warned = false;
    } catch {
      // Said once, not on every look: away from that network this is how it stays.
      if (!closed && !warned) warn();
      warned = true;
    } finally {
      looking = false;
    }
  }

  void look();
  const stop = host ? deps.every(LOOK_MS, () => void look()) : undefined;
  return {
    address: () => bound?.address,
    close() {
      closed = true;
      pending.abort();
      stop?.();
      drop();
    },
  };
}
