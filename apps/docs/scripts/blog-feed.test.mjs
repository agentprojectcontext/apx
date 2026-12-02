import assert from "node:assert/strict";
import test from "node:test";
import { blogFeed } from "../src/data/blog-feed.mjs";

const site = "https://example.com";
const post = (lang, slug, published = "2026-01-01", draft = false) => ({
  data: { lang, slug, published, draft, title: `${lang}: ${slug}` },
});
const pair = (slug, published, draft) => [post("en", slug, published, draft), post("es", slug, published, draft)];

for (const base of ["/", "/apx/"]) {
  test(`feed at ${base} emits one item per public pair with canonical URLs and the English title`, () => {
    const entries = [
      ...pair("guide"),
      ...pair("hidden", "2026-02-01", true),
      post("es", "unfinished", undefined, true),
    ];
    assert.deepEqual(JSON.parse(blogFeed(entries, site, base)), {
      version: 1,
      articles: [
        {
          id: "guide",
          title: "en: guide",
          published: "2026-01-01",
          urls: { en: `${site}${base}blog/guide/`, es: `${site}${base}es/blog/guide/` },
        },
      ],
    });
  });
}

test("a public half-pair with a missing or draft translation stops publication", () => {
  for (const entries of [[post("en", "guide")], [post("es", "guide"), post("en", "guide", undefined, true)]]) {
    assert.throws(() => blogFeed(entries, site, "/"), /Missing blog translation/);
  }
});

test("the feed caps history at twenty pairs, ordered by publication date then slug, not updates", () => {
  const entries = Array.from({ length: 21 }, (_, i) => pair(`guide-${String(i).padStart(2, "0")}`)).flat();
  entries[40].data.updated = "2026-03-01";
  entries.push(...pair("recent", "2026-02-01"));
  const { articles } = JSON.parse(blogFeed(entries.reverse(), site, "/"));
  assert.deepEqual(
    articles.map(({ id }) => id),
    ["recent", ...Array.from({ length: 19 }, (_, i) => `guide-${String(i).padStart(2, "0")}`)],
  );
});

test("an empty feed is valid and the budget counts encoded bytes rather than characters", () => {
  assert.deepEqual(JSON.parse(blogFeed([], site, "/")), { version: 1, articles: [] });
  const entries = pair("oversized");
  entries[0].data.title = "é".repeat(7_000);
  assert.throws(() => blogFeed(entries, site, "/"), /exceeds 12 KiB/);
});
