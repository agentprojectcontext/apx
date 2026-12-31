import type { NewsEntry } from "./entries.ts";

export const INSTAGRAM_PEOPLE_NEWS: NewsEntry = {
  id: "instagram-people",
  since: "2.22.0",
  title: {
    en: "On Instagram, each person has their own chat",
    es: "En Instagram, cada persona tiene su chat",
  },
  about: {
    en: "All of someone's comments are together, whatever post they write on. You publish each reply, edit it first or let your agent publish on its own.",
    es: "Todos los comentarios de alguien quedan juntos, escriba en la publicación que escriba. Cada respuesta la publicás, la editás antes o dejás que tu agente publique solo.",
  },
  applies: (facts) => facts.channels > 0,
  text: "On an Instagram account each commenter now has one chat, and every message in it is one of their comments. The owner chooses in the account's settings, or on a setup card, whether replies are shown first, published without asking, or not written. Publishing needs the account's Instagram access token, which only the owner pastes. You can also set up any account from a chat with the owner: channel_setup reads how it stands (name the account) and channel_propose shows the card; nothing changes until they press Turn it on. When they ask you to set up a channel, do it that way instead of explaining the screens.",
  actions: [
    {
      label: { en: "Set up a channel", es: "Configurar un canal" },
      prompt: "Help me set up how one of my channels answers people. Look at how it stands first.",
    },
  ],
};
