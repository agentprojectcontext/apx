// How `apx expose` changes core.env: the plan itself is shared with the core (packages/protocol exposure.ts).
import type { networkInterfaces } from "node:os";
import { isLoopback, networkOf } from "@apx/protocol";

export { type ExposeMode, planExposure, tailscaleDnsName } from "@apx/protocol";

/** What the core will do with these settings, in words. */
export function describeExposure(vars: Record<string, string>): string {
  const host = vars.APX_HOST;
  if (vars.APX_PUBLIC_URL)
    return `published at ${vars.APX_PUBLIC_URL}${host && !isLoopback(host) ? ` and listening on ${host}` : " (the core itself stays on this computer)"}`;
  if (host && !isLoopback(host)) return `listening on ${host}: other devices on the network can reach it`;
  return "only this computer can reach the core";
}

/**
 * core.env with `iface` trusted for paired phones, on the network it is on now (or `off`). The network is kept with
 * it: the same interface joins others, and the core must not listen there.
 */
export function trustNetwork(
  current: Record<string, string>,
  iface: string | undefined,
  interfaces: ReturnType<typeof networkInterfaces>,
): Record<string, string> {
  const vars = { ...current };
  delete vars.APX_LAN_INTERFACE;
  delete vars.APX_LAN_NETWORK;
  if (iface === "off") return vars;
  if (!iface || !/^[\w.-]+$/.test(iface) || !Object.hasOwn(interfaces, iface))
    throw new Error("apx expose wifi <interface|off>");
  if (!vars.APX_TOKEN || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(vars.APX_PUBLIC_URL ?? ""))
    throw new Error("Set up Tailscale access first");
  const network = interfaces[iface]?.map((n) => (n.internal || !n.cidr ? undefined : networkOf(n.cidr))).find(Boolean);
  if (!network) throw new Error(`${iface} is not on a home or office network now: connect to it and try again`);
  return { ...vars, APX_LAN_INTERFACE: iface, APX_LAN_NETWORK: network };
}

/** Where paired phones may come in locally, in words. */
export function describeWifi(vars: Record<string, string>): string {
  if (!vars.APX_LAN_INTERFACE) return "off";
  if (!vars.APX_LAN_NETWORK) return `off: run \`apx expose wifi ${vars.APX_LAN_INTERFACE}\` on the network you trust`;
  return `${vars.APX_LAN_INTERFACE}, only on the network ${vars.APX_LAN_NETWORK}`;
}
