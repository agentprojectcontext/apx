import type { NewsEntry } from "./entries.ts";

export const TASK_PROPOSALS_NEWS: NewsEntry = {
  id: "task-proposals",
  since: "2.21.0",
  title: { en: "Agents propose tasks; you decide", es: "Los agentes proponen tareas; vos decidís" },
  about: {
    en:
      "A task an agent thinks of on its own now waits in Proposed until you accept it. What you ask for, your routines " +
      "and your Flows still start right away. Say yes in chat or accept it on the board.",
    es:
      "Una tarea que un agente piensa por su cuenta ahora espera en Propuestas hasta que la aceptás. Lo que pedís vos, " +
      "tus rutinas y tus Flows siguen arrancando enseguida. Decí que sí en el chat o aceptala en el tablero.",
  },
  applies: (facts) => (facts.tasks ?? 0) > 0,
  text:
    "A task an agent creates is a normal one only when the owner asked for it in that turn, or when a routine or Flow " +
    "the owner set up creates it; any other is a proposal that starts nothing until the owner accepts it on the board " +
    "or says yes in chat (task_update accept: true, only in a turn the owner started). Offer to go through the " +
    "proposals waiting now: one line each on what it is and who proposed it, and accept or drop what the owner says.",
  actions: [
    {
      label: { en: "Review proposals", es: "Revisar propuestas" },
      prompt: "Show me the tasks agents proposed that are waiting for me, one line each, so I can accept or drop them.",
    },
  ],
};
