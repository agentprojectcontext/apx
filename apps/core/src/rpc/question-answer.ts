import type { Message } from "@apx/protocol";
import type { InputRecord } from "../domain/inputs.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";

/** The most a question's answer takes (`runs.respond`). */
const ANSWER_MAX = 4000;

/**
 * The question of who works a task that the owner's words in its chat answer: the one it waits on. An approval is given
 * on its card, and with several questions open each is answered on its own (DECISIONS.md#d-355).
 */
export function questionOf(
  store: Store,
  thread: string,
): { input: InputRecord; message: Message; run: RunRecord } | undefined {
  const asked = store.inputs.pending(thread).filter((i) => i.kind === "question" && !i.nonblocking);
  const input = asked.length === 1 ? asked[0] : undefined;
  const message = input?.message_id ? store.messages.get(input.message_id) : undefined;
  const run = input && store.runs.get(input.run_id);
  return input && message && run ? { input, message, run } : undefined;
}

/** Whether those words fit in the answer; with files or longer, they take the turn's place as a message. */
export const fitsAnswer = (text: string, files: number): boolean =>
  !files && Boolean(text.trim()) && text.length <= ANSWER_MAX;
