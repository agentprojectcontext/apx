import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import {
  inFreePlace,
  linkBinding,
  linkStatement,
  PhonePlaceTaken,
  phoneBinding,
  phoneCode,
  phoneDirectory,
  phoneOrigin,
  phonePhrase,
  phonePlace,
  phoneProof,
} from "@apx/protocol/phone-link";
import type { Store } from "../domain/store.ts";
import { unauthorized, unavailable } from "../errors.ts";
import type { Account } from "./session.ts";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const random = () => randomBytes(32).toString("hex");
const invalid = () => unauthorized("phone_link_closed");
type Entry = { fields?: { proof?: { stringValue?: string }; until?: { timestampValue?: string } } };
type Pending = { id: string; proof: string; until: number; phrase?: string; code?: string; approval?: string };
type Window = {
  instance: string;
  identity: ReturnType<typeof windowIdentity>;
  uid: string;
  until: number;
  current: () => boolean;
  requests: Map<string, Pending>;
  seen: Set<string>;
  checking: Set<string>;
};
type Options = {
  account: Account;
  store: Store;
  project: string | undefined;
  url: string | undefined;
  now: () => number;
  send: typeof fetch;
};

async function directory(send: typeof fetch, token: string, path: string, method: "GET" | "PATCH", body?: unknown) {
  const res = await send(path, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(7000),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 403) throw new PhonePlaceTaken();
  if (!res.ok) throw invalid();
  return (await res.json()) as Entry;
}

// A fresh key per opt-in binds the directory entry to this running core and this session.
function windowIdentity(uid: string, origin: string) {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const instance = digest(linkBinding(uid, origin, publicKey));
  return {
    instance,
    publicKey,
    sign(proof: string, id: string, until: number, purpose: "request" | "approved" | "grant", device?: string) {
      const message = linkStatement(instance, proof, id, until, purpose, device);
      return sign("sha256", Buffer.from(message), pair.privateKey).toString("base64");
    },
  };
}

