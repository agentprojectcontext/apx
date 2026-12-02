import { sitePath } from "../doc-routes.mjs";
import { blogPath, publishedPosts } from "./blog.mjs";

const maxItems = 20;
const maxBytes = 12 * 1024;

export function blogFeed(entries, site, base) {
  const articles = publishedPosts(entries)
    .filter(({ data }) => data.lang === "en")
    .slice(0, maxItems)
    .map(({ data: { slug, title, published } }) => {
      const url = (lang) => new URL(sitePath(blogPath({ lang, slug }), base), site).href;
      return { id: slug, title, published, urls: { en: url("en"), es: url("es") } };
    });
  const json = JSON.stringify({ version: 1, articles });
  // Keep the uncompressed body below the consumer's HTTP text limit.
  if (new TextEncoder().encode(json).byteLength > maxBytes) throw new Error("Blog feed exceeds 12 KiB");
  return json;
}
