import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { before, test } from "node:test";
import { testConfig } from "../apps/core/src/config.ts";
import { say, scriptedLlm } from "../apps/core/src/engine/testkit.ts";
import { APX_ACCOUNT_SESSION } from "../apps/core/src/secret-names.ts";
import { createCore } from "../apps/core/src/server.ts";
import { tempDir } from "../apps/core/src/testkit/platform.ts";
import { ApxClient } from "../packages/protocol/src/client.ts";
import { phoneDirectory } from "../packages/protocol/src/phone-link.ts";
import { discoverPhones } from "../packages/protocol/src/phone-link-client.ts";

import { phonePreviewRules } from "./phone-preview.ts";

const project = "demo-apx-phone-preview";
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
const previewRoot = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
const grant = async (user: string, until: number, root = previewRoot) => {
  const result = await fetch(`${root}/phoneLinkPreviewAccounts/${user}`, {
    method: "PATCH",
    headers: { authorization: "Bearer owner", "content-type": "application/json" },
    body: JSON.stringify({ fields: { until: { timestampValue: new Date(until).toISOString() } } }),
  });
  assert.equal(result.status, 200);
};
before(async () => {
  const result = await fetch(`http://${host}/emulator/v1/projects/${project}:securityRules`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content: phonePreviewRules() }] } }),
  });
  assert.equal(result.status, 200, await result.text());
  await grant(uid, Date.now() + 3600000);
});

test("shared rules deny phone writes and preview accounts cannot grant themselves access", async () => {
  const fields = {
    origin: { stringValue: origin },
    until: { timestampValue: new Date(Date.now() + 60000).toISOString() },
  };
  const patch = (url: string, user: string, audience = project, data: Record<string, unknown> = fields) =>
    fetch(url, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token(user, true, "google.com", audience)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ fields: data }),
    });
  const window = (user: string) => `${previewRoot}/phoneLinks/${user}/windows/${"a".repeat(64)}`;
  const shared = previewRoot.replace(project, "demo-apx-artifacts");
  await grant(uid, Date.now() + 3600000, shared);
  assert.equal(
    (await patch(`${shared}/phoneLinks/${uid}/windows/${"a".repeat(64)}`, uid, "demo-apx-artifacts")).status,
    403,
  );
  assert.equal((await patch(window("unlisted"), "unlisted")).status, 403);
  for (const user of [uid, "unlisted"]) {
    const path = `${previewRoot}/phoneLinkPreviewAccounts/${user}`;
    assert.equal((await patch(path, user, project, { until: fields.until })).status, 403);
    assert.equal((await fetch(path, { headers: { authorization: `Bearer ${token(user)}` } })).status, 403);
    assert.equal(
      (await fetch(path, { method: "DELETE", headers: { authorization: `Bearer ${token(user)}` } })).status,
      403,
    );
  }
  await grant("expired", Date.now() - 1000);
  await grant("future", Date.now() + 48 * 3600000);
  assert.equal((await patch(window("expired"), "expired")).status, 403);
  assert.equal((await patch(window("future"), "future")).status, 403);
});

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
    const path = local(`${phoneDirectory(project, uid)}/windows/${target.instance}`);
    for (const user of [undefined, token("second"), token(uid, false), token(uid, true, "password")]) {
      const headers: Record<string, string> = user ? { authorization: `Bearer ${user}` } : {};
      assert.equal((await fetch(path, { headers })).status, 403);
      assert.equal(
        (
          await fetch(`${path}/proofs/${"f".repeat(64)}`, {
            method: "PATCH",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ fields: { until: { timestampValue: new Date(Date.now() + 60000).toISOString() } } }),
          })
        ).status,
        403,
      );
    }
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
  } finally {
    await core.close();
    await dir.remove();
  }
});

