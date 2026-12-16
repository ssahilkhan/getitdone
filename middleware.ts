import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // Protect all routes under /app (except auth callback and login)
  const isProtectedRoute = path.startsWith("/app") && !path.startsWith("/app\[auth\]");

  // Public paths that don't require auth
  const isPublicPath = path === "/login" || path === "/auth/callback";

  // If not on a protected route or on a public path, allow access
  if (!isProtectedRoute || isPublicPath) {
    return NextResponse.next();
  }

  // Check for supabase session via cookie
  const supabaseAuthToken = request.cookies.get("sb:token");

  if (!supabaseAuthToken) {
    // No auth token, redirect to login
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", request.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Verify the session with Supabase
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .single();

    if (error || !data) {
      // Invalid session, redirect to login
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", request.nextUrl.pathname);
      return NextResponse.redirect(loginUrl);
    }
  } catch (err) {
    // Error verifying session, redirect to login
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", request.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!.+\\.[wjc]+$|_next).*)", "/api/(.*)"],
};