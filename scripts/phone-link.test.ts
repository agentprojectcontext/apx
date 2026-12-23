import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { type TestContext, test } from "node:test";
import { createPhoneLinks } from "../apps/core/src/account/phone-links.ts";
import { createAccount } from "../apps/core/src/account/session.ts";
import { createBus } from "../apps/core/src/bus.ts";
import { openDb } from "../apps/core/src/db/db.ts";
import { createStore } from "../apps/core/src/domain/store.ts";
import { createLog } from "../apps/core/src/log.ts";
import type { CallContext } from "../apps/core/src/rpc/context.ts";
import { deviceHandlers } from "../apps/core/src/rpc/devices.ts";
import { phoneLinkHandlers } from "../apps/core/src/rpc/phone-links.ts";
import { createRouter, type Handlers } from "../apps/core/src/rpc/router.ts";
import { APX_ACCOUNT_SESSION } from "../apps/core/src/secret-names.ts";
import { createSecrets } from "../apps/core/src/secrets.ts";
import { manualTimers, tempDir, waitFor } from "../apps/core/src/testkit/platform.ts";
import { httpHandler } from "../apps/core/src/transport/http.ts";
import {
  phoneBinding,
  phoneCode,
  phoneDirectory,
  phoneOrigin,
  phonePhrase,
} from "../packages/protocol/src/phone-link.ts";
import { discoverPhones } from "../packages/protocol/src/phone-link-client.ts";

const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
const random = async () => randomBytes(32).toString("hex");
const config = { project: "demo-account", apiKey: "public-key", webClientId: "web" };
const origin = "https://apx.example.com";
const root = phoneDirectory(config.project, "first");
const owner: CallContext = {
  transport: "http",
  role: "operator",
  actor: "human",
  local: true,
  session: undefined,
  log: createLog("test", true),
};

const denied = () => new Response("{}", { status: 403 });

