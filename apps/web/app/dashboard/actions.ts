'use server';

/**
 * Sign out (SPEC.md §2.6).
 *
 * `signOut` clears the session cookie and then throws the redirect, same
 * control flow as `signIn`. Nothing to catch here: there is no failure mode
 * worth reporting to the user, and swallowing the throw would cancel the
 * redirect.
 */

import { signOut } from '@/auth';

export async function signOutAction(): Promise<void> {
  await signOut({ redirectTo: '/login' });
}
