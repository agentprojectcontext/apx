import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLayout, LAYOUT } from "./layout.ts";

test("a dragged side panel keeps its width within the chat's minimum", () => {
  const l = computeLayout(1800, true, true, "medium", { panelW: 700 });
  assert.equal(l.panelW, 700);
  assert.ok(l.listW > 0, "room left for the list");
  const max = computeLayout(1600, true, true, "medium", { panelW: 5000 });
  assert.equal(max.panelW, max.panelMaxW);
  assert.equal(1600 - max.sidebarW - LAYOUT.mainInset - max.panelW, LAYOUT.chatMinW);
  assert.equal(computeLayout(1600, true, true, "medium", { panelW: 10 }).panelW, LAYOUT.panelMinW);
});

test("a panel dragged into the list's room folds the list away", () => {
  const l = computeLayout(1600, true, true, "medium", { panelW: 900 });
  assert.equal(l.listW, 0);
});

test("no dragged width keeps the usual panel", () => {
  assert.equal(computeLayout(1600, true, true).panelW, LAYOUT.panelW);
});

test("the sidebar folds when the owner folds it, and a narrow window unfolds it only when asked", () => {
  assert.equal(computeLayout(1440, false, true).rail, false);
  assert.equal(computeLayout(1440, false, true, "medium", { sidebarCollapsed: true }).rail, true);
  assert.equal(computeLayout(1280, false, true).rail, true);
  const open = computeLayout(1280, false, true, "medium", { sidebarOpen: true, sidebarW: 300 });
  assert.equal(open.rail, false);
  assert.equal(open.sidebarW, 300);
  assert.equal(computeLayout(390, false, true, "medium", { sidebarOpen: true }).rail, true);
});

test("on a phone the one column fills what the sidebar and the pane's frame leave", () => {
  const l = computeLayout(390, true, true);
  assert.equal(l.listW, 390 - LAYOUT.sidebarRailW - LAYOUT.mainInset);
  assert.equal(l.panelW, l.listW);
});

test("below the float width the side panel floats over the chat and the list stays", () => {
  const l = computeLayout(1100, true, true);
  assert.equal(l.panelFloat, true);
  assert.ok(l.listW > 0, "the list keeps its column");
  assert.equal(computeLayout(1100, false, true).panelFloat, false);
  assert.equal(computeLayout(1300, true, true).panelFloat, false);
  assert.equal(computeLayout(390, true, true).panelFloat, false);
});

const TASK = 560;
const PEEK = 440;
const roomOf = (width: number, l: ReturnType<typeof computeLayout>) =>
  width - l.sidebarW - LAYOUT.mainInset - l.workW - (l.floatW && l.floatW + LAYOUT.floatGap);

test("a floating window pushes a page while it keeps its minimum, and covers it below that", () => {
  const page = (width: number, own = {}) =>
    computeLayout(width, false, false, "medium", { page: true, floatW: TASK, ...own });
  for (const width of [1920, 1440, 1280]) assert.equal(page(width).floatW, TASK, `${width}: all it asks for`);
  const tight = page(900);
  assert.ok(tight.floatW >= LAYOUT.floatMinW && tight.floatW < TASK, "narrower before it covers");
  for (let width = 768; width <= 1920; width += 8) {
    const l = page(width);
    if (l.floatW) assert.ok(roomOf(width, l) >= LAYOUT.pageMinW, `${width}: the page keeps its minimum`);
  }
  assert.equal(page(800).floatW, 0);
  assert.equal(page(390).floatW, 0);
  assert.equal(computeLayout(1440, false, false, "medium", { page: true }).floatW, 0, "none is open");
});

test("beside a chat it leaves the list and the chat their widths, and the chat's header reads what is left", () => {
  const l = computeLayout(1440, false, true, "medium", { floatW: PEEK });
  assert.ok(l.floatW > 0);
  assert.equal(l.listW, LAYOUT.listW);
  assert.ok(roomOf(1440, l) - l.listW >= LAYOUT.chatMinW);
  assert.equal(l.wideHeader, false);
  assert.equal(computeLayout(1920, false, true, "medium", { floatW: PEEK }).wideHeader, true);
  // With the chat's own panel open too, the list gives up its room; where they do not fit, it covers.
  const panel = computeLayout(1440, true, true, "medium", { floatW: PEEK });
  assert.equal(panel.listW, 0);
  assert.ok(roomOf(1440, panel) - panel.panelW >= LAYOUT.chatMinW);
  assert.equal(computeLayout(1100, true, true, "medium", { floatW: PEEK }).floatW, 0);
});

test("a task's work is one more column, the window and the page still beside it", () => {
  const page = computeLayout(1440, false, false, "medium", { page: true, floatW: TASK, work: true });
  assert.ok(page.workW >= LAYOUT.panelMinW);
  assert.ok(page.floatW >= LAYOUT.floatMinW);
  assert.ok(roomOf(1440, page) >= LAYOUT.pageMinW);
  // Beside a chat the list folds for it; as wide as the owner dragged it, up to what the rest leaves.
  const chat = computeLayout(1440, false, true, "medium", { floatW: PEEK, work: true });
  assert.ok(chat.workW > 0 && chat.floatW > 0);
  assert.equal(chat.listW, 0);
  const dragged = computeLayout(1920, false, false, "medium", { page: true, work: true, panelW: 5000 });
  assert.equal(dragged.workW, dragged.workMaxW);
  assert.equal(roomOf(1920, dragged), LAYOUT.pageMinW);
});

test("without room for one more column the work takes the window's place, and the page stays as it was", () => {
  for (const width of [1024, 800, 390]) {
    const own = { page: true, floatW: TASK };
    const before = computeLayout(width, false, false, "medium", own);
    const l = computeLayout(width, false, false, "medium", { ...own, work: true });
    assert.equal(l.workW, 0, `${width}`);
    assert.equal(l.floatW, before.floatW, `${width}`);
  }
});
