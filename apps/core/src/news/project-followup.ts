import type { NewsEntry } from "./entries.ts";

export const PROJECT_FOLLOWUP_NEWS: NewsEntry = {
  id: "project-followup-from-home",
  since: "2.22.0",
  title: { en: "Follow up in a project chat from Home", es: "Retomá un chat de proyecto desde Home" },
  about: {
    en: "Home and existing project chats, including Claude Code in APX, can exchange a message and bring one reply back. APX shows who sent it without opening another chat.",
    es: "Home y los chats de proyecto que ya abriste, incluido Claude Code en APX, pueden enviarse un mensaje y traer una respuesta. APX muestra quién lo mandó sin abrir otro chat.",
  },
  applies: (facts) => facts.secretary,
  text: "When the owner explicitly asks you in Home to continue an eligible project chat, find it with list_sessions(project) and send via continue_session. Use reply:true if they want one answer to come back here; otherwise just leave the message. Never use the terminal to post as the owner. Check archives before suggesting a replacement, and never reopen a stopped chat by opening another.",
  actions: [
    {
      label: { en: "Find a project chat", es: "Buscar un chat de proyecto" },
      prompt:
        "Help me find a project chat I could continue from Home. Ask which project if needed. Don't send a message yet.",
    },
  ],
};
