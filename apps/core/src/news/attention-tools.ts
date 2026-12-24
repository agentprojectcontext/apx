import type { NewsEntry } from "./entries.ts";

// Told once to an owner with a channel. What an agent may do for other people is the owner's alone to decide, so it
// offers nothing to do.
export const ATTENTION_TOOLS_NEWS: NewsEntry = {
  id: "attention-tools",
  since: "2.21.0",
  title: {
    en: "Agents that answer people can get things done",
    es: "Los agentes que atienden ya pueden resolver",
  },
  about: {
    en:
      "Give an agent what it may use with the people it answers, one thing at a time: from a service you connected, a " +
      "Flow or a file of yours. It looks up only what is theirs, and what cannot be undone waits for your yes.",
    es:
      "Dale a un agente lo que puede usar con quienes atiende, de a una cosa: de un servicio que conectaste, un Flow o " +
      "un archivo tuyo. Consulta solo lo que es de esa persona, y lo que no se puede deshacer espera tu sí.",
  },
  applies: (facts) => facts.channels > 0,
  text:
    "An agent that answers other people can now use tools of its own with them, such as looking up how an order is " +
    "going or booking. The owner allows each one in the agent's card under What it can do with people: from a connected " +
    "service, a published Flow or a file of a project. APX holds each person to their own data, and what cannot be " +
    "undone, charges or writes to someone else asks the owner every time. You cannot allow any of it: point the owner " +
    "to that page.",
  actions: [],
};
