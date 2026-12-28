import type { NewsEntry } from "./entries.ts";

export const KEYS_ANYWHERE_NEWS: NewsEntry = {
  id: "keys-anywhere",
  since: "2.22.0",
  title: {
    en: "Your agent uses your saved keys without seeing them",
    es: "Tu agente usa tus claves guardadas sin verlas",
  },
  about: {
    en: "It signs in with them in your own Chrome too, and connects a new channel, such as a mailbox, with the key you name. You approve it on a card.",
    es: "También inicia sesión con ellas en tu propio Chrome y conecta un canal nuevo, como una casilla de email, con la clave que le digas. Vos lo aprobás en una tarjeta.",
  },
  applies: () => true,
  text: "Two places now take the owner's variables by name. browser_sign_in works in the owner's own Chrome, not only in APX's browser: you fill the username and password from a variable and send the form yourself; a form holding a password Chrome or the owner filled is still theirs to send. And apx_settings channels.add connects a new account (email, Telegram, Discord, Slack and others) with token secret://NAME, then channels.finish says who answers there; both wait on the owner's card, and WhatsApp and iMessage are still connected by the owner. You never see a value. When the owner has a key saved, offer to do the whole thing instead of asking them to paste it.",
  actions: [
    {
      label: { en: "Connect a mailbox", es: "Conectar una casilla" },
      prompt: "Help me connect a mailbox as a new channel using a key I saved in Variables.",
    },
  ],
};
