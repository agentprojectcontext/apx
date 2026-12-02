import assert from "node:assert/strict";
import { test } from "node:test";
import { currentFrame } from "./frame.ts";

test("a preview belongs only to the selected native view that requested it", async () => {
  const first = {};
  let view: object | undefined = first;
  const shot = Promise.withResolvers<string | null>();
  const pending = currentFrame(
    () => view,
    () => shot.promise,
  );
  view = {};
  shot.resolve("data:image/jpeg;base64,AAAA");
  assert.equal(await pending, null);
  assert.equal(
    await currentFrame(
      () => first,
      async () => "image",
    ),
    "image",
  );
  assert.equal(
    await currentFrame(
      () => undefined,
      async () => assert.fail("no tab"),
    ),
    null,
  );
  assert.equal(
    await currentFrame(
      () => first,
      async () => {
        throw new Error("closed");
      },
    ),
    null,
  );
});
