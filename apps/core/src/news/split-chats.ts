import type { NewsEntry } from "./entries.ts";

export const SPLIT_CHATS_NEWS: NewsEntry = {
  id: "split-chats",
  since: "2.18.4",
  title: { en: "Chats side by side", es: "Chats lado a lado" },
  about: {
    en: "Drag chats from the list to keep two or three conversations open in one window, each with its own draft.",
    es: "Arrastrá chats desde la lista para tener dos o tres conversaciones en una ventana, cada una con su borrador.",
  },
  applies: (facts) => facts.desktop === true,
  text: "In a desktop-sized window, the owner can drag a chat from the conversation list onto Split view to open up to three flexible columns. Each keeps its own messages, draft and scrolling. A chat's context menu also offers Open in split view. Clicking a pane focuses it; choosing a chat from the list replaces only the focused pane. Close pane removes a column without deleting the chat. Phone width shows only the focused conversation. Layouts are window-local and reset on reload or leaving the chat workspace.",
  actions: [
    {
      label: { en: "Show me how", es: "Mostrame cómo" },
      prompt:
        "Explain how to open two or three chats side by side by dragging from the chat list, and how to close a pane without deleting its chat.",
    },
  ],
};
