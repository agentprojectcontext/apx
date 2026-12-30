import { Suspense } from "react";
import { ChatView } from "../chat/ChatView.tsx";
import { RoutineChat } from "../lazy.ts";
import { paneRoutine } from "./chatPaneIdentity.ts";

export function ChatPaneView({
  id,
  wideHeader,
  compact,
  paneTitled = false,
  onNew,
}: {
  id: string;
  wideHeader: boolean;
  compact: boolean;
  paneTitled?: boolean;
  onNew?: (id: string) => void;
}) {
  const routineId = paneRoutine(id);
  return routineId ? (
    <Suspense fallback={<section className="chat" aria-busy="true" />}>
      <RoutineChat routineId={routineId} wideHeader={wideHeader} compact={compact} paneTitled={paneTitled} />
    </Suspense>
  ) : (
    <ChatView threadId={id} wideHeader={wideHeader} compact={compact} paneTitled={paneTitled} onNew={onNew} />
  );
}
