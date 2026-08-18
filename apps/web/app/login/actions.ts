'use server';

/**
 * The sign-in action (SPEC.md §2.6).
 *
 * Shaped for `useActionState`, so it takes the previous state and returns the
 * next one: an error message to render, or null when there is nothing to say.
 */

import { AuthError } from 'next-auth';

import { signIn } from '@/auth';

export async function signInWithCredentials(
  _previousError: string | null,
  formData: FormData,
): Promise<string | null> {
  try {
    await signIn('credentials', {
      email: formData.get('email'),
      password: formData.get('password'),
      redirectTo: '/dashboard',
    });
  } catch (error) {
    // The rethrow is load-bearing. On success `signIn` does not return — it
    // throws NEXT_REDIRECT, which is Next's control flow and has to reach the
    // framework. Swallowing everything here would leave someone who typed the
    // right password staring at the login form. Catching AuthError
    // specifically, and rethrowing the rest, is what keeps the two apart; no
    // isRedirectError check needed.
    if (error instanceof AuthError) {
      // Deliberately one message for both a wrong address and a wrong
      // password: with a single seeded account, distinguishing them would only
      // confirm which half was right.
      return error.type === 'CredentialsSignin'
        ? 'Wrong email or password.'
        : 'Could not sign in. Check the server logs.';
    }

    throw error;
  }

  // Unreachable — the successful path always throws the redirect above.
  return null;
}
