import { ChatView } from "../chat/ChatView.tsx";
import { useSlice } from "../data/createStore.ts";
import { openChatBeside } from "../lazy.ts";
import { ChatPaneView } from "./ChatPaneView.tsx";
import { activeChatPane } from "./chatPaneIdentity.ts";
import { useNav } from "./nav.ts";
import { CHAT_DRAG_TYPE, splitChats } from "./splitChats.ts";
import { useChatPaneWidths } from "./useChatPaneWidths.ts";

export function ChatPanes({ wideHeader, compact }: { wideHeader: boolean; compact: boolean }) {
  const active = useNav(activeChatPane);
  const { render, panes } = useSlice(splitChats, (s) => s);
  const widths = useChatPaneWidths(panes.length, Boolean(active && render && panes.length > 1 && !compact));
  if (!active) return <ChatView wideHeader={wideHeader} compact={compact} />;
  if (render) return render({ active, wideHeader, compact, widths });
  return (
    <fieldset
      className="chatpanes"
      onDragOver={(event) => {
        if (compact || !event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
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
            <ChatPaneView id={id} wideHeader={wideHeader} compact={compact} />
          </div>
        </div>
      ))}
      {/* Keep the split renderer's second child slot so React retains the first pane. */}
      {false}
    </fieldset>
  );
}