// Feed the real HTTP handler request streams without binding a socket.
function transport(dispatch: ReturnType<typeof createRouter>, store: ReturnType<typeof createStore>) {
  const token = randomUUID();
  const gate = {
    token,
    allowedOrigins: new Set<string>(),
    device: (key: string) => Boolean(store.devices.byToken(key)),
  };
  const handle = httpHandler(dispatch, owner.log, gate, undefined, undefined, undefined, (key) =>
    store.devices.byToken(key),
  );
  function send(path: string, body: string, headers: Record<string, string>, method = "POST") {
    const req = Object.assign(Readable.from([Buffer.from(body)]), {
      url: path,
      method,
      headers: { host: "localhost", ...headers },
      socket: { remoteAddress: "127.0.0.1" },
    });
    return new Promise<Response>((resolve) => {
      let status = 0;
      const res = {
        writeHead(code: number) {
          status = code;
        },
        end(data: string) {
          resolve(new Response(data, { status }));
        },
      };
      handle(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    });
  }
  const local = (
    method: string,
    input: unknown,
    key: string = token,
    extra: Record<string, string> = {},
    verb = "POST",
  ) =>
    send(
      `/rpc/devices.${method}`,
      JSON.stringify(input),
      { "content-type": "application/json", authorization: `Bearer ${key}`, "idempotency-key": randomUUID(), ...extra },
      verb,
    );
  return { send, local };
}

function fixture(t: TestContext) {
  const dir = tempDir();
  const db = openDb(dir.path);
  t.after(async () => {
    db.close();
    await dir.remove();
  });
  const store = createStore(db, createBus());
  const secrets = createSecrets(dir.path, "file", {});
  let now = 1_800_000_000_000;
  const timers = manualTimers();
  let opening: Promise<void> | undefined;
  const signIn = (uid: string) =>
    secrets.set(
      APX_ACCOUNT_SESSION,
      JSON.stringify({
        uid,
        idToken: "core-identity",
        refreshToken: "core-refresh",
        expires: now + 3600000,
        profile: { id: "0123abcd", name: "Acme", photo: "", handle: "" },
      }),
    );
  signIn("first");
  const account = createAccount({
    secrets,
    client: config,
    origin: () => "http://127.0.0.1:7440",
    now: () => now,
    google: { clientId: "example", clientSecret: "desktop-secret" },
  });
  const records = new Map<string, string>();
  let hold: Promise<void> | undefined;
  let reads = 0;
  let maxReads = 0;
  let onRead: (() => void) | undefined;
  let proofTries = 0;
  type Entry = { fields: Record<string, { stringValue?: string; timestampValue?: string }> };
  // The directory as its rules leave it: a place in use, or used within the hour, refuses a new entry.
  const write = (path: string, body: string) => {
    const old = records.get(path);
    const next = JSON.parse(body) as Entry;
    const before = old ? (JSON.parse(old) as Entry) : undefined;
    if (next.fields.origin?.stringValue === "") {
      if (
        !before?.fields.origin?.stringValue ||
        before.fields.instance?.stringValue !== next.fields.instance?.stringValue
      )
        return false;
      records.set(path, JSON.stringify({ fields: { ...before.fields, ...next.fields } }));
      return true;
    }
    if (before && Date.parse(before.fields.until?.timestampValue ?? "") + 3600000 >= now) return false;
    records.set(path, body);
    return true;
  };
  const send: typeof fetch = async (input, init) => {
    const path = String(input).split("?")[0] ?? "";
    assert.match(path.slice(root.length), /^\/(windows|proofs)\/[0-9a-f]$/);
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer core-identity");
    if (init?.method === "PATCH") {
      const kept = write(path, String(init.body));
      // The entry is stored before its answer arrives.
      if (opening) await opening;
      return kept ? Response.json({}) : denied();
    }
    assert.equal(init?.method, "GET");
    reads++;
    maxReads = Math.max(maxReads, reads);
    onRead?.();
    try {
      if (hold) await hold;
    } finally {
      reads--;
    }
    const raw = records.get(path);
    return new Response(raw ?? "{}", { status: raw ? 200 : 404 });
  };
  const create = () =>
    createPhoneLinks({
      store,
      account,
      url: origin,
      project: config.project,
      now: () => now,
      send,
      after: timers.after,
    });
  const links = create();
  const handlers: Partial<Handlers> = { ...phoneLinkHandlers(links), ...deviceHandlers(store) };
  const dispatch = createRouter(handlers as Handlers);
  const http = transport(dispatch, store);
  const call = (method: string, params: unknown, ctx: Partial<CallContext> = {}) =>
    dispatch(`devices.${method}`, params, { ...owner, ...ctx }, randomUUID());
  const enable = async () => assert.equal((await call("link_window", { enabled: true })).ok, true);
  const requests: Record<string, string>[] = [];
  const openings: string[] = [];
  let rewrite = "";
  let transform = (response: string) => response;
  const discover = () =>
    discoverPhones(config, "google-assertion", {
      hash: digest,
      random: async () => {
        const secret = await random();
        openings.push(secret);
        return secret;
      },
      now: () => now,
      requestKey: randomUUID,
      deviceToken: () => `apxd_${randomBytes(32).toString("base64url")}`,
      verify: async (key, statement, signature) =>
        verify(
          "sha256",
          Buffer.from(statement),
          createPublicKey({ type: "spki", format: "der", key: Buffer.from(key, "base64") }),
          Buffer.from(signature, "base64"),
        ),
      send: async (url, init) => {
        assert.equal(init.redirect, "error");
        assert.equal(init.credentials, "omit");
        if (url.startsWith("https://identitytoolkit.googleapis.com/")) {
          assert.match(init.body, /google-assertion/);
          assert.equal(JSON.parse(init.body).autoCreate, false);
          return Response.json({ localId: "first", idToken: "mobile-identity", refreshToken: "mobile-refresh" });
        }
        if (url.startsWith(root)) {
          assert.equal(init.headers.authorization, "Bearer mobile-identity");
          if (url.endsWith(":runQuery"))
            return Response.json(
              [...records]
                .filter(([k]) => !k.includes("/proofs/"))
                .map(([name, v]) => ({ document: { name, ...JSON.parse(rewrite ? v.replace(origin, rewrite) : v) } })),
            );
          proofTries++;
          return write(url, init.body) ? Response.json({}) : denied();
        }
        assert.equal(new URL(url).origin, rewrite || origin);
        assert.doesNotMatch(JSON.stringify([url, init]), /identity|assertion|refresh|authorization/i);
        requests.push(JSON.parse(init.body));
        const response = await http.send(new URL(url).pathname, init.body, {
          ...init.headers,
          "x-forwarded-for": "192.0.2.1",
        });
        const raw = await response.text();
        assert.doesNotMatch(raw + init.body, /apxd_/);
        return new Response(transform(raw), { status: response.status });
      },
    });
  const begin = async () => {
    const d = await discover();
    const target = d.targets[0];
    assert.ok(target);
    const sent = requests.length;
    const made = openings.length;
    const phone = await d.request(target);
    // What the owner's computer will show for this request, worked out from the phone's own values.
    const proof = requests[sent]?.proof ?? "";
    const opening = await digest(openings[made] ?? "");
    const code = phoneCode(await digest(phoneBinding(target.instance, proof, phone.id, opening)));
    return Object.assign(phone, { code });
  };
  // The phone's first poll opens its commitment; only then can the owner review the request.
  const review = async () => {
    const phone = await begin();
    assert.equal(await phone.status(), "waiting");
    return phone;
  };
  return {
    review,
    links,
    http,
    dispatch,
    store,
    create,
    signIn,
    account,
    records,
    requests,
    discover,
    begin,
    enable,
    call,
    advance: (ms: number) => {
      now += ms;
    },
    timers,
    holdOpening: (p: Promise<void> | undefined) => {
      opening = p;
    },
    pause: (p: Promise<void>) => {
      hold = p;
    },
    onRead: (callback: () => void) => {
      onRead = callback;
    },
    maxReads: () => maxReads,
    proofTries: () => proofTries,
    tamper: (edit: typeof transform) => {
      transform = edit;
    },
    rewrite: (v: string) => {
      rewrite = v;
    },
  };
}

test("Google identity alone grants nothing; explicit local approval issues one revocable device credential", async (t) => {
  const f = fixture(t);
  assert.deepEqual((await f.discover()).targets, []);
  for (const ctx of [
    { local: false },
    { actor: "agent" },
    { device: { id: "dev_other", name: "Other" } },
    { transport: "internal" },
    { transport: "ws" },
  ] as const) {
    assert.equal((await f.call("link_window", { enabled: true }, ctx)).ok, false);
  }
  await f.enable();
  const p = await f.begin();
  assert.equal(await p.status(), "waiting");
  assert.equal(f.links.state().requests[0]?.phrase, p.phrase);
  assert.equal(f.store.notifications.list({ unreadOnly: true, limit: 5 })[0]?.ref, `phone-link:${p.id}`);
  await assert.rejects(p.claim(p.code));
  const decision = { id: p.id, approve: true };
  for (const ctx of [
    { local: false },
    { actor: "agent" },
    { device: { id: "dev_other", name: "Other" } },
    { transport: "internal" },
    { transport: "ws" },
  ] as const) {
    assert.equal((await f.call("link_decide", decision, ctx)).ok, false);
  }
  assert.equal((await f.call("link_decide", decision)).ok, true);
  assert.equal((await f.call("link_decide", decision)).ok, false);
  assert.equal(await p.status(), "approved");
  assert.deepEqual(f.store.devices.list(), []);
  assert.equal(
    (await f.call("link_finish", { id: p.id, secret: await random(), device_hash: await random(), action: "claim" }))
      .ok,
    false,
  );
  const claims = await Promise.allSettled([p.claim(p.code), p.claim(p.code)]);
  assert.deepEqual(
    claims.map((c) => c.status),
    ["fulfilled", "rejected"],
  );
  const first = claims[0];
  assert.ok(first?.status === "fulfilled");
  const { token, device } = first.value;
  assert.equal(f.store.devices.byToken(token)?.id, device);
  assert.equal(f.store.devices.list().length, 1);
  assert.equal((await f.call("revoke", { id: device })).ok, true);
  assert.equal(f.store.devices.byToken(token), undefined);
  await assert.rejects(p.claim(p.code));
  assert.doesNotMatch(JSON.stringify([...f.records]), /apxd_|identity|refresh|assertion/);
  assert.equal(f.links.state().until, null);
});

for (const reason of ["deny", "cancel", "expire", "switch", "logout", "disable", "restart"]) {
  test(`no grant after ${reason}`, async (t) => {
    const f = fixture(t);
    await f.enable();
    const p = await f.review();
    const proof = f.requests[0];
    assert.ok(proof);
    assert.equal((await f.call("link_request", proof)).ok, false);
    if (reason === "restart") {
      assert.throws(() => f.create().decide(p.id, true));
      assert.equal(f.create().status(p.id, "0".repeat(64), "0".repeat(64)).state, "closed");
      return;
    }
    f.links.decide(p.id, reason !== "deny");
    if (reason === "cancel") await p.cancel();
    if (reason === "expire") f.advance(181000);
    if (reason === "logout") f.account.logout();
    if (reason === "switch") f.signIn("second");
    if (reason === "disable") await f.links.configure(false);
    assert.equal(await p.status(), "closed");
    assert.throws(() => f.links.decide(p.id, true));
    await assert.rejects(p.claim(p.code));
    assert.deepEqual(f.store.devices.list(), []);
  });
}
test("a directory cannot redirect the core signature to another origin or obtain an account bearer", async (t) => {
  const f = fixture(t);
  await f.enable();
  f.rewrite("https://other.example.com");
  await assert.rejects(f.begin(), /unverified/);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.store.devices.list(), []);
  for (const u of [
    "http://acme.example.com",
    "https://acme.example.com/",
    "https://user@acme.example.com",
    "https://127.0.0.1",
    "https://example.com?x",
  ])
    assert.equal(phoneOrigin(u), undefined);
});
test("logout while checking a proof cannot restore an old window, even with the same UID", async (t) => {
  const f = fixture(t);
  await f.enable();
  const pause = Promise.withResolvers<void>();
  f.pause(pause.promise);
  const pending = f.begin();
  await waitFor(() => f.requests.length > 0, "request in flight");
  f.account.logout();
  f.signIn("first");
  pause.resolve();
  await assert.rejects(pending);
  assert.equal(f.links.state().until, null);
});
test("invalid proofs cannot exhaust or poison a valid enrollment", async (t) => {
  const f = fixture(t);
  await f.enable();
  const target = (await f.discover()).targets[0];
  assert.ok(target);
  for (let i = 0; i < 20; i++) {
    const proof = i.toString(16).padStart(64, "0");
    assert.equal((await f.call("link_request", { instance: target.instance, proof })).ok, false);
  }
  const proof = "e".repeat(64);
  assert.equal((await f.call("link_request", { instance: target.instance, proof })).ok, false);
  f.records.set(
    `${root}/proofs/e`,
    JSON.stringify({
      fields: { proof: { stringValue: proof }, until: { timestampValue: new Date(target.until - 1000).toISOString() } },
    }),
  );
  assert.equal((await f.call("link_request", { instance: target.instance, proof })).ok, true);
  const phone = await f.begin();
  assert.equal(await phone.status(), "waiting");
});

