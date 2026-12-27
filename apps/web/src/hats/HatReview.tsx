import "../styles/panel-parts.css";
import { IconButton, Icons, Skeleton } from "@apx/ui";
import { useEffect, useRef } from "react";
import { ChatComposer } from "../chat/composer/ChatComposer.tsx";
import { Transcript } from "../chat/Transcript.tsx";
import { Drawer } from "../common/Drawer.tsx";
import { loadThread } from "../data/actions.ts";
import { isPending } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { loadHats } from "./store.ts";

/** The super-agent going over the hats, floating beside the list, which follows what it changes. */
export function HatReview({ threadId, onClose, onKeep }: { threadId: string; onClose(): void; onKeep(): void }) {
  const t = useT();
  const thread = useData((s) => s.threads[threadId]);
  const load = useData((s) => s.threadLoad[threadId]);
  const agent = useData((s) => (thread ? s.agents[thread.agent_ids[0] ?? ""] : undefined));
  const busy = isPending(thread?.state);
  const was = useRef(false);
  useEffect(() => {
    if (load == null) void loadThread(threadId);
  }, [threadId, load]);
  // One turn may change many hats: the list is read once it ends.
  useEffect(() => {
    if (was.current && !busy) void loadHats();
    was.current = busy;
  }, [busy]);
  if (!thread) return null;
  const title = t("hats.reviewTitle");
  return (
    <Drawer
      peek
      className="widgetchat"
      label={title}
      title={title}
      onClose={onClose}
      actions={
        <IconButton size="sm" label={t("hats.reviewKeep")} icon={<Icons.ExternalLink size={14} />} onClick={onKeep} />
      }
    >
      <div className="widgetchat__chat">
        {load === "ready" ? <Transcript thread={thread} /> : load !== "error" && <Skeleton height={120} />}
      </div>
      <ChatComposer thread={thread} agent={agent} onNew={go.thread} />
    </Drawer>
  );
}
