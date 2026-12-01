export const MAX_CHAT_PANES = 3;

/** Navigation replaces only the focused pane; opening an already visible chat just focuses it. */
export function navigatePanes(
  panes: readonly string[],
  previous: string | undefined,
  next: string | undefined,
): string[] {
  if (!next) return [];
  if (panes.includes(next)) return [...panes];
  if (panes.length < 2) return [next];
  return panes.map((id) => (id === previous ? next : id));
}

export function addPane(panes: readonly string[], id: string): string[] {
  if (panes.includes(id) || panes.length >= MAX_CHAT_PANES) return [...panes];
  return [...panes, id];
}

export function removePane(panes: readonly string[], id: string): string[] {
  return panes.length > 1 ? panes.filter((pane) => pane !== id) : [...panes];
}
