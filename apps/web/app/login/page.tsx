import { redirect } from 'next/navigation';

import { auth } from '@/auth';
import { LoginForm } from './login-form';

/**
 * The sign-in page (SPEC.md §2.6).
 *
 * The already-signed-in bounce lives here rather than in the proxy matcher.
 * Widening the matcher to cover /login would mean the guard no longer names
 * only the pages that need a session, and §2.2 depends on that list staying
 * narrow and readable.
 */
export default async function LoginPage() {
  if (await auth()) redirect('/dashboard');

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-8 px-6">
      <div>
        <p className="text-sm font-medium uppercase tracking-widest text-slate-400">Status Cycle</p>
        <h1 className="mt-2 text-3xl font-semibold">Sign in</h1>
      </div>

      <LoginForm />
    </main>
  );
}
