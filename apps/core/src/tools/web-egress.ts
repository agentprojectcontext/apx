// One GET that can only reach the addresses it was given: the name is not resolved again when the connection opens,
// so the address that was checked is the one connected to.
import type { IncomingMessage } from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

// Not an ES import of node:http: that loads fetch's client. See HISTORY.md#esm-node-http.
const http = process.getBuiltinModule("node:http");

export type PinnedPage = { status: number; location: string | undefined; type: string; bytes: Buffer };

/** One spelling per address, so a socket's peer compares with what was checked. */
const canon = (ip: string): string => {
  const v = ip.toLowerCase().replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, "$1");
  return net.isIPv6(v) ? new URL(`http://[${v}]`).hostname : v;
};

const decoded = (res: IncomingMessage): NodeJS.ReadableStream => {
  const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
  if (encoding === "gzip" || encoding === "x-gzip") return res.pipe(zlib.createGunzip());
  if (encoding === "deflate") return res.pipe(zlib.createInflate());
  if (encoding === "br") return res.pipe(zlib.createBrotliDecompress());
  return res;
};

/**
 * GETs `url` connecting only to `addresses` (already checked by the caller), whatever its name resolves to by then.
 * A redirect's body is not read; any other body is cut at `maxBytes`.
 */
export function pinnedGet(
  url: URL,
  addresses: readonly string[],
  headers: Record<string, string>,
  signal: AbortSignal,
  maxBytes: number,
): Promise<PinnedPage> {
  const allowed = new Set(addresses.map(canon));
  const lookup: net.LookupFunction = (_host, options, done) => {
    const list = addresses.map((address) => ({ address, family: net.isIPv6(address) ? 6 : 4 }));
    const first = list[0];
    if (!first) done(new Error("that address is not public"), "", 4);
    else if (options.all) done(null, list);
    else done(null, first.address, first.family);
  };
  return new Promise<PinnedPage>((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).request(
      url,
      // Its own connection: a kept one could belong to an earlier answer for the same name.
      { method: "GET", agent: false, lookup, signal, headers: { ...headers, "accept-encoding": "gzip, deflate, br" } },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        const type = String(res.headers["content-type"] ?? "");
        if (status >= 300 && status < 400 && location) {
          res.destroy();
          resolve({ status, location, type, bytes: Buffer.alloc(0) });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const body = decoded(res);
        const end = () => resolve({ status, location: undefined, type, bytes: Buffer.concat(chunks) });
        body.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size >= maxBytes) {
            res.destroy();
            end();
          }
        });
        body.on("end", end);
        // A body cut short or badly packed still reads as what arrived.
        body.on("error", end);
        res.on("error", end);
      },
    );
    // The peer is checked too: nothing is sent to an address that was not the one authorized.
    req.on("socket", (socket) => {
      const check = () => {
        if (!allowed.has(canon(socket.remoteAddress ?? ""))) req.destroy(new Error("that address is not public"));
      };
      if (socket.connecting) socket.once("connect", check);
      else check();
    });
    req.on("error", reject);
    req.end();
  });
}
