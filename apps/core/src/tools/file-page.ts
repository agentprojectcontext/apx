const PAGE_BYTES = 128_000;

/** Count lines without materializing every line of a large file in the core. */
export function filePage(raw: Buffer, first: number, limit: number) {
  const page: string[] = [];
  let total = 0;
  let begin = 0;
  let bytes = 0;
  let truncated = false;
  for (let end = 0; end <= raw.length; end++) {
    if (end !== raw.length && raw[end] !== 10) continue;
    total++;
    if (total >= first && total < first + limit) {
      const available = Math.max(0, PAGE_BYTES - bytes);
      const size = end - begin;
      const wanted = Math.min(size, 8004);
      if (available > 0) {
        const kept = Math.min(wanted, available);
        const line = raw.subarray(begin, begin + kept).toString("utf8");
        page.push(line.length > 2000 || kept < size ? `${line.slice(0, 2000)}…` : line);
        bytes += kept + 1;
      }
      if (wanted > available || available === 0) truncated = true;
    }
    begin = end + 1;
  }
  const shown = page.length;
  if (truncated) page.push("[Selected lines truncated at the page size limit]");
  return { text: page.join("\n"), total, shown, truncated };
}
