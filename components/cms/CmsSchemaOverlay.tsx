import type { ReactNode } from "react";

import { cmsSchemaJsonLd } from "@/lib/cms/mergeDesigned";
import { normalizePath } from "@/lib/cms/path";
import { findDocForMetadata } from "@/lib/cms/queries";
import { cmsConfiguredForRequest, withCMS } from "@/lib/cms/safe";

function ldJson(payload: unknown): string {
  return JSON.stringify(payload).replace(/</g, "\\u003c");
}

/**
 * Extra JSON-LD only when a schema field is set on the document.
 * SEO title and description edits do not add a tag. Rendered by each page
 * with its own path, so the root layout stays static.
 */
export async function CmsSchemaOverlay({ path }: { path: string }) {
  if (!cmsConfiguredForRequest()) return null;
  const normalized = normalizePath(path);
  const doc = await withCMS(() => findDocForMetadata(normalized), null);
  const data = cmsSchemaJsonLd(normalized, doc);
  if (!data) return null;
  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ldJson(data) }} />
  );
}

/**
 * Wraps a page so its CMS schema overlay renders with the page's own path.
 * Pass a function of the page props for dynamic routes.
 */
export function withCmsPageSchema<P extends object>(
  path: string | ((props: P) => string | Promise<string>),
  Page: (props: P) => ReactNode | Promise<ReactNode>,
) {
  return async function CmsSchemaPage(props: P) {
    const resolved = typeof path === "string" ? path : await path(props);
    return (
      <>
        <CmsSchemaOverlay path={resolved} />
        <Page {...props} />
      </>
    );
  };
}
