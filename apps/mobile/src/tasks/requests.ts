import type { Task, Thread } from "../hooks/useWorkspace";

/** What someone asked the owner on a channel, that nobody took up yet: it is not the owner's to "do", but to give out. */
export const askedByPerson = (task: Task): boolean =>
  task.state === "open" &&
  !task.proposed &&
  task.kind === "commitment" &&
  task.owed_by === "owner" &&
  Boolean(task.person_id) &&
  !task.assignee;

/** The chat with that person: the one last used, when they write on several apps. */
export const personChat = (threads: readonly Thread[], person: string | undefined): Thread | undefined =>
  threads
    .filter((thread) => person && thread.channel?.person_id === person)
    .reduce<Thread | undefined>(
      (last, thread) => (last && last.updated_at >= thread.updated_at ? last : thread),
      undefined,
    );
