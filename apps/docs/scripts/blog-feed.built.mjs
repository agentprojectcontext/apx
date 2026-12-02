import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../dist/", import.meta.url);
const base = (process.env.DOCS_BASE ?? "/").replace(/\/?$/, "/");
const site = process.env.DOCS_SITE ?? "https://apxagent.app";
const absolute = (route) => new URL(`${base}${route}`, site).href;

async function articleMetadata(route, lang) {
  const html = await readFile(new URL(`${route}index.html`, root), "utf8");
  assert.ok(html.includes(`rel="canonical" href="${absolute(route)}"`));
  const post = [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)]
    .map(([, json]) => JSON.parse(json))
    .find((entry) => entry["@type"] === "BlogPosting");
  assert.equal(post?.inLanguage, lang);
  return post;
}

test("the built JSON feed matches the newest bilingual articles in the HTML and sitemap", async () => {
  const body = await readFile(new URL("blog/feed.json", root));
  assert.ok(body.byteLength <= 12 * 1024);
  const sitemap = await readFile(new URL("sitemap-0.xml", root), "utf8");
  const urls = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url));
  const prefix = absolute("blog/");
  const ids = [...urls]
    .filter((url) => url.startsWith(prefix))
    .map((url) => url.slice(prefix.length).match(/^([a-z0-9-]+)\/$/)?.[1])
    .filter(Boolean);
  const articles = await Promise.all(
    ids.map(async (id) => {
      const en = `blog/${id}/`;
      const es = `es/${en}`;
      assert.ok(urls.has(absolute(es)));
      const [post] = await Promise.all([articleMetadata(en, "en"), articleMetadata(es, "es")]);
      return { id, title: post.headline, published: post.datePublished, urls: { en: absolute(en), es: absolute(es) } };
    }),
  );
  articles.sort((a, b) => b.published.localeCompare(a.published) || a.id.localeCompare(b.id));
  assert.deepEqual(JSON.parse(body), { version: 1, articles: articles.slice(0, 20) });
});
