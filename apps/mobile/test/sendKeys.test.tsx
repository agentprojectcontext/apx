// A new chat's first send that failed is sent again from the screen of the chat it made, with the key it had.
import { draftKeys } from "../src/protocol";

test("the key a failed send gives back is there for the screen of the chat it made", () => {
  const draft = ["thread_made", "Plan the Acme launch"].join("\u0000");
  const firstScreen = draftKeys();
  firstScreen.giveBack(draft, "key-1");
  const madeScreen = draftKeys();
  expect(madeScreen.take(draft)).toBe("key-1");
  expect(madeScreen.take(draft)).not.toBe("key-1");
});
