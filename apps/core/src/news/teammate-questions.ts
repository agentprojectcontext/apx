import type { NewsEntry } from "./entries.ts";

// Told once to an owner with a channel: a teammate's question now comes with its options (DECISIONS.md#d-308).
export const TEAMMATE_QUESTIONS_NEWS: NewsEntry = {
  id: "teammate-questions",
  since: "2.20.0",
  title: {
    en: "Answer your team's questions from your chat app",
    es: "Respondé las preguntas de tu equipo desde tu app de chat",
  },
  about: {
    en:
      "When another agent needs you, its question reaches your chat app saying who asks, with its options. On " +
      "Telegram, WhatsApp and Signal you answer it right there; elsewhere, and for changes to your settings, in the app.",
    es:
      "Cuando otro agente te necesita, su pregunta llega a tu app de chat diciendo quién pregunta, con sus opciones. " +
      "En Telegram, WhatsApp y Signal la respondés ahí mismo; en los demás canales, y si es un cambio de tus ajustes, " +
      "en la app.",
  },
  applies: (facts) => facts.channels > 0,
  text:
    "A teammate's question or request for leave now reaches the owner's chat app whole, opening with who asks " +
    '("Fausto asks:"), with its options. On Telegram, WhatsApp and Signal the owner answers it there with a tap or a ' +
    "written reply; on other channels, and for a card about their settings, the app answers it. Nothing to set up.",
  actions: [],
};
