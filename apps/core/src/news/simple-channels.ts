import type { NewsEntry } from "./entries.ts";

export const SIMPLE_CHANNELS_NEWS: NewsEntry = {
  id: "simple-channels",
  since: "2.21.0",
  title: {
    en: "A channel that answers people, in three steps",
    es: "Un canal que atiende a la gente, en tres pasos",
  },
  about: {
    en:
      "Pick the app, connect it and say who answers: a new agent made for people is ready, with nothing of yours. " +
      "The settings of every channel now open on the few things you change most.",
    es:
      "Elegís la app, la conectás y decís quién atiende: un agente nuevo, hecho para eso, queda listo y sin nada tuyo. " +
      "Los ajustes de cada canal ahora abren con lo que más se cambia.",
  },
  applies: () => true,
  text:
    "In Channels, New channel, the owner picks the app, connects it and says who answers the people who write there. " +
    "A new agent made for people comes chosen: it has no terminal, files or tools the owner did not allow, and never " +
    "sees the owner's chats, mail or memory. The channels they already have did not change. A channel's settings open " +
    "on the few things most people change, and Advanced has the rest. Creating the channel is theirs to do in the panel.",
  actions: [
    {
      label: { en: "Help me choose what it says", es: "Ayudame a pensar qué contesta" },
      prompt:
        "I want a channel that answers the people who write to me. Ask me what I do and what people usually ask, then " +
        "write the text for What it knows and can answer. Do not change anything.",
    },
  ],
};
