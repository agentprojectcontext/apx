const { spawn } = require("node:child_process");
const { closeSync, openSync } = require("node:fs");
const { setTimeout: pause } = require("node:timers/promises");
const { dirname, join } = require("node:path");

function validateOrigin(origin) {
  const url = new URL(origin);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    Number(url.port) < 1024 ||
    [7440, 7441].includes(Number(url.port))
  ) {
    throw new Error("The prototype requires an explicit isolated loopback port, not the installed APX port");
  }
  return url;
}

function validateHealth(payload, expectedHome) {
  if (!payload?.ok || payload.result?.name !== "apx-core") throw new Error("The test port is not an APX core");
  if (payload.result.home_id !== expectedHome) throw new Error("The test port belongs to another APX home");
  return payload.result;
}

async function probe(origin) {
  let response;
  try {
    response = await fetch(new URL("/health", origin), { signal: AbortSignal.timeout(1000) });
  } catch (error) {
    if (error instanceof TypeError || error.name === "TimeoutError") return undefined;
    throw error;
  }
  if (!response.ok) throw new Error("The test core did not return its identity");
  return response.json();
}

function coreEnvironment(config, inherited = process.env) {
  const appsHome = join(config.coreHome, "apps");
  const env = Object.fromEntries(
    ["HOME", "PATH", "TMPDIR", "LANG", "LC_ALL", "SHELL"]
      .filter((name) => inherited[name])
      .map((name) => [name, inherited[name]]),
  );
  Object.assign(env, {
    ELECTRON_RUN_AS_NODE: "1",
    APX_HOME: config.coreHome,
    APX_PORT: new URL(config.origin).port,
    APX_HOST: "127.0.0.1",
    APX_TOKEN: config.token,
    APX_WEB_DIST: config.webDist,
    APX_APPS_HOME: appsHome,
    CLAUDE_CONFIG_DIR: join(appsHome, ".claude"),
    CODEX_HOME: join(appsHome, ".codex"),
    HERMES_HOME: join(appsHome, ".hermes"),
    APX_V1_HOME: join(appsHome, ".apx"),
    APX_RUNTIME_SKILLS: "off",
    APX_SECRETS: "file",
    APX_IMESSAGE: "off",
  });
  return env;
}

function launch(config) {
  const env = coreEnvironment(config);
  const fd = openSync(config.coreLog, "a", 0o600);
  let child;
  try {
    child = spawn(process.execPath, [config.coreEntry], {
      cwd: dirname(config.coreEntry),
      env,
      stdio: ["ignore", fd, fd],
      detached: true,
    });
  } finally {
    closeSync(fd);
  }
  let failure;
  child.once("error", (error) => {
    failure = error;
  });
  child.once("exit", (code, signal) => {
    failure = new Error(`The test core stopped (${signal || code})`);
  });
  child.unref();
  return {
    pid: child.pid,
    failure: () => failure,
    stop: async () => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      await new Promise((resolve) => {
        const force = setTimeout(() => child.kill("SIGKILL"), 5000);
        child.once("exit", () => {
          clearTimeout(force);
          resolve();
        });
        child.kill("SIGTERM");
      });
    },
  };
}

async function ensureCore(config, dependencies = {}) {
  validateOrigin(config.origin);
  const read = dependencies.probe || probe;
  const start = dependencies.launch || launch;
  const wait = dependencies.wait || pause;
  const now = dependencies.now || (() => performance.now());
  const current = await read(config.origin);
  if (current) return { ...validateHealth(current, config.coreHomeId), started: false };
  const child = start(config);
  const deadline = now() + 30_000;
  try {
    while (now() < deadline) {
      if (child.failure()) throw child.failure();
      const health = await read(config.origin);
      if (health) return { ...validateHealth(health, config.coreHomeId), started: true, pid: child.pid };
      await wait(100);
    }
    throw new Error("The isolated core did not start within 30 seconds");
  } catch (error) {
    await child.stop();
    throw error;
  }
}

module.exports = { coreEnvironment, ensureCore, validateHealth, validateOrigin };
