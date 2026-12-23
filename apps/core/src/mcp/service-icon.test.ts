import assert from "node:assert/strict";
import { test } from "node:test";
import { serviceIcon } from "./service-icon.ts";

const PNG = Buffer.from("png");
const icon = (body: ConstructorParameters<typeof Response>[0], headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { "content-type": "image/png", ...headers } });
const moved = (location: string) => new Response(null, { status: 302, headers: { location } });

/** A site that answers `at` and nothing else; every address asked. */
function site(at: (path: string) => Response | undefined) {
  const asked: string[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(url.href);
    assert.equal(init?.redirect, "manual");
    return at(url.pathname) ?? new Response(null, { status: 404 });
  }) as typeof fetch;
  return { asked, f };
}

test("an icon is followed inside the server's own site and never to another one", async () => {
  const inside = site((p) =>
    p === "/favicon.ico" ? moved("/static/icon.png") : p === "/static/icon.png" ? icon(PNG) : undefined,
  );
  assert.equal(
    await serviceIcon("https://mcp.acme.example/mcp", inside.f),
    `data:image/png;base64,${PNG.toString("base64")}`,
  );
  const away = site((p) => (p === "/favicon.ico" ? moved("http://192.168.1.1/icon.png") : undefined));
  assert.equal(await serviceIcon("https://mcp.acme.example/mcp", away.f), undefined);
  assert.ok(away.asked.every((u) => u.startsWith("https://mcp.acme.example/")));
  const loop = site(() => moved("/favicon.ico"));
  assert.equal(await serviceIcon("https://mcp.acme.example/mcp", loop.f), undefined);
});

test("an icon too large is not read to its end, whether or not it says its size", async () => {
  let pulled = 0;
  let stopped = 0;
  const endless = () =>
    new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(16 * 1024));
      },
      cancel() {
        stopped++;
      },
    });
  const silent = site((p) => (p === "/favicon.ico" ? icon(endless()) : undefined));
  assert.equal(await serviceIcon("https://mcp.acme.example/mcp", silent.f), undefined);
  assert.ok(pulled <= 8, `read ${pulled} chunks`);
  assert.equal(stopped, 1);
  pulled = 0;
  const said = site((p) => (p === "/favicon.ico" ? icon(endless(), { "content-length": "9000000" }) : undefined));
  assert.equal(await serviceIcon("https://mcp.acme.example/mcp", said.f), undefined);
  assert.ok(pulled <= 1);
  assert.equal(stopped, 2);
});

test("only a picture is taken as an icon", async () => {
  const page = site(() => icon("<html>", { "content-type": "text/html" }));
  assert.equal(await serviceIcon("https://mcp.acme.example/mcp", page.f), undefined);
});
