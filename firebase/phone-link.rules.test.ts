import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { test } from "node:test";
import { testConfig } from "../apps/core/src/config.ts";
import { say, scriptedLlm } from "../apps/core/src/engine/testkit.ts";
import { APX_ACCOUNT_SESSION } from "../apps/core/src/secret-names.ts";
import { createCore } from "../apps/core/src/server.ts";
import { tempDir } from "../apps/core/src/testkit/platform.ts";
import { ApxClient } from "../packages/protocol/src/client.ts";
import { phoneDirectory, phonePlace } from "../packages/protocol/src/phone-link.ts";
import { discoverPhones } from "../packages/protocol/src/phone-link-client.ts";

const project = "demo-apx-phone";
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host || !/^(127\.0\.0\.1|localhost):[0-9]+$/.test(host)) throw new Error("Local Firestore emulator required");
const local = (url: string) => url.replace("https://firestore.googleapis.com", `http://${host}`);
const token = (uid: string, verified = true, provider = "google.com", audience = project) => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ sub: uid, user_id: uid, aud: audience, iss: `https://securetoken.google.com/${audience}`, iat: 1, exp: 4102444800, email_verified: verified, firebase: { sign_in_provider: provider, identities: {} } })}.`;
};
const origin = "https://apx.example.com";
const config = { project, apiKey: "public-key", phoneLink: true, webClientId: "fixture" };
const uid = "first";
const documents = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
const headers = (bearer: string | undefined) => ({
  ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
  "content-type": "application/json",
});
const send = (path: string, bearer: string | undefined, method: string, body?: unknown) =>
  fetch(`${documents}/${path}`, {
    method,
    headers: headers(bearer),
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).then((r) => r.status);
const at = (ms: number) => ({ timestampValue: new Date(Date.now() + ms).toISOString() });
const hour = 3600000;
/** An entry as time left it: the emulator's clock cannot be moved, so the past is written as the administrator. */
const seed = async (path: string, fields: unknown) =>
  assert.equal(await send(path, "owner", "PATCH", { fields }), 200, path);
const hashIn = (slot: string, rest = "a") => slot + rest.repeat(63);

test("private phone directory, verified Google only, local owner decision, one-use APX device and revocation", async () => {
  const dir = tempDir();
  const key = randomUUID();
  const core = await createCore(
    testConfig({ home: dir.path, token: key, accountClient: JSON.stringify(config), publicUrl: origin }),
    {
      quiet: true,
      llm: scriptedLlm(() => say("ok")),
      phoneDirectoryFetch: async (url, init) => {
        assert.equal(new URL(String(url)).origin, "https://firestore.googleapis.com");
        return fetch(local(String(url)), init);
      },
    },
  );
  try {
    core.secrets.set(
      APX_ACCOUNT_SESSION,
      JSON.stringify({
        uid,
        idToken: token(uid),
        refreshToken: "unused",
        expires: Date.now() + 3600000,
        profile: { id: "0123abcd", name: "Acme", photo: "", handle: "" },
      }),
    );
    const owner = new ApxClient({ url: core.url, token: key });
    assert.equal((await owner.call("system.health", {})).code_sha, core.identity.code_sha);
    const discover = () =>
      discoverPhones(config, "fixture", {
        hash: async (v) => createHash("sha256").update(v).digest("hex"),
        random: async () => randomBytes(32).toString("hex"),
        now: Date.now,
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
          const site = new URL(url).origin;
          if (site === "https://identitytoolkit.googleapis.com")
            return Response.json({ localId: uid, idToken: token(uid) });
          if (site === "https://firestore.googleapis.com") return fetch(local(url), init);
          assert.equal(site, origin);
          assert.equal(init.headers.authorization, undefined);
          return fetch(url.replace(origin, core.url), init);
        },
      });
    await owner.call("devices.link_window", { enabled: true });
    const directory = await discover();
    const target = directory.targets[0];
    assert.ok(target);
    const path = local(`${phoneDirectory(project, uid)}/${phonePlace("windows", target.instance)}`);
    for (const user of [undefined, token("second"), token(uid, false), token(uid, true, "password")])
      assert.equal((await fetch(path, { headers: headers(user) })).status, 403);
    const request = await directory.request(target);
    assert.deepEqual((await owner.call("devices.link_state", {})).requests, []);
    assert.equal(await request.status(), "waiting");
    const pending = await owner.call("devices.link_state", {});
    assert.equal(pending.requests[0]?.phrase, request.phrase);
    const code = pending.requests[0]?.code ?? "";
    await assert.rejects(request.claim(code));
    const copiedLinkStatus = async () => {
      const result = await fetch(`${core.url}/rpc/devices.link_status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: request.id }),
      });
      assert.equal((await result.json()).ok, false);
    };
    await copiedLinkStatus();
    assert.equal(await request.status(), "waiting");
    await owner.call("devices.link_decide", { id: request.id, approve: true });
    await copiedLinkStatus();
    assert.equal(await request.status(), "approved");
    await assert.rejects(request.claim(code === "000000" ? "111111" : "000000"), /mismatch/);
    const creds = await request.claim(code);
    await assert.rejects(request.claim(code));
    const phone = new ApxClient({ url: core.url, token: creds.token });
    await assert.rejects(phone.call("devices.link_window", { enabled: true }));
    assert.equal((await phone.call("devices.list", {})).devices[0]?.id, creds.device);
    await owner.call("devices.revoke", { id: creds.device });
    await assert.rejects(phone.call("devices.list", {}));
    // The claim closed the window: its address is gone from the directory, its place rests.
    const { waitFor } = await import("../apps/core/src/testkit/platform.ts");
    await waitFor(async () => (await discover()).targets.length === 0, "the address leaves the directory");
    const left = await (await fetch(path, { headers: headers(token(uid)) })).json();
    assert.equal(left.fields.origin.stringValue, "");
    assert.equal(left.fields.instance.stringValue, target.instance);
  } finally {
    await core.close();
    await dir.remove();
  }
});

