// Finding one of the owner's outside sessions from the words they use for its program ("Claude Desktop", "codex").
import type { Store } from "../domain/store.ts";
import { engineLabel } from "../harness/labels.ts";
import { chatOf } from "./bring.ts";
import type { Outside, OutsideSession } from "./index.ts";

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export type FoundSession = OutsideSession & { engine: string; ref: string; chat?: string | undefined };

/** An outside session's address in the tools: its engine and its own id. */
const refOf = (engine: string, id: string) => `${engine}:${id}`;

export function parseRef(outside: Outside, ref: string): { engine: string; id: string } | undefined {
  // The longest first: an ACP engine's id has a colon of its own.
  const engine = outside
    .engines()
    .filter((e) => ref.startsWith(`${e}:`))
    .sort((a, b) => b.length - a.length)[0];
  const id = engine ? ref.slice(engine.length + 1) : "";
  return engine && id ? { engine, id } : undefined;
}

/** The programs `app` may mean ("all": every one), and the one app of theirs it names, if it names one. */
function programsNamed(store: Store, outside: Outside, app: string): Array<{ engine: string; only?: string }> {
  const wanted = plain(app);
  return outside.engines().flatMap((engine) => {
    if (wanted === "all") return [{ engine }];
    const names = outside.program(engine)?.names ?? [];
    const only = names.find((n) => plain(n) === wanted);
    if (only) return [{ engine, only }];
    return [engine, engineLabel(store, engine)].some((n) => plain(n) === wanted) ||
      names.some((n) => wanted.length > 2 && plain(n).startsWith(wanted))
      ? [{ engine }]
      : [];
  });
}

/** Their sessions on this computer, newest first, with the chat each already has here; undefined: no such program. */
export async function findSessions(
  store: Store,
  outside: Outside,
  o: { app: string; query?: string | undefined; limit: number },
): Promise<FoundSession[] | undefined> {
  const programs = programsNamed(store, outside, o.app);
  if (!programs.length) return undefined;
  const words = (o.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const lists = await Promise.all(
    programs.map(async ({ engine, only }) => {
      // One that does not answer hides none of the others.
      const rows =
        (await outside
          .program(engine)
          ?.list(300)
          .catch(() => [])) ?? [];
      // An app of a program that says which one each session is from narrows it to that app's.
      const named = only && rows.some((s) => s.app === only) ? rows.filter((s) => s.app === only) : rows;
      return named.map((s) => ({ ...s, engine, ref: refOf(engine, s.id), chat: chatOf(store, engine, s.id)?.id }));
    }),
  );
  return lists
    .flat()
    .filter((s) => words.every((w) => `${s.title} ${s.cwd} ${s.id}`.toLowerCase().includes(w)))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, o.limit);
}
