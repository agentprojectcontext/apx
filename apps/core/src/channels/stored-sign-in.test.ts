import assert from "node:assert/strict";
import { test } from "node:test";
import { namedKeys, storedSignIn } from "./stored-sign-in.ts";

const KEPT: Record<string, string> = {
  BOT: "xoxb-acme",
  APP: "xapp-acme",
  MAILBOX: JSON.stringify({ username: "desk", password: "northwind-pass" }),
  EMPTY: "",
};
const d = {
  secrets: { resolve: (ref: string) => KEPT[ref.slice("secret://".length)] },
  signIn: { keyFor: (_: readonly string[], name: string) => (name in KEPT ? name : undefined) },
};
const signIn = (token: string) => storedSignIn(d, [], token);

test("each line that names a variable gets its value; the others stay as written", () => {
  assert.deepEqual(signIn("secret://BOT\nsecret://APP"), { token: "xoxb-acme\nxapp-acme" });
  assert.deepEqual(signIn("https://chat.acme.test\nsecret://BOT"), { token: "https://chat.acme.test\nxoxb-acme" });
  assert.deepEqual(signIn("typed-by-the-owner"), { token: "typed-by-the-owner" });
  assert.deepEqual(namedKeys("https://chat.acme.test\nsecret://BOT"), ["BOT"]);
});

test("a username and password kept together give each its own", () => {
  assert.deepEqual(signIn("secret://MAILBOX"), { token: "northwind-pass", username: "desk" });
});

test("a variable that is not there, or has no value, is said by its name", () => {
  assert.throws(() => signIn("secret://GONE"), /no variable named GONE/);
  assert.throws(() => signIn("secret://EMPTY"), /EMPTY has no value/);
});
