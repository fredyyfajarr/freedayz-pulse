import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // IMPORTANT: Avoid writing any logic between createServerClient and
  // supabase.auth.getUser(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  // List of protected routes requiring authenticated user session
  const protectedRoutes = [
    '/dashboard',
    '/activities',
    '/fitness',
    '/recovery',
    '/records',
    '/settings',
    '/onboarding',
  ];

  const isProtectedRoute = protectedRoutes.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );

  const isAuthRoute = pathname === '/login' || pathname === '/register';

  const demoCookie = request.cookies.get('pulse_demo_mode')?.value;
  const isDemoCookie = demoCookie === '1' || demoCookie === 'coach';

  // 1. If unauthenticated visitor tries to access protected route -> redirect to /login
  if (!user && !isDemoCookie && isProtectedRoute) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);

    const redirectResponse = NextResponse.redirect(url);
    // Forward any session cookies that were set/refreshed
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie.name, cookie.value, cookie);
    });
    return redirectResponse;
  }

  // 2. If authenticated user tries to access /login or /register -> redirect to /dashboard
  if (user && isAuthRoute) {
    const nextDestination = request.nextUrl.searchParams.get('next') || '/dashboard';
    const url = request.nextUrl.clone();
    url.pathname = nextDestination.startsWith('/') ? nextDestination : '/dashboard';
    url.search = '';

    const redirectResponse = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie.name, cookie.value, cookie);
    });
    return redirectResponse;
  }

  // 3. If a Coach (authenticated or Demo Coach) tries to access athlete-exclusive routes -> redirect directly to /dashboard
  const effectiveRole = user?.user_metadata?.role || (demoCookie === 'coach' ? 'coach' : undefined);
  if (effectiveRole === 'coach') {
    // Only onboarding (Garmin BYOK key setup) is athlete-exclusive;
    // Coaches have full access to /dashboard, /activities, /fitness, /recovery, /records, and /settings
    const athleteExclusiveRoutes = ['/onboarding'];
    const isAthleteRoute = athleteExclusiveRoutes.some(
      (r) => pathname === r || pathname.startsWith(`${r}/`)
    );

    if (isAthleteRoute) {
      const url = request.nextUrl.clone();
      url.pathname = '/dashboard';
      url.search = '';

      const redirectResponse = NextResponse.redirect(url);
      supabaseResponse.cookies.getAll().forEach((cookie) => {
        redirectResponse.cookies.set(cookie.name, cookie.value, cookie);
      });
      return redirectResponse;
    }
  }

  return supabaseResponse;
}
