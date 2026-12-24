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
const { menuOrder, menuRows, MORE } = await import("./sidebarParts.ts");

test("the menu starts with its views, then its sections, Projects first among them", () => {
  const order = menuOrder([], []);
  assert.equal(order[0], "inbox");
  assert.deepEqual(order.slice(-6), ["projects", "agents", "hats", "sessions", "channels", "apps"]);
});

test("an order kept when views and sections were two lists still stands, each in its place", () => {
  const order = menuOrder(["tasks", "inbox"], ["apps", "channels"]);
  assert.deepEqual(order.slice(0, 2), ["tasks", "inbox"]);
  assert.deepEqual(order.slice(-6), ["apps", "channels", "projects", "agents", "hats", "sessions"]);
});

test("a section moved among the views stays where the owner put it, and nothing is lost", () => {
  const order = menuOrder(["inbox", "projects", "tasks"], ["apps"]);
  assert.deepEqual(order.slice(0, 5), ["inbox", "projects", "agents", "hats", "tasks"]);
  assert.equal(new Set(order).size, menuOrder([], []).length);
});

const all = () => true;

test("with nothing saved, the first six rows of the owner's order stay in sight", () => {
  assert.equal(menuRows([], [], all).indexOf(MORE), 6);
  assert.deepEqual(menuRows(["memory", "tasks", "inbox"], [], all).slice(0, 3), ["memory", "tasks", "inbox"]);
  // Six that show: a hidden one takes no place.
  const rows = menuRows([], [], (id) => id !== "inbox" && id !== "flows");
  assert.equal(rows.indexOf(MORE), 8);
});

test("More keeps the place it was given, whatever is hidden or new", () => {
  const saved = ["inbox", "projects", MORE, "tasks", "apps"];
  // Agents and Hats, newer than this order, do not take a place in sight nobody gave them.
  assert.deepEqual(menuRows(saved, [], all).slice(0, 6), ["inbox", "projects", MORE, "agents", "hats", "tasks"]);
  assert.equal(menuRows(saved, [], (id) => id !== "projects").indexOf(MORE), 2);
  assert.equal(new Set(menuRows(saved, [], all)).size, menuOrder([], []).length + 1);
  // Everything above it, or everything under it.
  assert.equal(menuRows([...menuOrder([], []), MORE], [], all).at(-1), MORE);
  assert.equal(menuRows([MORE, ...menuOrder([], [])], [], all)[0], MORE);
});

test("a row the menu gets later goes beside its own in an order saved without it", () => {
  // As if Memory had come after the owner saved their order, to go after Projects.
  const later = { memory: "projects" };
  const saved = [
    "projects",
    "tasks",
    MORE,
    ...menuOrder([], []).filter((id) => !["projects", "tasks", "memory"].includes(id)),
  ];
  assert.deepEqual(menuOrder(saved, [], later).slice(0, 3), ["projects", "memory", "tasks"]);
  // One already placed by hand stays where it is.
  assert.deepEqual(menuOrder(["memory", "projects"], [], later).slice(0, 2), ["memory", "projects"]);
});

test("Agents and Hats go right after Projects in an order kept from before them, and where the owner moved them after", () => {
  const old = menuOrder(["inbox", "projects", "tasks"], []);
  assert.deepEqual(old.slice(0, 5), ["inbox", "projects", "agents", "hats", "tasks"]);
  assert.deepEqual(menuOrder(["hats", "inbox", "projects"], []).slice(0, 4), ["hats", "inbox", "projects", "agents"]);
});
