// Idempotency keys need secure randomness in browsers, Node and native clients.
type RandomSource = {
  randomUUID?: () => string;
  getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;
};

/** Web Crypto also works on HTTP origins where randomUUID is unavailable. */
export function secureRequestKey(source: RandomSource = globalThis.crypto): string {
  if (source?.randomUUID) return source.randomUUID();
  if (!source?.getRandomValues) throw new Error("This client needs a secure request key generator");
  const bytes = source.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** How long a failed send's key waits for its resend: past it, the same words are a new message. */
const RESEND_MS = 60_000;

/**
 * The key a draft is sent with. A send that failed gives its draft back with its key: sending it again as it is, soon,
 * reuses it, so the core answers with the message it may already have saved instead of making a second one.
 */
export function draftKeys(make: () => string = secureRequestKey, now: () => number = Date.now) {
  let kept: { draft: string; key: string; at: number } | undefined;
  return {
    /** The key for this draft: the given-back one when it is the same draft sent again, else a new one. */
    take(draft: string): string {
      const again = kept?.draft === draft && now() - kept.at < RESEND_MS;
      const key = again && kept ? kept.key : make();
      kept = undefined;
      return key;
    },
    giveBack(draft: string, key: string): void {
      kept = { draft, key, at: now() };
    },
    /** The person changed what they had written: the same words typed again are a new message. */
    edited(): void {
      kept = undefined;
    },
  };
}