test("a transient directory failure does not consume the accepted proof", async (t) => {
  const f = fixture(t);
  await f.enable();
  const outage = Promise.withResolvers<void>();
  f.pause(outage.promise);
  f.onRead(() => outage.reject(new Error("directory unavailable")));
  await assert.rejects(f.begin());
  const proof = f.requests[0];
  assert.ok(proof);
  f.pause(Promise.resolve());
  assert.equal((await f.call("link_request", proof)).ok, true);
  const phone = await f.begin();
  assert.equal(await phone.status(), "waiting");
});

test("parallel proof checks stay bounded and release failed reservations", async (t) => {
  const f = fixture(t);
  await f.enable();
  const target = (await f.discover()).targets[0];
  assert.ok(target);
  const held = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  f.pause(held.promise);
  f.onRead(() => entered.resolve());
  const attempts = Array.from({ length: 12 }, (_, i) =>
    f.call("link_request", {
      instance: target.instance,
      proof: i.toString(16).padStart(64, "0"),
    }),
  );
  try {
    await entered.promise;
  } finally {
    held.resolve();
  }
  const results = await Promise.all(attempts);
  assert.ok(results.every((result) => !result.ok));
  assert.ok(f.maxReads() <= 4, `Observed ${f.maxReads()} concurrent proof reads`);
  const phone = await f.begin();
  assert.equal(await phone.status(), "waiting");
});

