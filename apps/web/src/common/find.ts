// Typed words against what is on screen: any order, no accents, no capitals.

/** Lowercase, without accents: "Acción" matches "accion". */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export const wordsOf = (query: string): string[] => fold(query).split(/\s+/).filter(Boolean);

/** Every word appears in the text, in any order. */
export const hasWords = (text: string, words: readonly string[]): boolean => {
  const t = fold(text);
  return words.every((w) => t.includes(w));
};
