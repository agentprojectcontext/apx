import type { NewsEntry } from "./entries.ts";

// Told once to an owner with a channel. Who answers other people is the owner's alone, so it offers nothing to do.
export const OTHERS_ANSWERED_NEWS: NewsEntry = {
  id: "others-answered",
  since: "2.21.0",
  title: {
    en: "Your super-agent, only for you",
    es: "Tu super-agente, solo para vos",
  },
  about: {
    en:
      "Choose whether your super-agent answers other people on your channels. Off, only the agents you pick answer " +
      "them, and you hear about whoever has nobody. It is at the bottom of Channels.",
    es:
      "Elegí si tu super-agente les contesta a otras personas en tus canales. Apagado, les contestan solo los agentes " +
      "que elijas y te enterás de quién quedó sin respuesta. Está al final de Canales.",
  },
  applies: (facts) => facts.channels > 0,
  text:
    "The owner can now keep you to themself: at the bottom of Channels, a switch says whether you answer other people " +
    "(contacts, groups and rooms). Off, only an agent the owner chose for an account, a contact or a room answers them; " +
    "where there is none, what they send is kept unanswered and the owner is told. It is on until they turn it off, " +
    "and the screen lists who would have nobody. Each agent can also have words of its own for " +
    "other people, in its editor under Prompt, With other people. You cannot change either: point them to the screen, or to apx channels " +
    "others off in the terminal.",
  actions: [],
};
