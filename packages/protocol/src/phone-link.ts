/** Only HTTPS origins can carry the device key. This value is part of both commitments. */
export function phoneOrigin(value: string | undefined): string | undefined {
  if (!value || value.length > 255 || !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.origin === value && url.hostname.includes(".") && !/^[\d.]+$/.test(url.hostname)) return value;
  } catch {
    return;
  }
}

export const linkBinding = (uid: string, url: string, publicKey: string) =>
  JSON.stringify(["apx-link-v2", uid, url, publicKey]);
export const phoneProof = (instance: string, deviceHash: string, cancel: string) =>
  JSON.stringify(["apx-proof-v2", instance, deviceHash, cancel]);
export const linkStatement = (
  instance: string,
  proof: string,
  id: string,
  until: number,
  purpose: "request" | "approved" | "grant",
  device?: string,
) => JSON.stringify(["apx-link-v2", purpose, instance, proof, id, until, device ?? null]);
/** The phrase's input. `reveal` is the phone's commitment opening, sent only after the request id is fixed. */
export const phoneBinding = (instance: string, proof: string, request: string, reveal: string) =>
  JSON.stringify(["apx-phone-v2", instance, proof, request, reveal]);

/** A short comparison string, never a code accepted by a handler. */
export function phonePhrase(digest: string) {
  const words = [
    "alto",
    "atlas",
    "azul",
    "coco",
    "delta",
    "eco",
    "faro",
    "flor",
    "gato",
    "lima",
    "luna",
    "mapa",
    "nube",
    "puma",
    "roca",
    "sol",
  ];
  return `${[...digest.slice(0, 4)].map((n) => words[Number.parseInt(n, 16)]).join(" ")} ${digest.slice(4, 8).toUpperCase()}`;
}

/** Shown only on the computer; the phone checks what the person types against its own copy before it claims. */
export const phoneCode = (digest: string) =>
  String(Number.parseInt(digest.slice(8, 16), 16) % 1_000_000).padStart(6, "0");

export const phoneHex = /^[0-9a-f]{64}$/;

export function phoneDirectory(project: string, uid: string) {
  if (!/^[a-z][a-z0-9-]{4,62}$/.test(project) || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid))
    throw new Error("invalid_identity");
  return `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/phoneLinks/${uid}`;
}

/** Where the directory keeps an entry: one of sixteen places per account, by the entry's first digit. */
export const phonePlace = (kind: "windows" | "proofs", entry: string) => `${kind}/${entry.slice(0, 1)}`;
export class PhonePlaceTaken extends Error {}
/** A place rests for an hour after use: `write` makes a new entry, so another place, each time one is refused. */
export async function inFreePlace<T>(write: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof PhonePlaceTaken) || tries === 8) throw error;
    }
  }
}