export function createPhoneLinks({ account, store, project, url, now, send }: Options) {
  const origin = project ? phoneOrigin(url) : undefined;
  let active: Window | undefined;
  let revision = 0;
  const resolve = (r: Pending) => store.notifications.resolve("agent", `phone-link:${r.id}`);
  const forget = () => {
    revision++;
    const old = active;
    active = undefined;
    if (old) for (const r of old.requests.values()) resolve(r);
    return old;
  };
  const root = (uid: string) => phoneDirectory(project ?? "", uid);
  const removeListing = (old: Window) =>
    account
      .withSession(async (s) => {
        if (s.uid !== old.uid) return;
        // Naming the instance too has the rules refuse a late close once another computer took the place.
        const mask = "updateMask.fieldPaths=origin&updateMask.fieldPaths=instance";
        await directory(send, s.idToken, `${root(s.uid)}/${phonePlace("windows", old.instance)}?${mask}`, "PATCH", {
          fields: { origin: { stringValue: "" }, instance: { stringValue: old.instance } },
        });
      })
      .catch(() => undefined);
  const live = () => {
    if (active && (active.until <= now() || !active.current())) {
      const old = forget();
      if (old) void removeListing(old);
    }
    if (active)
      for (const [id, r] of active.requests)
        if (r.until <= now()) {
          active.requests.delete(id);
          resolve(r);
        }
    return active;
  };
  const configure = async (enabled: boolean) => {
    if (!enabled) {
      const old = forget();
      if (old) await removeListing(old);
      return;
    }
    if (!origin || live() || account.status().pending) throw invalid();
    const expected = ++revision;
    await account
      .withSession(async (s) => {
        const until = now() + 590_000;
        const identity = await inFreePlace(async () => {
          const made = windowIdentity(s.uid, origin);
          await directory(send, s.idToken, `${root(s.uid)}/${phonePlace("windows", made.instance)}`, "PATCH", {
            fields: {
              instance: { stringValue: made.instance },
              origin: { stringValue: origin },
              until: { timestampValue: new Date(until).toISOString() },
            },
          });
          return made;
        });
        const { instance } = identity;
        if (!s.current() || expected !== revision || until <= now()) throw invalid();
        active = {
          uid: s.uid,
          instance,
          identity,
          until,
          current: s.current,
          requests: new Map(),
          seen: new Set(),
          checking: new Set(),
        };
      })
      .catch(() => {
        throw unavailable("phone_link_unavailable");
      });
  };
  const request = async (instance: string, proof: string) => {
    if (active?.instance !== instance) throw invalid();
    const w = live();
    if (!w || w.seen.size >= 16 || w.seen.has(proof) || w.checking.has(proof) || w.checking.size >= 4) throw invalid();
    // Bound unauthenticated I/O separately; only verified proofs consume the one-use allowance.
    w.checking.add(proof);
    let expiry: number;
    try {
      expiry = await account.withSession(async (s) => {
        if (w.uid !== s.uid || w !== live()) throw invalid();
        const doc = await directory(send, s.idToken, `${root(s.uid)}/${phonePlace("proofs", proof)}`, "GET");
        if (doc.fields?.proof?.stringValue !== proof) throw invalid();
        return Date.parse(doc.fields?.until?.timestampValue ?? "");
      });
    } catch {
      throw invalid();
    } finally {
      w.checking.delete(proof);
    }
    const until = Math.min(expiry, now() + 180_000, w.until);
    if (!Number.isFinite(until) || until <= now() || w !== live() || w.seen.size >= 16) throw invalid();
    w.seen.add(proof);
    const id = random();
    w.requests.set(id, { id, proof, until });
    return { id, until, public_key: w.identity.publicKey, signature: w.identity.sign(proof, id, until, "request") };
  };
  return {
    available: () => Boolean(origin && account.status().profile),
    configure,
    request,
    state() {
      const w = live();
      return {
        origin: origin ?? null,
        signed_in: Boolean(origin && account.status().profile),
        until: w?.until ?? null,
        // An approved request stays listed until it is claimed: the phone still asks for its code.
        requests: [...(w?.requests.values() ?? [])].flatMap(({ id, phrase, code, until, approval }) =>
          phrase && code ? [{ id, phrase, code, until, approved: Boolean(approval) }] : [],
        ),
      };
    },
    decide(id: string, approve: boolean) {
      const w = live();
      const r = w?.requests.get(id);
      if (!r || !w || r.approval || !r.phrase) throw invalid();
      if (approve) r.approval = w.identity.sign(r.proof, id, r.until, "approved");
      else w.requests.delete(id);
      resolve(r);
    },
    status(id: string, secret: string, deviceHash: string) {
      const w = active?.requests.has(id) ? live() : undefined;
      const r = w?.requests.get(id);
      if (!w || !r || digest(phoneProof(w.instance, deviceHash, secret)) !== r.proof)
        return { state: "closed" as const };
      // The phrase needs the phone's opening, sent after the id is fixed, so no endpoint can choose an id to match one.
      if (!r.phrase) {
        const shown = digest(phoneBinding(w.instance, r.proof, id, secret));
        r.phrase = phonePhrase(shown);
        r.code = phoneCode(shown);
        const en = store.settings.get("owner_language") === "en";
        store.notifications.add({
          kind: "agent",
          ref: `phone-link:${id}`,
          title: en ? "Review an Android pairing request" : "Revisá una solicitud de vinculación de Android",
        });
      }
      return r.approval ? { state: "approved" as const, signature: r.approval } : { state: "waiting" as const };
    },
    finish(id: string, action: "cancel" | "claim", secret: string, deviceHash: string) {
      if (!active?.requests.has(id)) throw invalid();
      const w = live();
      const r = w?.requests.get(id);
      if (!w || !r) throw invalid();
      const cancel = action === "cancel" ? secret : digest(secret);
      if (digest(phoneProof(w.instance, deviceHash, cancel)) !== r.proof) throw invalid();
      if (action === "cancel") {
        w.requests.delete(id);
        resolve(r);
        return { canceled: true as const };
      }
      // The cancel preimage cannot claim. No await between checking consent, consuming it and issuing the key.
      if (!r.approval || !r.phrase) throw invalid();
      forget();
      void removeListing(w);
      const device = store.devices.registerAndroid(`Android · ${r.phrase.slice(-4)}`, deviceHash);
      if (!device) throw invalid();
      return { device, signature: w.identity.sign(r.proof, id, r.until, "grant", device.id) };
    },
  };
}
