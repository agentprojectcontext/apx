import type { NewsEntry } from "./entries.ts";

export const PROJECT_FOLLOWUP_NEWS: NewsEntry = {
  id: "project-followup-from-home",
  since: "2.22.0",
  title: { en: "Your sessions can talk to each other", es: "Tus sesiones pueden hablar entre ellas" },
  about: {
    en: "Any agent can write to another chat of yours, in any project, and bring one reply back. Each message says who sent it and from which chat, Claude Code and Codex included.",
    es: "Cualquier agente puede escribirle a otro de tus chats, en cualquier proyecto, y traer una respuesta. Cada mensaje dice quién lo mandó y desde qué chat, también Claude Code y Codex.",
  },
  applies: (facts) => facts.secretary,
  text: "When the work needs another session (ask how it goes, pass something on, coordinate), find it with list_sessions(project, or all) and write with continue_session, however the owner worded it. Use reply:true to get one answer back here; otherwise it just leaves the message. Never use the terminal to post as the owner. Check archives before suggesting a replacement, and never reopen a stopped chat by opening another.",
  actions: [
    {
      label: { en: "Find a project chat", es: "Buscar un chat de proyecto" },
      prompt:
        "Help me find a project chat I could continue from Home. Ask which project if needed. Don't send a message yet.",
    },
  ],
};
