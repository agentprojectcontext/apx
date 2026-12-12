// A delivered file stays where its turn showed it; the task keeps a durable copy for the next agent to read.
import type { Message, Part, Task } from "@apx/protocol";
import type { MediaRecord } from "../domain/media.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";

type FilePart = Extract<Part, { type: "file" | "image" }> & { media_id: string };

/** How a file shows in a conversation. */
function partOf(m: MediaRecord): FilePart {
  const name = m.prompt ?? m.id;
  return m.kind === "image"
    ? { type: "image", media_id: m.id, mime: m.mime, alt: name }
    : { type: "file", media_id: m.id, mime: m.mime, name, bytes: m.bytes };
}

/** The files and images APX keeps that an answer showed (not pictures from the web), in order, once each. */
function filesIn(parts: Part[]): FilePart[] {
  const out: FilePart[] = [];
  for (const p of parts) {
    const id = p.type === "file" || p.type === "image" ? p.media_id : undefined;
    if (id && !out.some((o) => o.media_id === id)) out.push({ ...p, media_id: id } as FilePart);
  }
  return out;
}

/** The file references an answer carries to its asker, without copying the file into the model's text. */
export function filesNote(parts: Part[]): string {
  const files = filesIn(parts);
  if (!files.length) return "";
  const name = (p: FilePart) => (p.type === "file" ? p.name : p.alt || p.media_id);
  return `Files it showed: ${files.map((p) => `${name(p)} (${p.media_id})`).join(", ")}.`;
}

/** `answer` with the files its run showed named under it. */
export function withFilesNote(
  store: Store,
  run: RunRecord,
  answer: string,
  share?: (sources: MediaRecord[]) => MediaRecord[],
): string {
  const parts = store.messages.ofRun(run.thread_id, run.id).flatMap((m) => m.parts);
  const note = filesNote(
    share ? share(filesIn(parts).flatMap((p) => store.media.get(p.media_id) ?? [])).map(partOf) : parts,
  );
  return note ? `${answer}\n\n${note}` : answer;
}

/** Keeps files on a task and returns the task's copy of each (rpc/task-assets.ts share). */
export type ShareOnTask = (task: Task, sources: MediaRecord[], by: string) => MediaRecord[];

/** Replaces this turn's source references in place: no duplicate cards and no private references in a handoff. */
export function showTurnFiles(store: Store, task: Task, run: RunRecord, delivered: Message, share?: ShareOnTask): void {
  const messages = store.messages
    .ofRun(run.thread_id, run.id)
    .filter((m) => m.author.kind === "agent" && m.author.id === run.agent_id);
  const sources = filesIn(messages.flatMap((m) => m.parts)).flatMap((p) => store.media.get(p.media_id) ?? []);
  if (!sources.length) return;
  const current = new Set(messages.map((m) => m.id));
  const earlier = [
    ...store.messages.list(run.thread_id, 500).filter((m) => !current.has(m.id)),
    ...store.messages.list(task.thread_id, 500).filter((m) => !current.has(m.id)),
  ];
  const shown = new Set(filesIn(earlier.flatMap((m) => m.parts)).map((p) => p.media_id));
  let files: MediaRecord[];
  try {
    files = share ? share(task, sources, run.agent_id) : sources;
    if (files.length !== sources.length) throw new Error("incomplete file snapshots");
  } catch {
    const privateIds = new Set(sources.map((m) => m.id));
    for (const message of messages) {
      const parts = message.parts.filter(
        (p) => !((p.type === "file" || p.type === "image") && p.media_id && privateIds.has(p.media_id)),
      );
      if (parts.length !== message.parts.length) store.messages.update({ ...message, parts });
    }
    const final = store.messages.get(delivered.id) ?? delivered;
    store.messages.update({
      ...final,
      parts: [
        ...final.parts,
        { type: "text", text: "The files could not be kept on the task; their delivery is incomplete." },
      ],
    });
    return;
  }
  const snapshots = new Map(sources.flatMap((s, i) => (files[i] ? [[s.id, files[i]] as const] : [])));
  for (const message of messages) {
    if (!filesIn(message.parts).some((p) => snapshots.has(p.media_id))) continue;
    const parts = message.parts.flatMap((p): Part[] => {
      const snapshot = (p.type === "file" || p.type === "image") && p.media_id ? snapshots.get(p.media_id) : undefined;
      if (!snapshot) return [p];
      if (shown.has(snapshot.id)) return [];
      shown.add(snapshot.id);
      return [partOf(snapshot)];
    });
    store.messages.update({ ...message, parts });
  }
}
