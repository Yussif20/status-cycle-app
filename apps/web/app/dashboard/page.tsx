import { redirect } from 'next/navigation';

import { auth } from '@/auth';
import { signOutAction } from './actions';

/**
 * The protected page. A placeholder for now — it exists to prove the session is
 * readable server-side and that sign out works.
 *
 * It re-checks the session even though `proxy.ts` already redirected. Next's
 * own docs are explicit that the proxy should not be the only line of defence,
 * and the concrete risk here is a matcher edit: the guard's positive list is
 * what makes §2.2 hold, and this check means tightening that list can never
 * silently unguard the page it was protecting.
 */
export default async function DashboardPage() {
  const session = await auth();

  if (!session?.user) redirect('/login');

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-widest text-slate-400">Dashboard</p>
          <h1 className="mt-2 text-3xl font-semibold">Status Cycle</h1>
        </div>

        <form action={signOutAction}>
          <button
            type="submit"
            className="rounded-md border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:border-slate-500 hover:text-slate-100"
          >
            Sign out
          </button>
        </form>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
        <p className="text-sm text-slate-400">Signed in as</p>
        <p className="mt-1 font-mono text-slate-100">{session.user.email}</p>
      </div>

      <p className="text-slate-300">
        The live status, the countdown and the pause/resume controls land in the next session. This
        page currently proves one thing: the session is readable on the server.
      </p>
    </main>
  );
}
