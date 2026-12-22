import type { NewsEntry } from "./entries.ts";

// Told once to an owner whose agents propose tasks: the card creates or schedules it, with its options
// (DECISIONS.md#d-322).
export const TASK_CARD_OPTIONS_NEWS: NewsEntry = {
  id: "task-card-options",
  since: "2.21.0",
  title: { en: "Create or schedule a proposed task from its card", es: "Creá o programá una tarea propuesta" },
  about: {
    en:
      "A task an agent proposes in a chat is now created or scheduled right from its card. Options lets you change its " +
      "project, agent, model and mode before it starts; everything comes filled in.",
    es:
      "Una tarea que propone un agente en un chat ahora se crea o se programa desde su tarjeta. En Opciones podés " +
      "cambiar su proyecto, agente, modelo y modo antes de que empiece; todo viene completo.",
  },
  applies: (facts) => (facts.tasks ?? 0) > 0,
  text:
    "The card of a task an agent proposed now says Create task, or Schedule task with its date when it has one, and " +
    "Discard. Its Options hold the project, the agent, the model and the mode the task's turns use, and when it " +
    "starts and is due, all prefilled. The mode never goes further than the task's project allows. Only the owner " +
    "picks a task's model or mode. Tell them in a line, and offer to list the proposals waiting for them.",
  actions: [
    {
      label: { en: "Show proposals waiting", es: "Mostrame las propuestas pendientes" },
      prompt: "Which tasks did my agents propose that are still waiting for me?",
    },
  ],
};
