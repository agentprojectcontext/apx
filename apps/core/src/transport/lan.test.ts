import assert from "node:assert/strict";
import test from "node:test";
import { lanHost, permitLan } from "./lan.ts";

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