const windows = (user: string) => `phoneLinks/${user}/windows`;
const proofs = (user: string) => `phoneLinks/${user}/proofs`;
const listing = (slot: string, ms = 60000) => ({
  instance: { stringValue: hashIn(slot) },
  origin: { stringValue: origin },
  until: at(ms),
});
const proving = (slot: string, ms = 60000) => ({ proof: { stringValue: hashIn(slot) }, until: at(ms) });
const google = (user: string) => token(user);

test("an entry has one shape, one size and a short life", async () => {
  const me = "shape";
  const w = windows(me);
  const text = (stringValue: string) => ({ stringValue });
  for (const [slot, fields] of [
    ["b", listing("b", 601000)],
    ["b", listing("b", -1000)],
    ["b", { ...listing("b"), until: text("later") }],
    ["b", { ...listing("b"), approved: { booleanValue: true } }],
    ["b", { ...listing("b"), note: text("x".repeat(500000)) }],
    ["b", { ...listing("b"), origin: text("http://apx.example.com") }],
    ["b", { ...listing("b"), origin: text("") }],
    ["b", { ...listing("b"), origin: text(`https://${"a".repeat(260)}.example.com`) }],
    ["b", { ...listing("b"), origin: text("https://apx.example.com/path") }],
    ["b", { ...listing("b"), instance: text("b".repeat(65)) }],
    ["b", { ...listing("b"), instance: text(`b${"A".repeat(63)}`) }],
    ["b", { ...listing("b"), instance: { integerValue: "1" } }],
    ["b", listing("c")],
    ["b", { origin: text(origin), until: at(60000) }],
    ["b", { instance: text(hashIn("b")), until: at(60000) }],
    ["B", listing("B")],
    ["g", listing("g")],
    ["bb", listing("b")],
    [hashIn("b"), listing("b")],
    [".*", listing("b")],
  ] as const)
    assert.equal(
      await send(`${w}/${slot}`, google(me), "PATCH", { fields }),
      403,
      `${slot} ${JSON.stringify(fields).slice(0, 200)}`,
    );
  for (const [slot, fields] of [
    ["c", proving("c", 181000)],
    ["c", proving("c", -1000)],
    ["c", { ...proving("c"), approved: { booleanValue: true } }],
    ["c", { ...proving("c"), key: text("x") }],
    ["c", proving("d")],
    ["c", { until: at(60000) }],
    [hashIn("c"), proving("c")],
  ] as const)
    assert.equal(
      await send(`${proofs(me)}/${slot}`, google(me), "PATCH", { fields }),
      403,
      `${slot} ${JSON.stringify(fields)}`,
    );
  // Nothing else can be kept under an account's directory.
  for (const path of [`phoneLinks/${me}`, `phoneLinks/${me}/other/a`, `${w}/a/proofs/${hashIn("a")}`])
    assert.equal(await send(path, google(me), "PATCH", { fields: listing("a") }), 403, path);
});

