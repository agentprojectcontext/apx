import type { NewsEntry } from "./entries.ts";

export const AUDIENCE_CONSULT_NEWS: NewsEntry = {
  id: "audience-consult",
  since: "2.19.0",
  title: { en: "Let a chat ask for a second opinion", es: "Dejá que un chat pida una segunda opinión" },
  about: {
    en: "Allow your agent to ask the super-agent a general question from a room or contact chat, without sharing your private chats or files.",
    es: "Permití que tu agente consulte al superagente una pregunta general desde una sala o un chat, sin compartir tus chats ni archivos privados.",
  },
  applies: (facts) => facts.rooms || facts.contacts,
  text: "The account's Behavior settings now include Ask the super-agent. It is off by default and can be enabled by account, room, or contact. The consultation sees only the current question and never gets private data or tools. The answer, if approved, goes only to that chat.",
  actions: [
    {
      label: { en: "Find the setting", es: "Encontrar el ajuste" },
      prompt:
        "Show me where to allow a second opinion from the super-agent for one of my rooms or contacts. Do not change anything yet.",
    },
  ],
};
