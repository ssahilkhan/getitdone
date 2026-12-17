import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    return supabaseResponse
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value
        },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value,
            ...options,
          })
          supabaseResponse = NextResponse.next({
            request,
          })
          supabaseResponse.cookies.set({
            name,
            value,
            ...options,
          })
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value: '',
            ...options,
          })
          supabaseResponse = NextResponse.next({
            request,
          })
          supabaseResponse.cookies.set({
            name,
            value: '',
            ...options,
          })
        },
      },
    }
  )

  // This will refresh session if expired - required for Server Components
  // and Auth refresh token rotation
  let signedIn = false
  try {
    const { data } = await supabase.auth.getUser()
    signedIn = !!data.user
  } catch {
    // Never fail the request because session refresh failed
    return supabaseResponse
  }

  // Protect the app: only signed-in users may open /notes; signed-in users skip /login.
  const path = request.nextUrl.pathname
  const redirectTo = (target: string) => {
    const url = request.nextUrl.clone()
    url.pathname = target
    url.search = ''
    const res = NextResponse.redirect(url)
    // keep any refreshed auth cookies
    supabaseResponse.cookies.getAll().forEach((c) => res.cookies.set(c))
    return res
  }
  if (!signedIn && path.startsWith('/notes')) return redirectTo('/login')
  if (signedIn && path === '/login') return redirectTo('/notes')

  return supabaseResponse
}