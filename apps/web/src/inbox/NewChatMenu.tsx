import type { Agent } from "@apx/protocol";
import { type ReactElement, Suspense, useMemo } from "react";
import { writeNext } from "../chat/composer/writeNext.ts";
import { forWork, inProject, realProjectId } from "../data/identity.ts";
import { newChatId } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import { NewChatPicker } from "../lazy.ts";
import { go } from "../shell/nav.ts";

/** Who can start a chat in a project: the super-agent first, then the project's own agents. */
export function useChatAgents(projectId: string | undefined): Agent[] {
  const agents = useData((s) => s.agents);
  return useMemo(() => {
    const list = Object.values(agents).filter(forWork);
    const sec = list.filter((a) => a.kind === "secretary");
    const own = list
      .filter((a) => a.kind !== "secretary" && (projectId ? inProject(a, projectId) : !a.project_id))
      .sort((a, b) => a.name.localeCompare(b.name));
    return [...sec, ...own];
  }, [agents, projectId]);
}

/** Open a new chat with `agent` in a nav project (undefined / the base space = no project): made when first sent. */
export function startChat(agent: Agent, projectId: string | undefined): void {
  const project = realProjectId(projectId);
  const id = newChatId({ agent: agent.id, ...(project ? { project } : {}) });
  writeNext(id);
  if (projectId) go.project(projectId, "chats", id);
  else go.thread(id);
}

export type NewChatProps = {
  projectId: string | undefined;
  trigger: ReactElement;
  /** Embedded chats stay in their window instead of navigating the full panel. */
  onStart?: (id: string) => void;
  disabled?: boolean;
  side?: "bottom" | "right";
  align?: "start" | "end";
};

/** The button that starts a chat: it shows at once, and who to talk to (NewChatPicker.tsx) loads after the first paint. */
export function NewChatMenu(props: NewChatProps) {
  return (
    <Suspense fallback={props.trigger}>
      <NewChatPicker {...props} />
    </Suspense>
  );
}
