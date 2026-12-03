import type { Params } from "@apx/protocol";
import { mailDisplayPage } from "../domain/mail-display.ts";
import type { Store } from "../domain/store.ts";
import { notFound } from "../errors.ts";
import { samePath } from "../paths.ts";

/** A change row identifies the recorded file, not a homonym in a chat's replacement folder. */
export function validateReportedRead(
  store: Store,
  where: Omit<Params<"files.read">, "path" | "recorded">,
  recorded: NonNullable<Params<"files.read">["recorded"]>,
  path: string,
  currentFolder: () => string,
): void {
  const message = store.messages.get(recorded.message);
  if (
    !where.thread ||
    where.project ||
    where.base ||
    message?.thread_id !== where.thread ||
    message.author.kind !== "agent"
  )
    throw notFound("recorded file in this chat");
  const part = mailDisplayPage([message], (id) => store.runs.get(id)?.input?.origin)[0]?.parts[recorded.part];
  if (
    part?.type !== "changes" ||
    Boolean(part.scratch) !== Boolean(where.scratch) ||
    !part.files.some((file) => samePath(file.path, path) && !file.status.includes("D")) ||
    !samePath(part.cwd, currentFolder())
  )
    throw notFound("recorded file in this chat's current folder");
}
