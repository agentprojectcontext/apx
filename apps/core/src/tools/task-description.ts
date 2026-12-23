// A task's long text, read by an agent a page at a time.
import { createHash } from "node:crypto";
import type { Task } from "@apx/protocol";
import { badRequest } from "../errors.ts";
import { cap } from "./result.ts";

const DESCRIPTION_PAGE = 4_000;

/** True when `cap` over the task's JSON drops part of its description: asked of `cap` itself, so they cannot drift. */
export function descriptionCut(task: Task, budget: number): boolean {
  return !cap(JSON.stringify(task), budget).includes(`"description":${JSON.stringify(task.description)}`);
}

/** One bounded page of a description; the revision stops a read from mixing text of two versions. */
export function descriptionPage(task: Task, page: string, content = task.description, field = "description"): string {
  const [from = "", revision] = page.split(":");
  const offset = Number(from);
  if (!/^\d+$/.test(from) || !Number.isSafeInteger(offset)) throw badRequest(`${field}_page: use 0, then next_page`);
  const current = createHash("sha256").update(content).digest("hex");
  if (offset > 0 && !revision) throw badRequest("revision is required after the first page");
  if (revision && revision !== current) throw badRequest(`${field} changed; restart from offset 0`);
  if (offset > content.length) throw badRequest(`offset is beyond the ${field}`);
  const high = (i: number) => /[\uD800-\uDBFF]/.test(content[i] ?? "");
  const low = (i: number) => /[\uDC00-\uDFFF]/.test(content[i] ?? "");
  if (offset > 0 && high(offset - 1) && low(offset)) throw badRequest("offset splits a Unicode character");
  let end = Math.min(offset + DESCRIPTION_PAGE, content.length);
  // Do not split a Unicode surrogate pair across independently decoded pages.
  if (end < content.length && high(end - 1) && low(end)) end--;
  return JSON.stringify({
    task: task.id,
    revision: current,
    offset,
    total: content.length,
    text: content.slice(offset, end),
    next_page: end < content.length ? `${end}:${current}` : null,
  });
}
