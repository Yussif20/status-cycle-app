import { redirect } from 'next/navigation';

import { auth } from '@/auth';
import { readSnapshot } from '@/lib/status-service';
import { StatusDashboard } from './status-dashboard';

/**
 * The protected page (SPEC.md §2.6), and the server-rendered first paint (§3).
 *
 * It re-checks the session even though `proxy.ts` already redirected. Next's
 * own docs are explicit that the proxy should not be the only line of defence,
 * and the concrete risk here is a matcher edit: the guard's positive list is
 * what makes §2.2 hold, and this check means tightening that list can never
 * silently unguard the page it was protecting.
 *
 * The first paint reads the service directly rather than going through
 * `/api/status/status`. That route exists and does the same thing, but calling
 * it from here would mean the server fetching its own origin and forwarding the
 * caller's cookie back to itself, to re-derive a session this component has
 * already resolved. §2.5 only forbids the *browser* talking to the service.
 *
 * `readSnapshot` returns null rather than throwing when the service is down, so
 * that case renders a dashboard that says it is connecting — and then fills
 * itself in when the service returns, which is the recovery §6 asks to be
 * observable.
 */
export default async function DashboardPage() {
  const session = await auth();

  if (!session?.user) redirect('/login');

  const initialSnapshot = await readSnapshot();

  return (
    <StatusDashboard initialSnapshot={initialSnapshot} userEmail={session.user.email ?? 'unknown'} />
  );
}
