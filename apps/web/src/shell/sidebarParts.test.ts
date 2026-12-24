import assert from "node:assert/strict";
import { test } from "node:test";

Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: {
    location: { origin: "http://panel.example.test", hash: "", search: "", pathname: "/" },
    addEventListener: () => undefined,
  },
});
Object.defineProperty(globalThis, "history", { configurable: true, value: { replaceState: () => undefined } });
const { menuOrder } = await import("./sidebarParts.ts");

test("the menu starts with its views, then its sections, Projects first among them", () => {
  const order = menuOrder([], []);
  assert.equal(order[0], "inbox");
  assert.deepEqual(order.slice(-5), ["projects", "hats", "sessions", "channels", "apps"]);
});

test("an order kept when views and sections were two lists still stands, each in its place", () => {
  const order = menuOrder(["tasks", "inbox"], ["apps", "channels"]);
  assert.deepEqual(order.slice(0, 2), ["tasks", "inbox"]);
  assert.deepEqual(order.slice(-5), ["apps", "channels", "projects", "hats", "sessions"]);
});

test("a section moved among the views stays where the owner put it, and nothing is lost", () => {
  const order = menuOrder(["inbox", "projects", "tasks"], ["apps"]);
  assert.deepEqual(order.slice(0, 4), ["inbox", "projects", "hats", "tasks"]);
  assert.equal(new Set(order).size, menuOrder([], []).length);
});

test("Hats goes right after Projects in an order kept from before it, and where the owner moved it after", () => {
  const old = menuOrder(["inbox", "projects", "tasks"], []);
  assert.deepEqual(old.slice(0, 4), ["inbox", "projects", "hats", "tasks"]);
  assert.deepEqual(menuOrder(["hats", "inbox", "projects"], []).slice(0, 3), ["hats", "inbox", "projects"]);
});