test("a place is written once, closed once and used again only an hour after it expired", async () => {
  const me = "places";
  const w = `${windows(me)}/b`;
  const put = (path: string, fields: unknown, mask = "") => send(`${path}${mask}`, google(me), "PATCH", { fields });
  const close = "?updateMask.fieldPaths=origin&updateMask.fieldPaths=instance";
  const gone = { origin: { stringValue: "" }, instance: { stringValue: hashIn("b") } };
  assert.equal(await put(w, listing("b")), 200);
  // Neither the address nor the lifetime can move while it is listed.
  assert.equal(await put(w, listing("b", 120000)), 403);
  assert.equal(await put(w, { ...listing("b"), origin: { stringValue: "https://b.example.com" } }), 403);
  assert.equal(await put(w, { until: at(120000) }, "?updateMask.fieldPaths=until"), 403);
  assert.equal(await put(w, { ...gone, until: at(-hour) }, `${close}&updateMask.fieldPaths=until`), 403);
  assert.equal(await put(w, { ...gone, instance: { stringValue: hashIn("b", "c") } }, close), 403, "someone else's");
  assert.equal(await send(w, google(me), "DELETE"), 403);
  assert.equal(await put(w, gone, close), 200);
  assert.equal(await put(w, gone, close), 403, "closing again writes nothing");
  assert.equal(await put(w, listing("b")), 403, "closing does not free the place");
  const p = `${proofs(me)}/c`;
  assert.equal(await put(p, proving("c")), 200);
  assert.equal(await put(p, proving("c", 90000)), 403);
  assert.equal(await send(p, google(me), "DELETE"), 403);
  for (const [path, fresh] of [
    [`${windows(me)}/d`, listing],
    [`${proofs(me)}/d`, proving],
  ] as const) {
    await seed(path, fresh("d", -hour + 60000));
    assert.equal(await put(path, fresh("d")), 403, "still resting");
    await seed(path, fresh("d", -hour - 60000));
    assert.equal(await put(path, fresh("d")), 200, "free again");
  }
  // A window whose computer went away is still closed by it, and a closed one stays resting.
  await seed(`${windows(me)}/e`, listing("e", -60000));
  assert.equal(await put(`${windows(me)}/e`, { ...gone, instance: { stringValue: hashIn("e") } }, close), 200);
  assert.equal(await put(`${windows(me)}/e`, listing("e")), 403);
});

test("an account that keeps writing keeps sixteen entries of a kind, whatever one commit carries", async () => {
  const me = "many";
  const results: number[] = [];
  for (let i = 0; i < 64; i++) {
    const slot = (i % 16).toString(16);
    const rest = "0123"[Math.floor(i / 16)] ?? "0";
    results.push(
      await send(`${windows(me)}/${slot}`, google(me), "PATCH", {
        fields: { ...listing(slot), instance: { stringValue: hashIn(slot, rest) } },
      }),
    );
    results.push(
      await send(`${proofs(me)}/${slot}`, google(me), "PATCH", {
        fields: { ...proving(slot), proof: { stringValue: hashIn(slot, rest) } },
      }),
    );
  }
  assert.equal(results.filter((status) => status === 200).length, 32);
  const name = (slot: string) => `projects/${project}/databases/(default)/documents/${proofs("batch")}/${slot}`;
  const commit = (writes: unknown[]) =>
    fetch(`${documents}:commit`, {
      method: "POST",
      headers: headers(google("batch")),
      body: JSON.stringify({ writes }),
    }).then((r) => r.status);
  const once = { update: { name: name("a"), fields: proving("a") } };
  assert.equal(await commit([once, { delete: name("a") }]), 403);
  assert.equal(await commit([once, { update: { name: name("b"), fields: proving("c") } }]), 403);
  // Several writes to one place in one commit leave one entry, and the place rests after it.
  assert.equal(await commit([once, { update: { name: name("a"), fields: proving("a", 90000) } }]), 200);
  assert.equal(await commit([once]), 403);
});

