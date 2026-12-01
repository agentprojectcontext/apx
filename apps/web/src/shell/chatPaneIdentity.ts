import type { NavState } from "./nav.ts";

const ROUTINE_PREFIX = "routine:";
export const routinePane = (id: string) => `${ROUTINE_PREFIX}${id}`;
export const paneRoutine = (id: string) =>
  id.startsWith(ROUTINE_PREFIX) ? id.slice(ROUTINE_PREFIX.length) : undefined;

export function activeChatPane(s: Pick<NavState, "threadId" | "routineId">): string | undefined {
  return s.threadId ?? (s.routineId ? routinePane(s.routineId) : undefined);
}

export function paneNavigation(id: string) {
  const routineId = paneRoutine(id);
  return { threadId: routineId ? undefined : id, routineId, contactId: undefined };
}
