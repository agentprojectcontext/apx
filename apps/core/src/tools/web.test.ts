import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import zlib from "node:zlib";
import { bingHits, blockedAddress, braveHits, ddgHits, egress, getPublic, pageText, urlConfirm } from "./web.ts";
import { pinnedGet } from "./web-egress.ts";

test("a page reads as text: title, description, headings and links kept, scripts and menus dropped", () => {
  const html = `<html><head><title>Acme &amp; Co</title><meta name="description" content="Tools for small shops"></head>
  <body><nav><a href="/x">Menu</a></nav><script>evil()</script><main><h1>Prices</h1><p>From <b>10</b> a month.</p>
  <ul><li>One</li><li>Two</li></ul><p>See <a href="/plans">the plans</a>.</p></main><footer>©</footer></body></html>`;
  const { title, text } = pageText(html, "https://acme.example/");
  assert.equal(title, "Acme & Co");
  assert.match(text, /^Tools for small shops/);
  assert.match(text, /# Prices/);
  assert.match(text, /From 10 a month\./);
  assert.match(text, /- One\n+- Two/);
  assert.match(text, /the plans \(https:\/\/acme\.example\/plans\)/);
  assert.doesNotMatch(text, /evil|Menu|©/);
});

test("search result pages: Brave's, Bing's (behind its click tracker) and DuckDuckGo's", () => {
  const brave = `<div data-type="web"><a href="https://acme.example/a"><div class="title search-snippet-title x" title="Acme A">Acme A</div></a><div class="generic-snippet s"><div class="content">Best <strong>tools</strong></div></div></div>`;
  assert.deepEqual(braveHits(brave), [{ url: "https://acme.example/a", title: "Acme A", snippet: "Best tools" }]);
  const target = Buffer.from("https://acme.example/b").toString("base64url");
  const bing = `<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;p=1&amp;u=a1${target}&amp;ntb=1">Acme <b>B</b></a></h2><p>Snippet B</p></li>`;
  assert.deepEqual(bingHits(bing), [{ url: "https://acme.example/b", title: "Acme B", snippet: "Snippet B" }]);
  const ddg = `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Facme.example%2Fc&amp;rut=1" class='result-link'>Acme C</a>`;
  assert.deepEqual(ddgHits(ddg), [{ url: "https://acme.example/c", title: "Acme C", snippet: "" }]);
});

test("this machine, the local network and cloud metadata are never fetched, not even through a redirect", async () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "192.168.1.5",
    "172.20.0.1",
    "169.254.169.254",
    "::1",
    "fd00::1",
    "::ffff:127.0.0.1",
  ])
    assert.ok(blockedAddress(ip), ip);
  assert.ok(!blockedAddress("93.184.216.34"));
  const ac = new AbortController();
  await assert.rejects(getPublic("http://127.0.0.1:7440/health", ac.signal), /not public/);
  await assert.rejects(getPublic("http://localhost/", ac.signal), /not public/);
  await assert.rejects(getPublic("file:///etc/hosts", ac.signal), /only http/);
  // A local server stands in for a public page that redirects inward: refused at the first hop (it is local itself).
  const srv = http.createServer((_q, r) => r.writeHead(302, { location: "http://127.0.0.1:1/" }).end());
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as AddressInfo).port;
  await assert.rejects(getPublic(`http://127.0.0.1:${port}/`, ac.signal), /not public/);
  srv.close();
});

test("a URL carrying values waits after outside content, unless it goes to this computer itself", () => {
  assert.equal(urlConfirm("https://example.com/?d=secret"), "untrusted");
  assert.equal(urlConfirm("https://example.com/page"), "never");
  for (const local of ["http://127.0.0.1:7491/?lang=en", "http://localhost:3000/?q=1", "http://app.localhost/?a=b"])
    assert.equal(urlConfirm(local), "never", local);
  assert.equal(urlConfirm("http://localhost.example.com/?d=1"), "untrusted");
});

test("an IPv4 address written inside an IPv6 one is judged as the IPv4 it reaches", () => {
  for (const url of [
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:7f00:1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[0:0:0:0:0:ffff:c0a8:101]/",
    "http://[::127.0.0.1]/",
    "http://[64:ff9b::10.0.0.7]/",
  ])
    assert.ok(blockedAddress(new URL(url).hostname.slice(1, -1)), url);
  for (const open of ["::ffff:93.184.216.34", "64:ff9b::5db8:d822", "2606:2800:220:1::1"])
    assert.ok(!blockedAddress(open), open);
});

