import { ChatView } from "../chat/ChatView.tsx";
import { useSlice } from "../data/createStore.ts";
import { prefs } from "../data/prefs.ts";
import { openChatBeside, preloadSplitChats } from "../lazy.ts";
import { ChatPaneView } from "./ChatPaneView.tsx";
import { activeChatPane } from "./chatPaneIdentity.ts";
import { useNav } from "./nav.ts";
import { PaneScope } from "./paneScope.ts";
import { CHAT_DRAG_TYPE, savedSplit, splitChats } from "./splitChats.ts";
import { useChatPaneWidths } from "./useChatPaneWidths.ts";

// Windows kept from the last visit come back with the panel.
if (savedSplit()) void preloadSplitChats();

export function ChatPanes({ wideHeader, compact }: { wideHeader: boolean; compact: boolean }) {
  const active = useNav(activeChatPane);
  // The split renderer reads these when it draws: the windows, the focused one's side panel and its width.
  const { render } = useSlice(splitChats, (s) => s);
  useNav((s) => s.panel);
  useNav((s) => s.panelWide);
  useSlice(prefs, (p) => p.panelW);
  const room = useChatPaneWidths(Boolean(active && render));
  if (!active) return <ChatView wideHeader={wideHeader} compact={compact} />;
  if (render) return render({ active, wideHeader, compact, room });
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
          {false}
          <div className="chatpane__body" key="body">
            <PaneScope.Provider value={null}>
              <ChatPaneView id={id} wideHeader={wideHeader} compact={compact} />
            </PaneScope.Provider>
          </div>
        </div>
      ))}
      {/* Keep the split renderer's second child slot so React retains the first pane. */}
      {false}
    </fieldset>
  );
}
