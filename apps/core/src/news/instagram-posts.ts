import type { NewsEntry } from "./entries.ts";

export const INSTAGRAM_POSTS_NEWS: NewsEntry = {
  id: "instagram-posts",
  since: "2.22.0",
  title: {
    en: "On Instagram, each reel has its own chat",
    es: "En Instagram, cada reel tiene su chat",
  },
  about: {
    en: "All the comments on a post are together, with who wrote each one and its reply right under it. You publish each reply, edit it first or discard it.",
    es: "Todos los comentarios de una publicación quedan juntos, con quién escribió cada uno y su respuesta justo debajo. Cada respuesta la publicás, la editás antes o la descartás.",
  },
  applies: (facts) => facts.channels > 0,
  text: "On an Instagram account each post now has one chat with everyone's comments, and each comment has its own reply under it. The owner chooses in the account's settings, or on a setup card, whether replies are shown first, published without asking, or not written. Publishing needs the account's Instagram access token, which only the owner pastes. You can also set up any account from a chat with the owner: channel_setup reads how it stands (name the account) and channel_propose shows the card; nothing changes until they press Turn it on. When they ask you to set up a channel, do it that way instead of explaining the screens.",
  actions: [
    {
      label: { en: "Set up a channel", es: "Configurar un canal" },
      prompt: "Help me set up how one of my channels answers people. Look at how it stands first.",
    },
  ],
};
