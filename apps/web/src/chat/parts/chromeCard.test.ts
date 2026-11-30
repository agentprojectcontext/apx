import assert from "node:assert/strict";
import { test } from "node:test";
import { shownShot } from "./chromeCard.ts";

const orders = { media_id: "m1", title: "Orders" };
const invoice = { media_id: "m2", title: "Invoice 42" };

test("a finished Chrome card shows and names the last page the agent looked at", () => {
  assert.equal(shownShot({ picked: undefined, last: invoice, live: false, working: false }), invoice);
  assert.equal(shownShot({ picked: orders, last: invoice, live: false, working: false }), orders);
});

test("while the agent works, or a live picture came, the card shows the tab as it is now", () => {
  assert.equal(shownShot({ picked: undefined, last: invoice, live: false, working: true }), undefined);
  assert.equal(shownShot({ picked: undefined, last: invoice, live: true, working: false }), undefined);
  assert.equal(shownShot({ picked: orders, last: invoice, live: true, working: true }), orders);
});
