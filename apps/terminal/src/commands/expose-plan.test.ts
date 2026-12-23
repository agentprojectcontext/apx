import assert from "node:assert/strict";
import { test } from "node:test";
import { describeExposure, describeWifi, planExposure, tailscaleDnsName, trustNetwork } from "./expose-plan.ts";

const token = () => "generated";

test("lan listens on every address and creates a token when there is none", () => {
  const r = planExposure({ APX_PORT: "7500", APX_PUBLIC_URL: "https://old.example" }, "lan", { token });
  assert.deepEqual(r, {
    vars: { APX_PORT: "7500", APX_TOKEN: "generated", APX_HOST: "0.0.0.0" },
    generatedToken: "generated",
  });
});

test("tailscale keeps the core on loopback, publishes the name and keeps an existing token", () => {
  const r = planExposure({ APX_HOST: "0.0.0.0", APX_TOKEN: "kept" }, "tailscale", {
    tailscaleUrl: "https://box.tail0.ts.net",
    token,
  });
  assert.deepEqual(r, { vars: { APX_TOKEN: "kept", APX_PUBLIC_URL: "https://box.tail0.ts.net" } });
  assert.throws(() => planExposure({}, "tailscale", { token }));
});

test("off removes the exposure but keeps the token", () => {
  const r = planExposure({ APX_HOST: "0.0.0.0", APX_PUBLIC_URL: "https://x", APX_TOKEN: "kept" }, "off");
  assert.deepEqual(r, { vars: { APX_TOKEN: "kept" } });
});

test("reads the MagicDNS name from tailscale status", () => {
  assert.equal(tailscaleDnsName('{"Self":{"DNSName":"box.tail0.ts.net."}}'), "box.tail0.ts.net");
  assert.equal(tailscaleDnsName('{"Self":{}}'), undefined);
  assert.equal(tailscaleDnsName("not json"), undefined);
});

test("describes each exposure", () => {
  assert.match(describeExposure({}), /only this computer/);
  assert.match(describeExposure({ APX_HOST: "0.0.0.0" }), /0\.0\.0\.0/);
  assert.match(describeExposure({ APX_PUBLIC_URL: "https://box.ts.net" }), /stays on this computer/);
});

test("trusting an interface keeps the network it is on, and needs one", () => {
  const vars = { APX_TOKEN: "kept", APX_PUBLIC_URL: "https://box.tail0.ts.net" };
  const nic = (cidr: string, internal = false) => {
    const [address = ""] = cidr.split("/");
    return { address, cidr, internal, family: "IPv4" as const, netmask: "", mac: "" };
  };
  const at = { eth0: [nic("192.168.1.23/24")], eth1: [nic("203.0.113.5/24")], lo: [nic("127.0.0.1/8", true)] };
  const trusted = trustNetwork(vars, "eth0", at);
  assert.deepEqual(trusted, { ...vars, APX_LAN_INTERFACE: "eth0", APX_LAN_NETWORK: "192.168.1.0/24" });
  assert.match(describeWifi(trusted), /eth0.*192\.168\.1\.0\/24/);
  for (const iface of ["eth1", "lo"]) assert.throws(() => trustNetwork(vars, iface, at), /not on a home/);
  assert.throws(() => trustNetwork(vars, "eth9", at));
  assert.throws(() => trustNetwork({}, "eth0", at), /Tailscale/);
  assert.deepEqual(trustNetwork(trusted, "off", at), vars);
  assert.deepEqual(planExposure(trusted, "off").vars, { APX_TOKEN: "kept" });
  // An interface kept with no network, as an earlier version wrote it, is not trusted anywhere.
  assert.match(describeWifi({ APX_LAN_INTERFACE: "eth0" }), /^off/);
});
