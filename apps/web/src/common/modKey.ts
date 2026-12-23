/** The key shortcuts use with Enter or a letter: ⌘ on a Mac, Ctrl elsewhere. */
export const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
/** How ⌘ or Ctrl with Enter is written; undefined on a touch screen, which has neither. */
export const MOD_ENTER =
  typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches
    ? undefined
    : MOD === "⌘"
      ? "⌘⏎"
      : "Ctrl+Enter";
