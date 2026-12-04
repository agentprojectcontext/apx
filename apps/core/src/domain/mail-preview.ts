/** A mail's first words worth reading, plain: no links, no quoted or attachment notes, one short line. */
export function firstLine(body: string): string {
  const line =
    body
      .split("\n")
      .filter((l) => !/^\s*\[(attachments|the message)/i.test(l))
      .map((l) =>
        l
          .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, "")
          .replace(/[*_`>#[\]()<>]/g, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .find((l) => l.length > 1 && !(l.split(" ").length <= 4 && /[,:]$/.test(l))) ?? "";
  return line.length > 110 ? `${line.slice(0, 109).trimEnd()}…` : line;
}
