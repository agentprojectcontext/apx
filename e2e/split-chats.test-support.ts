import { expect, type Page } from "@playwright/test";
import { rpc } from "./specs/kit.ts";

export async function createSplitChats() {
  const ids: string[] = [];
  for (const title of ["Northwind planning", "Acme notes", "Release checklist", "Design review", "Northwind budget"])
    ids.push((await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "superagent", title })).id);
  return ids as [string, string, string, string, string];
}

export type Zone = "left" | "right" | "top" | "bottom" | "center";

/** Where in a window a drop lands on that zone. */
async function spot(page: Page, to: string | undefined, zone: Zone) {
  let id = to;
  if (!id) {
    // The right-most, lowest window.
    const boxes = await page.locator("[data-chat-pane]:visible").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.getAttribute("data-chat-pane") ?? "", right: r.x + r.width, bottom: r.y + r.height };
      }),
    );
    id =
      boxes
        .filter((b) => b.right > 0)
        .sort((a, b) => a.right - b.right || a.bottom - b.bottom)
        .at(-1)?.id ?? boxes[0]?.id;
  }
  if (!id) throw new Error("A chat window must be open before dragging");
  // One chat alone draws no box of its own: the chat area is its window.
  const own = chatPane(page, id);
  const target = (await own.boundingBox()) ? own : page.locator(".chatpanes");
  const box = await target.boundingBox();
  if (!box) throw new Error("The target window must be visible before dragging");
  const position = {
    left: { x: 14, y: box.height / 2 },
    right: { x: box.width - 14, y: box.height / 2 },
    top: { x: box.width / 2, y: 14 },
    bottom: { x: box.width / 2, y: box.height - 14 },
    center: { x: box.width / 2, y: box.height / 2 },
  }[zone];
  return { target, box, position };
}

/** Drags a chat from the Inbox onto a window: by default the right edge of the right-most one. */
export async function dragChat(page: Page, id: string, opts: { to?: string; zone?: Zone; preview?: string } = {}) {
  const row = page.locator(`[data-chat-drag="${id}"] .apx-convrow`);
  const { target, box, position } = await spot(page, opts.to, opts.zone ?? "right");
  if (opts.preview) {
    const source = await row.boundingBox();
    if (!source) throw new Error("The chat row must be visible before dragging");
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(source.x + source.width / 2 + 20, source.y + source.height / 2, { steps: 3 });
      await page.mouse.move(box.x + position.x, box.y + position.y, { steps: 5 });
      await expect(page.locator(".chatpanes__drop")).toBeVisible();
      await page.screenshot({ path: opts.preview });
    } finally {
      await page.mouse.up();
    }
    return;
  }
  // The list may move the row between the press and the first move (a chat just made sorts itself in): the browser then
  // never starts the drag. Only that is tried again; a drop the page received and lost still fails the test.
  for (let tries = 3; tries > 0; tries--) {
    await page.evaluate(() => {
      const w = window as unknown as { apxDropped?: boolean };
      w.apxDropped = false;
      window.addEventListener("drop", () => (w.apxDropped = true), { capture: true, once: true });
    });
    await row.dragTo(target, { targetPosition: position });
    if (await page.evaluate(() => (window as unknown as { apxDropped?: boolean }).apxDropped)) return;
  }
  throw new Error("The drag never started: no drop reached the page");
}

/** Drags an open window by its handle onto another window's zone. */
export async function moveWindow(page: Page, id: string, to: string, zone: Zone) {
  const { target, position } = await spot(page, to, zone);
  await chatPane(page, id).locator(".chatpane__grip").dragTo(target, { targetPosition: position });
}

export function chatPane(page: Page, id: string) {
  return page.locator(`[data-chat-pane="${id}"]`);
}
