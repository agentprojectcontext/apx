import type { Thread } from "@apx/protocol";
import { Button, Dialog, Field, Input } from "@apx/ui";
import { useState } from "react";
import { cancel, markRead } from "../data/actions.ts";
import { useData } from "../data/state.ts";
import { closeThreadDialog, removeThread, updateThread, useThreadDialog } from "../data/threadAdmin.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go, nav } from "../shell/nav.ts";

/** Chat management dialogs; mounted once, loaded on first use. */
export function ThreadDialogs() {
  const open = useThreadDialog();
  const ready = usePack("threads");
  const renamed = useData((s) => (open?.kind === "rename" ? s.threads[open.thread] : undefined));
  if (!ready || !open) return null;
  if (open.kind === "markRead") return <MarkReadDialog threads={open.threads} />;
  if (open.kind === "delete") return <DeleteDialog key={open.threads.join()} threads={open.threads} />;
  return renamed ? <RenameDialog key={renamed.id} thread={renamed} /> : null;
}

function MarkReadDialog({ threads }: { threads: readonly string[] }) {
  const t = useT();
  const confirm = () => {
    closeThreadDialog();
    void Promise.all(threads.map((id) => markRead(id)));
  };
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && closeThreadDialog()}
      title={t("inbox.markAllRead")}
      description={t("inbox.markAllRead.body", { n: threads.length })}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={closeThreadDialog}>
            {t("common.cancel")}
          </Button>
          <Button onClick={confirm}>{t("inbox.markAllRead")}</Button>
        </>
      }
    />
  );
}

function RenameDialog({ thread }: { thread: Thread }) {
  const t = useT();
  // A chat with the automatic title starts empty: typing names it, leaving it empty keeps it automatic.
  const [title, setTitle] = useState(thread.auto_title ? thread.title : "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await updateThread(thread.id, { title: title.trim() || null });
    setBusy(false);
    if (ok) closeThreadDialog();
  };
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && closeThreadDialog()}
      title={t("thread.rename.title")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={closeThreadDialog}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Field label={t("thread.rename.label")} hint={t("thread.rename.hint")}>
        {(id) => (
          <Input
            id={id}
            autoFocus
            maxLength={200}
            placeholder={thread.auto_title ?? thread.title}
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && void save()}
          />
        )}
      </Field>
    </Dialog>
  );
}

function DeleteDialog({ threads }: { threads: readonly string[] }) {
  const t = useT();
  const title = useData((s) => (threads.length === 1 ? s.threads[threads[0] ?? ""]?.title : undefined));
  const [busy, setBusy] = useState(false);
  // What is still to delete, and in how many of them the core refused because something runs: the dialog says so and
  // stops it first.
  const [left, setLeft] = useState(threads);
  const [running, setRunning] = useState(0);
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    const done = await Promise.all(
      left.map(async (id) => {
        if (running) await cancel(id);
        return { id, result: await removeThread(id, true) };
      }),
    );
    setBusy(false);
    const kept = done.filter((d) => d.result !== "deleted");
    const open = nav.get().threadId;
    if (done.some((d) => d.result === "deleted" && d.id === open)) go.thread("home");
    if (!kept.length) return closeThreadDialog();
    setLeft(kept.map((d) => d.id));
    setRunning(kept.filter((d) => d.result === "busy").length);
  };
  const many = threads.length > 1;
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && closeThreadDialog()}
      title={many ? t("thread.delete.titleMany", { n: threads.length }) : t("thread.delete.title")}
      description={t("thread.delete.body")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={closeThreadDialog}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void remove()}>
            {running ? t("thread.delete.stopAndDelete") : t("thread.delete.confirm")}
          </Button>
        </>
      }
    >
      {running ? (
        <span role="alert">{many ? t("thread.delete.runningMany", { n: running }) : t("thread.delete.running")}</span>
      ) : many ? (
        t("thread.delete.whatMany", { n: threads.length })
      ) : (
        t("thread.delete.what", { title: title ?? "" })
      )}
    </Dialog>
  );
}
