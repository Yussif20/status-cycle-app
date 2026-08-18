/**
 * Auth.js's own endpoints — /api/auth/session, /api/auth/signin, /api/auth/csrf
 * and the callback the credentials form posts to.
 *
 * Note what is *not* here: no `export const runtime`. Node.js is the default in
 * Next 16 and the Edge runtime is deprecated, so the docs are explicit that the
 * export should be removed rather than set.
 *
 * `proxy.ts` never matches this path, which is the point — a guard that
 * redirected the sign-in callback to /login would make signing in impossible.
 */

import { handlers } from '@/auth';

export const { GET, POST } = handlers;