test("verified requests retain the sixteen-request cap and accepted proofs cannot replay", async (t) => {
  const f = fixture(t);
  await f.enable();
  const first = await f.review();
  const proof = f.requests[0];
  assert.ok(proof);
  assert.equal((await f.call("link_request", proof)).ok, false);
  // The directory alone allows fewer than this; the computer keeps its own limit whatever the directory lets in.
  const rest = () => {
    for (const k of f.records.keys()) if (k.includes("/proofs/")) f.records.delete(k);
  };
  for (let i = 1; i < 16; i++) {
    rest();
    await f.review();
  }
  rest();
  await assert.rejects(f.begin(), /phone_link_closed/);
  assert.equal(f.links.state().requests.length, 16);
  await f.call("link_decide", { id: first.id, approve: true });
  assert.equal(await first.status(), "approved");
  const device = await first.claim(first.code);
  assert.equal(f.store.devices.byToken(device.token)?.id, device.device);
});

test("a copied review link cannot reveal whether the owner approved", async (t) => {
  const f = fixture(t);
  await f.enable();
  const phone = await f.begin();
  assert.equal((await f.call("link_status", { id: phone.id })).ok, false);
  assert.equal(await phone.status(), "waiting");
  const statusProof = f.requests.at(-1);
  assert.ok(statusProof);
  assert.deepEqual(await f.call("link_status", { ...statusProof, secret: "f".repeat(64) }), {
    ok: true,
    result: { state: "closed" },
  });
  await f.call("link_decide", { id: phone.id, approve: true });
  assert.equal((await f.call("link_status", { id: phone.id })).ok, false);
  assert.equal(await phone.status(), "approved");
  assert.deepEqual(await f.call("link_status", { ...statusProof, device_hash: "f".repeat(64) }), {
    ok: true,
    result: { state: "closed" },
  });
  assert.equal((await f.call("link_finish", { ...statusProof, action: "claim" })).ok, false);
  const device = await phone.claim(phone.code);
  assert.equal(f.store.devices.byToken(device.token)?.id, device.device);
});

