import {
  getRankedContentDetail,
  isRankedConfigured,
  listRankedContent,
  resolveThisSiteProject,
} from "./client"
import { ensureUniqueCoverImages, getRankedCoverImage } from "./cover"
import { fetchGoogleDocHtml } from "./google-doc"
import { isThisSiteArticle } from "./site-filter"
import {
  ensureUniquePublishDates,
  htmlToBlogPost,
  isBlogContentType,
  isRankedPostLive,
  publishDateFromRanked,
  normalizeTitle,
  slugFromTitle,
} from "./html-to-post"
import { BLOG_PUBLIC } from "@/lib/blog-visibility"
import { getLocalBlogPosts } from "./local-posts"
import type { BlogPostData, RankedContentDetail, RankedContentListItem } from "./types"

async function resolveArticleHtml(
  item: RankedContentListItem,
  detail: RankedContentDetail | null,
): Promise<string | null> {
  const fromRanked = detail?.content_body?.trim()
  if (fromRanked) return fromRanked
  const docUrl = detail?.document_url || detail?.source_url || item.document_url || item.source_url
  return fetchGoogleDocHtml(docUrl)
}

function relatedFromLocal(excludeSlug: string): { title: string; slug: string }[] {
  return [...getLocalBlogPosts()]
    .sort((a, b) => b.publishDate.localeCompare(a.publishDate))
    .filter((p) => p.slug !== excludeSlug)
    .slice(0, 3)
    .map((p) => ({ title: p.h1, slug: p.slug }))
}

function uniqueSlug(title: string, contentId: string, taken: Set<string>): string {
  const base = slugFromTitle(title)
  if (!taken.has(base)) return base
  const withId = `${base}-${contentId.slice(0, 8)}`
  if (!taken.has(withId)) return withId
  let i = 2
  while (taken.has(`${base}-${i}`)) i += 1
  return `${base}-${i}`
}

export async function getLiveRankedBlogPosts(
  projectId?: string,
  opts: { generateCovers?: boolean; generateForSlug?: string } = {},
): Promise<BlogPostData[]> {
  if (!isRankedConfigured() && !projectId) return []
  if (!process.env.RANKED_API_KEY) return []

  const siteProject = await resolveThisSiteProject()
  const id = siteProject.project?.id
  if (!id) {
    throw new Error(`[ranked] could not resolve this site's project (${siteProject.reason ?? "unknown"})`)
  }
  if (projectId && projectId !== id) {
    throw new Error("[ranked] blocked load of a non-local Ranked project")
  }
  const projectConfirmed = true

  const items = await listRankedContent(id)
  const candidates = items.filter(
    (item) =>
      isBlogContentType(item.content_type) &&
      isRankedPostLive(item.status, item.scheduled_date) &&
      isThisSiteArticle(item.title, item.description, projectConfirmed),
  )
  const local = getLocalBlogPosts()
  const taken = new Set(local.map((p) => p.slug))
  const takenTitles = new Set(local.map((p) => normalizeTitle(p.title)))
  const reservedCovers = new Set(local.map((p) => p.coverImage))
  const uniqueCandidates = candidates.filter((item) => {
    const titleKey = normalizeTitle(item.title)
    if (takenTitles.has(titleKey)) return false
    takenTitles.add(titleKey)
    return true
  })
  const articleRows = await Promise.all(
    uniqueCandidates.map(async (item) => {
      const detail = await getRankedContentDetail(item.id, id)
      const html = await resolveArticleHtml(item, detail)
      if (!html) {
        throw new Error(`[ranked] article HTML missing for ${item.id}`)
      }
      return { source: detail ?? item, html }
    }),
  )

  const posts: BlogPostData[] = []
  for (const row of articleRows) {
    const { source, html } = row
    const slug = uniqueSlug(source.title, source.id, taken)
    const post = htmlToBlogPost({
      title: source.title,
      html,
      description: source.description,
      publishDate: publishDateFromRanked(source.scheduled_date, source.created_at),
      slug,
      coverImage: source.featured_image_url,
    })
    if (!post) {
      throw new Error(`[ranked] could not parse article HTML for ${source.id}`)
    }
    post.coverImage = await getRankedCoverImage({
      contentId: source.id,
      title: source.title,
      slug,
      generate: Boolean(opts.generateCovers) || opts.generateForSlug === slug,
      reservedUrls: reservedCovers,
    })
    post.coverAlt = `${source.title} cover`
    post.relatedPosts = relatedFromLocal(slug)
    posts.push(post)
    taken.add(slug)
  }
  return ensureUniquePublishDates(ensureUniqueCoverImages(posts))
}

export async function getLiveRankedBlogPost(slug: string): Promise<BlogPostData | undefined> {
  const posts = await getLiveRankedBlogPosts(undefined, { generateForSlug: slug })
  return posts.find((p) => p.slug === slug)
}

export async function getPublishedBlogPost(slug: string): Promise<BlogPostData | undefined> {
  const posts = await getPublishedBlogPosts()
  return posts.find((p) => p.slug === slug)
}

export async function getPublishedBlogPosts(): Promise<BlogPostData[]> {
  if (!BLOG_PUBLIC) return []
  // Ranked CMS merge disabled — the site only publishes locally authored posts (lib/blog.ts).
  const local = getLocalBlogPosts()
  return ensureUniquePublishDates(ensureUniqueCoverImages(local))
}

export async function getPublishedBlogSlugs(): Promise<string[]> {
  const posts = await getPublishedBlogPosts()
  return posts.map((p) => p.slug)
}
