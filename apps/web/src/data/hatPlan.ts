// The owner's button on a hat an agent wrote for them (DECISIONS.md#d-349).
import { letUseHat } from "@apx/protocol/hat-place";
import { createThread } from "./actions.ts";
import { client } from "./client.ts";
import { showPlan } from "./planCard.ts";
import { reloadAgents } from "./team.ts";

/** Saves it as the card shows it; the reason when it was not. */
export async function acceptHat(
  thread: string,
  message: string,
  plan: string,
  idem: string,
): Promise<string | undefined> {
  try {
    showPlan(thread, message, (await client.call("hats.accept", { message, plan }, idem)).part);
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

const refused = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

/** The project uses it, and this app knows it before any chat has it on. */
async function ready(project: string | undefined, hat: string): Promise<void> {
  await letUseHat(client, project, hat);
  await reloadAgents();
}

/** Puts it on the agent of this chat, which uses it from now on; the reason when it could not. */
export const wearHere = (thread: string, project: string | undefined, hat: string) =>
  refused(async () => {
    await ready(project, hat);
    await client.call("threads.hat", { thread, hat });
  });

/** A new session with a project's agent, with it on. */
export const sessionWith = (project: string, hat: string, idem: string, open: (thread: string) => void) =>
  refused(async () => {
    await ready(project, hat);
    open((await createThread({ agentId: hat, projectId: project }, idem)).id);
  });

/** The same outside any project, where each agent may wear it: with this one. */
export const baseSessionWith = (agent: string, hat: string, idem: string, open: (thread: string) => void) =>
  refused(async () => {
    await ready(undefined, hat);
    const { id } = await createThread({ agentId: agent }, idem);
    await client.call("threads.hat", { thread: id, hat });
    open(id);
  });