test("unknown instance, absent proof and expired window fail closed", async (t) => {
  const f = fixture(t);
  await f.enable();
  const target = (await f.discover()).targets[0];
  assert.ok(target);
  await assert.rejects(f.links.request(await random(), await random()));
  await assert.rejects(f.links.request(target.instance, await random()));
  f.advance(601000);
  await assert.rejects(f.links.request(target.instance, await random()));
  assert.equal(f.links.state().until, null);
});

test("a second request cannot collect another phone's approval or use its secret", async (t) => {
  const f = fixture(t);
  await f.enable();
  const first = await f.review();
  const second = await f.review();
  assert.notEqual(first.id, second.id);
  f.links.decide(first.id, true);
  await assert.rejects(second.claim(second.code));
  const other = f.requests.at(-1);
  assert.ok(other);
  assert.throws(() => f.links.finish(first.id, "claim", other.secret ?? "", other.device_hash ?? ""));
  const creds = await first.claim(first.code);
  assert.equal(f.store.devices.byToken(creds.token)?.id, creds.device);
  assert.equal(await second.status(), "closed");
  await assert.rejects(second.claim(second.code));
});

test("a concurrent caller with the same idempotency key cannot join a one-time device response", async (t) => {
  const f = fixture(t);
  await f.enable();
  const p = await f.review();
  await assert.rejects(p.claim(p.code));
  const payload = f.requests.at(-1);
  assert.ok(payload);
  f.links.decide(p.id, true);
  const idem = randomUUID();
  const claim = (body: unknown) => f.dispatch("devices.link_finish", body, { ...owner, local: false }, idem);
  const [valid, impostor] = await Promise.all([claim(payload), claim({ ...payload, secret: "f".repeat(64) })]);
  assert.ok(valid.ok);
  assert.ok(!impostor.ok);
  assert.equal(impostor.error.code, "conflict");
  assert.equal((await claim(payload)).ok, false);
  assert.equal(f.store.devices.list().length, 1);
});

