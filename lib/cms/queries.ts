import { unstable_cache } from "next/cache";
import { getPayload, type Payload, type Where } from "payload";
import config from "@payload-config";
import { BLOG_PUBLIC } from "@/lib/blog-visibility";
import { blogSlugFromLookup } from "./blog-post-map";
import { CMS_CACHE_TAG, CMS_COLLECTION_TAGS, CMS_REVALIDATE_SECONDS, plainCmsValue } from "./cache";
import { normalizePath } from "./path";

export type CmsSeo = {
  title?: string | null;
  description?: string | null;
  canonicalUrl?: string | null;
  noIndex?: boolean | null;
  noFollow?: boolean | null;
  excludeFromSitemap?: boolean | null;
};

export type CmsDoc = {
  id?: string | number;
  title?: string | null;
  path?: string | null;
  slug?: string | null;
  excerpt?: string | null;
  content?: unknown;
  _status?: "draft" | "published" | null;
  meta?: CmsSeo | null;
  updatedAt?: string;
  nav?: { label?: string | null; href?: string | null }[] | null;
  links?: { label?: string | null; href?: string | null }[] | null;
  blurb?: string | null;
};

let payloadClient: Promise<Payload> | null = null;

export function getPayloadClient(): Promise<Payload> {
  if (!payloadClient) {
    payloadClient = getPayload({ config }).catch((error: unknown) => {
      payloadClient = null;
      throw error;
    });
  }
  return payloadClient;
}

export function isHiddenBlogPath(path: string): boolean {
  if (BLOG_PUBLIC) return false;
  return path === "/blog/" || path.startsWith("/blog/");
}

function isBlogPostPath(path: string): boolean {
  return path.startsWith("/blog/") && path !== "/blog/";
}

function blogPostWhere(normalized: string): Where {
  const bare = normalized.length > 1 ? normalized.replace(/\/$/, "") : normalized;
  return {
    or: [
      { slug: { equals: blogSlugFromLookup(normalized) } },
      { path: { equals: normalized } },
      { path: { equals: bare } },
    ],
  };
}

async function findPublishedPage(path: string): Promise<CmsDoc | null> {
  const payload = await getPayloadClient();
  const result = await payload.find({
    collection: "pages",
    depth: 1,
    draft: false,
    limit: 1,
    overrideAccess: false,
    pagination: false,
    where: {
      and: [{ path: { equals: path } }, { _status: { equals: "published" } }],
    },
  });
  return (result.docs[0] as CmsDoc | undefined) ?? null;
}

async function findPublishedBlogPost(path: string): Promise<CmsDoc | null> {
  const payload = await getPayloadClient();
  const result = await payload.find({
    collection: "posts",
    depth: 1,
    draft: false,
    limit: 1,
    overrideAccess: false,
    pagination: false,
    where: {
      and: [blogPostWhere(path), { _status: { equals: "published" } }],
    },
  });
  return (result.docs[0] as CmsDoc | undefined) ?? null;
}

async function readPublishedOverlay(normalized: string): Promise<CmsDoc | null> {
  if (isHiddenBlogPath(normalized)) return null;
  if (isBlogPostPath(normalized)) return plainCmsValue(await findPublishedBlogPost(normalized));
  return plainCmsValue(await findPublishedPage(normalized));
}

const cachedPublishedOverlay = unstable_cache(
  (normalized: string) => readPublishedOverlay(normalized),
  ["cms-published-overlay"],
  {
    revalidate: CMS_REVALIDATE_SECONDS,
    tags: [CMS_CACHE_TAG, CMS_COLLECTION_TAGS.pages, CMS_COLLECTION_TAGS.posts],
  },
);

export async function findDocForMetadata(path: string): Promise<CmsDoc | null> {
  return cachedPublishedOverlay(normalizePath(path));
}

/**
 * Draft lookup for the dynamic preview route only. Public pages never call this.
 * Access is bypassed because the preview cookie is only issued to an authenticated editor.
 */
export async function findDraftDocForPreview(path: string): Promise<CmsDoc | null> {
  const normalized = normalizePath(path);
  const payload = await getPayloadClient();
  const isPost = isBlogPostPath(normalized);
  const result = await payload.find({
    collection: isPost ? "posts" : "pages",
    depth: 1,
    draft: true,
    limit: 1,
    overrideAccess: true,
    pagination: false,
    where: isPost
      ? blogPostWhere(normalized)
      : {
          or: [
            { path: { equals: normalized } },
            { path: { equals: normalized.length > 1 ? normalized.replace(/\/$/, "") : normalized } },
          ],
        },
  });
  return (result.docs[0] as CmsDoc | undefined) ?? null;
}

