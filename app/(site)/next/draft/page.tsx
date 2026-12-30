import type { Metadata } from "next";
import { draftMode } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { CMSPageView } from "@/components/cms/CMSPageView";
import { isDesignedPath } from "@/lib/cms/designed-routes";
import { normalizePath } from "@/lib/cms/path";
import { findDraftDocForPreview, type CmsDoc } from "@/lib/cms/queries";
import { cmsConfiguredForRequest, withCMS } from "@/lib/cms/safe";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

type SearchParams = { cms_path?: string | string[] };

function requestedPath(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  return normalizePath(raw);
}

function liveHrefFor(path: string): string {
  return `${encodeURI(path)}?cms_draft=off`;
}

function DesignedDraftNotice({
  doc,
  path,
  liveHref,
}: {
  doc: CmsDoc;
  path: string;
  liveHref: string;
}) {
  const meta = doc.meta ?? {};
  return (
    <main className="mx-auto max-w-3xl px-6 py-16 text-slate-800">
      <p className="text-xs font-semibold uppercase tracking-widest text-amber-700">Draft preview</p>
      <h1 className="mt-3 font-display text-3xl font-semibold text-slate-900">{doc.title}</h1>
      <p className="mt-4 text-[15.5px] leading-relaxed text-slate-600">
        {path} is a designed page. Its layout comes from the site code, so the draft below only sets
        SEO fields. Those fields reach the live page after publish.
      </p>
      <dl className="mt-8 grid gap-4 text-sm">
        <div>
          <dt className="font-semibold text-slate-900">SEO title</dt>
          <dd>{meta.title || doc.title || "Not set"}</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-900">SEO description</dt>
          <dd>{meta.description || doc.excerpt || "Not set"}</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-900">Canonical URL</dt>
          <dd>{meta.canonicalUrl || "Default"}</dd>
        </div>
      </dl>
      <Link href={liveHref} className="mt-10 inline-flex font-semibold text-brand-700 hover:text-brand-800">
        View the live page
      </Link>
    </main>
  );
}

export default async function DraftPreviewPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const path = requestedPath((await searchParams).cms_path);
  const liveHref = liveHrefFor(path);

  const draft = await draftMode();
  if (!draft.isEnabled || !cmsConfiguredForRequest()) redirect(liveHref);

  const doc = await withCMS(() => findDraftDocForPreview(path), null);
  if (!doc) redirect(liveHref);

  if (isDesignedPath(path)) {
    return <DesignedDraftNotice doc={doc} path={path} liveHref={liveHref} />;
  }
  return <CMSPageView doc={doc} />;
}
