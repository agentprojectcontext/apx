import { createHash } from "node:crypto";

export const SHIM_ABI = 2;
export const shimIdentity = (artifact: string) =>
  `dev.apx.desktop.app.${createHash("sha256").update(artifact).digest("hex").slice(0, 32)}`;

export function sameShimDocument(candidate: string, expected: string): boolean {
  const a = URL.parse(candidate);
  const b = URL.parse(expected);
  if (!a || !b) return false;
  a.hash = b.hash = "";
  return a.href === b.href;
}
