// Runs the Android project's Gradle with a JDK it accepts (17 or 21). A newer default Java fails in jlink while
// compiling native modules, so this picks a supported one instead of the system default.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const mobile = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SUPPORTED = [21, 17];

/** The major version of the Java at `home`, or undefined when there is none. */
function majorOf(home) {
  const java = resolve(home, "bin/java");
  if (!existsSync(java)) return undefined;
  const out = spawnSync(java, ["-version"], { encoding: "utf8" });
  const match = /version "(\d+)/.exec(`${out.stderr}${out.stdout}`);
  return match ? Number(match[1]) : undefined;
}

function candidates() {
  const found = [];
  if (process.env.JAVA_HOME) found.push(process.env.JAVA_HOME);
  for (const v of SUPPORTED) {
    if (process.platform === "darwin") {
      try {
        found.push(execFileSync("/usr/libexec/java_home", ["-v", String(v)], { encoding: "utf8" }).trim());
      } catch {}
      for (const prefix of ["/opt/homebrew", "/usr/local"]) {
        found.push(`${prefix}/opt/openjdk@${v}/libexec/openjdk.jdk/Contents/Home`);
      }
    }
    if (existsSync("/usr/lib/jvm")) {
      for (const dir of readdirSync("/usr/lib/jvm")) if (dir.includes(`-${v}`)) found.push(`/usr/lib/jvm/${dir}`);
    }
  }
  return found;
}

export const javaHome = () => candidates().find((home) => SUPPORTED.includes(majorOf(home)));

/** The Android SDK named in the environment, or where Android Studio puts it. */
export const androidSdk = (env = process.env) =>
  [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, `${homedir()}/Library/Android/sdk`, `${homedir()}/Android/Sdk`].find(
    (dir) => dir && existsSync(dir),
  );

/** Runs those Gradle tasks, making the native project first when it is not there; ends the process if one fails. */
export function gradle(java, tasks) {
  console.error(`Java ${majorOf(java)}: ${java}`);
  const sdk = androidSdk();
  const env = { ...process.env, JAVA_HOME: java, ...(sdk ? { ANDROID_HOME: sdk } : {}) };
  const run = (command, args, cwd) => {
    const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
    if (result.status !== 0) process.exit(result.status ?? 1);
  };
  if (!existsSync(resolve(mobile, "android")))
    run("npx", ["expo", "prebuild", "--platform", "android", "--no-install"], mobile);
  run("./gradlew", tasks, resolve(mobile, "android"));
}
