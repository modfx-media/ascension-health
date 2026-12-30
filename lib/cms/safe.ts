import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";

import { databaseUrl } from "./required-env";

const CMS_TIMEOUT_MS = 2500;

function cmsConfigured(): boolean {
  return Boolean(databaseUrl() && process.env.PAYLOAD_SECRET);
}

/** True while `next build` is prerendering. Fallback HTML may be written then so the build can finish. */
export function isProductionBuild(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}

async function runCmsRead<T>(fn: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("cms timeout")), CMS_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Strict CMS read. Throws when the CMS is unconfigured, times out, or the
 * database/query fails. Cached callers must use this (or the underlying
 * `unstable_cache` function) so a failure is never stored as a fallback.
 */
export async function readCMS<T>(fn: () => Promise<T>): Promise<T> {
  if (!cmsConfigured()) {
    throw new Error("CMS is not configured");
  }
  return runCmsRead(fn);
}

/**
 * Serve the designed fallback after a CMS failure without writing that
 * fallback into the ISR/data cache.
 *
 * Cached reads throw. At runtime this calls `connection()` and returns the
 * fallback for the current request only, so ISR regeneration fails and Next
 * keeps the last good page. During `next build`, the fallback is returned
 * directly so a build with an unreachable database still succeeds; the
 * existing hourly ISR and on-demand revalidation refresh that page later.
 */
export async function withCMS<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  if (!cmsConfigured()) return fallback;
  try {
    return await runCmsRead(fn);
  } catch (error) {
    unstable_rethrow(error);
    const message = error instanceof Error ? error.message : "cms error";
    console.error(`[cms] falling back: ${message}`);
    if (!isProductionBuild()) {
      await connection();
    }
    return fallback;
  }
}

export function cmsConfiguredForRequest(): boolean {
  return cmsConfigured();
}
