import { Directory, File, Paths } from "expo-file-system";
import type { ApxClient } from "../protocol";

type Notify = (uri: string) => void;
const loading = new Map<string, Promise<string>>();
function authority() {
  try {
    const { requireOptionalNativeModule } = require("expo-modules-core") as {
      requireOptionalNativeModule: (name: string) => { previewAuthority?: () => string | null } | null;
    };
    return requireOptionalNativeModule("ApxVoice")?.previewAuthority?.();
  } catch {
    return null;
  }
}

/** Never mix preview files with the originals offered to Share and Save. */
export function videoPreview(client: ApxClient, id: string, variant: "poster" | "preview", ready?: Notify) {
  const key = `${id}.${variant === "poster" ? "webp" : "mp4"}`;
  const pending = loading.get(key);
  if (pending) return pending;
  const job = fetchPreview(client, id, key, variant, ready);
  loading.set(key, job);
  const clear = () => loading.delete(key);
  job.then(clear, clear);
  return job;
}
async function fetchPreview(client: ApxClient, id: string, key: string, variant: "poster" | "preview", ready?: Notify) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid video");
  const dir = new Directory(Paths.cache, "chat-preview-v1");
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, key);
  if (file.exists && file.size > 0) return file.uri;
  if (file.exists) file.delete();
  const temp = new File(dir, `${key}.part`);
  temp.create({ overwrite: true });
  let stream: string | undefined;
  try {
    const handle = temp.open();
    const result = await client
      .downloadMedia(
        id,
        (chunk, total) => {
          if (typeof chunk === "string") throw new Error("Invalid preview");
          handle.writeBytes(chunk);
          if (ready && variant === "preview" && !stream && chunk.length < total) {
            const host = authority();
            if (host) {
              stream = `content://${host}/${key}?bytes=${total}`;
              ready(stream);
            }
          }
        },
        variant,
      )
      .finally(() => handle.close());
    if (!result.bytes || temp.size !== result.bytes) throw new Error("Incomplete preview");
    temp.move(file);
    return stream ?? file.uri;
  } catch (error) {
    if (temp.exists) temp.delete();
    throw error;
  }
}
