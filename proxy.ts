import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PREVIEW_COOKIE = "__prerender_bypass";
const DRAFT_ROUTE = "/next/draft";
const DRAFT_PATH_PARAM = "cms_path";

function isPassThroughPath(pathname: string): boolean {
  return (
    pathname === "/next" ||
    pathname.startsWith("/next/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/api/")
  );
}

/**
 * Editors previewing a draft carry Next's draft cookie. Those requests are rewritten
 * to the dynamic draft route with the requested path in `cms_path`, so public pages
 * stay static and never read draft mode. `cms_draft=off` serves the public page.
 */
export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  const previewing =
    request.cookies.has(PREVIEW_COOKIE) && searchParams.get("cms_draft") !== "off";

  if (previewing && !isPassThroughPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = DRAFT_ROUTE;
    url.searchParams.set(DRAFT_PATH_PARAM, pathname);
    return NextResponse.rewrite(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|.*\\..*).*)"],
};
