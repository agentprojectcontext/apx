import { secureRequestKey } from "@apx/protocol/client";
import { useEffect, useSyncExternalStore } from "react";
import { makeChat, send } from "../../data/actions.ts";
import { attachmentsOf } from "../../data/attachmentDrafts.ts";
import { transcribePiece, upload } from "../../data/composer.ts";
import { draftOf, keepDraft } from "../../data/drafts.ts";
import { isNewChat } from "../../data/newChat.ts";
import { notify } from "../../data/notices.ts";
import { t } from "../../i18n/index.ts";
import { refsOf, restoreRefs, takeRefs, withRefs } from "./contextRefs.ts";
import { dictationDraft, type SpeechTail } from "./dictationDraft.ts";
import { forgetKey, type Recording, readRecording, savedKey, storeRecording } from "./dictationStorage.ts";

type Phase = "reading" | "slow" | "failed" | "files" | "sending" | "unconfirmed";
type Job = {
  record: Recording;
  phase: Phase;
  generation: number;
  unsubscribe: () => void;
  timer?: number;
  warned?: boolean;
  preserveSelection?: (text: string) => void;
  received?: (thread: string) => void;
};
const jobs = new Map<string, Job>();
const loading = new Set<string>();
const listeners = new Set<() => void>();
const update = () => {
  for (const fn of listeners) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
function phase(job: Job, state: Phase) {
  job.phase = state;
  update();
}
function active(job: Job) {
  return jobs.get(job.record.id) === job;
}
async function save(job: Job, remove = false) {
  try {
    await storeRecording(job.record, remove);
  } catch {
    if (!job.warned) notify(t("composer.voiceStorage"));
    job.warned = true;
  }
}
function clear(job: Job) {
  if (!active(job)) return;
  jobs.delete(job.record.id);
  job.unsubscribe();
  window.clearTimeout(job.timer);
  void save(job, true);
  update();
}
function capture(record: Recording) {
  record.refs = refsOf(record.id);
  record.chips = attachmentsOf(record.id)
    .snapshot()
    .map(({ preview: _, source, ...chip }) => (chip.media || !source ? chip : { ...chip, source }));
}

/** Freeze both the request and its idempotency key before crossing the network. */
async function deliver(job: Job) {
  if (!active(job) || job.phase === "sending") return;
  const r = job.record;
  if (!r.envelope) {
    capture(r);
    if (r.chips.some((c) => !c.media)) {
      phase(job, "files");
      void save(job);
      return;
    }
    const draft = draftOf(r.id);
    if (!draft.trim()) {
      clear(job);
      return;
    }
    r.envelope = {
      draft,
      text: withRefs(draft.trim(), r.refs),
      attachments: r.chips.flatMap((c) => (c.media ? [c.media] : [])),
    };
  }
  phase(job, "sending");
  try {
    if (isNewChat(r.thread)) r.thread = (await makeChat(r.thread)).id;
    await save(job);
    if (!active(job)) return;
    await send(r.thread, r.envelope.text, { attachments: r.envelope.attachments, key: r.key });
  } catch {
    if (active(job)) {
      r.failed = true;
      phase(job, "unconfirmed");
      void save(job);
    }
    return;
  }
  if (!active(job)) return;
  clear(job);
  if (draftOf(r.id) === r.envelope.draft) keepDraft(r.id, "");
  const draft = attachmentsOf(r.id);
  for (const chip of r.chips) draft.remove(chip.key);
  takeRefs(r.id);
  job.received?.(r.thread);
}
async function run(job: Job, words?: Promise<string | undefined>) {
  const r = job.record;
  r.failed = false;
  if (r.final) return deliver(job);
  const current = ++job.generation;
  phase(job, "reading");
  window.clearTimeout(job.timer);
  job.timer = window.setTimeout(() => phase(job, "slow"), 30_000);
  await save(job);
  if (!active(job) || current !== job.generation) return;
  const result = await (words ?? transcribePiece(r.audio, isNewChat(r.thread) ? undefined : r.thread)).catch(
    () => undefined,
  );
  if (!active(job) || current !== job.generation) return;
  window.clearTimeout(job.timer);
  if (!result?.trim()) {
    r.failed = true;
    phase(job, "failed");
    void save(job);
    return;
  }
  r.final = dictationDraft(r.tail)(draftOf(r.id), result).text;
  job.preserveSelection?.(r.final);
  keepDraft(r.id, r.final);
  await deliver(job);
}
function install(record: Recording) {
  const draft = attachmentsOf(record.id);
  const job: Job = {
    record,
    phase: "reading",
    generation: 0,
    unsubscribe: draft.subscribe(() => {
      if (!draft.active()) return clear(job);
      if (record.envelope) return;
      capture(record);
      if (job.phase === "files") void deliver(job);
      else void save(job);
    }),
  };
  jobs.set(record.id, job);
  return job;
}

function resumeFiles(job: Job) {
  const r = job.record;
  const draft = attachmentsOf(r.id);
  for (const chip of r.chips) {
    if (!chip.source || chip.media) continue;
    void upload(chip.source, isNewChat(r.thread) ? undefined : r.thread).then(
      (media) => draft.patch(chip.key, { media }),
      (e) => draft.patch(chip.key, { error: String(e) }),
    );
  }
}
async function restore(id: string, thread: string, key: string) {
  loading.add(id);
  try {
    const record = await readRecording(key);
    if (!record || record.id !== id || (record.thread !== thread && !isNewChat(thread))) return forgetKey(id, key);
    if (jobs.has(id)) return;
    const draft = attachmentsOf(id);
    draft.add(record.chips);
    restoreRefs(id, record.refs);
    const job = install(record);
    resumeFiles(job);
    if (record.failed) phase(job, record.envelope ? "unconfirmed" : "failed");
    else void run(job);
  } catch {
    forgetKey(id, key);
    notify(t("composer.voiceStorage"));
  } finally {
    loading.delete(id);
    update();
  }
}

export function usePendingDictation(id: string, thread: string) {
  const state = useSyncExternalStore(subscribe, () => jobs.get(id)?.phase ?? (savedKey(id) ? "restore" : undefined));
  useEffect(() => {
    const key = savedKey(id);
    if (key && !jobs.has(id) && !loading.has(id)) void restore(id, thread, key);
  }, [id, thread]);
  return {
    state,
    start(
      audio: Blob,
      words: Promise<string | undefined>,
      tail: SpeechTail | undefined,
      preserveSelection: (text: string) => void,
      received: (thread: string) => void,
    ) {
      if (jobs.has(id)) return;
      const record: Recording = {
        id,
        thread,
        key: secureRequestKey(),
        at: Date.now(),
        audio,
        tail,
        chips: [],
        refs: [],
      };
      capture(record);
      const job = install(record);
      job.preserveSelection = preserveSelection;
      job.received = received;
      void run(job, words);
    },
    retry() {
      const job = jobs.get(id);
      if (job && ["failed", "slow", "unconfirmed"].includes(job.phase)) void run(job);
    },
    discard() {
      const job = jobs.get(id);
      if (job && job.phase !== "sending") clear(job);
    },
  };
}
