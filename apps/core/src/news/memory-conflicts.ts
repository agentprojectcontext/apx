import type { NewsEntry } from "./entries.ts";

export const MEMORY_CONFLICTS_NEWS: NewsEntry = {
  id: "memory-conflicts",
  since: "2.19.0",
  title: { en: "Your agents ask when a note disagrees", es: "Tus agentes preguntan si una nota no coincide" },
  about: {
    en: "When something you ask goes against a note your agent saved, it does what you asked, tells you which note disagrees and asks if it's just this time or always. Say always and it fixes the note.",
    es: "Cuando algo que pedís choca con una nota que guardó tu agente, hace lo que pediste, te dice qué nota no coincide y te pregunta si es solo esta vez o siempre. Si decís siempre, corrige la nota.",
  },
  applies: () => true,
  text: 'Agents no longer follow a saved note in silence when the owner asks otherwise: they do what was asked (if it is allowed), name the note that disagrees in one line and ask whether it is a one-off or the new rule; on the owner\'s "always" they rewrite or forget that note themselves. When they save a note they also see the closest ones they already have and merge them, so the notebook stops piling up notes that repeat or contradict each other. Tell the owner, and offer to go through notes on one subject now to clean up any that already disagree.',
  actions: [
    {
      label: { en: "Check my notes for contradictions", es: "Revisá si mis notas se contradicen" },
      prompt:
        "Look through the memory notes you can see for ones that repeat or contradict each other. Show me each group and what you would keep, and wait for my ok before changing or forgetting any.",
    },
  ],
};
