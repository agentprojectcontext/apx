// The local TLS server as a peer meets it: no handshake for another network, a certificate only for the name that
// knows it, and a bound on how many sockets one peer can hold and for how long.
import assert from "node:assert/strict";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { test } from "node:test";
import tls from "node:tls";
import { waitFor } from "../testkit/platform.ts";
import { testCertificate } from "./lan-cert.test-support.ts";
import { lanServer } from "./lan-server.ts";

const host = "core.example.ts.net";
const pem = testCertificate(host);

async function listening(change: { near?: () => boolean; permitted?: boolean } = {}) {
  const core = http.createServer((_req, res) => res.end("core"));
  const server = lanServer({
    host,
    context: () => tls.createSecureContext({ key: pem, cert: pem }),
    near: change.near ?? (() => true),
    permitted: () => change.permitted ?? true,
    core,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    server,
    port,
    /** The certificate shown to a peer asking for `servername`, or the reason there was none. */
    handshake: (servername?: string) =>
      new Promise<string>((resolve) => {
        const s = tls.connect({
          port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          ...(servername && { servername }),
        });
        s.once("secureConnect", () => {
          resolve(String(s.getPeerCertificate().subject?.CN));
          s.destroy();
        });
        s.once("error", (err) => resolve(`refused: ${err.message}`));
      }),
    ask: () =>
      new Promise<string>((resolve) => {
        const s = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false, servername: host }, () =>
          s.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`),
        );
        let text = "";
        s.on("data", (c) => {
          text += c;
        });
        s.on("error", () => resolve("refused"));
        s.on("close", () => resolve(text || "refused"));
      }),
    async [Symbol.asyncDispose]() {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

test("a paired phone's request goes on to the core, another's is refused", async () => {
  await using ok = await listening();
  assert.match(await ok.ask(), /^HTTP\/1\.1 200 [\s\S]*core/);
  await using no = await listening({ permitted: false });
  assert.match(await no.ask(), /^HTTP\/1\.1 403 /);
});

test("a peer from another network is dropped before the handshake", async () => {
  await using far = await listening({ near: () => false });
  let secured = 0;
  far.server.on("secureConnection", () => secured++);
  assert.match(await far.handshake(host), /^refused/);
  assert.equal(secured, 0);
});

test("the certificate is shown only to who asks for this core by its name", async () => {
  await using s = await listening();
  assert.equal(await s.handshake(host), host);
  assert.match(await s.handshake("other.example.ts.net"), /^refused/);
  assert.match(await s.handshake(), /^refused/);
});

test("sockets one peer opens and leaves are bounded in number and in time", async () => {
  await using s = await listening();
  assert.ok(s.server.headersTimeout <= 10_000 && s.server.requestTimeout <= 120_000);
  const open = Array.from({ length: 100 }, () => net.connect(s.port, "127.0.0.1").on("error", () => {}));
  try {
    await waitFor(() => open.filter((c) => c.closed).length === 36, "the sockets past the limit to be dropped");
    assert.equal(await new Promise<number>((r) => s.server.getConnections((_e, n) => r(n))), 64);
  } finally {
    for (const c of open) c.destroy();
  }
});