test("the request signature binds its lifetime and phone proof", async (t) => {
  const f = fixture(t);
  await f.enable();
  let first = "";
  f.tamper((raw) => {
    first = raw;
    return raw;
  });
  const p = await f.begin();
  f.tamper(() => first);
  await assert.rejects(f.begin(), /unverified/);
  f.tamper((raw) => raw.replace(String(p.until), String(p.until - 1000)));
  await assert.rejects(f.begin(), /unverified/);
  assert.deepEqual(f.store.devices.list(), []);
});

test("approval commits to this device hash and the server signs its final identity", async (t) => {
  const f = fixture(t);
  await f.enable();
  const p = await f.review();
  await assert.rejects(p.claim(p.code));
  const payload = f.requests.at(-1);
  assert.ok(payload);
  f.links.decide(p.id, true);
  assert.equal((await f.call("link_finish", { ...payload, device_hash: await random() })).ok, false);
  f.tamper((raw) => raw.replace(/"id":"dev_[^"]+"/, '"id":"dev_substituted"'));
  await assert.rejects(p.claim(p.code), /unverified/);
  assert.equal(f.store.devices.list().length, 1);
  await assert.rejects(p.claim(p.code));
});

test("local panel approval requires an authenticated POST and a paired device cannot impersonate the owner", async (t) => {
  const f = fixture(t);
  const { local } = f.http;
  assert.equal((await local("link_window", { enabled: true })).status, 200);
  const phone = await f.begin();
  const decision = { id: phone.id, approve: true };
  const other = f.store.devices.create("Tablet", "android");
  assert.equal((await local("link_decide", decision, "invalid")).status, 403);
  assert.equal((await local("link_decide", decision, other.token)).status, 401);
  assert.equal((await local("link_decide", decision, undefined, { "x-forwarded-for": "192.0.2.1" })).status, 401);
  assert.equal((await local("link_decide", decision, undefined, {}, "GET")).status, 404);
  assert.equal(await phone.status(), "waiting");
  assert.equal((await local("link_decide", decision)).status, 200);
  assert.equal(await phone.status(), "approved");
  const c = await phone.claim(phone.code);
  assert.equal((await local("list", {}, c.token)).status, 200);
  assert.equal((await local("revoke", { id: c.device })).status, 200);
  assert.equal((await local("list", {}, c.token)).status, 403);
  assert.equal(f.store.devices.registerAndroid("New", await digest(c.token)), undefined);
});

test("a forged approval cannot advance the phone to confirmation", async (t) => {
  const f = fixture(t);
  await f.enable();
  const p = await f.begin();
  f.tamper((raw) => raw.replace('"state":"waiting"', '"state":"approved","signature":"AAAA"'));
  await assert.rejects(p.status(), /unverified/);
  assert.deepEqual(f.store.devices.list(), []);
});

test("a QR or manual code still registers one revocable device alongside a pending Google request", async (t) => {
  const f = fixture(t);
  await f.enable();
  const phone = await f.begin();
  const {
    result: { code },
  } = await (await f.http.local("pair_start", {})).json();
  assert.match(code, /^[A-Z0-9]{8}$/);
  const pair = () => f.http.local("pair", { code, name: "Tablet", platform: "android" }, "");
  const {
    result: { device, token },
  } = await (await pair()).json();
  assert.equal(f.store.devices.byToken(token)?.id, device.id);
  assert.equal((await pair()).status, 401);
  assert.equal(await phone.status(), "waiting");
  assert.equal((await f.http.local("revoke", { id: device.id })).status, 200);
  assert.equal(f.store.devices.byToken(token), undefined);
  await phone.cancel();
  assert.deepEqual(f.store.devices.list(), []);
});

test("an endpoint that picks the request id cannot steer the phrase the phone shows", async (t) => {
  const f = fixture(t);
  await f.enable();
  const phone = await f.begin();
  const sent = f.requests[0];
  assert.ok(sent?.instance && sent.proof);
  assert.deepEqual(Object.keys(sent).sort(), ["instance", "proof"]);
  // Everything the endpoint holds when it fixes the id (instance, proof, id) must leave the phrase undetermined.
  const guesses = await Promise.all(
    [
      ["apx-phone-v1", sent.instance, sent.proof, phone.id],
      ["apx-phone-v2", sent.instance, sent.proof, phone.id],
      ["apx-phone-v2", sent.instance, sent.proof, phone.id, ""],
      ["apx-phone-v2", sent.instance, sent.proof, phone.id, sent.proof],
    ].map(async (parts) => phonePhrase(await digest(JSON.stringify(parts)))),
  );
  assert.ok(!guesses.includes(phone.phrase));
  // The owner cannot review or approve a request whose phrase is still open to that choice.
  assert.deepEqual(f.links.state().requests, []);
  assert.equal(f.store.notifications.list({ unreadOnly: true, limit: 5 }).length, 0);
  assert.equal((await f.call("link_decide", { id: phone.id, approve: true })).ok, false);
  assert.equal(await phone.status(), "waiting");
  const opened = f.requests.at(-1);
  assert.ok(opened?.secret);
  assert.equal(
    phone.phrase,
    phonePhrase(await digest(phoneBinding(sent.instance, sent.proof, phone.id, opened.secret))),
  );
  assert.deepEqual(
    f.links.state().requests.map((r) => r.phrase),
    [phone.phrase],
  );
  assert.equal(await phone.status(), "waiting");
  assert.equal(f.store.notifications.list({ unreadOnly: true, limit: 5 }).length, 1);
});

test("an opening that does not match the committed proof never shows a request to the owner", async (t) => {
  const f = fixture(t);
  await f.enable();
  const phone = await f.begin();
  const hash = "c".repeat(64);
  for (const body of [
    { id: phone.id, secret: "a".repeat(64), device_hash: hash },
    { id: phone.id, secret: hash, device_hash: "b".repeat(64) },
  ])
    assert.deepEqual(await f.call("link_status", body), { ok: true, result: { state: "closed" } });
  assert.deepEqual(f.links.state().requests, []);
  assert.throws(() => f.links.decide(phone.id, true));
});

test("an approval alone cannot connect the phone: it needs the code shown on the computer that holds the request", async (t) => {
  const f = fixture(t);
  await f.enable();
  const phone = await f.review();
  const other = await f.review();
  const shown = () => f.links.state().requests.find((r) => r.id === phone.id);
  assert.equal(shown()?.code, phone.code);
  assert.match(phone.code, /^[0-9]{6}$/);
  assert.ok(!phone.phrase.includes(phone.code));
  await f.call("link_decide", { id: phone.id, approve: true });
  assert.equal(await phone.status(), "approved");
  // The computer keeps showing the code of an approved request until the phone connects.
  assert.deepEqual([shown()?.approved, shown()?.code], [true, phone.code]);
  const sent = f.requests.length;
  for (const typed of ["", "000000".replace(phone.code, "111111"), other.code])
    await assert.rejects(phone.claim(typed), /mismatch/);
  assert.equal(f.requests.length, sent, "a wrong code sends nothing to the address");
  assert.deepEqual(f.store.devices.list(), []);
  const device = await phone.claim(phone.code);
  assert.equal(f.store.devices.byToken(device.token)?.id, device.device);
});

test("repeated wrong codes cancel the request instead of allowing guesses", async (t) => {
  const f = fixture(t);
  await f.enable();
  const phone = await f.review();
  await f.call("link_decide", { id: phone.id, approve: true });
  const wrong = phone.code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 4; i++) await assert.rejects(phone.claim(wrong), /mismatch/);
  await assert.rejects(phone.claim(wrong), /locked/);
  assert.equal(await phone.status(), "closed");
  await assert.rejects(phone.claim(phone.code));
  assert.deepEqual(f.store.devices.list(), []);
});

