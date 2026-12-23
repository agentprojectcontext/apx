import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import type { CoreConfig } from "../config.ts";
import { waitFor } from "../testkit/platform.ts";
import { type LanDeps, lanHost, permitLan, serveLan } from "./lan.ts";
import { testCertificate } from "./lan-cert.test-support.ts";

const host = "core.example.ts.net";
const config = { token: "test", host: "127.0.0.1", publicUrl: `https://${host}`, lanInterface: "eth0" };
test("only explicit local TLS on an authenticated loopback core", () => {
  assert.equal(lanHost(config), host);
  for (const change of [
    { token: undefined },
    { host: "0.0.0.0" },
    { lanInterface: undefined },
    { publicUrl: "https://other.example" },
  ])
    assert.equal(lanHost({ ...config, ...change }), undefined);
});
test("only paired RPC and socket, never panel, revoked devices or cross-origin", () => {
  const key = `apxd_${"a".repeat(43)}`;
  const check = (k: string) => k === key;
  const req = { headers: { host, authorization: `Bearer ${key}` }, method: "POST", url: "/rpc/system.ping" };
  assert.ok(permitLan(req, host, false, check));
  assert.ok(permitLan({ headers: { host }, method: "GET", url: `/ws?token=${key}` }, host, true, check));
  assert.ok(!permitLan(req, host, false, () => false));
  assert.ok(!permitLan({ ...req, headers: { ...req.headers, origin: "https://other.example" } }, host, false, check));
  for (const url of ["/", "/health", "/rpc/../", "/ws"]) assert.ok(!permitLan({ ...req, url }, host, false, check));
});

/** A computer whose network the test moves, with a clock that advances only by `look`. */
function computer(network: string | undefined = "192.168.1.0/24") {
  let cidr: string | undefined = "192.168.1.23/24";
  let now = 0;
  let certificates = 0;
  let certified = true;
  let warnings = 0;
  let tick = () => {};
  const listeners: string[] = [];
  let lose = () => {};
  const deps: LanDeps = {
    interfaces: () =>
      cidr
        ? {
            eth0: [{ address: cidr.split("/")[0] ?? "", cidr, internal: false, family: "IPv4", netmask: "", mac: "" }],
          }
        : {},
    async certificate() {
      certificates++;
      if (!certified) throw new Error("no certificate");
      return testCertificate(host);
    },
    async listen(address, _o, lost) {
      listeners.push(address);
      lose = lost;
      return { address, close: () => void listeners.splice(listeners.indexOf(address), 1) };
    },
    now: () => now,
    every(ms, fn) {
      tick = () => {
        now += ms;
        fn();
      };
      return () => {
        tick = () => {};
      };
    },
  };
  const lan = serveLan(
    { ...config, ...(network && { lanNetwork: network }) } as CoreConfig,
    http.createServer(),
    () => true,
    () => warnings++,
    deps,
  );
  /** Everything a look starts has settled: nothing in it waits on time. */
  const settled = () => new Promise<void>((r) => setImmediate(() => setImmediate(r)));
  return {
    lan,
    listeners,
    settled,
    async look(times = 1) {
      for (let i = 0; i < times; i++) {
        tick();
        await settled();
      }
    },
    move: (to: string | undefined) => {
      cidr = to;
    },
    lose: () => {
      listeners.length = 0;
      lose();
    },
    certify: (on: boolean) => {
      certified = on;
    },
    certificates: () => certificates,
    warnings: () => warnings,
  };
}

test("the core listens on the trusted network only, and closes when the computer is carried to another", async () => {
  const c = computer();
  await waitFor(() => c.lan.address() === "192.168.1.23", "the listener on the trusted network");
  // The same interface on another Wi-Fi.
  c.move("192.168.50.7/24");
  await c.look(3);
  assert.equal(c.lan.address(), undefined);
  assert.deepEqual(c.listeners, []);
  assert.equal(c.warnings(), 1, "said once");
  // Home again, with another address.
  c.move("192.168.1.99/24");
  await c.look();
  assert.equal(c.lan.address(), "192.168.1.99");
  assert.deepEqual(c.listeners, ["192.168.1.99"]);
  c.move("192.168.1.30/24");
  await c.look();
  assert.deepEqual(c.listeners, ["192.168.1.30"], "moved with the address");
  c.lose();
  assert.equal(c.lan.address(), undefined);
  await c.look();
  assert.deepEqual(c.listeners, ["192.168.1.30"], "a listener that stopped starts again");
  c.lan.close();
  assert.deepEqual(c.listeners, []);
});

test("a core that starts on another network, or with none kept, does not listen", async () => {
  for (const network of ["192.168.50.0/24", undefined]) {
    const c = computer(network ?? "");
    await c.settled();
    await c.look(3);
    assert.equal(c.lan.address(), undefined);
    assert.deepEqual(c.listeners, []);
    assert.equal(c.certificates(), 0);
    c.lan.close();
  }
});

test("a certificate that cannot be had is asked for again later, and one in use is renewed each day", async () => {
  const c = computer();
  c.certify(false);
  await waitFor(() => c.certificates() === 1, "the first request");
  c.certify(true);
  await c.look(2);
  assert.equal(c.certificates(), 1, "not on every look");
  await c.look(20);
  await waitFor(() => c.lan.address() !== undefined, "the listener");
  const first = c.certificates();
  await c.look(100);
  assert.equal(c.certificates(), first, "kept while it is new");
  await c.look(2880);
  assert.equal(c.certificates(), first + 1);
  c.lan.close();
});
