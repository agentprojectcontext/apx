// The pictures and small copies APX makes of the videos in chats, kept by their media's id: one whose video was
// deleted goes too, so nothing of a deleted chat stays behind in a cache.
import fs from "node:fs/promises";
import path from "node:path";

/** Relative to the home, written with `/`. */
export const CHAT_VIDEO = "cache/chat-video-v1";
const POSTERS = "media/posters";
/** Both folders name their files after the media: `<id>-<version>.<variant>` and `<id>.jpg`. */
const MEDIA_ID = /^(med_[0-9a-z]+)[-.]/;
const HALF_MADE = /\.partial$|\.part\.jpg$/;

/** Removes what is kept of media `kept` no longer knows. One being made now is left for the next pass. */
export async function pruneVideoCaches(
  home: string,
  kept: (mediaId: string) => boolean,
): Promise<{ files: number; freed_bytes: number }> {
  let files = 0;
  let freed = 0;
  for (const rel of [CHAT_VIDEO, POSTERS]) {
    const dir = path.join(home, ...rel.split("/"));
    // A folder that is a link leads outside the home: nothing there is APX's to remove.
    if (!(await fs.lstat(dir).catch(() => undefined))?.isDirectory()) continue;
    for (const name of await fs.readdir(dir).catch(() => [])) {
      const id = MEDIA_ID.exec(name)?.[1];
      if (!id || HALF_MADE.test(name) || kept(id)) continue;
      const file = path.join(dir, name);
      const st = await fs.lstat(file).catch(() => undefined);
      if (!st?.isFile()) continue;
      const gone = await fs.unlink(file).then(
        () => true,
        () => false,
      );
      if (!gone) continue;
      files++;
      freed += st.size;
    }
  }
  return { files, freed_bytes: freed };
}
