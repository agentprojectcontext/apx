// Requests that can only reach the addresses they were given: the name is not resolved again when the connection
// opens, so the address that was checked is the one connected to.
import type { ClientRequest, IncomingMessage, RequestOptions } from "node:http";
import https from "node:https";
import net from "node:net";
import { pipeline, Readable } from "node:stream";
import zlib from "node:zlib";

// Not an ES import of node:http: that loads fetch's client. See HISTORY.md#esm-node-http.
const http = process.getBuiltinModule("node:http");

export type PinnedPage = { status: number; location: string | undefined; type: string; bytes: Buffer };

/** One spelling per address, so a socket's peer compares with what was checked. */
const canon = (ip: string): string => {
  const v = ip.toLowerCase().replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, "$1");
  return net.isIPv6(v) ? new URL(`http://[${v}]`).hostname : v;
};

/** What unpacks a response's body as it arrives; undefined when it came plain. */
const unpacker = (res: IncomingMessage) => {
  const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
  const flush = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH };
  if (encoding === "gzip" || encoding === "x-gzip") return zlib.createGunzip(flush);
  if (encoding === "deflate") return zlib.createInflate(flush);
  if (encoding === "br") return zlib.createBrotliDecompress();
  return undefined;
};

/** A request to `url` that connects only to `addresses`, whatever its name resolves to by then. */
function pinnedRequest(
  url: URL,
  addresses: readonly string[],
  options: RequestOptions,
  onResponse: (res: IncomingMessage) => void,
): ClientRequest {
  const allowed = new Set(addresses.map(canon));
  const lookup: net.LookupFunction = (_host, options, done) => {
    const list = addresses.map((address) => ({ address, family: net.isIPv6(address) ? 6 : 4 }));
    const first = list[0];
    if (!first) done(new NotPublicError(), "", 4);
    else if (options.all) done(null, list);
    else done(null, first.address, first.family);
  };
  // Its own connection: a kept one could belong to an earlier answer for the same name.
  const req = (url.protocol === "https:" ? https : http).request(url, { ...options, agent: false, lookup }, onResponse);
  // The peer is checked too: nothing is sent to an address that was not the one authorized.
  req.on("socket", (socket) => {
    const check = () => {
      if (!allowed.has(canon(socket.remoteAddress ?? ""))) req.destroy(new NotPublicError());
    };
    if (socket.connecting) socket.once("connect", check);
    else check();
  });
  return req;
}

/** The address a request would reach is not one it may. */
export class NotPublicError extends Error {
  constructor() {
    super("that address is not public");
    this.name = "NotPublicError";
  }
}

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
  return new Promise<PinnedPage>((resolve, reject) => {
    const req = pinnedRequest(
      url,
      addresses,
      { method: "GET", signal, headers: { ...headers, "accept-encoding": "gzip, deflate, br" } },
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
        const unpack = unpacker(res);
        const body = unpack ? res.pipe(unpack) : res;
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
    req.on("error", reject);
    req.end();
  });
}

const NO_BODY = new Set([204, 205, 304]);

/** `fetch` connecting only to `addresses` (already checked by the caller). It never follows a redirect. */
export async function pinnedFetch(url: URL, addresses: readonly string[], init: RequestInit = {}): Promise<Response> {
  const asked = new Request(url, init);
  const body = asked.body ? Buffer.from(await asked.arrayBuffer()) : undefined;
  const headers = {
    accept: "*/*",
    "user-agent": "node",
    "accept-encoding": "gzip, deflate, br",
    ...Object.fromEntries(asked.headers),
    ...(body ? { "content-length": String(body.length) } : {}),
  };
  const signal = init.signal ?? undefined;
  signal?.throwIfAborted();
  return new Promise<Response>((resolve, reject) => {
    const req = pinnedRequest(
      url,
      addresses,
      { method: asked.method, headers, ...(signal ? { signal } : {}) },
      (res) => {
        const status = res.statusCode ?? 0;
        const got = new Headers();
        for (let i = 0; i + 1 < res.rawHeaders.length; i += 2)
          got.append(res.rawHeaders[i] as string, res.rawHeaders[i + 1] as string);
        const unpack = unpacker(res);
        if (unpack) {
          got.delete("content-encoding");
          got.delete("content-length");
        }
        const empty = asked.method === "HEAD" || NO_BODY.has(status);
        if (empty) res.resume();
        // The stream's own reader hears a failure; the callback only keeps it from being unhandled.
        const stream = unpack ? pipeline(res, unpack, () => {}) : res;
        try {
          resolve(
            new Response(
              empty ? null : (Readable.toWeb(stream as Readable) as ConstructorParameters<typeof Response>[0]),
              {
                status,
                statusText: res.statusMessage ?? "",
                headers: got,
              },
            ),
          );
        } catch (err) {
          res.destroy();
          reject(err);
        }
      },
    );
    // As fetch says it: a TypeError for the network, the signal's own reason for a stop.
    req.on("error", (err) =>
      reject(
        signal?.aborted
          ? signal.reason
          : err instanceof NotPublicError
            ? err
            : new TypeError("fetch failed", { cause: err }),
      ),
    );
    req.end(body);
  });
}
