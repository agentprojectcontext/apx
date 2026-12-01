import assert from "node:assert/strict";
import { test } from "node:test";
import { closeAllPages, closePage } from "./host-lifecycle.cjs";

function page() {
  let closes = 0;
  return {
    webContents: {
      isDestroyed: () => closes > 0,
      close: () => {
        closes += 1;
      },
    },
    closes: () => closes,
  };
}

test("closing one app keeps the other alive and tolerates synchronous native disconnect", () => {
  const notes = page();
  const board = page();
  const pages = new Map([
    ["notes", notes],
    ["board", board],
  ]);
  const nativeClosed = [];
  assert.equal(
    closePage("notes", pages, (id) => {
      nativeClosed.push(id);
      assert.equal(closePage(id, pages), false);
    }),
    true,
  );
  assert.deepEqual(nativeClosed, ["notes"]);
  assert.equal(notes.closes(), 1);
  assert.equal(board.closes(), 0);
  assert.equal(pages.get("board"), board);
  assert.equal(closePage("notes", pages), false);
});

test("deferred disconnect cleanup cannot destroy a reopened app with the same identity", () => {
  const oldPage = page();
  const reopened = page();
  const pages = new Map([["notes", oldPage]]);
  const scheduled = [];
  closePage("notes", pages, undefined, (callback) => scheduled.push(callback));
  assert.equal(pages.has("notes"), false);
  assert.equal(oldPage.closes(), 0);
  pages.set("notes", reopened);
  scheduled[0]();
  assert.equal(oldPage.closes(), 1);
  assert.equal(reopened.closes(), 0);
  assert.equal(pages.get("notes"), reopened);
});

test("host shutdown releases every native widget and page before returning", () => {
  const notes = page();
  const board = page();
  const pages = new Map([
    ["notes", notes],
    ["board", board],
  ]);
  const closed = [];
  closeAllPages(pages, (id) => closed.push(id));
  assert.deepEqual(closed, ["notes", "board"]);
  assert.equal(pages.size, 0);
  assert.equal(notes.closes(), 1);
  assert.equal(board.closes(), 1);
});

test("an already destroyed page is not closed again", () => {
  const notes = page();
  notes.webContents.close();
  closePage("notes", new Map([["notes", notes]]));
  assert.equal(notes.closes(), 1);
});
