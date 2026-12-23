import { downloadMedia as readMedia } from "@apx/protocol/media-download";
import { client } from "./client.ts";

/** Caller owns the URL. Keep binary blocks out of JS once the browser has them. */
export async function attachmentUrl(id: string): Promise<string> {
  const parts: Blob[] = [];
  const { mime, bytes } = await readMedia(client, id, (chunk) => {
    if (typeof chunk !== "string") {
      parts.push(new Blob([chunk]));
      return;
    }
    for (let i = 0; i < chunk.length; i += 65536) {
      const raw = atob(chunk.slice(i, i + 65536));
      const data = new Uint8Array(raw.length);
      for (let j = 0; j < raw.length; j++) data[j] = raw.charCodeAt(j);
      parts.push(new Blob([data]));
    }
  });
  const blob = new Blob(parts, { type: mime });
  if (blob.size !== bytes) throw new Error("Incomplete download");
  return URL.createObjectURL(blob);
}

const cache = new Map<string, Promise<string>>();

/** An object URL for a media file; the same promise for every part that shows it. */
export function mediaUrl(id: string): Promise<string> {
  let p = cache.get(id);
  if (!p) {
    p = attachmentUrl(id);
    // A failed load is not cached: the next render can try again.
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}

/** Saves a media file APX holds to the person's downloads, under its own name. */
export async function downloadMedia(id: string, name: string): Promise<void> {
  const a = document.createElement("a");
  a.href = await mediaUrl(id);
  a.download = name;
  a.click();
}

const widgetCache = new Map<string, Promise<Blob>>();
/** Files kept for widgets that redraw (a theme change reloads the frame); the oldest go first. */
const WIDGET_CACHE_MAX = 24;

/** A project file or stored media a widget shows, read through surfaces.media (the core checks the scope). */
export function widgetMedia(surface: string, version: number, ref: string): Promise<Blob> {
  const key = `${surface}@${version}:${ref}`;
  let p = widgetCache.get(key);
  if (!p) {
    p = client.call("surfaces.media", { surface, ref }).then(({ mime, data }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      return new Blob([bytes], { type: mime });
    });
    p.catch(() => widgetCache.delete(key));
    widgetCache.set(key, p);
    for (const old of widgetCache.keys()) {
      if (widgetCache.size <= WIDGET_CACHE_MAX) break;
      widgetCache.delete(old);
    }
  }
  return p;
}

const posters = new Map<string, Promise<string | undefined>>();

/** An object URL for a video's poster frame, or undefined when the core cannot make one. */
export function posterUrl(id: string): Promise<string | undefined> {
  let p = posters.get(id);
  if (!p) {
    p = client.call("media.poster", { media_id: id }).then(({ data }) => {
      if (!data) return undefined;
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      return URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
    });
    p.catch(() => posters.delete(id));
    posters.set(id, p);
  }
  return p;
}
