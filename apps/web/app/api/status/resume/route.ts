/**
 * `POST /api/status/resume` → the service's `POST /resume` (SPEC.md §3).
 *
 * Idempotent, same as pause (§2.8). Note that resuming can legitimately change
 * the status as well as the running flag: §2.3 carries the remainder over, and
 * if it was already spent the service transitions immediately rather than
 * scheduling a zero-length timer. Nothing here needs to know that — the response
 * is a full snapshot either way (§3), which is precisely why the client never
 * has to reconcile.
 */

import { proxySnapshot } from '@/lib/status-service';

export const dynamic = 'force-dynamic';

// See the note in `../status/route.ts` on why this export is set even though
// Next 16 already defaults to it.
export const runtime = 'nodejs';

export function POST(request: Request): Promise<Response> {
  return proxySnapshot(request, '/resume', 'POST');
}
