'use client';

/**
 * The credentials form.
 *
 * React 19's `useActionState` returns the pending flag alongside the state, so
 * the disabled-while-submitting behaviour comes from the same hook that carries
 * the error — no `useFormStatus` and no extra component to host it.
 */

import { useActionState } from 'react';

import { signInWithCredentials } from './actions';

export function LoginForm() {
  const [error, formAction, pending] = useActionState(signInWithCredentials, null);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-slate-300">Email</span>
        <input
          type="email"
          name="email"
          required
          autoComplete="username"
          autoFocus
          className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-slate-500"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-slate-300">Password</span>
        <input
          type="password"
          name="password"
          required
          autoComplete="current-password"
          className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-slate-500"
        />
      </label>

      {/* role="alert" so the failure is announced, not only shown. */}
      {error === null ? null : (
        <p role="alert" className="text-sm text-rose-400">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="mt-2 rounded-md bg-slate-100 px-4 py-2 font-medium text-slate-900 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
