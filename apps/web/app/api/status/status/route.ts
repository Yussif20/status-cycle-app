/**
 * `GET /api/status/status` → the service's `GET /status` (SPEC.md §3).
 *
 * The doubled segment is the price of §3's "Next.js exposes the same paths
 * under `/api/status/*`" being mechanical: every service path appears under the
 * prefix unchanged, so there is no mapping to remember.
 *
 * Not used by the dashboard's first paint — that reads the service directly
 * from the server component, which needs no cookie round-trip. This exists so
 * the `/api/status/*` surface is complete and independently checkable with curl.
 */

import { proxySnapshot } from '@/lib/status-service';

export const dynamic = 'force-dynamic';

// §3 names `runtime = 'nodejs'` explicitly, so it is set. Worth knowing that
// Next 16 makes it the default and deprecates the only alternative, which is
// why `app/api/auth/[...nextauth]/route.ts` says the export should be removed
// rather than set. The spec is the authority (CLAUDE.md), and an export that
// states the intended runtime is harmless where the default already matches.
export const runtime = 'nodejs';

export function GET(request: Request): Promise<Response> {
  return proxySnapshot(request, '/status', 'GET');
}
