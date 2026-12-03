// Earlier pages of a chat that opened on its newest messages; loaded with the transcript's top row.
import { t } from "../i18n/index.ts";
import { FIRST_PAGE } from "./actions.ts";
import { client } from "./client.ts";
import { notify } from "./notices.ts";
import { data } from "./state.ts";

const reading = new Map<string, Promise<void>>();

/** The page of messages before the oldest one in memory, put in front of it. */
export function loadOlder(id: string): Promise<void> {
  const pending = reading.get(id);
  if (pending) return pending;
  const read = readOlder(id).finally(() => reading.delete(id));
  reading.set(id, read);
  return read;
}

/** Read back only for an explicit message jump, stopping if it is replaced or the source is unavailable. */
export async function loadMessage(id: string, message: string, current: () => boolean): Promise<void> {
  while (current() && !data.get().messages[id]?.some((m) => m.id === message)) {
    if (!data.get().older[id]) return;
    const first = data.get().messages[id]?.[0]?.id;
    await loadOlder(id);
    if (data.get().messages[id]?.[0]?.id === first) return;
  }
}

async function readOlder(id: string): Promise<void> {
  if (data.get().older[id] !== "more") return;
  const first = data.get().messages[id]?.find((m) => !m.id.startsWith("local_"));
  if (!first) return;
  data.set((s) => ({ older: { ...s.older, [id]: "loading" } }));
  try {
    const r = await client.call("threads.get", { thread: id, limit: FIRST_PAGE, before: first.seq, trim: true });
    data.set((s) => {
      const here = s.messages[id] ?? [];
      const known = new Set(here.map((m) => m.id));
      const { [id]: _done, ...older } = s.older;
      return {
        messages: { ...s.messages, [id]: [...r.messages.filter((m) => !known.has(m.id)), ...here] },
        runs: { ...Object.fromEntries(r.runs.map((run) => [run.id, run])), ...s.runs },
        older: r.more ? { ...older, [id]: "more" } : older,
      };
    });
  } catch {
    data.set((s) => ({ older: { ...s.older, [id]: "more" } }));
    notify(t("chat.olderFailed"));
  }
}
