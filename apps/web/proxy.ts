/**
 * The page guard (SPEC.md §2.6), and the one place §2.2's SSE constraint is
 * enforced.
 *
 * `proxy.ts` is Next 16's name for what §2.6 calls middleware — same feature,
 * renamed, with the function renamed to match. It also runs on the Node.js
 * runtime now, which is what lets `auth.ts` stay a single module; see the
 * header there.
 *
 * **The matcher is a positive list, and that is the whole design.** §2.2 turns
 * on this file never touching `/api/status/*`: a 302 to /login on an SSE
 * request makes EventSource fetch HTML, fail to parse, and reconnect in a hot
 * loop — a failure that looks like a server problem and is not. The idiomatic
 * `'/((?!api|_next/static|_next/image).*)'` would exclude those paths correctly
 * *today*, and quietly stop doing so the first time someone adds a route or
 * edits the pattern. Naming the guarded pages instead means a new route is
 * unguarded by default rather than guarded by accident, which is the same
 * structural exemption `/health` gets in `apps/status-service/src/routes.ts`.
 * The API routes will return 401 themselves.
 *
 * Two smaller notes:
 *
 * - There is no `callbackUrl` round-trip. With exactly one protected page there
 *   is nothing to return to, and carrying a return URL through the login form
 *   would add an open-redirect to get right for no gain.
 * - `auth` has to be used in its wrapper form here. The bare `auth()` reads
 *   cookies through `next/headers`, which a proxy does not have.
 */

import { NextResponse } from 'next/server';

import { auth } from '@/auth';

export const proxy = auth((request) => {
  if (request.auth) return;

  return NextResponse.redirect(new URL('/login', request.nextUrl));
});

export const config = {
  matcher: ['/dashboard/:path*'],
};
