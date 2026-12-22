// Image and voice services (owner-only settings) and what they make. An agent draws or speaks only into its own
// thread, through the same methods.

import { open } from "node:fs/promises";
import { isLocalSpeechRequest, LOCAL_SPEECH_DEADLINE_MS } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { badRequest, errorMessage, notFound, unavailable } from "../errors.ts";
import { chatPreviews } from "../services/chat-preview.ts";
import type { Services } from "../services/registry.ts";
import type { CallContext } from "./context.ts";
import { readableMedia } from "./media-access.ts";
import type { Handlers } from "./router.ts";

const failed = (err: unknown) => unavailable(errorMessage(err, 2000));

/** The thread a result belongs to: an agent's own, whatever it asked for. */
const threadOf = (ctx: CallContext, asked: string | undefined) => (ctx.agent ? ctx.agent.thread_id : asked);

export function mediaHandlers(services: Services, store: Store, home?: string) {
  const preview = home ? chatPreviews(home) : undefined;
  return {
    "services.list": async ({ kind }) => ({
      services: await services.info(kind),
      image_defaults: services.imageDefaults(),
    }),
    "services.set": async ({ id, service, api_key }) => {
      services.set(id, service, api_key);
      return { services: await services.info() };
    },
    "services.test": ({ service, id, api_key }) => services.test(service, id, api_key),
    "services.order": async ({ kind, ids }) => {
      services.order(kind, ids);
      return { services: await services.info(kind) };
    },
    "services.defaults": (d) => services.setImageDefaults(d),

    "media.image": async ({ references: ids, ...p }, ctx) => {
      const thread = threadOf(ctx, p.thread);
      const references = (ids ?? []).map((id) => {
        const ref = services.imageReference(id, thread);
        if (!ref) throw badRequest(`${id} is not an image in this chat`);
        return ref;
      });
      try {
        const r = await services.image({ ...p, thread, references }, AbortSignal.timeout(11 * 60_000));
        return {
          media: r.media.map((m) => ({ id: m.id, mime: m.mime })),
          service: r.service.label,
          ...(r.model ? { model: r.model } : {}),
          skipped: r.skipped,
        };
      } catch (err) {
        throw failed(err);
      }
    },
    "media.speak": async (p, ctx) => {
      try {
        const deadline = isLocalSpeechRequest(p) ? LOCAL_SPEECH_DEADLINE_MS : 2 * 60_000;
        const r = await services.speak({ ...p, thread: threadOf(ctx, p.thread) }, AbortSignal.timeout(deadline));
        return { media: { id: r.media.id, mime: r.media.mime }, service: r.service.label, skipped: r.skipped };
      } catch (err) {
        throw failed(err);
      }
    },
    "media.shared": (query) => store.sharedFiles.list(query),
    "media.get": async ({ id, offset, variant }, ctx) => {
      const source = readableMedia(store, id, ctx);
      if (variant && (offset === undefined || !source.mime.startsWith("video/") || !preview))
        throw badRequest("Invalid video variant");
      const record =
        variant && preview
          ? await preview(source, variant).catch(() => {
              throw unavailable("Preview unavailable");
            })
          : source;
      if (offset !== undefined) {
        const { bytes, mime } = record;
        if (offset > bytes || (offset === bytes && bytes)) throw badRequest("Invalid media offset");
        const file = await open(record.path, "r").catch(() => undefined);
        if (!file) throw notFound("Media unavailable");
        try {
          if ((await file.stat()).size !== bytes) throw unavailable("Incomplete file");
          const block = Buffer.alloc(Math.min(variant ? 256 * 1024 : 1024 * 1024, bytes - offset));
          const { bytesRead } = await file.read(block, 0, block.length, offset);
          if (bytesRead !== block.length) throw unavailable("Incomplete file");
          ctx.mediaChunk?.(block, offset, bytes, mime);
          return { mime, bytes, data: ctx.mediaChunk ? "" : block.toString("base64") };
        } finally {
          await file.close();
        }
      }
      if (ctx.mediaJson) {
        const file = await open(record.path, "r").catch(() => undefined);
        if (!file) throw notFound("Media unavailable");
        try {
          if ((await file.stat()).size !== record.bytes) throw unavailable("Incomplete file");
          const data = await file.readFile();
          if (data.length !== record.bytes) throw unavailable("Incomplete file");
          ctx.mediaJson(data, record.mime);
          return { mime: record.mime, bytes: data.length, data: "" };
        } finally {
          await file.close();
        }
      }
      const m = services.read(id);
      if (!m) throw notFound(`media ${id}`);
      return { mime: m.mime, data: m.data.toString("base64"), bytes: m.data.length };
    },
  } satisfies Partial<Handlers>;
}
