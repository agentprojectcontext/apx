import type { ExtensionInfo } from "@apx/protocol";
import { useEffect, useState } from "react";
import { client } from "../data/client.ts";
import { useT } from "../i18n/index.ts";
import { attempt } from "../resources/InstalledExtension.tsx";
import {
  type NoticeDraft,
  noticeConfig,
  noticeDraft,
  noticesChanged,
  noticeValid,
  secretWrites,
  settingChanges,
  type Value,
} from "./extensionDraft.ts";
import { fileProblem } from "./fileProblem.ts";

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

type Notices = {
  state: "loading" | "ready" | "failed";
  draft?: NoticeDraft;
  saved?: NoticeDraft;
  targets: { id: string; title: string | null }[];
  sourceError: boolean;
};

/** Everything an extension's settings dialog edits, saved together by `save()`. */
export function useExtensionDraft(e: ExtensionInfo | undefined) {
  const t = useT();
  const [values, setValues] = useState<Record<string, Value>>({});
  const [fileError, setFileError] = useState<ReturnType<typeof fileProblem>>();
  const [secrets, setSecrets] = useState<Record<string, string | null>>({});
  const [notices, setNotices] = useState<Notices>({ state: "loading", targets: [], sourceError: false });
  const [busy, setBusy] = useState(false);
  const id = e?.id;
  const hasEvents = Boolean(e?.events?.length);

  useEffect(() => {
    if (!id || !hasEvents) return;
    let active = true;
    client
      .call("extensions.events_get", { id })
      .then((r) => {
        if (!active) return;
        const saved = noticeDraft(r.config, localZone());
        setNotices({ state: "ready", draft: saved, saved, targets: r.targets, sourceError: Boolean(r.error) });
      })
      .catch(() => active && setNotices({ state: "failed", targets: [], sourceError: false }));
    return () => {
      active = false;
    };
  }, [id, hasEvents]);

  const settings = e?.settings ?? [];
  const changed = settingChanges(settings, values);
  const replacements = settings.filter((s) => s.sensitive && s.set && s.boundTo?.some((name) => changed.has(name)));
  const replaceNames = new Set(replacements.map((s) => s.name));
  const connectionChanges = new Set(replacements.flatMap((s) => (s.boundTo ?? []).filter((n) => changed.has(n))));
  const needsReplacement = replacements.some((s) => !String(values[s.name] ?? "").trim());
  const writes = secretWrites(secrets);
  const noticesDirty = noticesChanged(notices.draft, notices.saved);
  const dirty = changed.size > 0 || writes.length > 0 || noticesDirty;
  const valid = !needsReplacement && (!notices.draft || noticeValid(notices.draft));

  /** Sends what changed, in order; stops at the first failure and keeps the rest to retry. */
  async function save(): Promise<boolean> {
    if (!e || !dirty || !valid || busy) return false;
    setBusy(true);
    setFileError(undefined);
    try {
      if (changed.size) {
        const ok = await attempt(async () => {
          try {
            await client.call("extensions.settings", { id: e.id, values });
            return true;
          } catch (error) {
            const problem = fileProblem(error);
            if (!problem) throw error;
            setFileError(problem);
            return false;
          }
        }, t);
        if (!ok) return false;
        setValues({});
      }
      for (const [name, value] of writes) {
        const ok = await attempt(
          () => client.call("extensions.set_secret", { id: e.id, name, value }).then(() => true),
          t,
        );
        if (!ok) return false;
        setSecrets(({ [name]: _, ...rest }) => rest);
      }
      if (noticesDirty && notices.draft) {
        const draft = notices.draft;
        const ok = await attempt(
          () => client.call("extensions.events_set", { id: e.id, config: noticeConfig(draft) }).then(() => true),
          t,
        );
        if (!ok) return false;
        setNotices((n) => ({ ...n, saved: draft }));
      }
      return true;
    } finally {
      setBusy(false);
    }
  }

  return {
    values,
    setValue(name: string, v: Value) {
      setFileError(undefined);
      setValues((x) => ({ ...x, [name]: v }));
    },
    fileError,
    replaceNames,
    connectionChanges,
    secrets,
    setSecret(name: string, v: string | null | undefined) {
      setSecrets(({ [name]: _, ...rest }) => (v === undefined ? rest : { ...rest, [name]: v }));
    },
    notices,
    setNotice(patch: Partial<NoticeDraft>) {
      setNotices((n) => (n.draft ? { ...n, draft: { ...n.draft, ...patch } } : n));
    },
    busy,
    dirty,
    valid,
    save,
  };
}

export type ExtensionDraft = ReturnType<typeof useExtensionDraft>;
