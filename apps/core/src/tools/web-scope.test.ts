import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { siteAllowed, siteOf } from "@apx/protocol/web-sites";
import { discoveryWeb, researchDiscoverySource } from "../engine/discovery-research.ts";
import type { ToolContext } from "./types.ts";
import { egress, getPublic, PublicPageScopeError, searchPublic, webTools } from "./web.ts";
import { pinnedGet } from "./web-egress.ts";

test("a real redirect response cannot connect outside the authorized origin or carry a query", async (t) => {
  let target = "";
  const received: string[] = [];
  const server = http.createServer((req, res) => {
    received.push(req.url ?? "");
    if (req.url === "/start") {
      res.writeHead(302, { location: target });
      res.end();
    } else {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("Readable authorized public content.");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  // The checked address stands for the local server: the request still travels a real connection.
  t.mock.method(
    egress,
    "get",
    (url: URL, _addresses: readonly string[], ...rest: [Record<string, string>, AbortSignal, number]) =>
      pinnedGet(new URL(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`), ["127.0.0.1"], ...rest),
  );
  const origin = "http://93.184.216.34";
  const authorized = (url: URL) => url.origin === origin && !url.search && !url.username && !url.password;
  try {
    for (target of ["http://93.184.216.35/blocked", `${origin}/blocked?private=data`, "ftp://93.184.216.34/blocked"]) {
      received.length = 0;
      await assert.rejects(
        getPublic(`${origin}/start`, new AbortController().signal, {}, authorized),
        PublicPageScopeError,
      );
      assert.deepEqual(received, ["/start"], "the redirect destination received no request");
    }
    target = `${origin}/allowed`;
    received.length = 0;
    const page = await getPublic(`${origin}/start`, new AbortController().signal, {}, authorized);
    assert.equal(page.status, 200);
    assert.deepEqual(received, ["/start", "/allowed"], "authorized redirects still follow the real network path");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    t.mock.restoreAll();
  }
});

test("three failed search engines are unavailable, unlike successful empty searches", async (t) => {
  t.mock.method(egress, "resolve", async () => ["93.184.216.34"]);
  let status = 503;
  t.mock.method(egress, "get", async () => ({
    status,
    location: undefined,
    type: "text/html",
    bytes: Buffer.from("<html><body>No matching pages</body></html>"),
  }));
  const signal = new AbortController().signal;
  const failed = await searchPublic("public export announcements", 4, signal);
  assert.equal(failed.available, false);
  assert.equal(failed.failed.length, 3);
  const failures: string[] = [];
  const source = { label: "Public exports", public_terms: "public export announcements", pages: [] };
  await researchDiscoverySource({
    source,
    web: discoveryWeb,
    signal,
    take: () => true,
    failure: (_url, _reason, kind) => failures.push(kind),
  });
  assert.deepEqual(failures, ["search_unavailable"]);
  status = 200;
  const empty = await searchPublic("public export announcements", 4, signal);
  assert.equal(empty.available, true);
  assert.deepEqual(empty.hits, []);
  failures.length = 0;
  await researchDiscoverySource({
    source,
    web: discoveryWeb,
    signal,
    take: () => true,
    failure: (_url, _reason, kind) => failures.push(kind),
  });
  assert.deepEqual(failures, []);
});

test("a site is a domain or a part of one, however it is typed", () => {
  assert.equal(siteOf(" https://www.GitHub.com/Acme/Notes/?tab=issues "), "github.com/acme/notes");
  assert.equal(siteOf("docs.acme.test"), "docs.acme.test");
  for (const typed of ["", "notes", "two words.test", "user:pass@acme.test", "acme.test:8080", "localhost"])
    assert.equal(siteOf(typed), undefined, typed);
  const only = (site: string) => ({ only: [site], never: [] });
  const never = (site: string) => ({ only: [], never: [site] });
  const reads = (sites: Parameters<typeof siteAllowed>[0], url: string) => siteAllowed(sites, new URL(url));
  assert.ok(reads(undefined, "https://any.test"));
  assert.ok(reads(only("github.com"), "https://api.github.com/x"));
  assert.ok(!reads(only("github.com"), "https://github.com.evil.test/"));
  assert.ok(!reads(only("github.com"), "https://evilgithub.com/"));
  assert.ok(reads(only("github.com/acme/notes"), "https://github.com/acme/notes/issues"));
  assert.ok(!reads(only("github.com/acme/notes"), "https://github.com/acme/notes-private"));
  assert.ok(!reads(only("github.com/acme/notes"), "https://github.com/acme/notes/..%2fother"));
  assert.ok(!reads(never("github.com/acme"), "https://github.com//%61cme/x"));
  assert.ok(!reads(never("github.com"), "https://github.com./x"));
  assert.ok(reads(never("github.com/acme"), "https://github.com/other"));
  assert.ok(!reads({ only: ["github.com"], never: ["github.com/acme"] }, "https://github.com/acme/x"));
  assert.ok(!reads(only("not a site"), "https://any.test"), "one that cannot be read opens nothing");
});

test("with sites set, reading and searching stay inside them, redirects too", async (t) => {
  const asked: string[] = [];
  t.mock.method(egress, "resolve", async () => ["93.184.216.34"]);
  t.mock.method(egress, "get", async (url: URL) => {
    asked.push(url.toString());
    if (url.hostname === "docs.acme.test")
      return { status: 302, location: "https://evil.test/", type: "", bytes: Buffer.alloc(0) };
    const hit = (u: string) => `<a class="result-link" href="${u}">A page</a>`;
    const page = url.hostname.includes("duckduckgo")
      ? hit("https://evil.test/a") + hit("https://docs.acme.test/b")
      : "";
    return { status: 200, location: undefined, type: "text/html", bytes: Buffer.from(page) };
  });
  const sites = { only: ["docs.acme.test"], never: [] };
  const run = async (name: string, args: object) => {
    const tool = webTools(() => sites).find((x) => x.name === name);
    return String(await tool?.run(args as never, { signal: new AbortController().signal, thread: {} } as ToolContext));
  };
  assert.match(await run("web_read", { url: "https://evil.test/" }), /look only at docs\.acme\.test/);
  assert.deepEqual(asked, [], "no request leaves for it");
  assert.match(await run("web_read", { url: "https://docs.acme.test/x" }), /look only at/);
  assert.deepEqual(asked, ["https://docs.acme.test/x"]);
  const found = await run("web_search", { query: "install" });
  assert.match(found, /docs\.acme\.test\/b/);
  assert.doesNotMatch(found, /evil/);
  assert.match(decodeURIComponent(asked.at(-1) ?? ""), /site:docs\.acme\.test/);
});
