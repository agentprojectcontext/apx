import type { NewsEntry } from "./entries.ts";

export const ENTER_AGENT_PAGE_NEWS: NewsEntry = {
  id: "enter-agent-page",
  since: "2.21.0",
  title: {
    en: "Enter the page your agent needs you in, also from the phone",
    es: "Entrá a la página donde tu agente te necesita, también desde el celular",
  },
  about: {
    en: "When an agent needs you in a page (to pick an account or sign in), its card takes you to that very page. On the phone you see it and use it inside the app.",
    es: "Cuando un agente te necesita en una página (para elegir una cuenta o iniciar sesión), su tarjeta te lleva a esa misma página. En el celular la ves y la usás dentro de la app.",
  },
  applies: (facts) => Boolean(facts.devices),
  text:
    "When an agent needs the owner in a tab of its browser, the card it leaves (in the chat, on the task and in the " +
    "Inbox) enters that tab; on the phone it opens inside the app, live, where they touch and type. Done gives it back. " +
    "On a task they can also write straight to the agent that waits, without opening its chat.",
  actions: [
    {
      label: { en: "Try it with a site", es: "Probarlo con un sitio" },
      prompt: "Open the site I tell you in your browser and ask me into that page so I can sign in there myself.",
    },
  ],
};