test("only the account itself, verified by Google, sees its entries, and only while they last", async () => {
  const me = "reader";
  const query = (over: Record<string, unknown> = {}) => ({
    structuredQuery: {
      from: [{ collectionId: "windows" }],
      where: { fieldFilter: { field: { fieldPath: "until" }, op: "GREATER_THAN", value: at(1000) } },
      limit: 16,
      ...over,
    },
  });
  const list = (bearer: string | undefined, body: unknown, parent = `phoneLinks/${me}`) =>
    send(`${parent}:runQuery`, bearer, "POST", body);
  assert.equal(await send(`${windows(me)}/a`, google(me), "PATCH", { fields: listing("a") }), 200);
  assert.equal(await send(`${proofs(me)}/a`, google(me), "PATCH", { fields: proving("a") }), 200);
  assert.equal(await send(`${windows(me)}/a`, google(me), "GET"), 200);
  assert.equal(await send(`${proofs(me)}/a`, google(me), "GET"), 200);
  assert.equal(await list(google(me), query()), 200);
  assert.equal(await list(google(me), query({ limit: 17 })), 403);
  assert.equal(await list(google(me), query({ where: undefined })), 403);
  assert.equal(await list(google(me), query({ from: [{ collectionId: "proofs" }] })), 403);
  const everyone = { structuredQuery: { from: [{ collectionId: "windows", allDescendants: true }], limit: 5 } };
  assert.equal(
    (
      await fetch(`${documents}:runQuery`, {
        method: "POST",
        headers: headers(google(me)),
        body: JSON.stringify(everyone),
      })
    ).status,
    403,
  );
  await seed(`${windows(me)}/f`, listing("f", -1000));
  await seed(`${proofs(me)}/f`, proving("f", -1000));
  assert.equal(await send(`${windows(me)}/f`, google(me), "GET"), 403);
  assert.equal(await send(`${proofs(me)}/f`, google(me), "GET"), 403);
  for (const bearer of [
    undefined,
    google("someone-else"),
    token(me, false),
    token(me, true, "password"),
    token(me, true, "anonymous"),
    token(me, true, "custom"),
  ]) {
    assert.equal(await list(bearer, query()), 403);
    for (const kind of [windows(me), proofs(me)]) {
      assert.equal(await send(`${kind}/a`, bearer, "GET"), 403);
      assert.equal(await send(`${kind}/a`, bearer, "DELETE"), 403);
      const fields = kind === windows(me) ? listing("e") : proving("e");
      assert.equal(await send(`${kind}/e`, bearer, "PATCH", { fields }), 403);
    }
    const close = "?updateMask.fieldPaths=origin";
    assert.equal(
      await send(`${windows(me)}/a${close}`, bearer, "PATCH", { fields: { origin: { stringValue: "" } } }),
      403,
    );
  }
});

test("finding a phone opens nothing else: profiles, copies and usage reports answer as they did", async () => {
  const me = "bystander";
  assert.equal(await send(`${windows(me)}/a`, google(me), "PATCH", { fields: listing("a") }), 200);
  for (const path of [
    `users/${me}`,
    "accountIds/0123abcd",
    "accountHandles/acme",
    `artifactAccounts/${me}/slots/0`,
    "artifactOwners/0123abcd",
    "publicArtifacts/0123abcd",
    `installs/${randomUUID()}`,
    "phoneLinkPreviewAccounts/bystander",
  ])
    assert.equal(await send(path, google(me), "PATCH", { fields: listing("a") }), 403, path);
});
