// The TLS server paired phones reach on the local network. Anybody on that network can connect to it, so what they can
// make it do before proving they are a paired device is bounded here: who gets a handshake, how many, and for how long.
import type { IncomingMessage, Server } from "node:http";
import https from "node:https";
import type { Socket } from "node:net";
import type { SecureContext } from "node:tls";

/** Sockets held at once: enough for several phones, far below what the core has to open its own files. */
const MAX_CONNECTIONS = 64;

export type LanServerOptions = {
  /** The only name it answers to. */
  host: string;
  /** The certificate in use now (it is renewed while the server runs). */
  context: () => SecureContext;
  /** Whether an address is on the trusted network. */
  near: (peer: string | undefined) => boolean;
  /** Whether a request comes from a paired device. */
  permitted: (req: IncomingMessage, upgrade: boolean) => boolean;
  /** The core's own server: what is permitted goes on to it. */
  core: Server;
};

export function lanServer(o: LanServerOptions): https.Server {
  const tls = https.createServer(
    {
      minVersion: "TLSv1.2",
      handshakeTimeout: 5000,
      headersTimeout: 10_000,
      requestTimeout: 120_000,
      connectionsCheckingInterval: 5000,
      // With no certificate of its own, a caller that names nothing, or another name, is not told whose core this is.
      SNICallback: (name, done) =>
        name.toLowerCase() === o.host ? done(null, o.context()) : done(new Error("unknown name")),
    },
    (req, res) => {
      if (!o.permitted(req, false)) {
        res.writeHead(403, { connection: "close" }).end();
        return;
      }
      o.core.emit("request", req, res);
    },
  );
  tls.maxConnections = MAX_CONNECTIONS;
  // Another network's address is dropped before the handshake: that work is what it could make the core repeat.
  const handshakes = tls.listeners("connection");
  tls.removeAllListeners("connection");
  tls.on("connection", (socket: Socket) => {
    if (!o.near(socket.remoteAddress)) {
      socket.destroy();
      return;
    }
    for (const begin of handshakes) begin.call(tls, socket);
  });
  tls.on("upgrade", (req, socket, head) => {
    if (!o.permitted(req, true)) {
      socket.destroy();
      return;
    }
    o.core.emit("upgrade", req, socket, head);
  });
  return tls;
}
