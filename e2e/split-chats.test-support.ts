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

type Marked = { apxDragged?: boolean; apxDropped?: boolean };

/**
 * Does one drag, again when no drop reached the page. The list may move the row between the press and the first move (a
 * chat just made sorts itself in), and the browser then starts no drag; and a browser just opened may lose the first
 * release. A drop the page received that came to nothing still fails.
 */
async function dragged(page: Page, drag: () => Promise<void>) {
  for (let tries = 3; tries > 0; tries--) {
    await page.evaluate(() => {
      const w = window as unknown as Marked;
      w.apxDragged = false;
      w.apxDropped = false;
      window.addEventListener("dragstart", () => (w.apxDragged = true), { capture: true, once: true });
      window.addEventListener("drop", () => (w.apxDropped = true), { capture: true, once: true });
    });
    await drag();
    if (await page.evaluate(() => (window as unknown as Marked).apxDropped)) return;
  }
  throw new Error("No drop reached the page");
}

/** Drags a chat from the Inbox onto a window: by default the right edge of the right-most one. */
export async function dragChat(page: Page, id: string, opts: { to?: string; zone?: Zone; preview?: string } = {}) {
  const row = page.locator(`[data-chat-drag="${id}"] .apx-convrow`);
  const { target, box, position } = await spot(page, opts.to, opts.zone ?? "right");
  const { preview } = opts;
  // The next drag is aimed at the windows as this one leaves them, so it waits for its chat to open.
  const opened = () => expect(chatPane(page, id)).toBeVisible();
  if (!preview) {
    await dragged(page, () => row.dragTo(target, { targetPosition: position }));
    return opened();
  }
  await dragged(page, async () => {
    const source = await row.boundingBox();
    if (!source) throw new Error("The chat row must be visible before dragging");
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(source.x + source.width / 2 + 20, source.y + source.height / 2, { steps: 3 });
      if (!(await page.evaluate(() => (window as unknown as Marked).apxDragged))) return;
      // The browser may drop the last move of a drag, so it is nudged until the place shows, as a hand would.
      let nudge = 0;
      await expect(async () => {
        nudge = 1 - nudge;
        await page.mouse.move(box.x + position.x + nudge, box.y + position.y, { steps: 5 });
        await expect(page.locator(".chatpanes__drop")).toBeVisible({ timeout: 500 });
      }).toPass({ timeout: 7000 });
      await page.screenshot({ path: preview });
    } finally {
      await page.mouse.up();
    }
  });
  await opened();
}

/** Drags an open window by its handle onto another window's zone. */
export async function moveWindow(page: Page, id: string, to: string, zone: Zone) {
  const { target, position } = await spot(page, to, zone);
  const grip = chatPane(page, id).locator(".chatpane__grip");
  await dragged(page, () => grip.dragTo(target, { targetPosition: position }));
}

export function chatPane(page: Page, id: string) {
  return page.locator(`[data-chat-pane="${id}"]`);
}
