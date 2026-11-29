// The composer's calls: attachments, dictation and the chat's own model.

import fs from "node:fs";
import nodePath from "node:path";
import { ownerAgentOf } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import { audienceOf } from "../engine/audience.ts";
import type { Caller } from "../engine/permissions.ts";
import { badRequest, errorMessage, notFound, unauthorized, unavailable } from "../errors.ts";
import { readStoredAttachmentAsync, saveLocalAttachment } from "../services/attachment-files.ts";
import type { Services } from "../services/registry.ts";
import { pruneTaskUploads, saveUpload } from "../services/uploads.ts";
import { checkFolderPolicy, folderPolicyVersion } from "../tools/folder-policy.ts";
import type { Access, FolderThread } from "../tools/folders.ts";
import type { CallContext } from "./context.ts";
import { readableMedia } from "./media-access.ts";
import type { Handlers } from "./router.ts";

export function composerHandlers(deps: {
  store: Store;
  home: string;
  services: Services;
  /** The thread the calling agent's tool call runs with (engine/permissions.ts forCaller): never the store's own. */
  scopeOf(caller: Caller): FolderThread | undefined;
  /** Where `file` is, by the folder rule every tool follows (folders.ts), or why it is refused. */
  locate(thread: FolderThread, file: string): Access | Promise<Access>;
  /** `session`: the CLI whose own session the chat is (only that CLI runs there). */
  checkModel(ref: string, session: string | undefined): string | undefined;
}) {
  const { store } = deps;
  pruneTaskUploads(store);
  /** Audio from another chat the owner's agent may read for the owner (DECISIONS.md#d-271); contacts' stays sealed. */
  const ownersAgentHears = (id: string, ctx: CallContext) => {
    if (!ctx.agent || !ownerAgentOf(store, ctx)) return false;
    try {
      readableMedia(store, id, ctx);
      return true;
    } catch {
      return false;
    }
  };
  return {
    "media.attach": async ({ path, document }, ctx) => {
      const caller = ctx.agent;
      const run = caller && store.runs.get(caller.run_id);
      const thread = caller && store.threads.get(caller.thread_id);
      if (!caller || !thread || run?.agent_id !== caller.id || run.thread_id !== thread.id || run.state !== "working")
        throw unauthorized("only the running agent can attach a file to its own chat");
      const checkLive = () => {
        const currentRun = store.runs.get(caller.run_id);
        const currentThread = store.threads.get(thread.id);
        if (currentRun?.agent_id !== caller.id || currentRun.thread_id !== thread.id || currentRun.state !== "working")
          throw unauthorized("only the running agent can attach a file to its own chat");
        if (!currentThread || audienceOf(store, currentThread).kind !== "owner")
          throw unauthorized("local files can only be attached in the owner's chats");
      };
      checkLive();
      if (/^med_[0-9a-f]{16}$/.test(path)) {
        if (document) throw badRequest("use a file path for a document source");
        const source = readableMedia(store, path, ctx);
        try {
          const bytes = await readStoredAttachmentAsync(source.path);
          checkLive();
          readableMedia(store, path, ctx);
          if (source.thread_id === thread.id)
            return {
              media: {
                id: source.id,
                kind: source.kind,
                mime: source.mime,
                bytes: source.bytes,
                name: source.prompt ?? source.id,
              },
            };
          const m = saveUpload(
            deps.home,
            store,
            {
              name: source.prompt ?? source.id,
              mime: source.mime,
              bytes,
              thread: thread.id,
            },
            20 * 1024 * 1024,
          );
          return { media: { id: m.id, kind: m.kind, mime: m.mime, bytes: m.bytes, name: m.name } };
        } catch {
          throw badRequest("media file unavailable or over 20 MB");
        }
      }
      // Judged as the call itself was: the agent's mode, reach and the folders the owner lent it (DECISIONS.md#d-115).
      const scope = deps.scopeOf(caller);
      if (!scope) throw unauthorized("only the running agent can attach a file to its own chat");
      const version = folderPolicyVersion(store, scope);
      try {
        const where = await deps.locate(scope, path);
        checkLive();
        checkFolderPolicy(store, scope, version);
        if ("refused" in where) throw new Error(`refused: ${where.refused}`);
        if (!where.binding) throw new Error("file does not exist or changed while authorizing; try again");
        const m = await saveLocalAttachment(
          deps.home,
          store,
          where.base,
          thread.id,
          where.at,
          document,
          () => {
            checkLive();
            checkFolderPolicy(store, scope, version);
          },
          where.binding,
        );
        const rel = nodePath.relative(where.base, where.at).split(nodePath.sep).join("/");
        return {
          media: { id: m.id, kind: m.kind, mime: m.mime, bytes: m.bytes, name: m.name },
          ...(document && { source: { path: rel, ...(where.scratch && { scratch: true }) } }),
        };
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
    },
    "media.discard": ({ id }) => {
      if (!store.taskAttachments.pending(id)) return { discarded: id };
      const m = store.media.get(id);
      if (m) fs.rmSync(m.path, { force: true });
      store.media.remove(id);
      return { discarded: id };
    },
    "media.upload": ({ name, mime, data, thread, task_asset }) => {
      if (task_asset) pruneTaskUploads(store);
      if (task_asset && thread) throw badRequest("a temporary task upload has no source chat");
      if (thread && !store.threads.get(thread)) throw notFound(`thread ${thread}`);
      let saved: string | undefined;
      try {
        return store.tx(() => {
          const m = saveUpload(deps.home, store, { name, mime, bytes: Buffer.from(data, "base64"), thread });
          saved = m.path;
          if (task_asset) store.taskAttachments.stage(m.id);
          return { media: { id: m.id, kind: m.kind, mime: m.mime, bytes: m.bytes, name: m.name } };
        });
      } catch (err) {
        if (saved) fs.rmSync(saved, { force: true });
        throw badRequest(errorMessage(err));
      }
    },
    "media.transcribe": async ({ data, mime, media_id, thread }, ctx) => {
      // Anyone but the owner transcribes only audio already in the chat it runs in (file_read on an audio file).
      if (ctx.actor !== "human" && (!media_id || !ctx.agent || thread !== ctx.agent.thread_id))
        throw unauthorized("an agent transcribes only audio attached in its own chat");
      if (thread && !store.threads.get(thread)) throw notFound(`thread ${thread}`);
      const media = media_id ? store.media.get(media_id) : undefined;
      const elsewhere = !!media?.thread_id && media.thread_id !== thread;
      if (media_id && (media?.kind !== "audio" || media.service || (elsewhere && !ownersAgentHears(media_id, ctx))))
        throw badRequest(`no audio upload ${media_id} in this chat`);
      const stored = media ? deps.services.read(media.id) : undefined;
      if (media && !stored) throw notFound(`audio ${media.id}`);
      if (!deps.services.hasKind("transcription"))
        throw unavailable("no transcription engine is set up (Settings › Voice and calls)");
      try {
        const r = await deps.services.transcribe(
          { bytes: stored?.data ?? Buffer.from(data ?? "", "base64"), mime: stored?.mime ?? mime ?? "", thread, media },
          AbortSignal.timeout(3 * 60_000),
        );
        return { text: r.text, service: r.media.service ?? "" };
      } catch (err) {
        throw unavailable(errorMessage(err, 500));
      }
    },
    "media.listen": async ({ data, mime }) => {
      try {
        const text = await deps.services.listen(Buffer.from(data, "base64"), mime, AbortSignal.timeout(20_000));
        return { text: text ?? "", live: text !== undefined };
      } catch (err) {
        throw unavailable(errorMessage(err, 300));
      }
    },
    "threads.model": ({ thread, model_choice }) => {
      const t = store.threads.get(thread);
      if (!t) throw notFound(`thread ${thread}`);
      const why = model_choice?.model ? deps.checkModel(model_choice.model, t.engine) : undefined;
      if (why) throw badRequest(why);
      store.threads.mergeContext(thread, { model_choice: model_choice ?? undefined });
      return model_choice ? { model_choice } : {};
    },
  } satisfies Partial<Handlers>;
}
