// Reads a stored file from the core in bounded blocks. Apart from client.ts so the panel's first load does not carry it.
import { type ApxClient, ApxError } from "./client.ts";
import type { ApxErrorShape } from "./frames.ts";

type Variant = "poster" | "preview";

/** Hands each block to `write` once it is whole: only the current block is retried, never one already written. */
export async function downloadMedia(
  client: ApxClient,
  id: string,
  write: (chunk: Uint8Array<ArrayBuffer> | string, total: number) => void,
  variant?: Variant,
): Promise<{ bytes: number; mime: string }> {
  let offset = 0;
  let total: number | undefined;
  for (;;) {
    let part: Awaited<ReturnType<typeof mediaBlock>>;
    try {
      part = await mediaBlock(client, id, offset, total, variant);
    } catch (error) {
      if (error instanceof ApxError || client.cancelled) throw error;
      part = await mediaBlock(client, id, offset, total, variant);
    }
    if (!part) {
      if (variant) throw new Error("Preview unsupported");
      const legacy = await client.call("media.get", { id });
      write(legacy.data, legacy.bytes);
      return { bytes: legacy.bytes, mime: legacy.mime };
    }
    write(part.chunk, part.bytes);
    offset += part.chunk.length;
    total = part.bytes;
    if (offset === total) return { bytes: total, mime: part.mime };
  }
}

/** One block, or undefined from an older core that only answers the whole file as JSON. */
async function mediaBlock(
  client: ApxClient,
  id: string,
  offset: number,
  total: number | undefined,
  variant?: Variant,
): Promise<{ chunk: Uint8Array<ArrayBuffer>; bytes: number; mime: string } | undefined> {
  const res = await client.request("media.get", { id, offset, variant }, undefined, true);
  if (!res.ok || res.headers.get("content-type") !== "application/octet-stream") {
    const { error } = (await res.json()) as { error?: ApxErrorShape };
    if (!offset && error?.code === "bad_request" && error.message === "invalid params") return undefined;
    throw new ApxError(error ?? { code: "internal", message: "File unavailable" });
  }
  const bytes = Number(res.headers.get("x-apx-size") ?? NaN);
  const chunk = new Uint8Array(await res.arrayBuffer());
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < offset ||
    (total !== undefined && total !== bytes) ||
    res.headers.get("x-apx-offset") !== String(offset) ||
    chunk.length !== Math.min(variant ? 256 * 1024 : 1024 * 1024, bytes - offset)
  )
    throw new Error("Incomplete download");
  return { chunk, bytes, mime: decodeURIComponent(res.headers.get("x-apx-type") ?? "application/octet-stream") };
}
