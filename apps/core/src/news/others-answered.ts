import type { NewsEntry } from "./entries.ts";

// Told once to an owner with a channel. How an agent serves other people is the owner's alone to write, so it offers
// nothing to do.
export const OTHERS_ANSWERED_NEWS: NewsEntry = {
  id: "others-answered",
  since: "2.21.0",
  title: {
    en: "Who your agents answer, and how",
    es: "A quién atienden tus agentes, y cómo",
  },
  about: {
    en:
      "In a channel's settings, choose whether it answers other people. And in an agent's page With other people, tell it " +
      "how to serve them.",
    es:
      "En la configuración de un canal elegís si atiende a otras personas. Y en un agente, en Con otras personas, le contás " +
      "cómo atenderlas.",
  },
  applies: (facts) => facts.channels > 0,
  text:
    "Each channel account has a switch, Answers other people, in its settings under Behavior. Off, only the owner is " +
    "answered there, except for a contact or a room the owner gave an agent of its own. Each agent can also have words " +
    "of its own for other people, in its editor under With other people. Those words you cannot write: point " +
    "the owner to that page.",
  actions: [],
};
