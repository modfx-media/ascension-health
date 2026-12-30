import { unstable_cache } from "next/cache";

import { getAllPosts, type BlogPost } from "@/lib/blog";
import { CMS_CACHE_TAG, CMS_COLLECTION_TAGS, CMS_REVALIDATE_SECONDS, plainCmsValue } from "./cache";
import { getPayloadClient } from "./queries";
import { withCMS } from "./safe";
import {
  blogSlugFromLookup,
  isFuturePublished,
  isIndexableBlogPost,
  mergeBlogPosts,
  payloadDocToBlogPost,
  type PayloadPostLike,
  type PublishedBlogPost,
} from "./blog-post-map";

const cachedPublishedPosts = unstable_cache(
  async (): Promise<PayloadPostLike[]> => {
    const payload = await getPayloadClient();
    const result = await payload.find({
      collection: "posts",
      depth: 1,
      draft: false,
      limit: 1000,
      overrideAccess: false,
      pagination: false,
      where: {
        _status: {
          equals: "published",
        },
      },
    });
    return plainCmsValue((result.docs ?? []) as PayloadPostLike[]);
  },
  ["cms-published-posts"],
  {
    revalidate: CMS_REVALIDATE_SECONDS,
    tags: [CMS_CACHE_TAG, CMS_COLLECTION_TAGS.posts],
  },
);

async function loadPayloadPosts(): Promise<PayloadPostLike[]> {
  return withCMS(() => cachedPublishedPosts(), []);
}

async function mergedPosts(): Promise<PublishedBlogPost[]> {
  const docs = await loadPayloadPosts();
  const now = new Date();
  const payloadPosts = docs
    .map((doc) => payloadDocToBlogPost(doc))
    .filter((post): post is PublishedBlogPost => Boolean(post))
    .filter((post) => !isFuturePublished(post.publishedAt, now));
  const local = getAllPosts().filter((post) => !isFuturePublished(post.publishedAt, now));
  return mergeBlogPosts(local, payloadPosts);
}

/** Published Payload posts merged with local posts. Payload wins on slug. */
export async function getPublicBlogPosts(): Promise<PublishedBlogPost[]> {
  return mergedPosts();
}

export async function getPublicBlogPost(slugOrPath: string): Promise<PublishedBlogPost | undefined> {
  const slug = blogSlugFromLookup(slugOrPath);
  if (!slug) return undefined;
  const posts = await getPublicBlogPosts();
  return posts.find((post) => post.slug === slug);
}

/** Sitemap entries: published, already live, and not marked noindex / excluded. */
export async function getIndexableBlogPosts(): Promise<BlogPost[]> {
  const posts = await mergedPosts();
  return posts.filter(isIndexableBlogPost);
}
