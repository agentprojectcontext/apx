import type { Thread } from "../hooks/useWorkspace";

/** The chat with that person: the one last used, when they write on several apps. */
export const personChat = (threads: readonly Thread[], person: string | undefined): Thread | undefined =>
  threads
    .filter((thread) => person && thread.channel?.person_id === person)
    .reduce<Thread | undefined>(
      (last, thread) => (last && last.updated_at >= thread.updated_at ? last : thread),
      undefined,
    );
