import { useLayoutEffect, useRef, useState } from "react";
import { draftOf, keepDraft } from "../../data/drafts.ts";
import { dictationDraft, dictationSelection } from "./dictationDraft.ts";

/** The textarea and the microphone both edit the same saved draft. React moves the caret to the end
 * on a controlled value replacement, so restore the selection before the browser paints. */
export function useDictationField(id: string, text: string) {
  const field = useRef<HTMLTextAreaElement>(null);
  const merge = useRef<ReturnType<typeof dictationDraft> | undefined>(undefined);
  const [live, setLive] = useState("");
  const restore = useRef<(() => void) | undefined>(undefined);
  const composing = useRef(false);
  const pending = useRef<(() => void) | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const paint = (words: string, final: boolean) => {
    if (composing.current) {
      pending.current = () => paint(words, final);
      return;
    }
    merge.current ??= dictationDraft();
    const next = merge.current(draftOf(id), words);
    if (final) merge.current = undefined;
    preserveSelection(next.text);
    setLive(final ? "" : next.live);
    keepDraft(id, next.text);
  };
  const preserveSelection = (text: string) => {
    const next = { text };
    const el = field.current;
    if (el && el.value !== next.text) {
      const selection = dictationSelection(el.value, next.text, el.selectionStart, el.selectionEnd);
      const direction = el.selectionDirection;
      const scroll = el.scrollTop;
      restore.current = () => {
        if (el.value !== next.text) return;
        el.setSelectionRange(selection.start, selection.end, direction);
        el.scrollTop = selection.follow ? el.scrollHeight : scroll;
      };
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a committed draft change can move the selection
  useLayoutEffect(() => {
    restore.current?.();
    restore.current = undefined;
  }, [text]);
  const composition = (active: boolean) => {
    composing.current = active;
    setEditing(active);
    if (!active) {
      pending.current?.();
      pending.current = undefined;
    }
  };
  return {
    field,
    live,
    paint,
    composition,
    editing,
    preserveSelection,
    snapshot: () => merge.current?.snapshot(),
    reset: () => {
      merge.current = undefined;
      setLive("");
    },
  };
}
