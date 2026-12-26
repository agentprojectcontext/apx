import type { NewsEntry } from "./entries.ts";

export const SPLIT_CHATS_NEWS: NewsEntry = {
  id: "split-chats",
  since: "2.19.0",
  title: { en: "Chats side by side", es: "Chats lado a lado" },
  about: {
    en: "Drag chats from the list to keep several conversations open in one window, each with its own draft.",
    es: "Arrastrá chats desde la lista para tener varias conversaciones en una ventana, cada una con su borrador.",
  },
  applies: (facts) => facts.desktop === true,
  text: "In a desktop-sized window, the owner can drag a chat from the conversation list onto an open chat's edge to open it beside, above or below. Each keeps its own messages, draft and scrolling. A chat's context menu also offers Open in split view. Clicking a pane focuses it; choosing a chat from the list replaces only the focused pane. Close window removes it without deleting the chat. Phone width shows only the focused conversation. The arrangement is kept after a reload.",
  actions: [
    {
      label: { en: "Show me how", es: "Mostrame cómo" },
      prompt:
        "Explain how to open chats side by side by dragging from the chat list, and how to close a window without deleting its chat.",
    },
  ],
};
