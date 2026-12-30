import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const DYNAMIC_API =
  /\b(draftMode|cookies|connection|noStore|unstable_noStore)\s*\(|from\s+["']next\/headers["']|headers\(\)|force-dynamic|revalidate\s*=\s*0\b|cache:\s*["']no-store["']/;

const DYNAMIC_ROUTE_ALLOWLIST = [
  "app/(site)/next/preview/route.ts",
  "app/(site)/next/draft/",
];

/** Fallback-only `connection()` so a failed CMS read is not stored in the ISR cache. */
const CONNECTION_FALLBACK_ALLOWLIST = ["lib/cms/safe.ts"];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

test("public render path reads no request-time APIs", () => {
  const scanned = [
    ...walk(path.join(root, "app/(site)")),
    ...walk(path.join(root, "components/cms")),
    ...walk(path.join(root, "lib/cms")).filter((file) => !file.endsWith(".test.ts")),
    path.join(root, "app/sitemap.ts"),
    path.join(root, "app/robots.ts"),
    path.join(root, "proxy.ts"),
  ];

  for (const file of scanned) {
    const rel = path.relative(root, file).replaceAll("\\", "/");
    if (DYNAMIC_ROUTE_ALLOWLIST.some((prefix) => rel.startsWith(prefix))) continue;
    const source = readFileSync(file, "utf8");
    if (CONNECTION_FALLBACK_ALLOWLIST.includes(rel)) {
      assert.match(source, /await connection\(\)/, `${rel} must call connection() on the fallback path`);
      assert.match(
        source,
        /if \(!isProductionBuild\(\)\) \{\s*await connection\(\);/,
        `${rel} must skip connection() during next build`,
      );
      continue;
    }
    assert.doesNotMatch(source, DYNAMIC_API, `${rel} must not read request-time APIs on public routes`);
  }
});

test("draft preview route is the only place that reads draft mode", () => {
  const usesDraftMode = walk(path.join(root, "app/(site)"))
    .concat(walk(path.join(root, "lib/cms")))
    .filter((file) => /draftMode\(/.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(root, file).replaceAll("\\", "/"));

  assert.deepEqual(
    usesDraftMode.sort(),
    ["app/(site)/next/draft/page.tsx", "app/(site)/next/preview/route.ts"].sort(),
  );
});

test("every public page sets hourly ISR and reads through the CMS overlay", () => {
  const pages = walk(path.join(root, "app/(site)")).filter((file) => file.endsWith("/page.tsx"));
  for (const file of pages) {
    const rel = path.relative(root, file).replaceAll("\\", "/");
    if (rel.includes("/next/")) continue;
    const source = readFileSync(file, "utf8");
    assert.match(source, /export const revalidate = 3600;/, `${rel} must set revalidate = 3600`);
    assert.match(source, /withCmsPageSchema\(/, `${rel} must render the CMS schema overlay with its path`);
  }
});