const entry = (f: ReturnType<typeof fixture>, path: string) =>
  JSON.parse(f.records.get(`${root}/${path}`) ?? "{}").fields;

test("closing takes the address out of the directory and leaves its place resting, however it closes", async (t) => {
  for (const reason of ["stop", "expire", "unattended", "logout", "switch", "claim"]) {
    const f = fixture(t);
    await f.enable();
    const target = (await f.discover()).targets[0];
    assert.ok(target);
    const place = `windows/${target.instance[0]}`;
    assert.equal(entry(f, place).origin.stringValue, origin);
    if (reason === "stop") assert.equal((await f.call("link_window", { enabled: false })).ok, true);
    if (reason === "expire") {
      f.advance(600000);
      assert.equal(f.links.state().until, null);
    }
    // Nobody looks at the panel again: only the window's own time closes it.
    if (reason === "unattended") {
      f.advance(600000);
      f.timers.tick(600000);
    }
    if (reason === "logout") f.account.logout();
    if (reason === "switch") f.signIn("second");
    if (reason === "logout" || reason === "switch") assert.equal(f.links.state().until, null);
    if (reason === "claim") {
      const phone = await f.review();
      f.links.decide(phone.id, true);
      await phone.claim(phone.code);
    }
    await waitFor(() => entry(f, place).origin.stringValue === "", `address gone after ${reason}`);
    assert.equal(entry(f, place).instance.stringValue, target.instance);
    assert.deepEqual((await f.discover()).targets, []);
  }
});

