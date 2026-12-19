import type { NewsEntry } from "./entries.ts";

// Told once to an owner whose agents work in projects: a session an agent delegated can become theirs (DECISIONS.md#d-322).
export const SESSION_PROMOTE_NEWS: NewsEntry = {
  id: "session-promote",
  since: "2.21.0",
  title: { en: "Take over a delegated session", es: "Quedate con una sesión delegada" },
  about: {
    en:
      "A session one of your agents gave to another can now be yours: Make it my session opens a new session of " +
      "yours where it left off, with the same permission to change files, and closes the delegated one with a link.",
    es:
      "Una sesión que uno de tus agentes le pasó a otro ahora puede ser tuya: Pasar a sesión abre una sesión tuya " +
      "donde quedó, con el mismo permiso para cambiar archivos, y cierra la delegada con un enlace.",
  },
  applies: (facts) => (facts.projects ?? 0) > 0,
  text:
    "A session one agent delegated to another, which the owner can only read, can now become theirs: the owner taps " +
    "Make it my session on it, and a new session of theirs goes on from what it did, with the delegated one's write " +
    "and never more; the delegated one closes and its result no longer comes back to the agent that asked. Only the " +
    "owner does this. Tell them in a line, and offer to find the delegated sessions they may want to take over.",
  actions: [
    {
      label: { en: "Show sessions I could take over", es: "Mostrame sesiones que podría tomar" },
      prompt: "Which sessions did my agents delegate to each other lately that I could take over as my own?",
    },
  ],
};
