import { execFile } from "node:child_process";
import type { IncomingMessage, Server } from "node:http";
import https from "node:https";
import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { promisify } from "node:util";
import { findTailscale } from "../access.ts";
import type { CoreConfig } from "../config.ts";

const privateNet = new BlockList();
for (const [base, bits] of [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const)
  privateNet.addSubnet(base, bits);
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
export function serveLan(config: CoreConfig, server: Server, device: (key: string) => boolean, warn: () => void) {
  const host = lanHost(config);
  let address: string | undefined;
  let listener: https.Server | undefined;
  let closed = false;
  const pending = new AbortController();
  async function start() {
    if (!host || !config.lanInterface) return;
    const bin = findTailscale();
    const nic = networkInterfaces()[config.lanInterface]?.find(
      (n) => !n.internal && isIPv4(n.address) && privateNet.check(n.address),
    );
    if (!bin || !nic?.cidr) throw Error("LAN unavailable");
    const subnet = new BlockList();
    subnet.addSubnet(nic.address, Number(nic.cidr.split("/")[1]));
    const cert = async () =>
      (
        await promisify(execFile)(bin, ["cert", "--cert-file", "-", "--key-file", "-", host], {
          timeout: 15000,
          env: { ...process.env, TAILSCALE_BE_CLI: "1" },
          signal: pending.signal,
        })
      ).stdout;
    const pem = await cert();
    if (closed) return;
    const allowed = (req: IncomingMessage, upgrade: boolean) => {
      const peer = req.socket.remoteAddress;
      return (
        !!peer && isIPv4(peer) && privateNet.check(peer) && subnet.check(peer) && permitLan(req, host, upgrade, device)
      );
    };
    const tls = https.createServer(
      { key: pem, cert: pem, minVersion: "TLSv1.2", handshakeTimeout: 5000 },
      (req, res) => {
        if (!allowed(req, false)) {
          res.writeHead(403, { connection: "close" }).end();
          return;
        }
        server.emit("request", req, res);
      },
    );
    listener = tls;
    tls.on("upgrade", (req, socket, head) => {
      if (!allowed(req, true)) {
        socket.destroy();
        return;
      }
      server.emit("upgrade", req, socket, head);
    });
    tls.on("error", () => {
      address = undefined;
      warn();
    });
    tls.listen(17443, nic.address, () => {
      address = nic.address;
    });
    renewal = setInterval(() => {
      void cert()
        .then((next) => {
          if (!closed) tls.setSecureContext({ key: next, cert: next });
        })
        .catch(() => {
          if (!closed) warn();
        });
    }, 86400000);
    renewal.unref();
  }
  let renewal: NodeJS.Timeout | undefined;
  void start().catch(() => {
    if (!closed) warn();
  });
  return {
    address: () => address,
    close() {
      closed = true;
      pending.abort();
      clearInterval(renewal);
      listener?.close();
      listener?.closeAllConnections();
    },
  };
}
