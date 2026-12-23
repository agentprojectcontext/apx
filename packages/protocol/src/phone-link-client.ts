import { ApxClient, type ClientOptions, type ClientReply } from "./client.ts";
import {
  inFreePlace,
  linkBinding,
  linkStatement,
  PhonePlaceTaken,
  phoneBinding,
  phoneCode,
  phoneDirectory,
  phoneHex,
  phoneOrigin,
  phonePhrase,
  phonePlace,
  phoneProof,
} from "./phone-link.ts";

export type LinkConfig = { project: string; apiKey: string; webClientId: string };
type Target = { instance: string; url: string; until: number };
type Text = { stringValue?: string };
type Document = { fields?: { instance?: Text; origin?: Text; until?: { timestampValue?: string } } };
type Send = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
    redirect: "error";
    credentials: "omit";
  },
) => Promise<ClientReply>;
type Transport = {
  send: Send;
  random: () => Promise<string>;
  deviceToken: () => string;
  verify: (key: string, statement: string, signature: string) => Promise<boolean>;
  hash: (text: string) => Promise<string>;
  requestKey: NonNullable<ClientOptions["requestKey"]>;
  now: () => number;
};

// Bound native inputs before decoding the public key and DER ECDSA signature.
const p256Spki = /^MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQg[A-Za-z0-9+/]{88}==$/;
function verifyStatement(transport: Transport, key: string, message: string, signature: string) {
  return (
    typeof signature === "string" &&
    /^[a-zA-Z0-9+/]{8,96}={0,2}$/.test(signature) &&
    transport.verify(key, message, signature)
  );
}

export async function discoverPhones(config: LinkConfig, googleId: string, transport: Transport) {
  const { send, now, random, hash, requestKey } = transport;
  const post = (url: string, options: Omit<Parameters<Send>[1], "credentials" | "redirect">) =>
    send(url, { ...options, redirect: "error", credentials: "omit" });
  const cloud = async (url: string, body: unknown, token?: string, method = "POST") => {
    const res = await post(url, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 403) throw new PhonePlaceTaken("unavailable");
    if (res.status !== 200) throw new Error("unavailable");
    return res.json() as Promise<unknown>;
  };
  const { localId: uid, idToken } = (await cloud(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(config.apiKey)}`,
    {
      requestUri: "http://localhost",
      postBody: `id_token=${encodeURIComponent(googleId)}&providerId=google.com`,
      autoCreate: false,
      returnSecureToken: true,
    },
  )) as { localId: string; idToken: string };
  if (typeof uid !== "string" || !idToken) throw new Error("identity");
  const root = phoneDirectory(config.project, uid);
  const entries = (await cloud(
    `${root}:runQuery`,
    {
      structuredQuery: {
        from: [{ collectionId: "windows" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "until" },
            op: "GREATER_THAN",
            value: { timestampValue: new Date(now() + 15000).toISOString() },
          },
        },
        orderBy: [{ field: { fieldPath: "until" }, direction: "DESCENDING" }],
        limit: 16,
      },
    },
    idToken,
  )) as { document?: Document }[];
  const targets: Target[] = [];
  for (const { document: d } of entries) {
    const instance = d?.fields?.instance?.stringValue ?? "";
    const url = phoneOrigin(d?.fields?.origin?.stringValue);
    const until = Date.parse(d?.fields?.until?.timestampValue ?? "");
    if (url && phoneHex.test(instance) && until > now() && !targets.some((t) => t.url === url))
      targets.push({ instance, url, until });
  }
  return {
    targets,
    async request(target: Target) {
      if (!targets.includes(target) || target.until <= now()) throw new Error("closed");
      const { instance, url } = target;
      const token = transport.deviceToken();
      if (!/^apxd_[a-zA-Z0-9_-]{43}$/.test(token)) throw new Error("unavailable");
      const device_hash = await hash(token);
      const expires = Math.min(target.until, now() + 150000);
      const { secret, cancel, proof } = await inFreePlace(async () => {
        const secret = await random();
        if (!phoneHex.test(secret)) throw new Error("unavailable");
        const cancel = await hash(secret);
        const proof = await hash(phoneProof(instance, device_hash, cancel));
        await cloud(
          `${root}/${phonePlace("proofs", proof)}`,
          { fields: { proof: { stringValue: proof }, until: { timestampValue: new Date(expires).toISOString() } } },
          idToken,
          "PATCH",
        );
        return { secret, cancel, proof };
      });
      const client = new ApxClient({ url, requestKey, post, timeoutMs: 35000 });
      const { id, until, public_key, signature } = await client.call("devices.link_request", { instance, proof });
      if (
        !phoneHex.test(id) ||
        !Number.isSafeInteger(until) ||
        until > expires ||
        until <= now() ||
        !p256Spki.test(public_key) ||
        (await hash(linkBinding(uid, url, public_key))) !== instance ||
        !(await verifyStatement(transport, public_key, linkStatement(instance, proof, id, until, "request"), signature))
      )
        throw new Error("unverified");
      // Neither side can steer these: the id is fixed before the endpoint learns `cancel`.
      const shown = await hash(phoneBinding(instance, proof, id, cancel));
      const code = phoneCode(shown);
      let misses = 0;
      return {
        id,
        url,
        until,
        phrase: phonePhrase(shown),
        status: async () => {
          const result = await client.call("devices.link_status", { id, secret: cancel, device_hash });
          if (
            result.state === "approved" &&
            !(await verifyStatement(
              transport,
              public_key,
              linkStatement(instance, proof, id, until, "approved"),
              result.signature,
            ))
          )
            throw new Error("unverified");
          return result.state;
        },
        cancel: async () => {
          await client.call("devices.link_finish", { id, device_hash, secret: cancel, action: "cancel" });
        },
        // The code appears only on the computer that holds this request: an address listed by someone else cannot
        // show it there, so the phone never claims on a computer the person is not looking at.
        claim: async (typed: string) => {
          if (typed !== code) {
            if (++misses < 5) throw new Error("mismatch");
            await client
              .call("devices.link_finish", { id, device_hash, secret: cancel, action: "cancel" })
              .catch(() => undefined);
            throw new Error("locked");
          }
          if (until <= now()) throw new Error("closed");
          const result = await client.call("devices.link_finish", { id, device_hash, secret, action: "claim" });
          if (
            !("device" in result) ||
            !result.device?.id ||
            until <= now() ||
            !(await verifyStatement(
              transport,
              public_key,
              linkStatement(instance, proof, id, until, "grant", result.device.id),
              result.signature,
            ))
          )
            throw new Error("unverified");
          return { url, token, device: result.device.id };
        },
      };
    },
  };
}
