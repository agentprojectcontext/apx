import type { NewsEntry } from "./entries.ts";

// Told once to an owner with a channel. The list is the owner's alone, so there is nothing for the agent to offer to do.
export const BLOCKED_LIST_NEWS: NewsEntry = {
  id: "blocked-list",
  since: "2.21.0",
  title: {
    en: "A blocked list for each channel",
    es: "Una lista de bloqueados por canal",
  },
  about: {
    en:
      "Block a number, a user or an email, even before they write: what they send is thrown away unread. It is in the " +
      "account's settings, under Blocked.",
    es:
      "Bloqueá un número, un usuario o un correo, aunque nunca haya escrito: lo que mande se descarta sin leer. Está en " +
      "la configuración de la cuenta, en Bloqueados.",
  },
  applies: (facts) => facts.channels > 0,
  text:
    "Each channel account now has a blocked list, in its settings under Blocked: the owner adds one address or pastes " +
    "several, even of people who never wrote, or presses Block on a contact or on a request to talk. What a blocked " +
    "person sends is dropped on arrival: no contact, chat, notice, answer or file. Their earlier chat goes to the " +
    "archive and comes back if they are unblocked. Only the owner changes the list: you cannot block or unblock " +
    "anyone, so point them to the screen, or to apx channels block in the terminal.",
  actions: [],
};
