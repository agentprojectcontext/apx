import assert from "node:assert/strict";
import { join } from "node:path";
import { samePath } from "../../../core/src/paths.ts";
import { test } from "node:test";
import { coreEnvironment, ensureCore, validateHealth } from "./core-runtime.cjs";

const config = { origin: "http://127.0.0.1:7496", coreHomeId: "fixture-home" };
const health = { ok: true, result: { name: "apx-core", home_id: "fixture-home", code_sha: "fixture-revision" } };

test("the isolated core never inherits the owner's app homes or credentials", () => {
  const env = coreEnvironment(
    { ...config, coreHome: join("fixture", "core"), token: "test-token", webDist: "panel" },
    {
      HOME: "user-home",
      PATH: "bin",
      APX_HOME: "owner-core",
      APX_TOKEN: "owner-token",
      CLAUDE_CONFIG_DIR: "owner-skills",
      CODEX_HOME: "owner-codex",
      OPENAI_API_KEY: "not-inherited",
      NODE_OPTIONS: "not-inherited",
    },
  );
  const apps = join("fixture", "core", "apps");
  for (const [actual, expected] of [
    [env.HOME, "user-home"],
    [env.APX_HOME, join("fixture", "core")],
    [env.CLAUDE_CONFIG_DIR, join(apps, ".claude")],
    [env.CODEX_HOME, join(apps, ".codex")],
    [env.HERMES_HOME, join(apps, ".hermes")],
    [env.APX_V1_HOME, join(apps, ".apx")],
    [env.APX_APPS_HOME, apps],
  ]) {
    assert.ok(samePath(actual, expected));
  }
  assert.equal(env.APX_RUNTIME_SKILLS, "off");
  assert.equal(env.APX_SECRETS, "file");
  assert.equal(env.APX_IMESSAGE, "off");
  assert.equal(env.APX_TOKEN, "test-token");
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
});

function harness(probe) {
  let time = 0;
  let starts = 0;
  let stops = 0;
  let failure;
  return {
    dependencies: {
      probe,
      now: () => time,
      wait: async (ms) => {
        time += ms;
      },
      launch: () => {
        starts++;
        return {
          pid: 123,
          failure: () => failure,
          stop: async () => {
            stops++;
          },
        };
      },
    },
    counts: () => ({ starts, stops }),
    fail: (error) => {
      failure = error;
    },
  };
}

test("remote and default installation ports are rejected before any connection or launch", async () => {
  for (const origin of [
    "https://example.com:7496",
    "http://127.0.0.1",
    "http://127.0.0.1:7440",
    "http://127.0.0.1:7441",
  ]) {
    const fixture = harness(async () => {
      throw new Error("Must not probe this origin");
    });
    await assert.rejects(ensureCore({ ...config, origin }, fixture.dependencies), /isolated loopback port/);
    assert.deepEqual(fixture.counts(), { starts: 0, stops: 0 });
  }
});

test("an already running test core is reused only when its home matches", async () => {
  const fixture = harness(async () => health);
  const result = await ensureCore(config, fixture.dependencies);
  assert.equal(result.started, false);
  assert.equal(result.code_sha, "fixture-revision");
  assert.deepEqual(fixture.counts(), { starts: 0, stops: 0 });
});

test("another APX home is rejected without launching or terminating anything", async () => {
  const fixture = harness(async () => ({ ...health, result: { ...health.result, home_id: "other-home" } }));
  await assert.rejects(ensureCore(config, fixture.dependencies), /another APX home/);
  assert.deepEqual(fixture.counts(), { starts: 0, stops: 0 });
  assert.throws(
    () => validateHealth({ ok: true, result: { name: "another-service" } }, "fixture-home"),
    /not an APX core/,
  );
});

test("cold start launches exactly one isolated core and waits for its identity", async () => {
  let available = false;
  const fixture = harness(async () => (available ? health : undefined));
  const wait = fixture.dependencies.wait;
  fixture.dependencies.wait = async (ms) => {
    await wait(ms);
    available = true;
  };
  const result = await ensureCore(config, fixture.dependencies);
  assert.equal(result.started, true);
  assert.equal(result.pid, 123);
  assert.deepEqual(fixture.counts(), { starts: 1, stops: 0 });
});

test("startup deadline stops only the core this host launched", async () => {
  const fixture = harness(async () => undefined);
  await assert.rejects(ensureCore(config, fixture.dependencies), /within 30 seconds/);
  assert.deepEqual(fixture.counts(), { starts: 1, stops: 1 });
});

test("a core crash fails startup and releases its child", async () => {
  const fixture = harness(async () => undefined);
  fixture.fail(new Error("Fixture child exited"));
  await assert.rejects(ensureCore(config, fixture.dependencies), /Fixture child exited/);
  assert.deepEqual(fixture.counts(), { starts: 1, stops: 1 });
});

test("a different core appearing during startup cannot receive the app", async () => {
  let launched = false;
  const fixture = harness(async () =>
    launched ? { ...health, result: { ...health.result, home_id: "other-home" } } : undefined,
  );
  const launch = fixture.dependencies.launch;
  fixture.dependencies.launch = () => {
    launched = true;
    return launch();
  };
  await assert.rejects(ensureCore(config, fixture.dependencies), /another APX home/);
  assert.deepEqual(fixture.counts(), { starts: 1, stops: 1 });
});
