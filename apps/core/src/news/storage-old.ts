import type { NewsEntry } from "./entries.ts";

// Settings › Storage › Remove old files (DECISIONS.md#d-291): told only where chat files older than 90 days are kept.
export const STORAGE_OLD_NEWS: NewsEntry = {
  id: "storage-old",
  since: "2.18.1",
  title: { en: "Remove old files to free space", es: "Borrá archivos viejos para liberar espacio" },
  about: {
    en:
      "Settings › Storage › Remove old files deletes photos, voice notes and documents from chats, and what finished " +
      "commands printed, older than 30, 90 or 180 days. It says how much each choice frees first, and the messages stay.",
    es:
      "Configuración › Almacenamiento › Borrar archivos viejos borra fotos, notas de voz y documentos de los chats, y lo " +
      "que imprimieron los comandos terminados, de más de 30, 90 o 180 días. Primero dice cuánto libera cada opción, y " +
      "los mensajes quedan.",
  },
  applies: (f) => f.oldFiles === true,
  text:
    "Settings › Storage now has Remove old files: the owner picks older than 30, 90 or 180 days and sees how much it " +
    "frees before confirming. It deletes files received or sent in chats (photos, voice notes, documents, browser " +
    "screenshots) and finished commands' output. Messages stay and say the file was removed; a job keeps its result. " +
    "Files a pinned chat, a task, a sticker, an artifact, a memory note or a project uses stay. Only the owner runs it, " +
    "from that screen; you cannot. Downloaded models are listed there too with what each is for; the voice model in " +
    "use cannot be deleted. Backups are listed one by one with a delete each.",
  actions: [
    {
      label: { en: "Where is my space going?", es: "¿En qué se me va el espacio?" },
      prompt:
        "Tell me in a few lines what takes the most space in APX and what I could remove from Settings › Storage.",
    },
  ],
};
