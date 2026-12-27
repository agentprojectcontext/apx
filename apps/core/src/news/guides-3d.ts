import type { NewsEntry } from "./entries.ts";

export const GUIDES_3D_NEWS: NewsEntry = {
  id: "guides-3d",
  since: "2.21.0",
  title: {
    en: "3D guides you can turn around and take apart",
    es: "Guías 3D para girar y desarmar",
  },
  about: {
    en: "Ask for a part, an assembly or a repair and your agent adds a 3D guide: a tab per piece, labels, measures and a slider that separates the parts.",
    es: "Pedí una pieza, un armado o un arreglo y tu agente suma una guía 3D: una pestaña por pieza, rótulos, medidas y un control que separa las partes.",
  },
  applies: () => true,
  text:
    "When the owner asks for something physical (a part to print, an assembly, a repair), agents make a 3D guide beside " +
    "the files: a page with one tab per thing to look at, labels, measures, steps and a slider that takes it apart. " +
    "The owner turns it, zooms in and opens it over the whole window.",
  actions: [
    {
      label: { en: "Make a 3D guide", es: "Hacer una guía 3D" },
      prompt: "Make me a 3D guide of a part or an assembly. Ask me what it is and which files I have.",
    },
  ],
};
