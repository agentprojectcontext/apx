import { canFollowUpFromHome, openSession } from "../domain/project-followup.ts";
import type { Store } from "../domain/store.ts";
import type { ToolContext } from "./types.ts";

/** Whether this chat may reach the owner's sessions in other programs: as it may their chats in other projects. */
export const reachesOutside = (store: Store, ctx: Pick<ToolContext, "agent" | "thread">): boolean =>
  canFollowUpFromHome(ctx.agent, ctx.thread.id) ||
  (openSession(store, ctx.thread) && store.agents.get(ctx.agent.id)?.rules?.outside !== "off");
