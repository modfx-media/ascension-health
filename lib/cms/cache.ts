/** Every public CMS read is tagged with CMS_CACHE_TAG and expires hourly at the latest. */
export const CMS_CACHE_TAG = "cms";
export const CMS_REVALIDATE_SECONDS = 3600;

export const CMS_COLLECTION_TAGS = {
  pages: "cms:pages",
  posts: "cms:posts",
  media: "cms:media",
  authors: "cms:authors",
  categories: "cms:categories",
  header: "cms:header",
  footer: "cms:footer",
  "site-settings": "cms:site-settings",
} as const;

/** Cached values must survive the data cache's JSON round trip (Dates become strings). */
export function plainCmsValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
