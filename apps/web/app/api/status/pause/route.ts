/**
 * `POST /api/status/pause` → the service's `POST /pause` (SPEC.md §3).
 *
 * Idempotent (§2.8): pausing an already-paused cycle is a 200 carrying the
 * current snapshot, not an error. That is the service's guarantee and this route
 * does nothing to complicate it — no read-modify-write happens here, so there is
 * no second place for two simultaneous clicks to interleave.
 *
 * §2.5's first check lives here: no session is a 401 from this route. The
 * service's own `x-service-token` check is the second, and independent, one.
 */

import { proxySnapshot } from '@/lib/status-service';

export const dynamic = 'force-dynamic';

// See the note in `../status/route.ts` on why this export is set even though
// Next 16 already defaults to it.
export const runtime = 'nodejs';

export function POST(request: Request): Promise<Response> {
  return proxySnapshot(request, '/pause', 'POST');
}
