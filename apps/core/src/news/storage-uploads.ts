import type { NewsEntry } from "./entries.ts";

// Received files nothing uses, offered in Settings › Storage and aged out daily (DECISIONS.md#d-306): told only where
// chat files older than 90 days are kept.
export const STORAGE_UPLOADS_NEWS: NewsEntry = {
  id: "storage-uploads",
  since: "2.19.0",
  title: {
    en: "Old received files nothing uses go by themselves",
    es: "Los archivos recibidos viejos que nada usa se borran solos",
  },
  about: {
    en:
      "Photos, voice notes and documents received in chats more than 90 days ago that nothing uses now go once a day. " +
      "Settings › Storage shows how much that frees, removes them now in one click, and turns it off.",
    es:
      "Las fotos, notas de voz y documentos recibidos en chats hace más de 90 días que nada usa ahora se borran una vez " +
      "por día. Configuración › Almacenamiento muestra cuánto libera, los borra ya con un clic y lo apaga.",
  },
  applies: (f) => f.oldFiles === true,
  text:
    "APX now removes, once a day, files received in chats (photos, voice notes, documents, screenshots) that are more " +
    "than 90 days old and that nothing uses: not a pinned chat, a task, a sticker, an artifact, a memory note, a " +
    "project, a routine, a flow, an extension, nor a chat with a turn running, a question waiting or a follow-up " +
    "planned. Their messages stay and say the file was removed. Files APX sent or made are not touched. Offer it: " +
    "Settings › Storage › Received files nothing uses shows how much it frees and removes them now with one click " +
    "(only the owner can press it). If the owner wants to keep them, turn the daily removal off with apx_settings " +
    "storage.uploads.auto (on: false); they can turn it back on the same way or on that screen.",
  actions: [
    {
      label: { en: "Keep all my files", es: "Conservar todos mis archivos" },
      prompt: "Don't remove old received files by yourself: turn the daily removal off.",
    },
  ],
};
