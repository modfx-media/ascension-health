import { cache } from "react";
import { unstable_cache } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { put, get } from "@vercel/blob";
import {
  fiveStarReviews,
  googleReviewsMeta,
  isFiveStarReview,
  type GoogleReview,
  type GoogleReviewsMeta,
} from "./reviews";

const REVIEWS_REVALIDATE_SECONDS = 60 * 60 * 24;
const PLACES_TIMEOUT_MS = 5000;
const PLACES_FIELD_MASK = "id,rating,userRatingCount,googleMapsUri,reviews";
const BLOB_SNAPSHOT_PATH = "cache/google-reviews-last-good.json";
const BLOB_WRITE_THROTTLE_MS = 60 * 60 * 24 * 1000; // 24h
const BLOB_READ_TIMEOUT_MS = 3000;

export type GoogleReviewsPayload = {
  reviews: GoogleReview[];
  meta: GoogleReviewsMeta;
};

type PlacesReview = {
  rating?: number;
  relativePublishTimeDescription?: string;
  text?: { text?: string };
  originalText?: { text?: string };
  authorAttribution?: { displayName?: string };
};

type PlacesDetailsResponse = {
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  reviews?: PlacesReview[];
  error?: { message?: string; status?: string };
};

export type GoogleReviewsSnapshot = {
  rating: number;
  reviewCount: number;
  reviews: GoogleReview[];
  meta: GoogleReviewsMeta;
  fetchedAt: string;
};

function fallbackPayload(): GoogleReviewsPayload {
  return {
    reviews: fiveStarReviews,
    meta: { ...googleReviewsMeta },
  };
}

function reviewKey(review: GoogleReview): string {
  return `${review.name.trim().toLowerCase()}::${review.quote.trim().toLowerCase()}`;
}

function mergeUniqueFiveStar(
  live: GoogleReview[],
  saved: GoogleReview[],
): GoogleReview[] {
  const seen = new Set<string>();
  const out: GoogleReview[] = [];
  for (const review of [...live, ...saved].filter(isFiveStarReview)) {
    const key = reviewKey(review);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(review);
  }
  return out;
}

type LegacyReview = {
  author_name?: string;
  rating?: number;
  relative_time_description?: string;
  text?: string;
};

function placesSignal(): AbortSignal {
  return AbortSignal.timeout(PLACES_TIMEOUT_MS);
}

/** Places Details returns 5 reviews per sort. Newest is a different set than most relevant. */
async function fetchNewestFiveStarReviews(
  apiKey: string,
  placeId: string,
): Promise<GoogleReview[]> {
  const url = new URL("https://maps.googleapis.com/maps/api/place/details/json");
  url.searchParams.set("place_id", placeId);
  url.searchParams.set("fields", "reviews");
  url.searchParams.set("reviews_sort", "newest");
  url.searchParams.set("key", apiKey);

  const response = await fetch(url, {
    signal: placesSignal(),
    next: {
      revalidate: REVIEWS_REVALIDATE_SECONDS,
      tags: ["google-reviews"],
    },
  });
  const data = (await response.json()) as {
    status?: string;
    result?: { reviews?: LegacyReview[] };
    error_message?: string;
  };
  if (!response.ok || data.status !== "OK") {
    throw new Error(
      data.error_message ?? data.status ?? response.statusText ?? "Google Places newest reviews failed",
    );
  }

  return (data.result?.reviews ?? [])
    .map((review) =>
      mapPlaceReview({
        rating: review.rating,
        relativePublishTimeDescription: review.relative_time_description,
        text: { text: review.text },
        authorAttribution: { displayName: review.author_name },
      }),
    )
    .filter((review): review is GoogleReview => review !== null)
    .filter(isFiveStarReview);
}

function mapPlaceReview(review: PlacesReview): GoogleReview | null {
  const quote = (review.text?.text ?? review.originalText?.text ?? "").trim();
  const name = review.authorAttribution?.displayName?.trim() ?? "";
  const rating = review.rating ?? 0;

  // Exact 5 only. Drop 4, 4.5, empty text, and nameless authors here.
  if (rating !== 5 || !quote || !name) return null;

  return {
    quote,
    name,
    rating: 5,
    relativeTime: review.relativePublishTimeDescription,
  };
}

/**
 * Live Places payload only. Throws on any failure so fallback reviews or
 * counts are never written into the ISR/data cache.
 */