/** A local server standing in for a page, and the requests it received. */
async function page(handler: http.RequestListener) {
  const hosts: string[] = [];
  const srv = http.createServer((q, r) => {
    hosts.push(q.headers.host ?? "");
    handler(q, r);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const close = async () => {
    srv.closeAllConnections();
    await new Promise<void>((r) => srv.close(() => r()));
  };
  return { port: (srv.address() as AddressInfo).port, hosts, close };
}

test("a read connects to the address it was given, without resolving the name again", async () => {
  const srv = await page((q, r) => {
    if (q.url === "/packed")
      r.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" }).end(zlib.gzipSync("packed page"));
    else r.writeHead(200, { "content-type": "text/plain" }).end("plain page");
  });
  const signal = new AbortController().signal;
  try {
    // No resolver knows this name: the request arrives only because the given address is the one connected to.
    const name = `http://reader.invalid:${srv.port}`;
    const plain = await pinnedGet(new URL(`${name}/`), ["127.0.0.1"], {}, signal, 1000);
    assert.equal(`${plain.status} ${plain.bytes}`, "200 plain page");
    assert.equal(
      (await pinnedGet(new URL(`${name}/packed`), ["127.0.0.1"], {}, signal, 1000)).bytes.toString(),
      "packed page",
    );
    assert.deepEqual(srv.hosts, [`reader.invalid:${srv.port}`, `reader.invalid:${srv.port}`]);
    // A connection that ends up anywhere else than the given addresses is dropped before anything is sent.
    srv.hosts.length = 0;
    await assert.rejects(
      pinnedGet(new URL(`http://127.0.0.1:${srv.port}/`), ["93.184.216.34"], {}, signal, 1000),
      /not public/,
    );
    assert.deepEqual(srv.hosts, []);
  } finally {
    await srv.close();
  }
});

test("each hop is resolved once and its checked addresses are the ones connected to; a hop that resolves inward is refused", async (t) => {
  const srv = await page((q, r) => {
    if (q.url === "/start") r.writeHead(302, { location: "http://inward.example/secret" }).end();
    else if (q.url === "/moved") r.writeHead(302, { location: "http://second.example/landed" }).end();
    else r.writeHead(200, { "content-type": "text/plain" }).end("landed");
  });
  const answers: Record<string, string[]> = {
    "first.example": ["93.184.216.34"],
    "second.example": ["93.184.216.35"],
    "inward.example": ["93.184.216.36", "10.0.0.7"],
  };
  const resolved: string[] = [];
  const connected: string[] = [];
  t.mock.method(egress, "resolve", async (host: string) => {
    resolved.push(host);
    return answers[host] ?? [];
  });
  t.mock.method(
    egress,
    "get",
    (url: URL, addresses: readonly string[], ...rest: [Record<string, string>, AbortSignal, number]) => {
      connected.push(`${url.hostname}=${addresses.join(",")}`);
      return pinnedGet(new URL(`http://${url.hostname}:${srv.port}${url.pathname}`), ["127.0.0.1"], ...rest);
    },
  );
  const signal = new AbortController().signal;
  try {
    const landed = await getPublic("http://first.example/moved", signal);
    assert.equal(`${landed.status} ${landed.url} ${landed.body}`, "200 http://second.example/landed landed");
    assert.deepEqual(resolved, ["first.example", "second.example"]);
    assert.deepEqual(connected, ["first.example=93.184.216.34", "second.example=93.184.216.35"]);
    resolved.length = connected.length = srv.hosts.length = 0;
    await assert.rejects(getPublic("http://first.example/start", signal), /not public/);
    assert.deepEqual(resolved, ["first.example", "inward.example"]);
    assert.deepEqual(connected, ["first.example=93.184.216.34"], "nothing connects for the hop that resolves inward");
    assert.equal(srv.hosts.length, 1);
    await assert.rejects(getPublic("http://nowhere.example/", signal), /not public/);
  } finally {
    await srv.close();
  }
});
