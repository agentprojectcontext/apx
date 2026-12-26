import type { NewsEntry } from "./entries.ts";

// Told once: chat windows in rows and columns, each with its side panel beside it (DECISIONS.md#d-342).
export const SPLIT_WINDOWS_NEWS: NewsEntry = {
  id: "split-windows",
  since: "2.21.0",
  title: { en: "More chats side by side", es: "Más chats lado a lado" },
  about: {
    en:
      "Drag a chat onto any edge of an open one: left, right, above or below. Move a window by its handle, " +
      "resize them from the lines between them, and a window's side panel opens right beside it. They are kept " +
      "when you reload.",
    es:
      "Arrastrá un chat a cualquier borde de uno abierto: a la izquierda, a la derecha, arriba o abajo. Mové una " +
      "ventana desde su manija, cambiá su tamaño con las líneas entre ellas, y el panel lateral de cada una se abre " +
      "al lado de la suya. Quedan como estaban al recargar.",
  },
  applies: (facts) => facts.desktop === true,
  text:
    "Chats side by side now go in rows and columns: dragging a chat from the list onto an open chat's left, right, " +
    "top or bottom edge opens it there, and onto its middle opens it in that chat's place. As many fit as the " +
    "window keeps readable (at most six); where none fits, the edge says so and the drop replaces that chat. " +
    "Each window has a bar to move it (drag or arrow keys) and close it; its side panel (files, terminal, browser) " +
    "opens beside it and closes with it. The arrangement is kept after a reload. A chat already open is not " +
    "offered split view again: its menu takes it out instead. Tell them in a line and offer to explain.",
  actions: [
    {
      label: { en: "Show me how", es: "Mostrame cómo" },
      prompt:
        "Explain how to put chats above, below or beside each other by dragging, move or close a window, and where a window's side panel opens.",
    },
  ],
};
