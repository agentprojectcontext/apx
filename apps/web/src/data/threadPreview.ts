import type { Thread } from "@apx/protocol";
import { noticeKey } from "@apx/protocol/notice-key";
import { stickerPreviewNeedsSource, stickerPreviewText } from "@apx/protocol/sticker-display";
import { useCallback, useEffect } from "react";
import { addPack, isKey, type T, useT } from "../i18n/index.ts";
import { loadThread, wasForgotten } from "./actions.ts";
import { useData } from "./state.ts";

type Line = Pick<Thread, "preview" | "preview_notice">;

/**
 * A chat's last line for a list. When it is how a turn ended, that notice in the language on screen: its texts load
 * with the first one shown, and until then the line is empty rather than in another language.
 */
export function useSaid(threads: ReadonlyArray<Line | undefined>): (thread: Line) => string {
  const t = useT();
  const noticed = threads.some((th) => th?.preview_notice);
  useEffect(() => {
    if (noticed) void addPack("notices");
  }, [noticed]);
  return useCallback((thread) => worded(thread, t, isKey), [t]);
}

export function worded({ preview, preview_notice: notice }: Line, t: T, has: typeof isKey): string {
  if (!notice) return preview;
  const key = noticeKey(notice);
  if (has(key)) return t(key, notice.vars);
  // A code of a newer core has no text here; "run.failed" tells whether the texts are loaded.
  return has("notice.run.failed") ? preview : "";
}

/** Any capped opening tag can also be a literal caption: resolve that ambiguity from the original message. */
export function useThreadPreview(thread: Thread | undefined): string {
  const said = useSaid([thread]);
  const preview = thread ? said(thread) : "";
  const messages = useData((s) => (thread ? s.messages[thread.id] : undefined));
  const load = useData((s) => (thread ? s.threadLoad[thread.id] : undefined));
  const needsSource = stickerPreviewNeedsSource(preview);
  const source = needsSource
    ? messages
        ?.toReversed()
        .flatMap((m) => m.parts)
        .find((p) => p.type === "text" && p.text.startsWith(preview))
    : undefined;
  useEffect(() => {
    // One dropped to keep memory light stays so: reading it back would drop another.
    if (thread && needsSource && !messages && !load && !wasForgotten(thread.id)) void loadThread(thread.id);
  }, [thread, needsSource, messages, load]);
  // A list shows one plain line: bold's marks would only be asterisks there.
  return stickerPreviewText(preview, source?.type === "text" ? source.text : "").replaceAll("**", "");
}