test("directory entries are immutable, bounded, short-lived and invisible to other accounts", async () => {
  await grant("second", Date.now() + 3600000);
  const at = (ms: number) => ({ timestampValue: new Date(Date.now() + ms).toISOString() });
  const send = (path: string, user: string | undefined, method: string, body?: unknown) =>
    fetch(`${previewRoot}/${path}`, {
      method,
      headers: { ...(user ? { authorization: `Bearer ${token(user)}` } : {}), "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).then((r) => r.status);
  const windows = `phoneLinks/${uid}/windows`;
  const id = "b".repeat(64);
  const entry = { origin: { stringValue: origin }, until: at(60000) };
  for (const [name, fields] of [
    [id, { ...entry, until: at(601000) }],
    [id, { ...entry, until: at(-1000) }],
    [id, { ...entry, until: { stringValue: "later" } }],
    [id, { ...entry, approved: { booleanValue: true } }],
    [id, { ...entry, origin: { stringValue: "http://apx.example.com" } }],
    [id, { ...entry, origin: { stringValue: `https://${"a".repeat(260)}.example.com` } }],
    [id, { until: entry.until }],
    ["B".repeat(64), entry],
    ["b".repeat(63), entry],
  ] as const)
    assert.equal(await send(`${windows}/${name}`, uid, "PATCH", { fields }), 403, JSON.stringify(fields));
  assert.equal(await send(`${windows}/${id}`, uid, "PATCH", { fields: entry }), 200);
  // No update rule: neither the owner nor another account can move the address or extend the lifetime.
  assert.equal(await send(`${windows}/${id}`, uid, "PATCH", { fields: { ...entry, until: at(120000) } }), 403);
  assert.equal(
    await send(`${windows}/${id}`, uid, "PATCH", {
      fields: { ...entry, origin: { stringValue: "https://b.example.com" } },
    }),
    403,
  );
  const proof = `${windows}/${id}/proofs/${"c".repeat(64)}`;
  for (const fields of [
    { until: at(181000) },
    { until: at(60000), approved: { booleanValue: true } },
    { until: at(60000), key: { stringValue: "x" } },
  ])
    assert.equal(await send(proof, uid, "PATCH", { fields }), 403, JSON.stringify(fields));
  assert.equal(
    await send(`${windows}/${"d".repeat(64)}/proofs/${"c".repeat(64)}`, uid, "PATCH", { fields: { until: at(60000) } }),
    403,
  );
  assert.equal(await send(proof, uid, "PATCH", { fields: { until: at(60000) } }), 200);
  assert.equal(await send(proof, uid, "PATCH", { fields: { until: at(90000) } }), 403);
  assert.equal(await send(proof, uid, "DELETE"), 403);
  const query = (limit: number) => ({
    structuredQuery: {
      from: [{ collectionId: "windows" }],
      where: { fieldFilter: { field: { fieldPath: "until" }, op: "GREATER_THAN", value: at(1000) } },
      limit,
    },
  });
  const list = (user: string | undefined, body: unknown, parent = `phoneLinks/${uid}`) =>
    send(`${parent}:runQuery`, user, "POST", body);
  assert.equal(await list(uid, query(20)), 200);
  assert.equal(await list(uid, query(21)), 403);
  assert.equal(await list(uid, { structuredQuery: { from: [{ collectionId: "windows" }], limit: 20 } }), 403);
  // Proofs cannot be listed, and no account can read across accounts with a collection-group query.
  assert.equal(
    await list(uid, { structuredQuery: { from: [{ collectionId: "proofs" }], limit: 5 } }, `${windows}/${id}`),
    403,
  );
  assert.equal(
    (
      await fetch(`${previewRoot}:runQuery`, {
        method: "POST",
        headers: { authorization: `Bearer ${token(uid)}`, "content-type": "application/json" },
        body: JSON.stringify({
          structuredQuery: { from: [{ collectionId: "windows", allDescendants: true }], limit: 5 },
        }),
      })
    ).status,
    403,
  );
  for (const user of [undefined, "second"]) {
    assert.equal(await list(user, query(20)), 403);
    assert.equal(await send(`${windows}/${id}`, user, "GET"), 403);
    assert.equal(await send(proof, user, "GET"), 403);
    assert.equal(await send(`${windows}/${id}`, user, "DELETE"), 403);
    assert.equal(await send(`${windows}/${"e".repeat(64)}`, user, "PATCH", { fields: entry }), 403);
    assert.equal(
      await send(`${windows}/${id}/proofs/${"e".repeat(64)}`, user, "PATCH", { fields: { until: at(60000) } }),
      403,
    );
  }
  assert.equal(await send(`${windows}/${id}`, uid, "DELETE"), 200);
});
