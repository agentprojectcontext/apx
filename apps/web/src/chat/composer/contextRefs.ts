// What the owner adds to a message as context from the composer's + menu: a project, a chat, a task or a file. Kept per
// chat like its draft, shown as chips, and told to the agent with the message.
import { useSyncExternalStore } from "react";

export type ContextRef = {
  kind: "project" | "chat" | "task" | "file" | "widget";
  id: string;
  label: string;
  /** The message is about this task (threads.send `about_task`): its agent hears the words themselves. */
  about?: true;
};

const refs = new Map<string, readonly ContextRef[]>();
const listeners = new Set<() => void>();
const NONE: readonly ContextRef[] = [];

const changed = () => {
  for (const l of listeners) l();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

const WIDGETS_KEY = "apx.widgetContext";
const readWidgets = (): Record<string, ContextRef> => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(WIDGETS_KEY) ?? "{}");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(
      Object.entries(stored).filter(
        ([, value]) =>
          value && value.kind === "widget" && typeof value.id === "string" && typeof value.label === "string",
      ),
    );
  } catch {
    return {};
  }
};
function saveWidget(chat: string): void {
  try {
    const widgets = readWidgets();
    const widget = refs.get(chat)?.find((r) => r.kind === "widget");
    delete widgets[chat];
    if (widget) widgets[chat] = widget;
    localStorage.setItem(WIDGETS_KEY, JSON.stringify(Object.fromEntries(Object.entries(widgets).slice(-100))));
  } catch {}
}
export const refsOf = (chat: string): readonly ContextRef[] => {
  if (!refs.has(chat)) {
    const widget = readWidgets()[chat];
    if (widget) refs.set(chat, [widget]);
  }
  return refs.get(chat) ?? NONE;
};

export function addRef(chat: string, ref: ContextRef): void {
  const all = refsOf(chat);
  // A message is about one task: picking another, or the same one that was only context, takes its place.
  const now = ref.about ? all.filter((r) => !r.about && !(r.kind === ref.kind && r.id === ref.id)) : all;
  if (now.some((r) => r.kind === ref.kind && r.id === ref.id)) return;
  refs.set(chat, [...now, ref]);
  saveWidget(chat);
  changed();
}

export function removeRef(chat: string, ref: ContextRef): void {
  refs.set(
    chat,
    refsOf(chat).filter((r) => !(r.kind === ref.kind && r.id === ref.id)),
  );
  saveWidget(chat);
  changed();
}

/** Takes them for a message being sent; `restore` gives them back when it could not go. */
export function takeRefs(chat: string): readonly ContextRef[] {
  const now = refsOf(chat);
  if (now.length) {
    refs.delete(chat);
    saveWidget(chat);
    changed();
  }
  return now;
}

export function restoreRefs(chat: string, back: readonly ContextRef[]): void {
  // A task picked since stays: the one given back would send the next words to the wrong task.
  const picked = refsOf(chat).some((r) => r.about);
  for (const r of back) if (!r.about || !picked) addRef(chat, r);
}

export function useContextRefs(chat: string): readonly ContextRef[] {
  return useSyncExternalStore(subscribe, () => refsOf(chat));
}

/**
 * The message with what was added to it, as a block after the owner's words the agent reads: each by its kind, its
 * name and its id (or a file's path), so the agent can open it with its tools.
 */
export function withRefs(words: string, given: readonly ContextRef[]): string {
  const added = given.filter((r) => !r.about);
  if (!added.length) return words;
  const lines = added.map((r) => (r.kind === "file" ? `- file: ${r.id}` : `- ${r.kind} ${r.id}: ${r.label}`));
  return `${words}\n\n[context the owner added]\n${lines.join("\n")}`;
}
