import type { AttachmentChip } from "../../data/attachmentDrafts.ts";
import type { Attached } from "../../data/composer.ts";
import type { ContextRef } from "./contextRefs.ts";
import type { SpeechTail } from "./dictationDraft.ts";

/** Only an explicit Send creates a recovery copy. Never persist object URLs. */
export type Recording = {
  id: string;
  thread: string;
  key: string;
  at: number;
  audio: Blob;
  tail: SpeechTail | undefined;
  chips: AttachmentChip[];
  refs: readonly ContextRef[];
  final?: string;
  failed?: boolean;
  envelope?: { text: string; draft: string; attachments: Attached[] };
};
const slot = (id: string) => `apx.dictation.${id}`;
const STORE = "recordings";
let opening: Promise<IDBDatabase> | undefined;
function open() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("apx.pendingSpeech", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE).createIndex("at", "at");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const store = db.transaction(STORE, "readwrite").objectStore(STORE);
      const old = store.index("at").openKeyCursor(IDBKeyRange.upperBound(Date.now() - 24 * 3600_000));
      old.onsuccess = () => {
        const cursor = old.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      resolve(db);
    };
  });
  return opening;
}

export function savedKey(id: string) {
  try {
    return sessionStorage.getItem(slot(id));
  } catch {
    return null;
  }
}

export function forgetKey(id: string, key: string) {
  if (savedKey(id) === key) sessionStorage.removeItem(slot(id));
}

export async function readRecording(key: string) {
  const db = await open();
  return new Promise<Recording | undefined>((resolve, reject) => {
    const read = db.transaction(STORE).objectStore(STORE).get(key);
    read.onsuccess = () => resolve(read.result as Recording | undefined);
    read.onerror = () => reject(read.error);
  });
}

export async function storeRecording(record: Recording, remove = false) {
  if (!remove) sessionStorage.setItem(slot(record.id), record.key);
  else if (savedKey(record.id) === record.key) sessionStorage.removeItem(slot(record.id));
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    if (remove) store.delete(record.key);
    else store.put(record, record.key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
