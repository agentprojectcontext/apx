import fs from "node:fs";
import path from "node:path";
import { samePath } from "../../../core/src/paths.ts";
import { SHIM_ABI, shimIdentity } from "./app-shim-policy.ts";

export function shimStartVerifier(native: unknown) {
  const api = native as {
    getVerifiedAppShimABI?: () => number;
    prepareVerifiedAppShim?: (channel: string, id: string, file: string, proof: string) => boolean;
  };
  return api.getVerifiedAppShimABI?.() === SHIM_ABI ? api.prepareVerifiedAppShim : undefined;
}

export function shimArguments(args: string[]) {
  const value = (name: string) =>
    args.find((arg) => arg.startsWith(`--app-shim-${name}=`))?.slice(name.length + 12) ?? "";
  return { id: value("id"), channel: value("channel"), proof: value("proof") };
}

/** Profile selection and panel suppression require a completed native handshake, not an announcement. */
export function authenticateShimStart(
  args: string[],
  profile: string,
  prepare?: (channel: string, id: string, file: string, proof: string) => boolean,
): boolean {
  const { id, channel, proof } = shimArguments(args);
  if (!prepare || !id || !channel || !proof) return false;
  try {
    const canonical = fs.realpathSync(profile);
    const keys = path.join(canonical, "app-shim-keys");
    const folder = fs.lstatSync(keys);
    if (!folder.isDirectory() || folder.isSymbolicLink()) return false;
    const registry = JSON.parse(fs.readFileSync(path.join(canonical, "app-icons.json"), "utf8"));
    for (const [artifact, entry] of Object.entries(registry.icons ?? {})) {
      if (shimIdentity(artifact) !== id) continue;
      const file = (entry as { shimKey?: unknown }).shimKey;
      if (
        typeof file !== "string" ||
        !samePath(path.dirname(file), keys) ||
        !/^[a-zA-Z0-9_-]{1,64}-[a-f0-9]{32}$/.test(path.basename(file))
      )
        return false;
      return prepare(channel, id, file, proof);
    }
  } catch {
    return false;
  }
  return false;
}
