import type { NewsEntry } from "./entries.ts";

// Told once to an owner with a channel. The chat is the owner's to open, so it offers nothing to do.
export const CHANNEL_SETUP_NEWS: NewsEntry = {
  id: "channel-setup",
  since: "2.21.0",
  title: {
    en: "Set up a channel by chatting",
    es: "Armá un canal charlando",
  },
  about: {
    en:
      "Tell the agent that answers a channel what people ask you for. It shows you how it will answer, appointments " +
      "included, and you turn it on. The tools are the channel's: change the agent and they stay.",
    es:
      "Contale al agente que atiende un canal qué te piden. Te muestra cómo va a atender, con citas incluidas, y vos lo " +
      "prendés. Las herramientas son del canal: cambiás de agente y quedan.",
  },
  applies: (facts) => facts.channels > 0,
  text:
    "An account can be set up by chatting with the agent that answers people there: in the account's settings, Chat with " +
    "it. It asks what people want, looks at what is connected and shows a card with what it does alone, what it asks " +
    "first, appointments and what it knows; only the owner's Turn it on applies it. An account now holds tools of its own " +
    "(What it can use), used by whichever agent answers there. You cannot open that chat, allow a tool or turn anything " +
    "on: point the owner to the account's settings.",
  actions: [],
};