export async function fetchLiveGoogleReviews(): Promise<GoogleReviewsPayload> {
  const apiKey =
    process.env.GOOGLE_PLACES_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim();
  const placeId =
    process.env.GOOGLE_PLACE_ID?.trim() || googleReviewsMeta.placeId;

  if (!apiKey || placeId.startsWith("REPLACE_")) {
    throw new Error("Google Places credentials are not configured");
  }

  const response = await fetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
    {
      headers: {
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": PLACES_FIELD_MASK,
      },
      signal: placesSignal(),
      next: {
        revalidate: REVIEWS_REVALIDATE_SECONDS,
        tags: ["google-reviews"],
      },
    },
  );

  const data = (await response.json()) as PlacesDetailsResponse;

  if (!response.ok || data.error) {
    throw new Error(
      data.error?.message ?? response.statusText ?? "Google Places request failed",
    );
  }

  if (typeof data.userRatingCount !== "number") {
    throw new Error("Google Places response did not include a review count");
  }

  const liveReviews = (data.reviews ?? [])
    .map(mapPlaceReview)
    .filter((review): review is GoogleReview => review !== null)
    .filter(isFiveStarReview);
  const newestReviews = await fetchNewestFiveStarReviews(apiKey, placeId);

  const merged = mergeUniqueFiveStar(
    [...liveReviews, ...newestReviews],
    fiveStarReviews,
  );
  if (merged.length === 0) {
    throw new Error("Google Places returned no usable five-star reviews");
  }

  return {
    reviews: merged,
    meta: {
      rating: data.rating ?? googleReviewsMeta.rating,
      reviewCount: data.userRatingCount,
      fiveStarCount: merged.length,
      placeId,
      reviewsUrl: data.googleMapsUri ?? googleReviewsMeta.reviewsUrl,
    },
  };
}

const cachedLiveGoogleReviews = unstable_cache(
  fetchLiveGoogleReviews,
  ["google-reviews-live"],
  {
    revalidate: REVIEWS_REVALIDATE_SECONDS,
    tags: ["google-reviews"],
  },
);

// ---------------------------------------------------------------------------
// Blob snapshot helpers
// ---------------------------------------------------------------------------

let lastBlobWriteTimestamp = 0;

function buildSnapshot(payload: GoogleReviewsPayload): GoogleReviewsSnapshot {
  return {
    rating: payload.meta.rating,
    reviewCount: payload.meta.reviewCount,
    reviews: payload.reviews,
    meta: payload.meta,
    fetchedAt: new Date().toISOString(),
  };
}

function isValidSnapshot(value: unknown): value is GoogleReviewsSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as Record<string, unknown>;

  if (
    typeof obj.rating !== "number" || !Number.isFinite(obj.rating) ||
    typeof obj.reviewCount !== "number" || !Number.isFinite(obj.reviewCount) ||
    typeof obj.fetchedAt !== "string"
  ) {
    return false;
  }

  if (typeof obj.meta !== "object" || obj.meta === null) return false;
  const meta = obj.meta as Record<string, unknown>;
  if (typeof meta.reviewCount !== "number" || !Number.isFinite(meta.reviewCount)) return false;
  if (typeof meta.rating !== "number" || !Number.isFinite(meta.rating)) return false;

  if (!Array.isArray(obj.reviews) || obj.reviews.length === 0) return false;
  for (const item of obj.reviews) {
    if (typeof item !== "object" || item === null) return false;
    const r = item as Record<string, unknown>;
    if (typeof r.quote !== "string") return false;
    if (typeof r.name !== "string") return false;
  }

  return true;
}

/**
 * Persist a last-good snapshot to Vercel Blob.
 * Throttled to at most once per 24h via module-level timestamp.
 * Never throws; callers should await it so the write completes on Vercel.
 */
async function persistSnapshot(payload: GoogleReviewsPayload): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return;

  const now = Date.now();
  if (now - lastBlobWriteTimestamp < BLOB_WRITE_THROTTLE_MS) return;

  try {
    const snapshot = buildSnapshot(payload);
    await put(BLOB_SNAPSHOT_PATH, JSON.stringify(snapshot), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
    });
    lastBlobWriteTimestamp = Date.now();
  } catch {
    // Swallow silently - a Blob write failure must not fail the request.
  }
}

/**
 * Read the last-good snapshot from Vercel Blob with a short timeout (~3s).
 * Returns null if the token is missing, the blob 404s, or the shape is invalid.
 */
async function readSnapshot(): Promise<GoogleReviewsSnapshot | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const result = await Promise.race([
      (async () => {
        const res = await get(BLOB_SNAPSHOT_PATH, {
          access: "public",
          useCache: false,
        });
        if (!res || !("stream" in res) || !res.stream) return null;
        return new Response(res.stream).text();
      })().catch(() => null),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Blob read timeout")), BLOB_READ_TIMEOUT_MS);
      }),
    ]);

    if (timer !== undefined) clearTimeout(timer);
    if (!result) return null;

    const parsed: unknown = JSON.parse(result);
    if (!isValidSnapshot(parsed)) return null;

    return parsed;
  } catch {
    if (timer !== undefined) clearTimeout(timer);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Places API (New), then 5-star reviews with text only.
 * Google returns at most 5 most-relevant reviews. Filter that set.
 * A failed Places read is not cached: the page falls back for this request only.
 */
export const getDisplayedGoogleReviews = cache(
  async (): Promise<GoogleReviewsPayload> => {
    try {
      const payload = await cachedLiveGoogleReviews();

      // Persist snapshot to Blob (throttled to once per 24h).
      await persistSnapshot(payload);

      return payload;
    } catch (error) {
      unstable_rethrow(error);
      console.error("Google Places reviews fetch error:", error);

      // Attempt to read the last-good snapshot from Blob.
      const snapshot = await readSnapshot();
      if (snapshot) {
        return {
          reviews: snapshot.reviews,
          meta: snapshot.meta,
        };
      }

      // Designed static fallback - no dynamic APIs.
      return fallbackPayload();
    }
  },
);
