import type { NewsEntry } from "./entries.ts";

export const PROJECT_HATS_NEWS: NewsEntry = {
  id: "project-hats",
  since: "2.21.0",
  title: { en: "One agent for a whole project", es: "Un solo agente para todo un proyecto" },
  about: {
    en: "In a project's Agents tab you can let your super-agent do all the work there and take on what each agent was. You see what changes first, and you can go back.",
    es: "En la pestaña Agentes de un proyecto podés dejar que tu superagente haga todo el trabajo ahí y tome la forma de trabajar de cada agente. Antes ves qué cambia, y podés volver atrás.",
  },
  applies: (facts) => (facts.promptedAgents ?? 0) > 0,
  text: "A project can switch to one agent: you work there, and each of its agents becomes a hat, a way of working (its instructions, skills and preferred model) that you put on when the owner writes @name or when the work calls for it; a message with only another name changes it, and only yours takes it off. A hat never makes you ask less: a read-only agent gives a read-only hat. Its tasks, notes, routines and chats go to the project, and chats between agents stay to read. It is off by default and per project. Only the owner switches it or undoes it: in the project's Agents tab, See what would change, or with `apx projects hats <project>`. You cannot do it for them. Agents are archived, not deleted, and going back brings them with what was theirs. An agent that answers people on a channel or that a Flow uses holds the switch until the owner changes that.",
  actions: [
    {
      label: { en: "See if a project would gain from it", es: "Ver si le conviene a un proyecto" },
      prompt:
        "Look at my projects and tell me which one would gain most from working with one agent and hats, and why. Then tell me where to review what would change. Change nothing.",
    },
  ],
};
