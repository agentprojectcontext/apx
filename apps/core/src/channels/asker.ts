// Who asks, on a card sent to the owner's chat app: the channel speaks in the super-agent's voice, so a teammate's card
// says whose it is (DECISIONS.md#d-308).
import type { InputKind } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import type { ChannelTexts } from "./texts.ts";

/** The line before a teammate's question or request for leave; none for the super-agent's own or an unknown asker. */
export function askerHeader(
  store: Store,
  input: { agent_id?: string | undefined; kind: InputKind },
  t: ChannelTexts,
): string | undefined {
  const asker = input.agent_id;
  if (!asker || store.agents.list().some((a) => a.kind === "secretary" && a.id === asker)) return undefined;
  const name = store.agents.get(asker)?.name ?? asker;
  return input.kind === "confirm" ? t.asksLeave(name) : t.asks(name);
}
