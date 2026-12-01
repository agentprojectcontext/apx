import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { samePath } from "../../../core/src/paths.ts";
import { SHIM_ABI, shimIdentity } from "./app-shim-policy.ts";
import { loadConnection, localCoreHome, localCoreUrl, saveConnection } from "./connection.ts";

const MARKER = Buffer.from("APX_TRUSTED_SHIM_CONFIG_V2");
export function anchorShimLoader(loader: Buffer, config: object): Buffer {
  const offset = loader.indexOf(MARKER);
  if (offset < 0 || loader.indexOf(MARKER, offset + 1) >= 0 || offset + 36 + 8192 > loader.length)
    throw new Error("The native app loader has no unique trust anchor");
  if (loader.readUInt32LE(offset + 32) !== 0) throw new Error("The native app loader is already configured");
  const payload = Buffer.from(JSON.stringify(config));
  if (payload.length > 8192) throw new Error("The native app configuration is too large");
  const result = Buffer.from(loader);
  result.writeUInt32LE(payload.length, offset + 32);
  payload.copy(result, offset + 36);
  return result;
}

export function hashShimFile(file: string): { path: string; sha256: string } {
  const canonical = fs.realpathSync(file);
  const fd = fs.openSync(canonical, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error("Expected an APX component file");
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(65536);
    for (;;) {
      const count = fs.readSync(fd, buffer);
      if (!count) break;
      hash.update(buffer.subarray(0, count));
    }
    return { path: canonical, sha256: hash.digest("hex") };
  } finally {
    fs.closeSync(fd);
  }
}

export function createShimInstallation(opts: {
  dataDir: string;
  bundle: string;
  executable: string;
  entry: string;
  loader: string;
  notification: string;
  createKey: (file: string) => boolean;
  revokeKey?: (file: string) => void;
  env?: NodeJS.ProcessEnv;
  sign?: (stage: string) => void;
}) {
  const keys = path.join(opts.dataDir, "app-shim-keys");
  const prepared = new Map<string, Record<string, string>>();
  const validKeyPath = (file: unknown): file is string => {
    if (
      typeof file !== "string" ||
      !samePath(keys, path.dirname(file)) ||
      !/^[a-zA-Z0-9_-]{1,64}-[a-f0-9]{32}$/.test(path.basename(file))
    )
      return false;
    try {
      const folder = fs.lstatSync(keys);
      return folder.isDirectory() && !folder.isSymbolicLink();
    } catch {
      return false;
    }
  };
  const revoke = (file: string) => {
    if (validKeyPath(file)) {
      opts.revokeKey?.(file);
      fs.rmSync(file, { force: true });
    }
  };
  return {
    validKeyPath,
    installer: {
      revoke,
      discard(artifact: string) {
        const info = prepared.get(artifact);
        if (info?.APXShimKeyFile) revoke(info.APXShimKeyFile);
        prepared.delete(artifact);
      },
      info(artifact: string): Record<string, string> {
        const env = opts.env ?? process.env;
        const connection = loadConnection(opts.dataDir);
        if (connection?.mode === "local" || (!connection && env.APX_CONNECTION === "local")) {
          const home = localCoreHome(env);
          const homeId = fs.readFileSync(path.join(home, "home-id"), "utf8").trim();
          if (!homeId) throw new Error("The APX installation has no identity");
          saveConnection(opts.dataDir, {
            mode: "local",
            home,
            port: Number(new URL(localCoreUrl(env)).port || 7440),
            home_id: homeId,
          });
        }
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(artifact)) throw new Error("Invalid app identity");
        const file = path.join(keys, `${artifact}-${randomUUID().replaceAll("-", "")}`);
        fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
        const keyDirectory = fs.lstatSync(keys);
        if (
          !keyDirectory.isDirectory() ||
          keyDirectory.isSymbolicLink() ||
          (process.getuid && keyDirectory.uid !== process.getuid())
        )
          throw new Error("Invalid native app key folder");
        fs.chmodSync(keys, 0o700);
        if (!opts.createKey(file)) throw new Error("The native app key could not be created");
        const info = {
          APXShimIdentity: shimIdentity(artifact),
          CFBundleIdentifier: shimIdentity(artifact),
          APXHostBundle: opts.bundle,
          APXHostEntry: opts.entry,
          APXHostProfile: opts.dataDir,
          APXShimKeyFile: file,
          APXShimNotification: opts.notification,
          APXShimABI: String(SHIM_ABI),
        };
        prepared.set(artifact, info);
        // Identity comes from the signed executable anchor, not a mutable bundle plist.
        const { CFBundleIdentifier: _identity, ...plist } = info;
        return plist;
      },
      prepare(stage: string, artifact: string) {
        const info = prepared.get(artifact);
        if (!info) throw new Error("The native app was not prepared");
        const frameworks = path.join(opts.bundle, "Contents", "Frameworks");
        const files = [
          opts.executable,
          ...["Mantle", "ReactiveObjC", "Squirrel", "Electron Framework"].map((name) =>
            path.join(frameworks, `${name}.framework`, name),
          ),
        ].map(hashShimFile);
        const executable = path.join(stage, "Contents", "MacOS", "launcher");
        fs.writeFileSync(executable, anchorShimLoader(fs.readFileSync(opts.loader), { ...info, files }), {
          mode: 0o755,
        });
        if (opts.sign) opts.sign(stage);
        else {
          execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", stage], { stdio: "pipe", timeout: 10_000 });
          execFileSync("/usr/bin/codesign", ["--verify", "--strict", stage], { stdio: "pipe", timeout: 10_000 });
        }
        prepared.delete(artifact);
      },
    },
  };
}
