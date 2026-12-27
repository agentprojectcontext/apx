import assert from "node:assert/strict";
import { test } from "node:test";
import { isHomePage, isOwnPage } from "./own-page.ts";

test("this computer's pages and the owner's network are told apart from sites that only look like them", () => {
  const own = ["http://localhost:3000", "http://127.0.0.1:8763/a#b", "https://app.localhost/", "http://[::1]:80/"];
  const home = ["http://100.84.1.2:8763/", "http://192.168.0.9", "https://box.tail0.ts.net:8763/", "http://nas.local/"];
  const sites = [
    "https://localhost.example.com/",
    "http://127.0.0.1.example.com/",
    "http://127.0.0.1@example.com/",
    "http://100.128.0.1/",
    "http://172.32.0.1/",
    "file:///tmp/a.html",
  ];
  assert.deepEqual([...own, ...home, ...sites].filter(isOwnPage), own);
  assert.deepEqual([...own, ...home, ...sites].filter(isHomePage), [...own, ...home]);
});
