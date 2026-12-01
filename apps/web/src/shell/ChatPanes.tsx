import { ChatView } from "../chat/ChatView.tsx";
import { useSlice } from "../data/createStore.ts";
import { openChatBeside } from "../lazy.ts";
import { useNav } from "./nav.ts";
import { CHAT_DRAG_TYPE, splitChats } from "./splitChats.ts";

export function ChatPanes({ wideHeader, compact }: { wideHeader: boolean; compact: boolean }) {
  const active = useNav((s) => s.threadId);
  const { render } = useSlice(splitChats, (s) => s);
  if (!active) return <ChatView wideHeader={wideHeader} compact={compact} />;
  if (render) return render({ active, wideHeader, compact });
  return (
    <fieldset
      className="chatpanes"
      onDragOver={(event) => {
        if (!compact && event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) event.preventDefault();
      }}
      onDrop={(event) => {
        const id = event.dataTransfer.getData(CHAT_DRAG_TYPE);
        if (!compact && id) {
          event.preventDefault();
          openChatBeside(id);
        }
      }}
    >
      {[active].map((id) => (
        <div className="chatpane" key={id} data-chat-pane={id}>
          <div className="chatpane__body" key="body">
            <ChatView threadId={id} wideHeader={wideHeader} compact={compact} />
          </div>
        </div>
      ))}
      {/* Keep the split renderer's second child slot so React retains the first pane. */}
      {false}
    </fieldset>
  );
}
