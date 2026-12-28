// Synced from apps/web/src/hats/file.ts by scripts/sync-design-assets.mjs.
// A hat as a file: the same shape as an agent's or a skill's, so either can be opened as one.
import type { HatInFile as HatForm } from "./hats";

const unquote = (v: string) => v.trim().replace(/^(["'])(.*)\1$/, "$2");

/** Its name, what it is for and how it works; undefined when there is no text to follow. Only text is read, no power. */
export function readHatFile(text: string, fileName: string): HatForm | undefined {
  const [, head = "", body = text] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text) ?? [];
  const instructions = body.trim();
  // A file that is not text reads as one full of these.
  if (!instructions || instructions.includes("\0") || instructions.includes("\uFFFD")) return undefined;
  const field = (name: string) => unquote(new RegExp(`^${name}:[ \\t]*(.+)$`, "m").exec(head)?.[1] ?? "");
  const shape = field("hat");
  return {
    name: (field("name") || fileName.replace(/\.[^.]+$/, "")).slice(0, 60),
    description: field("description").slice(0, 200),
    instructions,
    ...(field("skills") ? { prefer_skills: field("prefer_skills") === "true" } : {}),
    skills: field("skills")
      .replace(/^\[|\]$/g, "")
      .split(",")
      .flatMap((s) => (unquote(s) ? [unquote(s)] : [])),
    ...(shape ? { shape } : {}),
  };
}

export function hatFile(hat: HatForm): string {
  const line = (key: string, value: string | undefined) => (value ? [`${key}: ${JSON.stringify(value)}`] : []);
  return [
    "---",
    ...line("name", hat.name),
    ...line("description", hat.description),
    ...(hat.skills.length ? [`skills: [${hat.skills.join(", ")}]`] : []),
    ...(hat.prefer_skills && hat.skills.length ? ["prefer_skills: true"] : []),
    ...line("hat", hat.shape),
    "---",
    "",
    hat.instructions,
    "",
  ].join("\n");
}
