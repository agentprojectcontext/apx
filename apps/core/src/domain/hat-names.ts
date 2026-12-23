// What each hat is called (DECISIONS.md#d-322): what it is for, taken from its agent's role. Two alike add whose each was.
type Row = { id: string; name: string; role: string | null; project_id?: string | null | undefined };

/** Longer than this is a sentence about the work, not a name for it. */
const isName = (text: string): boolean => text.length > 0 && text.length <= 40 && text.split(" ").length <= 3;

/** The start of a role, up to where it goes into detail; nothing when even that is too long to be a name. */
function short(role: string | null): string | undefined {
  const text = (role ?? "").replaceAll(/\s+/g, " ").trim();
  const whole = text.replace(/\.$/, "");
  return [whole, (text.split(/[.,;:(|·]|\s[-–—]\s/)[0] ?? "").trim()].find(isName);
}

/** The name each of these has as a hat; one with no role keeps its own. */
export function hatNames(hats: readonly Row[]): Map<string, string> {
  const key = (h: Row, name: string) => `${h.project_id ?? ""}\n${name.toLowerCase()}`;
  const names = hats.map((h) => ({ h, name: short(h.role) ?? h.name }));
  const uses = Map.groupBy(names, ({ h, name }) => key(h, name));
  return new Map(
    names.map(({ h, name }) => [
      h.id,
      name !== h.name && (uses.get(key(h, name))?.length ?? 0) > 1 ? `${name} (${h.name})` : name,
    ]),
  );
}
