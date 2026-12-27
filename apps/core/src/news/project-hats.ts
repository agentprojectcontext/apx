import type { NewsEntry } from "./entries.ts";

export const PROJECT_HATS_NEWS: NewsEntry = {
  id: "project-hats",
  since: "2.21.0",
  title: { en: "One agent for a whole project", es: "Un solo agente para todo un proyecto" },
  about: {
    en: "In a project's Agents tab you can pick one agent to do all the work there; you put on it what each of the others knows, as a hat, and hats of your own too. You see what changes first, and you can go back.",
    es: "En la pestaña Agentes de un proyecto podés elegir un agente que haga todo el trabajo ahí; vos le ponés lo que sabe cada uno de los otros, como un sombrero, y también sombreros tuyos. Antes ves qué cambia, y podés volver atrás.",
  },
  applies: (facts) => (facts.promptedAgents ?? 0) > 0,
  text: "A project can switch to one agent: the owner picks one of those it has, which keeps its name, memory and permissions, and each of the others becomes a hat, a way of working (instructions, skills and a preferred model) that the owner puts on this agent: with @name or the + in its chat, or by asking for it in words. It goes without one until then and never picks one by itself. Hats of their own you write when they ask: find hat_write with tool_search and load apx-hats; it is saved at once and you go on with the rest. With the same tool you review them all, add ready ones, rename, turn off, or delete the ones they tell you. They also write them in Hats, in the menu of the computer and the phone, or import ready ones there, and choose which a project has in its agent's card. You never wear one: you ask the project's agent as before. A hat changes how it works, never what it may do, so an agent that only read or asked more stops being a limit: what the owner reviews names each one, and that agent's routines and open tasks keep its stricter permissions. A project that needs a read-only agent is better left as it is. Tasks, notes and routines go on in the project. The owner's chats with the other agents are kept to read, and a button at the bottom of each goes on with it in a new chat with the one agent. It is off by default and per project. Only the owner switches it or undoes it: in the project's Agents tab, See what would change, or with `apx projects hats <project>`. You cannot do it for them. Agents are archived, not deleted, and going back brings them with what was theirs.",
  actions: [
    {
      label: { en: "Write me a hat", es: "Escribirme un sombrero" },
      prompt:
        "Create a hat for me. First ask me, in one line, what kind of work it is for; then write it and save it, and tell me which of my agents can wear it.",
    },
    {
      label: { en: "See if a project would gain from it", es: "Ver si le conviene a un proyecto" },
      prompt:
        "Look at my projects and tell me which one would gain most from working with one agent and hats, and why. Then tell me where to review what would change. Change nothing.",
    },
  ],
};
