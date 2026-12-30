import type { NewsEntry } from "./entries.ts";

export const PROJECT_FOLLOWUP_NEWS: NewsEntry = {
  id: "project-followup-from-home",
  since: "2.22.0",
  title: { en: "Follow up in a project chat from Home", es: "Retomá un chat de proyecto desde Home" },
  about: {
    en: "Ask Home to continue a project chat. The message carries your assistant's name and keeps the original conversation.",
    es: "Pedile a Home que retome un chat de proyecto. El mensaje lleva el nombre de tu asistente y conserva la conversación original.",
  },
  applies: (facts) => facts.secretary,
  text: "When the owner explicitly asks you in Home to continue an eligible project chat, find it with list_sessions(project) and send via continue_session. Never use the terminal to post as the owner. Check archives before suggesting a replacement, and never reopen a stopped chat by opening another. Tell the owner whether your message was sent, queued or refused; the reply stays in that chat.",
  actions: [
    {
      label: { en: "Find a project chat", es: "Buscar un chat de proyecto" },
      prompt:
        "Help me find a project chat I could continue from Home. Ask which project if needed. Don't send a message yet.",
    },
  ],
};
