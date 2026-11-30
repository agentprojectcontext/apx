import assert from "node:assert/strict";
import { test } from "node:test";
import { shownShot } from "./chromeCard.ts";

const invoice = { media_id: "m2", title: "Invoice 42" };

test("a finished Chrome card shows and names the last page the agent looked at", () => {
  assert.equal(shownShot({ last: invoice, live: false, working: false }), invoice);
});

test("while the agent works, or a live picture came, the card shows the tab as it is now", () => {
  assert.equal(shownShot({ last: invoice, live: false, working: true }), undefined);
  assert.equal(shownShot({ last: invoice, live: true, working: false }), undefined);
});
