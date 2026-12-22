import assert from "node:assert/strict";
import { test } from "node:test";
import { bridgeArgs } from "./bridge.ts";

const args = ["-y", "mcp-remote@0.17.1", "https://admin-mcp.tiendanube.com/"];
const tienda = { extension_id: "tiendanube", name: "tiendanube-service", command: "npx", args };

for (const [host, loopback] of [
  ["127.0.0.1", "127.0.0.1"],
  ["localhost", "localhost"],
  ["0.0.0.0", "127.0.0.1"],
  ["::", "[::1]"],
  ["::1", "[::1]"],
] as const) {
  test(`the official Tiendanube bridge returns to the local panel when bound to ${host}`, () => {
    const launch = bridgeArgs(tienda, true, { host, port: 19472 });
    assert.deepEqual(launch, [...args, "--auth-success-url", `http://${loopback}:19472/oauth/tiendanube`]);
    assert.deepEqual(tienda.args, ["-y", "mcp-remote@0.17.1", "https://admin-mcp.tiendanube.com/"]);
  });
}

test("headless cores, other servers and unverified definitions keep their own launch arguments", () => {
  const panel = { host: "127.0.0.1", port: 19472 };
  assert.equal(bridgeArgs(tienda, true), args);
  assert.equal(bridgeArgs(tienda, true, { ...panel, host: "192.0.2.5" }), args);
  assert.equal(bridgeArgs(tienda, false, panel), args);
  assert.equal(bridgeArgs({ ...tienda, extension_id: undefined }, true, panel), args);
  assert.equal(bridgeArgs({ ...tienda, name: "tiendanube-other" }, true, panel), args);
  const other = ["-y", "mcp-remote@0.17.1", "https://mcp.example.com/"];
  assert.equal(bridgeArgs({ ...tienda, args: other }, true, panel), other);
  const unverified = ["-y", "mcp-remote@0.17.2", "https://admin-mcp.tiendanube.com/"];
  assert.equal(bridgeArgs({ ...tienda, args: unverified }, true, panel), unverified);
  const customized = [...args, "--auth-success-url", "https://example.com/"];
  assert.equal(bridgeArgs({ ...tienda, args: customized }, true, panel), customized);
});
