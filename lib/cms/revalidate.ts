import { revalidatePath, revalidateTag } from "next/cache";
import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  GlobalAfterChangeHook,
} from "payload";

import { CMS_CACHE_TAG, CMS_COLLECTION_TAGS } from "./cache";
import { normalizePath } from "./path";

type CmsCollectionName = keyof typeof CMS_COLLECTION_TAGS;

function expireCmsTag(collectionTag: string) {
  try {
    revalidateTag(CMS_CACHE_TAG, "max");
    revalidateTag(collectionTag, "max");
  } catch (error) {
    console.error("[cms] revalidate tag failed", error);
  }
}

function safeRevalidate(path: string | null | undefined) {
  if (!path || !path.startsWith("/")) return;
  const normalized = normalizePath(path);
  try {
    revalidatePath(normalized);
    if (normalized !== "/" && normalized.endsWith("/")) {
      revalidatePath(normalized.slice(0, -1));
    }
    if (normalized === "/blog/" || normalized.startsWith("/blog/")) {
      revalidatePath("/blog/");
      revalidatePath("/blog");
    }
  } catch (error) {
    console.error("[cms] revalidate failed", error);
  }
}

type StatusDoc = {
  path?: unknown;
  _status?: unknown;
};

/** Paths whose cached HTML must be dropped after a publish, unpublish, move, or delete. */
export function pathsToRevalidate(doc?: StatusDoc | null, previousDoc?: StatusDoc | null): string[] {
  const path = typeof doc?.path === "string" ? doc.path : undefined;
  const prev = typeof previousDoc?.path === "string" ? previousDoc.path : undefined;
  const paths: string[] = [];
  if (doc?._status === "published" && path) paths.push(path);
  if (
    previousDoc?._status === "published" &&
    prev &&
    (prev !== path || doc?._status !== "published")
  ) {
    paths.push(prev);
  }
  return paths;
}

export function cmsAfterChange(collection: CmsCollectionName): CollectionAfterChangeHook {
  return ({ doc, previousDoc, context }) => {
    if (context?.disableRevalidate) return doc;
    expireCmsTag(CMS_COLLECTION_TAGS[collection]);
    for (const path of pathsToRevalidate(doc, previousDoc)) safeRevalidate(path);
    return doc;
  };
}

export function cmsAfterDelete(collection: CmsCollectionName): CollectionAfterDeleteHook {
  return ({ doc, context }) => {
    if (context?.disableRevalidate) return doc;
    expireCmsTag(CMS_COLLECTION_TAGS[collection]);
    const path = typeof doc?.path === "string" ? doc.path : undefined;
    if (doc?._status === "published" || path) safeRevalidate(path);
    return doc;
  };
}

export function cmsAfterGlobalChange(global: CmsCollectionName): GlobalAfterChangeHook {
  return ({ doc, context }) => {
    if (context?.disableRevalidate) return doc;
    expireCmsTag(CMS_COLLECTION_TAGS[global]);
    try {
      revalidatePath("/", "layout");
    } catch (error) {
      console.error("[cms] revalidate layout failed", error);
    }
    return doc;
  };
}
