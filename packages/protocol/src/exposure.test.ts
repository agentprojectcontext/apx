import assert from "node:assert/strict";
import { test } from "node:test";
import { networkOf } from "./exposure.ts";

test("the private network of an address, never a public or a wider one", () => {
  assert.equal(networkOf("192.168.1.23/24"), "192.168.1.0/24");
  assert.equal(networkOf("10.20.30.40/8"), "10.0.0.0/8");
  assert.equal(networkOf("172.31.255.9/20"), "172.31.240.0/20");
  assert.equal(networkOf("192.168.1.200/25"), "192.168.1.128/25");
  assert.equal(networkOf("10.0.0.7/32"), "10.0.0.7/32");
  for (const other of [
    "203.0.113.5/24",
    "100.64.0.1/10",
    "172.32.0.1/16",
    "169.254.1.1/16",
    "127.0.0.1/8",
    "192.168.1.1/0",
    "10.0.0.1/7",
    "10.0.0.1/33",
    "10.0.0.300/24",
    "10.0.0.1",
    "fd00::1/64",
  ])
    assert.equal(networkOf(other), undefined, other);
});