export type SitemapCmsEntry = {
  path: string;
  priority: number;
  changeFrequency: "weekly" | "monthly";
};

function skippedBySeo(doc: CmsDoc): boolean {
  return Boolean(doc.meta?.noIndex || doc.meta?.excludeFromSitemap);
}

async function readPublishedSitemapPaths(): Promise<SitemapCmsEntry[]> {
  const payload = await getPayloadClient();
  const [pages, posts] = await Promise.all([
    payload.find({
      collection: "pages",
      depth: 0,
      draft: false,
      limit: 1000,
      overrideAccess: false,
      pagination: false,
      where: { _status: { equals: "published" } },
    }),
    payload.find({
      collection: "posts",
      depth: 0,
      draft: false,
      limit: 1000,
      overrideAccess: false,
      pagination: false,
      where: { _status: { equals: "published" } },
    }),
  ]);

  const entries: SitemapCmsEntry[] = [];
  for (const doc of [...pages.docs, ...posts.docs] as CmsDoc[]) {
    if (!doc.path || skippedBySeo(doc)) continue;
    const path = normalizePath(doc.path);
    if (isHiddenBlogPath(path) || path.startsWith("/blog/")) continue;
    entries.push({
      path,
      priority: path.startsWith("/blog/") ? 0.7 : 0.6,
      changeFrequency: path.startsWith("/blog/") ? "weekly" : "monthly",
    });
  }
  return plainCmsValue(entries);
}

const cachedSitemapPaths = unstable_cache(readPublishedSitemapPaths, ["cms-sitemap-paths"], {
  revalidate: CMS_REVALIDATE_SECONDS,
  tags: [CMS_CACHE_TAG, CMS_COLLECTION_TAGS.pages, CMS_COLLECTION_TAGS.posts],
});

export async function getPublishedSitemapPaths(): Promise<SitemapCmsEntry[]> {
  return cachedSitemapPaths();
}

/**
 * Sitemap CMS URLs and exclusion rules. Throws on failure so a regeneration
 * cannot replace the previous sitemap with a list missing CMS pages, posts,
 * noindex flags, or excludeFromSitemap rules.
 */
export async function safeSitemapEntries(): Promise<SitemapCmsEntry[]> {
  return getPublishedSitemapPaths();
}

type HeaderDoc = {
  _status?: "draft" | "published" | null;
  nav?: { label?: string | null; href?: string | null; children?: { label?: string | null; href?: string | null }[] | null }[] | null;
  phone?: string | null;
  phoneHref?: string | null;
  address?: string | null;
};

type FooterDoc = {
  _status?: "draft" | "published" | null;
  blurb?: string | null;
  links?: { label?: string | null; href?: string | null }[] | null;
  phone?: string | null;
  address?: string | null;
};

async function readPublishedHeader(): Promise<HeaderDoc | null> {
  const payload = await getPayloadClient();
  const doc = (await payload.findGlobal({
    slug: "header",
    depth: 0,
    draft: false,
    overrideAccess: false,
  })) as HeaderDoc | null;
  if (!doc) return null;
  if (doc._status && doc._status !== "published") return null;
  const nav = (doc.nav ?? []).filter((item) => item?.label && item?.href);
  if (nav.length === 0) return null;
  return plainCmsValue(doc);
}

const cachedPublishedHeader = unstable_cache(readPublishedHeader, ["cms-published-header"], {
  revalidate: CMS_REVALIDATE_SECONDS,
  tags: [CMS_CACHE_TAG, CMS_COLLECTION_TAGS.header],
});

export async function getPublishedHeader(): Promise<HeaderDoc | null> {
  return cachedPublishedHeader();
}

async function readPublishedFooter(): Promise<FooterDoc | null> {
  const payload = await getPayloadClient();
  const doc = (await payload.findGlobal({
    slug: "footer",
    depth: 0,
    draft: false,
    overrideAccess: false,
  })) as FooterDoc | null;
  if (!doc) return null;
  if (doc._status && doc._status !== "published") return null;
  const links = (doc.links ?? []).filter((item) => item?.label && item?.href);
  if (!doc.blurb && links.length === 0) return null;
  return plainCmsValue(doc);
}

const cachedPublishedFooter = unstable_cache(readPublishedFooter, ["cms-published-footer"], {
  revalidate: CMS_REVALIDATE_SECONDS,
  tags: [CMS_CACHE_TAG, CMS_COLLECTION_TAGS.footer],
});

export async function getPublishedFooter(): Promise<FooterDoc | null> {
  return cachedPublishedFooter();
}