test("an opening that is stopped, signed out or repeated before its answer leaves no address behind", async (t) => {
  for (const reason of ["stop", "logout", "again"]) {
    const f = fixture(t);
    const answer = Promise.withResolvers<void>();
    f.holdOpening(answer.promise);
    const opening = [f.call("link_window", { enabled: true })];
    if (reason === "again") opening.push(f.call("link_window", { enabled: true }));
    await waitFor(() => f.records.size > 0, "entry stored");
    if (reason === "stop") await f.links.configure(false);
    if (reason === "logout") f.account.logout();
    f.holdOpening(undefined);
    answer.resolve();
    const opened = (await Promise.all(opening)).filter((r) => r.ok).length;
    assert.equal(opened, reason === "again" ? 1 : 0);
    const listed = () =>
      [...f.records.values()].filter((raw) => JSON.parse(raw).fields.origin.stringValue === origin).length;
    await waitFor(() => listed() === opened, `only an open window is listed after ${reason}`);
    if (reason === "again") await f.links.configure(false);
    assert.equal(listed(), 0);
  }
});

test("the directory never holds more than sixteen entries of a kind, and a place in use is never the one taken", async (t) => {
  const f = fixture(t);
  const taken = (kind: string) => [...f.records.keys()].filter((k) => k.includes(`/${kind}/`)).length;
  for (let i = 0; i < 40; i++) {
    await f.enable();
    await f.begin();
    assert.equal((await f.call("link_window", { enabled: false })).ok, true);
    if (i % 3 === 2) f.advance(2 * 3600000);
    f.signIn("first");
  }
  assert.ok(taken("windows") <= 16 && taken("proofs") <= 16);
});

test("with every place resting, the window and the phone give up after a few tries", async (t) => {
  const f = fixture(t);
  await f.enable();
  const directory = await f.discover();
  const target = directory.targets[0];
  assert.ok(target);
  const until = { timestampValue: new Date(target.until).toISOString() };
  for (const n of "0123456789abcdef") {
    f.records.set(`${root}/proofs/${n}`, JSON.stringify({ fields: { proof: { stringValue: n }, until } }));
    if (n !== target.instance[0])
      f.records.set(`${root}/windows/${n}`, JSON.stringify({ fields: { origin: { stringValue: "" }, until } }));
  }
  await assert.rejects(directory.request(target), /unavailable/);
  assert.equal(f.proofTries(), 8);
  assert.equal(f.requests.length, 0, "nothing reaches the computer without a proof");
  await f.call("link_window", { enabled: false });
  assert.equal((await f.call("link_window", { enabled: true })).ok, false);
  assert.equal(f.links.state().until, null);
});

test("another proof in the same place does not stand for this one", async (t) => {
  const f = fixture(t);
  await f.enable();
  await f.begin();
  const sent = f.requests[0];
  assert.ok(sent?.proof && sent.instance);
  const proof = `${sent.proof.slice(0, 1)}${"0".repeat(63)}`;
  assert.equal((await f.call("link_request", { instance: sent.instance, proof })).ok, false);
});
