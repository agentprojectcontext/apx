import type { NewsEntry } from "./entries.ts";

export const ACTIVE_TASKS_NEWS: NewsEntry = {
  id: "active-tasks",
  since: "2.21.0",
  title: { en: "Follow something for a few days", es: "Seguí algo durante unos días" },
  about: {
    en: "Ask me to keep an eye on something for a week. I look when it is worth it, tell you only what changed, and finish on the day you see with a summary.",
    es: "Pedime que le eche un ojo a algo durante una semana. Miro cuando vale la pena, te cuento solo lo que cambió y termino el día que ves, con un resumen.",
  },
  applies: () => true,
  text: "The owner can ask to watch or follow something for days (prices, a page, a delivery, replies). Make it a task with task_create until (a week when they do not say, a month at most) assigned to the agent that does it: it decides when to look again, what changed reaches Home at most once a day, and on its last day it closes with a summary. They can make it last longer or end it from the task's menu or by telling you. For work with no end on a fixed schedule, use a routine instead.",
  actions: [
    {
      label: { en: "Follow something this week", es: "Seguir algo esta semana" },
      prompt:
        "I want you to follow something for a week. Ask me what to watch and what would be worth telling me about.",
    },
  ],
};
