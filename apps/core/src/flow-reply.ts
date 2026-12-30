import type { HookResponse } from "./channels/types.ts";
import type { FlowGraphRun } from "./domain/flow-graph-runs.ts";
import { nativeHook } from "./flow-inbound.ts";

type Native = NonNullable<ReturnType<typeof nativeHook>>;
function response(config: NonNullable<Native["reply"]>, output: unknown): HookResponse {
  const { status, format } = config;
  if (status === 204 || status === 205) return { status };
  if (output === undefined) return { status: 502 };
  if (format === "json")
    return { status, body: JSON.stringify(output), headers: { "content-type": "application/json" } };
  if (typeof output === "object" && output !== null) return { status: 502 };
  return { status, body: String(output) };
}
/** Keep sockets out of durable runs. Admission and checkpoints may race; read once before subscribing. */
export function flowReplies(load: (flow: string, event: string) => FlowGraphRun | undefined) {
  const waiting = new Map<string, Set<() => void>>();
  const key = (flow: string, event: string) => JSON.stringify([flow, event]);
  function moved(flow: string, event: string) {
    for (const wake of waiting.get(key(flow, event)) ?? []) wake();
  }
  let closed = false;
  function close() {
    closed = true;
    for (const watchers of waiting.values()) for (const wake of watchers) wake();
  }
  function answer(
    flow: string,
    event: string,
    native: Native | undefined,
    state: string,
    signal: AbortSignal,
  ): HookResponse | Promise<HookResponse> {
    const reply = native?.reply;
    if (!reply) return { status: 202, body: { state } };
    if (!reply.after) return response(reply, reply.text ?? "");
    const id = key(flow, event);
    return new Promise((resolve) => {
      const watchers = waiting.get(id) ?? new Set<() => void>();
      const finish = (result: HookResponse) => {
        watchers.delete(wake);
        if (!watchers.size) waiting.delete(id);
        signal.removeEventListener("abort", wake);
        resolve(result);
      };
      const wake = () => {
        if (closed || signal.aborted) return finish({ status: 503 });
        const run = load(flow, event);
        if (!run || JSON.stringify(nativeHook(run.graph)) !== JSON.stringify(native)) return finish({ status: 409 });
        const step = run.steps.get(reply.after ?? "");
        if (step?.state === "succeeded") return finish(response(reply, step.output));
        if (run.state !== "pending" || step?.state === "skipped" || step?.state === "failed") finish({ status: 502 });
      };
      watchers.add(wake);
      waiting.set(id, watchers);
      signal.addEventListener("abort", wake, { once: true });
      wake();
    });
  }
  return { answer, moved, close };
}
