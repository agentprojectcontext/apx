import type { NewsEntry } from "./entries.ts";

export const ARTIFACT_APP_ICONS_NEWS: NewsEntry = {
  id: "artifact-app-icons",
  since: "2.18.4",
  title: { en: "Give an app its own icon", es: "Dale a una app su propio ícono" },
  about: {
    en: "In the desktop app, an app, widget or web page can get an icon of its own on your computer that opens it alone in its own window.",
    es: "En la app de escritorio, una app, un widget o una página web puede tener un ícono propio en tu computadora que la abre sola en su propia ventana.",
  },
  applies: (facts) => facts.desktop === true && facts.artifacts > 0,
  text: "In the desktop app, any app, widget or web page can now get an icon of its own outside APX. The owner right-clicks it in the sidebar's Apps list, or opens its More menu, and picks Add to Applications on a Mac (Add to desktop and Start on Windows, Add to app menu on Linux). On a Mac, Finder opens on the new icon so they can drag it to the Dock; it also shows in Spotlight and Launchpad. Opening it shows only that artifact in its own window, and APX starts by itself if it was closed. The same menu offers to remove the icon later. Renaming the artifact does not rename its icon: remove it and add it again.",
  actions: [
    {
      label: { en: "Show me how", es: "Mostrame cómo" },
      prompt:
        "Explain how to give one of my apps its own icon in the desktop app, and ask which app I want to start with. Do not change anything yet.",
    },
  ],
};
