import { getCollection } from "astro:content";
import type { APIRoute } from "astro";
import { blogFeed } from "../../data/blog-feed.mjs";

export const GET: APIRoute = async ({ site }) => {
  const json = blogFeed(await getCollection("blog"), site, import.meta.env.BASE_URL);
  return new Response(json, { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
