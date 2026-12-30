import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { fetchLiveGoogleReviews } from "../google-reviews";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

test("CMS fallback path returns designed fallback without connection()", () => {
  const source = read("lib/cms/safe.ts");
  assert.match(source, /unstable_cache|falling back/);
  assert.doesNotMatch(source, /from\s+["']next\/server["']/);
  assert.doesNotMatch(source, /await connection\(\)/);
  assert.match(source, /withCMS[\s\S]*return fallback/);
  assert.match(source, /unstable_rethrow/);
});

test("cached CMS readers throw instead of returning fallbacks", () => {
  const queries = read("lib/cms/queries.ts");
  const posts = read("lib/cms/blog-posts.ts");
  assert.match(queries, /unstable_cache/);
  assert.doesNotMatch(queries, /withCMS\(/);
  assert.match(posts, /cachedPublishedPosts/);
  assert.match(posts, /loadPayloadPostsStrict/);
  assert.match(posts, /mergedPosts\(true\)/);
});

test("sitemap uses last-good data and never throws or uses isProductionBuild", () => {
  const source = read("app/sitemap.ts");
  assert.match(source, /getIndexableBlogPosts/);
  assert.match(source, /getPublishedSitemapPaths/);
  assert.match(source, /lastGoodBlogSlugs/);
  assert.match(source, /lastGoodCmsEntries/);
  assert.doesNotMatch(source, /throw error/);
  assert.doesNotMatch(source, /isProductionBuild/);
  assert.doesNotMatch(source, /safeSitemapEntries/);
  assert.doesNotMatch(source, /\.catch\(\(\) =>/);
});

test("CMS-only routes throw on lookup errors instead of caching a 404", () => {
  const source = read("components/cms/cmsOnly.tsx");
  assert.match(source, /readCMS\(/);
  assert.match(source, /throw error/);
  assert.match(source, /if \(!doc\) notFound\(\)/);
  assert.doesNotMatch(source, /withCMS\(/);
  assert.doesNotMatch(source, /isProductionBuild/);
});

test("Google reviews uses Blob snapshot and cached fetch throws without connection()", () => {
  const source = read("lib/google-reviews.ts");
  assert.match(source, /unstable_cache\(\s*fetchLiveGoogleReviews/);
  assert.match(source, /AbortSignal\.timeout\(PLACES_TIMEOUT_MS\)/);
  assert.doesNotMatch(source, /await connection\(\)/);
  assert.match(source, /cache\/google-reviews-last-good\.json/);
  assert.match(source, /REVIEWS_REVALIDATE_SECONDS = 60 \* 60 \* 24/);
  assert.doesNotMatch(source, /if \(!response\.ok \|\| data\.error\) \{\s*console\.error[\s\S]*return fallbackPayload/);
});

test("Ranked post loaders throw instead of returning empty or partial lists", () => {
  const posts = read("lib/ranked/posts.ts");
  const client = read("lib/ranked/client.ts");
  const docs = read("lib/ranked/google-doc.ts");
  assert.doesNotMatch(posts, /failed to load content calendar/);
  assert.doesNotMatch(posts, /article HTML failed/);
  assert.match(posts, /throw new Error\(`\[ranked\] article HTML missing/);
  assert.doesNotMatch(client, /listRankedProjects\(\)\.catch\(\(\) => \[\]\)/);
  assert.match(docs, /throw new Error/);
});

test("fetchLiveGoogleReviews throws when Places credentials are missing", async () => {
  const previousKey = process.env.GOOGLE_PLACES_API_KEY;
  const previousAlt = process.env.GOOGLE_API_KEY;
  delete process.env.GOOGLE_PLACES_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    await assert.rejects(() => fetchLiveGoogleReviews(), /credentials are not configured/);
  } finally {
    if (previousKey !== undefined) process.env.GOOGLE_PLACES_API_KEY = previousKey;
    if (previousAlt !== undefined) process.env.GOOGLE_API_KEY = previousAlt;
  }
});

test("fetchLiveGoogleReviews throws on a non-OK Places response", async () => {
  const previousKey = process.env.GOOGLE_PLACES_API_KEY;
  process.env.GOOGLE_PLACES_API_KEY = "test-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: "quota" } }), {
      status: 429,
      statusText: "Too Many Requests",
    })) as typeof fetch;
  try {
    await assert.rejects(() => fetchLiveGoogleReviews(), /quota|Too Many Requests|Places/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey !== undefined) process.env.GOOGLE_PLACES_API_KEY = previousKey;
    else delete process.env.GOOGLE_PLACES_API_KEY;
  }
});

test("fetchLiveGoogleReviews throws when the review count field is missing", async () => {
  const previousKey = process.env.GOOGLE_PLACES_API_KEY;
  process.env.GOOGLE_PLACES_API_KEY = "test-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ rating: 4.9, reviews: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  try {
    await assert.rejects(() => fetchLiveGoogleReviews(), /review count/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey !== undefined) process.env.GOOGLE_PLACES_API_KEY = previousKey;
    else delete process.env.GOOGLE_PLACES_API_KEY;
  }
});
